using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Win32;

namespace KaguyaCanvasHost;

// Downloads, imported paths and legacy files do not establish ownership.
internal static class ManagedImageCache
{
    internal sealed record Receipt(string Name, string Kind, long Created, long Modified, long Length, string Digest);

    private static string Index(string data, string directory) =>
        Path.Combine(data, "ImageCacheIndex", HashText(directory.ToUpperInvariant()));

    private static string HashText(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    private static string Digest(string path)
    {
        using FileStream input = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(input));
    }

    private static bool IsLink(string path) => (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;

    private static bool IsImage(string path) => Path.GetExtension(path).ToLowerInvariant()
        is ".png" or ".jpg" or ".jpeg" or ".gif" or ".webp" or ".bmp" or ".avif";

    internal static bool IsCacheKind(string kind) => kind is "history" or "staging" or "clipboard" or "photoshop";

    private static bool IsPhotoshopBatch(string path) => DateTime.TryParseExact(Path.GetFileName(path),
        "yyyyMMdd_HHmmss_fff", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out _);

    private static bool IsCacheFile(string kind, string name) => IsImage(name) ||
        (kind == "photoshop" && name is "import-to-ps-run.jsx" or "import-to-ps-document-run.jsx"
            or "import-abort.txt" or "import-result.txt");

    private static Receipt? ReadReceipt(string recordPath)
    {
        if (IsLink(recordPath) || new FileInfo(recordPath).Length > 4096) return null;
        var receipt = JsonSerializer.Deserialize<Receipt>(File.ReadAllText(recordPath));
        if (receipt == null || !IsCacheKind(receipt.Kind) ||
            string.IsNullOrWhiteSpace(receipt.Name) || receipt.Name != Path.GetFileName(receipt.Name) ||
            !IsCacheFile(receipt.Kind, receipt.Name) || Path.GetFileName(recordPath) != HashText(receipt.Name) + ".kcache")
            return null;
        return receipt;
    }

    private static bool Matches(FileInfo file, Receipt receipt) =>
        file.Exists && !IsLink(file.FullName) && file.Name == receipt.Name && file.Length == receipt.Length &&
        file.CreationTimeUtc.Ticks == receipt.Created && file.LastWriteTimeUtc.Ticks == receipt.Modified;

    internal static Receipt? ForTransfer(string data, string path)
    {
        FileInfo file = new(path);
        string index = Index(data, file.DirectoryName!);
        string recordPath = Path.Combine(index, HashText(file.Name) + ".kcache");
        if (!File.Exists(recordPath)) return null;
        if (IsLink(index) || IsLink(Path.GetDirectoryName(index)!)) throw new IOException("缓存登记目录为链接，未切换目录。");
        try
        {
            var receipt = ReadReceipt(recordPath);
            return receipt != null && Matches(file, receipt) ? receipt : null;
        }
        catch (JsonException) { return null; }
    }

    internal static void WriteReceipt(string data, FileInfo file, string kind, string digest)
    {
        string index = Index(data, file.DirectoryName!);
        Directory.CreateDirectory(index);
        if (IsLink(index) || IsLink(Path.GetDirectoryName(index)!)) throw new IOException("不能向链接写入缓存登记。");
        var receipt = new Receipt(file.Name, kind, file.CreationTimeUtc.Ticks,
            file.LastWriteTimeUtc.Ticks, file.Length, digest);
        using FileStream output = new(Path.Combine(index, HashText(file.Name) + ".kcache"), FileMode.CreateNew);
        JsonSerializer.Serialize(output, receipt);
    }

    internal static void Record(string data, string temp, string path, string kind)
    {
        if (!IsCacheKind(kind)) return;
        try
        {
            string directory = Path.GetFullPath(Path.Combine(temp, "staging"));
            FileInfo file = new(path);
            if (kind == "photoshop")
            {
                string root = Path.GetFullPath(Path.Combine(temp, "PhotoshopImport"));
                if (file.DirectoryName == null || !IsPhotoshopBatch(file.DirectoryName) ||
                    !string.Equals(Path.GetDirectoryName(file.DirectoryName), root, StringComparison.OrdinalIgnoreCase) || IsLink(root)) return;
                directory = file.DirectoryName;
            }
            if (!string.Equals(file.DirectoryName, directory, StringComparison.OrdinalIgnoreCase) ||
                !IsCacheFile(kind, file.Name) || IsLink(temp) || IsLink(directory) || IsLink(path)) return;
            WriteReceipt(data, file, kind, Digest(path));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // A cache without a receipt is retained.
        }
    }

    // 始终删除核对过的那个文件。先读后按路径删除会误删期间换入的同名文件。
    [System.Runtime.InteropServices.DllImport("kernel32.dll", EntryPoint = "CreateFileW", CharSet = System.Runtime.InteropServices.CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern Microsoft.Win32.SafeHandles.SafeFileHandle OpenCacheFile(string path, uint access, uint share,
        IntPtr security, uint disposition, uint flags, IntPtr template);

    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetFileInformationByHandle(Microsoft.Win32.SafeHandles.SafeFileHandle file,
        int informationClass, ref byte remove, uint size);

    private static FileStream OpenForRemoval(string path)
    {
        const uint readAndDelete = 0x80000000 | 0x00010000;
        const uint openExisting = 3, openReparsePoint = 0x00200000;
        var handle = OpenCacheFile(path, readAndDelete, 0, IntPtr.Zero, openExisting, openReparsePoint, IntPtr.Zero);
        if (handle.IsInvalid)
        {
            handle.Dispose();
            throw new IOException("缓存文件正被使用或不可访问。");
        }
        try { return new FileStream(handle, FileAccess.Read); }
        catch { handle.Dispose(); throw; }
    }

    private static void MarkForRemoval(FileStream stream)
    {
        const int fileDispositionInfo = 4;
        byte remove = 1;
        if (!SetFileInformationByHandle(stream.SafeFileHandle, fileDispositionInfo, ref remove, 1))
            throw new IOException("无法清理已核对的缓存文件。");
    }

    internal static (int Deleted, long Bytes, int Failed) Clean(string data, string temp, string kind,
        DateTime cutoff, HashSet<string> keep, Func<bool> hasExclusiveProfile)
    {
        string directory = Path.GetFullPath(Path.Combine(temp, "staging"));
        var total = CleanDirectory(data, temp, directory, kind, cutoff, keep, hasExclusiveProfile);
        // 剪贴板与 PS 的临时副本只在明确恢复出厂时回收，日常过期清理不改变外部引用。
        if (kind != "factory") return total;
        string root = Path.GetFullPath(Path.Combine(temp, "PhotoshopImport"));
        if (keep.Contains(root) || !Directory.Exists(root)) return total;
        if (IsLink(root) || IsLink(temp)) return (total.Deleted, total.Bytes, total.Failed + 1);
        foreach (string batch in Directory.EnumerateDirectories(root))
        {
            if (!IsPhotoshopBatch(batch) || IsLink(batch)) continue;
            var part = CleanDirectory(data, temp, batch, "photoshop", cutoff, keep, hasExclusiveProfile);
            total = (total.Deleted + part.Deleted, total.Bytes + part.Bytes, total.Failed + part.Failed);
        }
        return total;
    }

    private static (int Deleted, long Bytes, int Failed) CleanDirectory(string data, string temp, string directory, string kind,
        DateTime cutoff, HashSet<string> keep, Func<bool> hasExclusiveProfile)
    {
        string index = Index(data, directory);
        if (!Directory.Exists(index) || !Directory.Exists(directory)) return (0, 0, 0);
        if (IsLink(temp) || IsLink(directory) || IsLink(index) || IsLink(Path.GetDirectoryName(index)!))
            throw new IOException("Cannot clean a linked cache directory.");

        int deleted = 0, failed = 0;
        long bytes = 0;
        foreach (string recordPath in Directory.EnumerateFiles(index, "*.kcache", SearchOption.TopDirectoryOnly))
        {
            try
            {
                var receipt = ReadReceipt(recordPath);
                if (receipt == null) continue;
                if (kind == "all" && receipt.Kind is not ("history" or "staging")) continue;
                if (kind == "factory" && receipt.Kind == "photoshop") continue;
                if (kind is not ("all" or "factory") && kind != receipt.Kind) continue;
                string path = Path.Combine(directory, receipt.Name);
                if (keep.Contains(path) || keep.Contains(receipt.Name)) continue;
                FileInfo file = new(path);
                if (!Matches(file, receipt) || file.LastWriteTimeUtc >= cutoff) continue;
                using FileStream input = OpenForRemoval(path);
                if (input.Length != receipt.Length || File.GetCreationTimeUtc(input.SafeFileHandle).Ticks != receipt.Created ||
                    File.GetLastWriteTimeUtc(input.SafeFileHandle).Ticks != receipt.Modified ||
                    Convert.ToHexString(SHA256.HashData(input)) != receipt.Digest) continue;
                using FileStream record = OpenForRemoval(recordPath);
                if (record.Length > 4096 || JsonSerializer.Deserialize<Receipt>(record) != receipt) continue;
                // 核验大图时可能有新实例切入，共用资料后停止本批清理。
                if (!hasExclusiveProfile()) return (deleted, bytes, failed + 1);
                MarkForRemoval(input);
                deleted++;
                bytes += receipt.Length;
                MarkForRemoval(record);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or ArgumentException)
            {
                failed++;
            }
        }
        return (deleted, bytes, failed);
    }
}
