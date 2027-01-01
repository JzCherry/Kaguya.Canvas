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

internal sealed partial class CanvasForm
{
    private class HostSettings
    {
        public string? mainDataDirectory { get; set; }
        public string? pendingMainSource { get; set; }
        public string? pendingMainTarget { get; set; }
        public bool pendingMainCopy { get; set; }
        public string? tempDirectory { get; set; }
        public int? windowWidth { get; set; }
        public int? windowHeight { get; set; }
        public int? windowX { get; set; }
        public int? windowY { get; set; }
        public string? windowState { get; set; }
    }

    private static HostSettings LoadHostSettings()
    {
        try
        {
            string settingsPath = GetHostSettingsFilePath();
            if (File.Exists(settingsPath))
            {
                string json = File.ReadAllText(settingsPath, Encoding.UTF8);
                HostSettings? settings = JsonSerializer.Deserialize<HostSettings>(json);
                if (settings != null) return settings;
            }
        }
        catch { }

        try
        {
            string tempPath = GetTempHostSettingsFilePath();
            if (File.Exists(tempPath))
            {
                string json = File.ReadAllText(tempPath, Encoding.UTF8);
                HostSettings? settings = JsonSerializer.Deserialize<HostSettings>(json);
                if (settings != null) return settings;
            }
        }
        catch { }

        return new HostSettings();
    }

