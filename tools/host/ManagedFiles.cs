using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace KaguyaCanvasHost
{
    // Bind verification and deletion to the same exclusive handle.
    internal static class ManagedFiles
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct FileInfoNative
        {
            public uint Flags, C1, C2, A1, A2, W1, W2, Volume, High, Low, Links, IndexHigh, IndexLow;
        }
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern SafeFileHandle CreateFile(string path, uint access, uint sharing, IntPtr security, uint creation, uint flags, IntPtr template);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetFileInformationByHandle(SafeFileHandle file, out FileInfoNative info);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder buffer, uint length, uint flags);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetFileInformationByHandle(SafeFileHandle file, int kind, ref byte disposition, uint size);

        internal static void Plain(string path)
        {
            string absolute = Path.GetFullPath(path);
            if (absolute.StartsWith(@"\\", StringComparison.Ordinal)) throw new IOException();
            for (var dir = new DirectoryInfo(absolute); dir != null; dir = dir.Parent)
                if ((File.GetAttributes(dir.FullName) & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException();
        }

        internal static void EnsureDirectory(string path)
        {
            var parent = new DirectoryInfo(path);
            while (parent != null && !parent.Exists) parent = parent.Parent;
            if (parent == null) throw new IOException();
            Plain(parent.FullName);
            Directory.CreateDirectory(path);
            Plain(path);
        }

        internal static void SingleFile(FileStream file)
        {
            FileInfoNative info;
            if (!GetFileInformationByHandle(file.SafeFileHandle,out info) || info.Links != 1) throw new IOException();
        }

        internal static string SingleFileHash(string path)
        {
            Plain(path);
            using (var stream = File.OpenRead(path))
            {
                SingleFile(stream);
                return VersionStore.Digest(stream);
            }
        }

        private static string NativePath(string path)
        {
            string full = Path.GetFullPath(path);
            if (full.StartsWith(@"\\",StringComparison.Ordinal)) throw new IOException();
            return @"\\?\" + full;
        }

        internal static FileStream Exclusive(string path)
        {
            Plain(path);
            var handle = CreateFile(NativePath(path), 0x80010000, 0, IntPtr.Zero, 3, 0x00200000, IntPtr.Zero);
            try
            {
                FileInfoNative info;
                var real = new StringBuilder(32768);
                if (handle.IsInvalid || !GetFileInformationByHandle(handle, out info)) throw new IOException();
                if (info.Links != 1 ||
                    (info.Flags & (uint)(FileAttributes.Directory | FileAttributes.ReparsePoint | FileAttributes.ReadOnly)) != 0 ||
                    GetFinalPathNameByHandle(handle, real, (uint)real.Capacity, 0) == 0 ||
                    !string.Equals(real.ToString(), @"\\?\" + Path.GetFullPath(path), StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Linked or unexpected file.");
                return new FileStream(handle, FileAccess.Read);
            }
            catch { handle.Dispose(); throw; }
        }

        internal static void Remove(FileStream stream)
        {
            byte flag = 1;
            if (!SetFileInformationByHandle(stream.SafeFileHandle, 4, ref flag, 1)) throw new IOException();
        }

        // Keep an interrupted write disposable until its data is on disk.
        internal static void WriteNew(string path, Action<FileStream> write, bool durable = true)
        {
            Plain(Path.GetDirectoryName(path));
            using (var handle = CreateFile(NativePath(path), 0x40010000, 0, IntPtr.Zero, 1, 0, IntPtr.Zero))
            {
                if (handle.IsInvalid) throw new IOException();
                using (var file = new FileStream(handle,FileAccess.Write))
                {
                    Remove(file);
                    write(file);
                    file.Flush(durable);
                    byte keep = 0;
                    if (!SetFileInformationByHandle(handle, 4, ref keep, 1)) throw new IOException();
                }
            }
        }

        internal static long RemoveChecked(string path, string hash, bool apply)
        {
            using (var stream = Exclusive(path))
            {
                if (VersionStore.Digest(stream) != hash) throw new InvalidDataException();
                long length = stream.Length;
                if (apply) Remove(stream);
                return length;
            }
        }

        internal static void RemoveRecord(string path)
        {
            if (!File.Exists(path)) return;
            using (var file = Exclusive(path))
            {
                if (path.EndsWith(".lock",StringComparison.OrdinalIgnoreCase) && file.Length != 0) throw new IOException();
                Remove(file);
            }
        }

        internal static void PreserveDamaged(string path)
        {
            // Keep the original contents out of all automatic cleanup patterns.
            using (Exclusive(path)) { }
            File.Move(path, path + ".damaged-" + Guid.NewGuid().ToString("N"));
        }
    }
}
