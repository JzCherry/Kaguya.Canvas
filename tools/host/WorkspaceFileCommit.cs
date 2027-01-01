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

// 同目录写完再交付。只在短暂的版本核对与替换期间串行化同一个目标。
internal static class WorkspaceFileCommit
{
    internal static string Version(string path)
    {
        if (!File.Exists(path)) return "missing";
        using FileStream stream = new(path, FileMode.Open, FileAccess.Read, FileShare.Read, 1024 * 1024, FileOptions.SequentialScan);
        return Stamp(stream);
    }

    // Windows 的 ChangeTime 也记录恢复修改时间等操作。切片预览只走快速核对，
    // 文件系统不提供 ChangeTime 时退回全文核对。打开、归档来源和提交都核对全文。
    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    private struct BasicInfo
    {
        public long Creation, Access, Write, Change;
        public uint Attributes;
    }

    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    private static extern bool GetFileInformationByHandleEx(Microsoft.Win32.SafeHandles.SafeFileHandle file,
        int infoClass, out BasicInfo info, uint size);

    private static string QuickStamp(FileStream stream, out long change)
    {
        change = GetFileInformationByHandleEx(stream.SafeFileHandle, 0, out BasicInfo info,
            (uint)System.Runtime.InteropServices.Marshal.SizeOf<BasicInfo>()) ? info.Change : 0;
        byte[] header = new byte[(int)Math.Min(stream.Length, 4096)];
        stream.ReadExactly(header);
        stream.Position = 0;
        return $"{File.GetLastWriteTimeUtc(stream.SafeFileHandle).Ticks}:{change}:{stream.Length}:{Convert.ToHexString(SHA256.HashData(header))}:";
    }

    private static string Stamp(FileStream stream)
    {
        string prefix = QuickStamp(stream, out _);
        return prefix + Convert.ToHexString(SHA256.HashData(stream));
    }

    private static bool SameContent(string left, string right) =>
        left[(left.LastIndexOf(':') + 1)..] == right[(right.LastIndexOf(':') + 1)..];

    // 时间和文件系统变更号只用于快速判断。发生变化时，长度、头部和全文摘要仍可证明内容一致。
    internal static bool SameVersion(string actual, string expected)
    {
        if (actual == expected) return true;
        if (actual == "missing" || expected == "missing") return false;
        var a = actual.Split(':');
        var b = expected.Split(':');
        return a.Length == 5 && b.Length == 5 && a[4].Length == 64 &&
            a[2] == b[2] && a[3] == b[3] && a[4] == b[4];
    }

    internal static string QueryVersion(string url)
    {
        int start = url.IndexOf("&archiveVersion=", StringComparison.Ordinal);
        if (start < 0) return "";
        return Uri.UnescapeDataString(url[(start + "&archiveVersion=".Length)..].Split('&')[0]);
    }

    internal static FileStream OpenRead(string path, string expected, string changedMessage = "原图来源已变化，请检查画布原件。")
    {
        if (string.IsNullOrEmpty(expected))
            return new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        FileStream stream = new(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        try
        {
            string prefix = QuickStamp(stream, out long change);
            bool fastMatch = change != 0 && expected.Length == prefix.Length + 64 &&
                expected.StartsWith(prefix, StringComparison.Ordinal);
            if (!fastMatch && !SameVersion(Stamp(stream), expected))
                throw new IOException(changedMessage);
            stream.Position = 0;
            return stream;
        }
        catch { stream.Dispose(); throw; }
    }

    // 源画布也是覆盖目标时，持有只读句柄直到提交。整个复制期间无法写入或换名。
    internal static FileStream? LockOriginal(string path, string expected)
    {
        if (expected == "missing")
        {
            if (File.Exists(path)) throw new IOException("同名文件已存在，请另存为新文件。");
            return null;
        }
        FileStream stream = new(path, FileMode.Open, FileAccess.Read, FileShare.Read, 1024 * 1024);
        try
        {
            if (!SameVersion(Stamp(stream), expected))
                throw new IOException("画布文件已变化，请另存为新文件以保留当前修改。");
            stream.Position = 0;
            return stream;
        }
        catch { stream.Dispose(); throw; }
    }


    internal static T WithTargetLock<T>(string targetPath, Func<string, T> operation)
    {
        string target = Path.GetFullPath(targetPath);
        string key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(target.ToUpperInvariant())));
        using System.Threading.Mutex gate = new(false, @"Local\KaguyaCanvasSave_" + key);
        bool locked = false;
        try
        {
            try { locked = gate.WaitOne(0); }
            catch (System.Threading.AbandonedMutexException) { locked = true; }
            if (!locked) throw new IOException("文件正在保存，请稍后重试或另存为新文件。");
            return operation(target);
        }
        finally { if (locked) gate.ReleaseMutex(); }
    }

    internal static string Replace(string sourcePath, string targetPath, string? expected = null,
        string? writtenDigest = null, FileStream? original = null) =>
        WithTargetLock(targetPath, target =>
        {
            string written = writtenDigest ?? Version(sourcePath);
            if (written == "missing") throw new IOException("临时文件不存在，未替换原件。");
            // 仅归档写入器带入已按 expected 核对且仍锁定的原件。其他调用仍需全文核对。
            string previous = original != null && original.CanRead && original.Name == target && expected != null
                ? expected : Version(target);
            if (expected != null && !SameVersion(previous, expected))
                throw new IOException("画布文件已变化或同名文件已存在，请另存为新文件。");

            string backup = target + "." + Guid.NewGuid().ToString("N") + ".bak";
            try
            {
                original?.Dispose();
                if (previous == "missing") File.Move(sourcePath, target);
                else File.Replace(sourcePath, target, backup);
                // 读回新文件后仍要核对换下的原件。保留只读句柄，避免期间目标再次被替换或写入。
                using FileStream committed = new(target, FileMode.Open, FileAccess.Read, FileShare.Read, 1024 * 1024, FileOptions.SequentialScan);
                string saved = Stamp(committed);
                if (saved == "missing" || !SameContent(written, saved))
                    throw new IOException("写入后核对失败。");
                // 外部程序不使用本应用的锁。若最后一次核对和替换之间又有写入，保留真实替换下来的文件。
                if (previous != "missing" && expected != null && !SameContent(previous, Version(backup)))
                    throw new IOException("替换期间原件发生变化。");
                if (previous != "missing") { try { File.Delete(backup); } catch { } }
                return saved;
            }
            catch (Exception error)
            {
                if (File.Exists(backup) && !File.Exists(target))
                {
                    try { File.Move(backup, target); } catch { }
                }
                if (File.Exists(backup))
                    throw new IOException("保存未能确认，原件的恢复副本保留在 " + backup, error);
                throw;
            }
        });
}