    private static void WriteHostConfig(string path, string json)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        string tmp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(tmp, json, Encoding.UTF8);
            SafeReplaceFile(tmp, path);
        }
        finally { try { File.Delete(tmp); } catch { } }
    }

    private static void SaveHostSettings(HostSettings settings)
    {
        string json = JsonSerializer.Serialize(settings, new JsonSerializerOptions { WriteIndented = true });
        // 只有主配置成功写入才算切换成功。一次性计划不能随备用配置恢复。
        WriteHostConfig(GetHostSettingsFilePath(), json);
        if (!string.IsNullOrWhiteSpace(settings.pendingMainTarget)) return;
        try { WriteHostConfig(GetTempHostSettingsFilePath(), json); } catch { }
        if (!string.IsNullOrWhiteSpace(settings.mainDataDirectory) && Directory.Exists(settings.mainDataDirectory))
        {
            string mirror = Path.Combine(settings.mainDataDirectory, "main-data-config.json");
            try
            {
                if (!File.Exists(mirror) || JsonSerializer.Deserialize<HostSettings>(File.ReadAllText(mirror))?.mainDataDirectory == settings.mainDataDirectory)
                    WriteHostConfig(mirror, json);
            }
            catch { }
        }
    }

    private static string GetConfiguredMainDataDirectory()
    {
        try
        {
            HostSettings settings = LoadHostSettings();
            if (!string.IsNullOrWhiteSpace(settings.mainDataDirectory))
            {
                return ResolveAppDirectory(settings.mainDataDirectory, "mainDataDirectory");
            }
        }
        catch { }

        try
        {
            string tempPath = GetTempHostSettingsFilePath();
            if (File.Exists(tempPath))
            {
                string tempJson = File.ReadAllText(tempPath, Encoding.UTF8);
                HostSettings tempSettings = JsonSerializer.Deserialize<HostSettings>(tempJson) ?? new HostSettings();
                if (!string.IsNullOrWhiteSpace(tempSettings.mainDataDirectory))
                {
                    string resolved = ResolveAppDirectory(tempSettings.mainDataDirectory, "mainDataDirectory");
                    SaveConfiguredMainDataDirectory(resolved);
                    return resolved;
                }
            }
        }
        catch { }

        try
        {
            string defaultDir = GetDefaultMainDataDirectory();
            string mirrorPath = Path.Combine(defaultDir, "main-data-config.json");
            if (File.Exists(mirrorPath))
            {
                string mirrorJson = File.ReadAllText(mirrorPath, Encoding.UTF8);
                HostSettings mirrorSettings = JsonSerializer.Deserialize<HostSettings>(mirrorJson) ?? new HostSettings();
                if (!string.IsNullOrWhiteSpace(mirrorSettings.mainDataDirectory))
                {
                    string resolved = ResolveAppDirectory(mirrorSettings.mainDataDirectory, "mainDataDirectory");
                    SaveConfiguredMainDataDirectory(resolved);
                    return resolved;
                }
            }
        }
        catch { }

        return GetDefaultMainDataDirectory();
    }

    private static void RestoreDefaultDirectories()
    {
        // 显式写入默认路径，也清除未执行的迁移计划，避免下次启动从备用位置重新导入旧设置。
        var settings = new HostSettings { mainDataDirectory = GetDefaultMainDataDirectory(), tempDirectory = GetDefaultTempDirectory() };
        SaveHostSettings(settings);
        var saved = LoadHostSettings();
        if (saved.mainDataDirectory != settings.mainDataDirectory || saved.tempDirectory != settings.tempDirectory ||
            !string.IsNullOrEmpty(saved.pendingMainTarget)) throw new IOException("默认目录未能保存。");
    }

    private static void SaveConfiguredMainDataDirectory(string configuredDirectory)
    {
        string directory = ResolveAppDirectory(configuredDirectory, "mainDataDirectory");
        Directory.CreateDirectory(directory);
        HostSettings settings = LoadHostSettings();
        settings.mainDataDirectory = directory;
        SaveHostSettings(settings);
    }

    internal static void ImportLegacySettings()
    {
        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        string target = GetHostSettingsFilePath();
        if (string.IsNullOrWhiteSpace(appData) || File.Exists(target)) return;
        foreach (string name in new[] { "KaguyaCanvas", "KaguyaCanvas.Full", "KaguyaCanvas.Lite" })
        {
            string path = Path.Combine(appData, name, "host-settings.json");
            string tmp = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                if (!File.Exists(path) || (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0 ||
                    (File.GetAttributes(Path.GetDirectoryName(path)!) & FileAttributes.ReparsePoint) != 0) continue;
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                File.Copy(path, tmp);
                HostSettings? old = JsonSerializer.Deserialize<HostSettings>(File.ReadAllText(tmp));
                if (old == null || old.pendingMainTarget != null) continue;
                File.Move(tmp, target);
                return;
            }
            catch { }
            finally { try { File.Delete(tmp); } catch { } }
        }
    }

    internal static string GetConfiguredTempDirectory()
    {
        try
        {
            HostSettings settings = LoadHostSettings();
            if (!string.IsNullOrWhiteSpace(settings.tempDirectory))
            {
                return ResolveAppDirectory(settings.tempDirectory, "tempDirectory");
            }
        }
        catch { }
        return GetDefaultTempDirectory();
    }

    // 只处理本应用的数据。未知文件、宿主配置、运行缓存和其他实例的用户目录保留原地。
    private static class DirectoryTransfer
    {
        internal static void RejectLinks(string path)
        {
            for (string? p = path; !string.IsNullOrEmpty(p); p = Path.GetDirectoryName(p))
            {
                if ((File.Exists(p) || Directory.Exists(p)) && (File.GetAttributes(p) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("不能通过链接或目录联接复制数据。");
            }
        }

        internal static void PrepareTarget(string target)
        {
            Directory.CreateDirectory(target);
            RejectLinks(target);
            string probe = Path.Combine(target, ".kaguya-write-" + Guid.NewGuid().ToString("N") + ".tmp");
            using FileStream stream = new(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.DeleteOnClose);
            stream.WriteByte(1);
            stream.Flush(true);
        }

        internal static void Validate(string source, string target, bool copy)
        {
            string from = Path.TrimEndingDirectorySeparator(Path.GetFullPath(source)) + Path.DirectorySeparatorChar;
            string to = Path.TrimEndingDirectorySeparator(Path.GetFullPath(target)) + Path.DirectorySeparatorChar;
            if (Path.GetPathRoot(target) == Path.TrimEndingDirectorySeparator(target) ||
                to.StartsWith(from, StringComparison.OrdinalIgnoreCase) || from.StartsWith(to, StringComparison.OrdinalIgnoreCase))
                throw new IOException("请选择与原目录互不包含的新目录，不能选择磁盘根目录。");
            RejectLinks(target);
            if (!copy) return;
            RejectLinks(source);
            if (!Directory.Exists(source)) throw new DirectoryNotFoundException("原目录不存在，已停止复制。");
            if (Directory.Exists(target) && Directory.EnumerateFileSystemEntries(target).Any())
                throw new IOException("复制需要空目录，不会覆盖已有文件。");
        }

        private static IEnumerable<string> Files(string source, bool main)
        {
            string token = Path.Combine(source, BuildConfig.GoogleTokenFileName);
            if (main && File.Exists(token)) yield return token;
            foreach (string name in main ? new[] { "WebView2Data", "ImageCacheIndex" } : new[] { "staging" })
            {
                string dir = Path.Combine(source, name);
                if (!Directory.Exists(dir)) continue;
                var pending = new Stack<string>();
                pending.Push(dir);
                while (pending.Count > 0)
                {
                    string folder = pending.Pop();
                    RejectLinks(folder);
                    foreach (string path in Directory.EnumerateFileSystemEntries(folder))
                    {
                        FileAttributes attributes = File.GetAttributes(path);
                        if ((attributes & FileAttributes.ReparsePoint) != 0)
                            throw new IOException("数据内包含链接，已停止复制。");
                        if ((attributes & FileAttributes.Directory) != 0)
                        {
                            if (main) pending.Push(path);
                            continue;
                        }
                        if (!main && Path.GetExtension(path).ToLowerInvariant() is not
                            (".png" or ".jpg" or ".jpeg" or ".gif" or ".webp" or ".bmp" or ".avif")) continue;
                        if (name == "ImageCacheIndex" && !path.EndsWith(".kcache", StringComparison.OrdinalIgnoreCase)) continue;
                        if (Path.GetFileName(path) == ".kaguya_process_lock")
                        {
                            using FileStream probe = File.OpenRead(path);
                            continue;
                        }
                        yield return path;
                    }
                }
            }
        }

        // 两轮都从已核验的同一读句柄取内容，核验通过前不在目标创建图片。
        private static IEnumerable<(string Path, FileStream Input, string Digest, string? Kind)> OpenFiles(
            string source, bool main, string data)
        {
            foreach (string path in Files(source, main))
            {
                RejectLinks(path);
                var receipt = main ? null : ManagedImageCache.ForTransfer(data, path);
                if (!main && receipt == null) continue;
                using FileStream input = File.OpenRead(path);
                string digest = Convert.ToHexString(SHA256.HashData(input));
                if (receipt != null && receipt.Digest != digest) continue;
                input.Position = 0;
                yield return (path, input, digest, receipt?.Kind);
            }
        }

        internal static int CopyVerified(string source, string target, bool main, string data)
        {
            Validate(source, target, true);
            var copied = new Dictionary<string, (long Length, long Modified, string Digest, string? Kind)>(StringComparer.OrdinalIgnoreCase);
            PrepareTarget(target);
            foreach (var (path, input, digest, kind) in OpenFiles(source, main, data))
            {
                string destination = Path.Combine(target, Path.GetRelativePath(source, path));
                RejectLinks(destination);
                Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
                using FileStream output = new(destination, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None);
                input.CopyTo(output);
                output.Flush(true);
                copied.Add(path, (input.Length, File.GetLastWriteTimeUtc(input.SafeFileHandle).Ticks, digest, kind));
            }
            // 切换前复查来源、类别和副本。副本按新路径与自身时间登记，失败时保留原设置。
            int count = copied.Count;
            foreach (var (path, input, digest, kind) in OpenFiles(source, main, data))
            {
                string destination = Path.Combine(target, Path.GetRelativePath(source, path));
                RejectLinks(destination);
                if (!copied.Remove(path, out var stamp) || stamp.Length != input.Length ||
                    stamp.Modified != File.GetLastWriteTimeUtc(input.SafeFileHandle).Ticks ||
                    stamp.Digest != digest || stamp.Kind != kind)
                    throw new IOException("复制期间原目录已变化，未切换目录。");
                using FileStream output = File.OpenRead(destination);
                if (stamp.Length != output.Length || digest != Convert.ToHexString(SHA256.HashData(output)))
                    throw new IOException("新旧文件核对失败，未切换目录。");
                if (kind != null) ManagedImageCache.WriteReceipt(data, new FileInfo(destination), kind, digest);
            }
            if (copied.Count != 0) throw new IOException("复制期间原文件消失，未切换目录。");
            return count;
        }
    }

    private static bool IsFileInUse(Exception error) =>
        error is IOException && (error.HResult == unchecked((int)0x80070020) || error.HResult == unchecked((int)0x80070021));

    private static string DirectoryChangeMessage(Exception error) => error switch
    {
        _ when IsFileInUse(error) => "文件被占用，请关闭占用它的程序后重试。复制时请选择空目录。",
        UnauthorizedAccessException => "无法访问文件或目录，请检查读写权限或换一个位置。",
        _ => error.Message
    };

    private void MigrateAppDirectory(string requestId, JsonElement root)
    {
        try
        {
            ApplyDirectoryChange(requestId, root);
        }
        catch (Exception error)
        {
            SendNativeError(requestId, DirectoryChangeMessage(error));
        }
    }

    private void ApplyDirectoryChange(string requestId, JsonElement root)
    {
        string kind = ReadJsonString(root, "kind");
        if (kind is not ("mainDataDirectory" or "tempDirectory") ||
            !root.TryGetProperty("copyData", out JsonElement choice) || choice.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            throw new InvalidOperationException("请先确认更换目录的方式。");
        bool main = kind == "mainDataDirectory";
        bool copy = choice.GetBoolean();
        string current = main ? mainDataDirectory : tempDirectory;
        string target = ResolveAppDirectory(ReadJsonString(root, "targetPath"), kind);
        if (!string.Equals(ReadJsonString(root, "sourcePath"), current, StringComparison.OrdinalIgnoreCase))
            throw new IOException("目录状态已变化，请重新打开设置。");
        if (_imageCleanupPending) throw new IOException("正在清理图片缓存，请稍后重试。");
        DirectoryTransfer.Validate(current, target, copy);
        HostSettings settings = LoadHostSettings();
        int copied = 0;
        if (main)
        {
            // WebView2 正在使用主目录。只登记计划，下次首次启动、打开资料库之前再执行。
            settings.mainDataDirectory = current;
            settings.pendingMainSource = current;
            settings.pendingMainTarget = target;
            settings.pendingMainCopy = copy;
            SaveHostSettings(settings);
        }
        else
        {
            if (copy) copied = DirectoryTransfer.CopyVerified(current, target, false, mainDataDirectory);
            else DirectoryTransfer.PrepareTarget(target);
            settings.tempDirectory = target;
            SaveHostSettings(settings);
            tempDirectory = target;
        }
        SendNativeSuccess(requestId, new { ok = true, kind, path = target, sourcePath = current,
            copiedFiles = copied, restartRequired = main });
    }

    internal static void ApplyPendingMainDirectory()
    {
        try
        {
            HostSettings settings = LoadHostSettings();
            string? target = settings.pendingMainTarget;
            if (string.IsNullOrWhiteSpace(target)) return;
            string source = GetConfiguredMainDataDirectory();
            string? expected = settings.pendingMainSource;
            bool copy = settings.pendingMainCopy;
            // 先消费这一次授权。重启中断或复制失败后不自动重试旧计划。
            settings.pendingMainSource = settings.pendingMainTarget = null;
            settings.pendingMainCopy = false;
            SaveHostSettings(settings);
            if (!string.Equals(source, expected, StringComparison.OrdinalIgnoreCase) || !Path.IsPathFullyQualified(target))
                throw new IOException("原目录或目标已变化，请重新选择。");
            DirectoryTransfer.Validate(source, target, copy);
            if (copy) DirectoryTransfer.CopyVerified(source, target, true, source);
            else DirectoryTransfer.PrepareTarget(target);
            settings.mainDataDirectory = target;
            SaveHostSettings(settings);
        }
        catch (Exception error)
        {
            MessageBox.Show("主数据目录未切换，保留原文件。新目录中可能有部分副本。\n" + DirectoryChangeMessage(error),
                "更换主数据目录", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}
