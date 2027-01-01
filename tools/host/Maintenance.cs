#nullable enable annotations
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text.Json;
using Microsoft.Win32;

namespace KaguyaCanvasHost;

internal interface IRegistration
{
    string Get(string path, string name);
    void Set(string path, string name, string value);
}

internal sealed class CurrentUserRegistration : IRegistration
{
    public string Get(string path, string name)
    {
        using var key = Registry.CurrentUser.OpenSubKey(path);
        return Convert.ToString(key?.GetValue(name,"")) ?? "";
    }

    public void Set(string path, string name, string value)
    {
        using var key = Registry.CurrentUser.CreateSubKey(path);
        key.SetValue(name,value);
    }
}

// Keep only links that the user asked Canvas to manage. A renamed link keeps its custom name.
internal sealed class Maintenance(VersionStore store, IRegistration registration, string desktop)
{
    private const string Extension = @"Software\Classes\.kagyv";
    private const string Prog = "KaguyaCanvas.kagyv";
    private const string App = @"Software\Classes\" + Prog;
    private const string Open = App + @"\shell\open\command";
    private const string Icon = App + @"\DefaultIcon";
    private static string Command(string path) => "\"" + path + "\" \"%1\"";
    private static string RecordPath(string root) => Path.Combine(root,"shortcut.json");
    private sealed record LinkRecord(string Name, string Hash, string Target, bool Custom);
    private static LinkRecord? Read(string root)
    {
        string path = RecordPath(root);
        if (!File.Exists(path)) return null;
        ManagedFiles.Plain(path);
        using var input = File.OpenRead(path);
        ManagedFiles.SingleFile(input);
        if (input.Length > 16384) throw new InvalidDataException();
        var record = JsonSerializer.Deserialize<LinkRecord>(input);
        if (record == null || string.IsNullOrEmpty(record.Name) || record.Name != Path.GetFileName(record.Name) ||
            !record.Name.EndsWith(".lnk",StringComparison.OrdinalIgnoreCase) || record.Hash?.Length != 64 ||
            !Path.IsPathFullyQualified(record.Target)) throw new InvalidDataException();
        return record;
    }

    internal static bool Referenced(string root,string file)
    {
        try
        {
            return string.Equals(Read(root)?.Target,file,StringComparison.OrdinalIgnoreCase) ||
                string.Equals(new CurrentUserRegistration().Get(Open,""),Command(file),StringComparison.OrdinalIgnoreCase);
        }
        catch { return true; }
    }

    internal void Associate(string path)
    {
        var owner = registration.Get(Extension,"");
        var command = registration.Get(Open,"");
        if (owner != "" && owner != Prog) return;
        if (command != "" && !string.Equals(command,Command(path),StringComparison.OrdinalIgnoreCase))
        {
            string prior = registration.Get(App,"CanvasPath");
            if (prior == "" || !string.Equals(command,Command(prior),StringComparison.OrdinalIgnoreCase)) return;
        }
        registration.Set(App,"","Kagyv Canvas File");
        registration.Set(Open,"",Command(path));
        registration.Set(App,"CanvasPath",path);
        registration.Set(Icon,"","\"" + path + "\",0");
        registration.Set(Extension,"",Prog);
    }

    private string? Locate(LinkRecord record)
    {
        var prior = Path.Combine(desktop,record.Name);
        if (File.Exists(prior))
            return ManagedFiles.SingleFileHash(prior) == record.Hash ? prior : null;
        foreach (string file in Directory.EnumerateFiles(desktop,"*.lnk",SearchOption.TopDirectoryOnly))
        {
            try
            {
                if (new FileInfo(file).Length <= 1048576 && ManagedFiles.SingleFileHash(file) == record.Hash)
                    return file;
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
        return null;
    }

    internal void Shortcut(string target, string title, bool create)
    {
        var record = Read(store.Root);
        if (!create && (record == null || string.Equals(record.Target,target,StringComparison.OrdinalIgnoreCase))) return;
        if (!Path.IsPathFullyQualified(desktop)) throw new IOException();
        ManagedFiles.Plain(desktop);
        string? previous = record == null ? null : Locate(record);
        if (previous == null && !create) return;
        bool custom = previous != null && (record!.Custom || Path.GetFileName(previous) != record.Name);
        string stableTitle = System.Text.RegularExpressions.Regex.Replace(title, @"\s+[vV]\d+(?:\.\d+)+(?=\s|$)", "").Trim();
        if (string.IsNullOrWhiteSpace(stableTitle)) stableTitle = title;
        string name = custom ? Path.GetFileName(previous)! : stableTitle + ".lnk";
        if (name != Path.GetFileName(name)) throw new InvalidDataException();
        string dest = Path.Combine(desktop,name);
        bool same = string.Equals(previous,dest,StringComparison.OrdinalIgnoreCase);
        if (same && record!.Target == target) return;
        if (!same && File.Exists(dest)) throw new IOException();
        string temp = Path.Combine(desktop,"Canvas-" + Guid.NewGuid().ToString("N") + ".lnk");
        object link = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("00021401-0000-0000-C000-000000000046"),true)!)!;
        try
        {
            var shell = (IShellLinkW)link;
            shell.SetPath(target);
            shell.SetWorkingDirectory(Path.GetDirectoryName(target)!);
            shell.SetDescription(title);
            ((IPersistFile)link).Save(temp,true);
        }
        finally { Marshal.FinalReleaseComObject(link); }
        string hash = ManagedFiles.SingleFileHash(temp);
        try
        {
            if (same)
            {
                if (ManagedFiles.SingleFileHash(dest) != record!.Hash) throw new IOException();
                File.Replace(temp,dest,null);
            }
            else File.Move(temp,dest);
            VersionStore.AtomicWrite(RecordPath(store.Root),
                JsonSerializer.SerializeToUtf8Bytes(new LinkRecord(name,hash,target,custom)));
            if (previous != null && !same) ManagedFiles.RemoveChecked(previous,record!.Hash,true);
        }
        finally { if (File.Exists(temp)) ManagedFiles.RemoveChecked(temp,hash,true); }
    }

    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLinkW
    {
        void GetPath(IntPtr path,int length,IntPtr data,uint flags);
        void GetIDList(out IntPtr list);
        void SetIDList(IntPtr list);
        void GetDescription(IntPtr text,int length);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetWorkingDirectory(IntPtr text,int length);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetArguments(IntPtr args,int length);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCmd(out int cmd);
        void SetShowCmd(int cmd);
        void GetIconLocation(IntPtr path,int length,out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path,int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path,uint reserved);
        void Resolve(IntPtr window,uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }
}
