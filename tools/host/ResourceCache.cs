using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace KaguyaCanvasHost
{
    internal sealed class ResourceCache
    {
        internal sealed class Result
        {
            public long Outside, Available, Removed;
            public int Held, Protected;
        }

        private const string Marker = ".kaguya-canvas-assets.version";
        private readonly VersionStore store;
        private readonly string scope;
        private readonly string keep;
        private FileStream lease;
        private string active = "";
        internal ResourceCache(VersionStore store)
        {
            this.store = store;
            scope = "Canvas-" + Directory.GetParent(store.Root.TrimEnd('\\')).Parent.Name + "-" +
                Path.GetFileName(store.Root.TrimEnd('\\'));
            keep = Path.Combine(store.Root, "assets.keep");
        }

        private sealed class Receipt
        {
            internal string Folder = "";
            internal readonly Dictionary<string,string> Hashes = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        }

        private string Map(string id) { return Path.Combine(store.Root, id + ".map"); }
        private static string Relative(string name)
        {
            if (name == Marker) return name;
            if (name.Contains(":") || name.Split('\\').Any(p => p == "" || p == "." || p == ".." || p.TrimEnd(' ','.') != p) ||
                name.Contains("/") || Path.IsPathRooted(name)) throw new InvalidDataException();
            return name;
        }

        private Receipt Read(string id)
        {
            if (!Regex.IsMatch(id, @"\Aassets-[a-f0-9]{16}-[a-f0-9]{32}\z")) throw new InvalidDataException();
            string path = Map(id);
            ManagedFiles.Plain(path);
            if (new FileInfo(path).Length > 1048576) throw new InvalidDataException();
            string[] lines = File.ReadAllLines(path);
            if (lines.Length < 3 || !Path.IsPathRooted(lines[0])) throw new InvalidDataException();
            var receipt = new Receipt { Folder = Path.GetFullPath(lines[0]) };
            if (!receipt.Folder.EndsWith(Path.Combine("\\AppFiles",scope,id), StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException();
            foreach (string line in lines.Skip(1))
            {
                if (!Regex.IsMatch(line, @"\A[A-F0-9]{64} ")) throw new InvalidDataException();
                receipt.Hashes.Add(Relative(line.Substring(65)), line.Substring(0,64));
            }
            if (!receipt.Hashes.ContainsKey(Marker) || !receipt.Hashes.ContainsKey("index.html")) throw new InvalidDataException();
            return receipt;
        }

        private static List<string> Inspect(Receipt receipt, bool complete)
        {
            ManagedFiles.Plain(receipt.Folder);
            var found = new List<string>();
            var pending = new Stack<string>();
            pending.Push(receipt.Folder);
            while (pending.Count > 0)
            {
                foreach (var path in Directory.EnumerateFileSystemEntries(pending.Pop()))
                {
                    var flags = File.GetAttributes(path);
                    if ((flags & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException();
                    var rel = path.Substring(receipt.Folder.Length + 1);
                    if ((flags & FileAttributes.Directory) != 0)
                    {
                        if (!receipt.Hashes.Keys.Any(k => k.StartsWith(rel + "\\", StringComparison.OrdinalIgnoreCase))) throw new InvalidDataException();
                        pending.Push(path);
                    }
                    else
                    {
                        if (!receipt.Hashes.ContainsKey(rel)) throw new InvalidDataException();
                        found.Add(rel);
                    }
                }
            }
            if (complete && found.Count != receipt.Hashes.Count) throw new InvalidDataException();
            return found;
        }

        internal string Extract(string temp, string prefix, string version, string[] resources, Func<string,Stream> open)
        {
            ManagedFiles.EnsureDirectory(store.Root);
            string root = Path.Combine(Path.GetFullPath(temp), "AppFiles", scope);
            ManagedFiles.EnsureDirectory(root);
            var expected = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
            foreach (var name in resources)
            {
                string rel = Relative(name.Substring(4).Replace('/','\\'));
                using (var input = open(name)) expected.Add(rel, VersionStore.Digest(input));
            }
            var marker = Encoding.UTF8.GetBytes(version);
            using (var input = new MemoryStream(marker)) expected.Add(Marker, VersionStore.Digest(input));
            using (store.Lock("assets",200))
            {
                foreach (var map in Directory.EnumerateFiles(store.Root, prefix + "-*.map"))
                {
                    try
                    {
                        string id = Path.GetFileNameWithoutExtension(map);
                        var r = Read(id);
                        if (!string.Equals(r.Folder, Path.Combine(root,id), StringComparison.OrdinalIgnoreCase) ||
                            r.Hashes.Count != expected.Count || !r.Hashes.All(pair => expected[pair.Key] == pair.Value)) continue;
                        foreach (var rel in Inspect(r,true))
                        {
                            using (var input = File.OpenRead(Path.Combine(r.Folder,rel)))
                            {
                                ManagedFiles.SingleFile(input);
                                if (VersionStore.Digest(input) != expected[rel]) throw new InvalidDataException();
                            }
                        }
                        Pin(id);
                        return r.Folder;
                    }
                    catch (Exception) { /* Never overwrite a suspect folder. */ }
                }
                string next = prefix + "-" + Guid.NewGuid().ToString("N");
                string target = Path.Combine(root,next);
                if (Directory.Exists(target) || File.Exists(Map(next))) throw new IOException();
                // Write ownership before extraction. An interrupted copy cannot authorize deleting extra files.
                var lines = new[] { target }.Concat(expected.Select(pair => pair.Value + " " + pair.Key));
                VersionStore.AtomicWrite(Map(next),Encoding.UTF8.GetBytes(string.Join("\n",lines)));
                Directory.CreateDirectory(target);
                foreach (var name in resources)
                {
                    string file = Path.Combine(target,Relative(name.Substring(4).Replace('/','\\')));
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    using (var input = open(name))
                        ManagedFiles.WriteNew(file,output => input.CopyTo(output),false);
                }
                ManagedFiles.WriteNew(Path.Combine(target,Marker),file => file.Write(marker,0,marker.Length),false);
                Pin(next);
                return target;
            }
        }

        private void Pin(string id)
        {
            lease = File.Open(Map(id),FileMode.Open,FileAccess.Read,FileShare.Read);
            active = id;
        }
        internal void Release() { if (lease != null) lease.Dispose(); }

        internal void Confirm()
        {
            if (active == "") throw new IOException();
            using (store.Lock("assets",200))
            {
                store.Read();
                if (File.Exists(keep)) ManagedFiles.Plain(keep);
                var old = File.Exists(keep) ? File.ReadAllLines(keep) : new string[0];
                var previous = old.FirstOrDefault(s => s.StartsWith(store.Previous + "|",StringComparison.Ordinal));
                if (store.Current == "") previous = old.FirstOrDefault(s => !s.EndsWith("|"+active,StringComparison.Ordinal));
                var pins = store.Current + "|" + active + "\n" + (previous ?? "");
                VersionStore.AtomicWrite(keep,Encoding.UTF8.GetBytes(pins));
            }
        }

        internal Result Sweep(string currentRoot, bool apply)
        {
            var report = new Result();
            if (!Directory.Exists(store.Root)) return report;
            ManagedFiles.Plain(store.Root);
            using (store.Lock("assets",200))
            {
                var pinned = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                {
                    if (!File.Exists(keep)) return report;
                    ManagedFiles.Plain(keep);
                    var rows = File.ReadAllLines(keep);
                    foreach (var line in rows)
                    {
                        var parts = line.Split('|');
                        if (parts.Length != 2 || !Regex.IsMatch(parts[1],@"\Aassets-[a-f0-9]{16}-[a-f0-9]{32}\z"))
                            throw new InvalidDataException();
                        pinned.Add(parts[1]);
                    }
                    if (pinned.Count == 0) throw new InvalidDataException();
                }
                foreach (string map in Directory.EnumerateFiles(store.Root,"assets-*.map").ToArray())
                {
                    try
                    {
                        string id = Path.GetFileNameWithoutExtension(map);
                        var r = Read(id);
                        bool used = pinned.Contains(id) || id == active;
                        if (!Directory.Exists(r.Folder))
                        {
                            if (apply && !used && MissingOnAvailableDrive(r.Folder))
                                ManagedFiles.RemoveRecord(map);
                            continue;
                        }
                        var names = Inspect(r,false);
                        if (!r.Folder.StartsWith(currentRoot.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))
                            report.Outside += names.Sum(n => new FileInfo(Path.Combine(r.Folder,n)).Length);
                        if (used) continue;
                        using (var record = ManagedFiles.Exclusive(map))
                        {
                            long size = 0;
                            foreach (string name in names)
                                size += ManagedFiles.RemoveChecked(Path.Combine(r.Folder,name),r.Hashes[name],false);
                            report.Available += size;
                            if (!apply) continue;
                            foreach (string name in names)
                                report.Removed += ManagedFiles.RemoveChecked(Path.Combine(r.Folder,name),r.Hashes[name],true);
                            var parents = new HashSet<string>();
                            foreach (var key in r.Hashes.Keys)
                                for (var dir = Path.GetDirectoryName(key); !string.IsNullOrEmpty(dir); dir = Path.GetDirectoryName(dir))
                                    parents.Add(dir);
                            foreach (var parent in parents.OrderByDescending(p => p.Length))
                            {
                                string path = Path.Combine(r.Folder,parent);
                                if (Directory.Exists(path)) { ManagedFiles.Plain(path); Directory.Delete(path,false); }
                            }
                            ManagedFiles.Plain(r.Folder);
                            Directory.Delete(r.Folder,false);
                            ManagedFiles.Remove(record);
                        }
                    }
                    catch (InvalidDataException) { report.Protected++; }
                    catch (ArgumentException) { report.Protected++; }
                    catch (Exception) { report.Held++; }
                }
            }
            return report;
        }

        private static bool MissingOnAvailableDrive(string folder)
        {
            if (!Directory.Exists(Path.GetPathRoot(folder))) return false;
            try { File.GetAttributes(folder); }
            catch (FileNotFoundException) { return true; }
            catch (DirectoryNotFoundException) { return true; }
            catch (UnauthorizedAccessException) { return false; }
            return false;
        }
    }
}
