using System.Reflection;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace KaguyaCanvasHost;

internal static class ProgramCache
{
    private static readonly string Root = DesktopLaunch.Enabled ? DesktopLaunch.Root :
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            BuildConfig.AppDataSubdirectoryName, "versions", "Local-" + BuildConfig.Edition);
    private static readonly ResourceCache Cache = new(new VersionStore(Root));
    private static bool confirmed;
    internal static void Release() => Cache.Release();

    internal static string Extract(string path, string prefix, string version, Assembly assembly)
    {
        string[] resources = assembly.GetManifestResourceNames()
            .Where(name => name.StartsWith("app/", StringComparison.OrdinalIgnoreCase)).ToArray();
        return Cache.Extract(path, prefix, version, resources, name =>
            assembly.GetManifestResourceStream(name) ?? throw new InvalidDataException());
    }

    internal static async Task ConfirmAsync(string temp)
    {
        try
        {
            await Task.Run(Cache.Confirm);
            confirmed = true;
            await Task.Run(() => Sweep(temp,true));
        }
        catch { /* Unavailable cache storage cannot invalidate a healthy launch. */ }
    }

    internal static ResourceCache.Result Sweep(string temp, bool apply, bool includeHistory = false, string protectedVersion = "")
    {
        var result = new ResourceCache.Result();
        if (!confirmed) return result;
        try
        {
            result = Cache.Sweep(Path.Combine(temp,"AppFiles"),apply);
            var store = new VersionStore(Root);
            store.InterruptedWrites(apply,result);
            if (DesktopLaunch.Primary)
            {
                using (store.Lock("start",0))
                {
                    store.Read();
                    if (store.Trial == "") store.Reclaim(apply,result);
                }
            }
            SweepHistoryAndPlans(temp, store, apply, includeHistory, protectedVersion, result);
        }
        catch { result.Held++; }
        return result;
    }

    private static void SweepHistoryAndPlans(string temp, VersionStore store, bool apply, bool includeHistory, string protectedVersion, ResourceCache.Result result)
    {
        try
        {
            if (apply && Directory.Exists(Root))
            {
                var cutoff = DateTime.UtcNow.AddHours(-1);
                foreach (string plan in Directory.EnumerateFiles(Root, "swap-plan-*.json"))
                {
                    try
                    {
                        if (File.GetLastWriteTimeUtc(plan) < cutoff) File.Delete(plan);
                    }
                    catch { }
                }
            }
        }
        catch { }

        try
        {
            string historyDir = UpdateHandoff.HistoryDirectory(temp);
            if (!Directory.Exists(historyDir)) return;
            ManagedFiles.Plain(historyDir);
            string keepCurrent = store.Current != "" ? VersionStore.Number(store.Current) : DesktopLaunch.Version;
            string keepPrevious = store.Previous != "" ? VersionStore.Number(store.Previous) : "";
            string keepPending = store.Pending != "" ? VersionStore.Number(store.Pending) : "";
            var rx = new System.Text.RegularExpressions.Regex(
                @"\AKaguya\.Canvas-v([0-9]+(?:\.[0-9]+){1,2})-win-x64-" + BuildConfig.Edition + @"\.exe\z",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            foreach (string file in Directory.EnumerateFiles(historyDir, "*.exe"))
            {
                var m = rx.Match(Path.GetFileName(file));
                if (!m.Success) continue;
                string ver = m.Groups[1].Value;
                if (VersionStore.Compare(ver, keepCurrent) == 0 ||
                    VersionStore.Compare(ver, protectedVersion) == 0 ||
                    (!string.IsNullOrEmpty(keepPrevious) && VersionStore.Compare(ver, keepPrevious) == 0) ||
                    (!string.IsNullOrEmpty(keepPending) && VersionStore.Compare(ver, keepPending) == 0))
                    continue;
                try
                {
                    var info = new FileInfo(file);
                    if ((info.Attributes & FileAttributes.ReparsePoint) != 0) continue;
                    result.Available += info.Length;
                    if (apply && includeHistory)
                    {
                        File.Delete(file);
                        result.Removed += info.Length;
                    }
                }
                catch { result.Held++; }
            }
        }
        catch { }
    }
}

internal sealed partial class CanvasForm
{
    private bool programCleanup;
    private bool factorySettingsRestored;

    // 从自选目录返回默认目录时，不能让上次迁出前的账号和设置重新生效。
    // 只使用应用自己的 WebView2 资料库接口，不递归删除目录或下载文件。
    private async Task ClearPreviousDefaultProfileAsync()
    {
        string data = GetDefaultMainDataDirectory();
        if (SameDirectory(mainDataDirectory, data) || !Directory.Exists(data)) return;
        string profile = Path.Combine(data, "WebView2Data");
        DirectoryTransfer.RejectLinks(profile);
        if (Directory.Exists(profile))
        {
            using FileStream gate = new(Path.Combine(profile, ".kaguya_process_lock"), FileMode.OpenOrCreate,
                FileAccess.ReadWrite, FileShare.None, 4096, FileOptions.DeleteOnClose);
            using WebView2 previous = new();
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: profile);
            await previous.EnsureCoreWebView2Async(environment);
            await previous.CoreWebView2.Profile.ClearBrowsingDataAsync(
                CoreWebView2BrowsingDataKinds.AllSite | CoreWebView2BrowsingDataKinds.DiskCache);
        }
        if (!ClearLocalGoogleFile(Path.Combine(data, BuildConfig.GoogleTokenFileName), null))
            throw new IOException("无法确认默认目录的登录记录。");
    }

    private static bool SameDirectory(string path, string expected) => Path.IsPathFullyQualified(path) &&
        string.Equals(Path.TrimEndingDirectorySeparator(Path.GetFullPath(path)),
            Path.TrimEndingDirectorySeparator(Path.GetFullPath(expected)), StringComparison.OrdinalIgnoreCase);

    private async Task ResetLocalDataAsync(string requestId, JsonElement root)
    {
        string temp = tempDirectory;
        string data = mainDataDirectory;
        if (!SameDirectory(ReadJsonString(root, "main"), data) ||
            !root.TryGetProperty("protectPaths", out var paths) || paths.ValueKind != JsonValueKind.Array ||
            !root.TryGetProperty("cleanImages", out var clean) || clean.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            throw new IOException("请重新核对当前目录。");
        if (programCleanup || _imageCleanupPending || googleDriveDisconnecting || googleOAuthInProgress ||
            closeAttempt != "" || closeConfirmed) throw new IOException("操作尚未结束，请稍后重试。");
        programCleanup = _imageCleanupPending = googleDriveDisconnecting = true;
        try
        {
            bool googleCleared = false, settingsReset = false;
            int failedCount = 0;
            long freedBytes = 0;
            try { googleCleared = ForgetLocalGoogleLogin(); }
            catch { /* 单项失败不能让其余清理失效。 */ }
            bool current = SameDirectory(ReadJsonString(root, "path"), temp) && SameDirectory(GetConfiguredTempDirectory(), temp) &&
                SameDirectory(GetConfiguredMainDataDirectory(), data);
            if (clean.GetBoolean() && current && HasExclusiveProfile())
            {
                try
                {
                    HashSet<string> keep = new(StringComparer.OrdinalIgnoreCase);
                    foreach (var item in paths.EnumerateArray())
                    {
                        string value = item.GetString() ?? "";
                        if (value.Length > 0) keep.Add(Path.IsPathFullyQualified(value) ? Path.GetFullPath(value) : value);
                    }
                    foreach (string? file in System.Windows.Forms.Clipboard.GetFileDropList())
                        if (!string.IsNullOrEmpty(file)) keep.Add(Path.GetFullPath(file));
                    lock (photoshopImportLock)
                        if (photoshopImports.Count > 0) keep.Add(Path.GetFullPath(Path.Combine(temp, "PhotoshopImport")));
                    var cutoff = DateTime.UtcNow;
                    if (ReadJsonBool(root, "busy", true)) cutoff = cutoff.AddMinutes(-1);
                    var result = await Task.Run(() => ManagedImageCache.Clean(data, temp, "factory", cutoff, keep, HasExclusiveProfile));
                    failedCount += result.Failed;
                    freedBytes += result.Bytes;
                }
                catch { failedCount++; }
            }
            else failedCount++;
            bool imageCleanupComplete = failedCount == 0;
            try
            {
                string keepVersion = desktopUpdates?.ProtectedVersion ?? "";
                var result = await Task.Run(() => ProgramCache.Sweep(temp, true, true, keepVersion));
                freedBytes += result.Removed;
                failedCount += result.Held;
            }
            catch { failedCount++; }
            try { await webView.CoreWebView2.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.DiskCache); }
            catch { failedCount++; }

            bool updateReset = true;
            try { desktopUpdates?.ResetPreferences(); }
            catch { updateReset = false; }
            // 仅在切换目录会丢失重试入口时暂留原路径。运行缓存占用不阻拦恢复。
            bool defaultMain = SameDirectory(data, GetDefaultMainDataDirectory());
            bool defaultTemp = SameDirectory(temp, GetDefaultTempDirectory());
            if (current && HasExclusiveProfile() && (googleCleared || defaultMain) &&
                (imageCleanupComplete || (defaultMain && defaultTemp)))
            {
                try
                {
                    await ClearPreviousDefaultProfileAsync();
                    RestoreDefaultDirectories();
                    tempDirectory = GetDefaultTempDirectory();
                    settingsReset = factorySettingsRestored = true;
                }
                catch { /* 单独报告目录恢复失败。 */ }
            }
            SendNativeSuccess(requestId, new { googleCleared, settingsReset, failedCount, freedBytes, tempDirectory,
                updateReset, restartRequired = !defaultMain || !defaultTemp });
        }
        finally { programCleanup = _imageCleanupPending = googleDriveDisconnecting = false; }
    }

    private async Task CleanProgramCacheAsync(string requestId)
    {
        if (programCleanup || closeAttempt != "" || closeConfirmed)
            throw new IOException("其他操作正在进行。");
        programCleanup = true;
        try
        {
            string temp = tempDirectory;
            string keepVersion = desktopUpdates?.ProtectedVersion ?? "";
            var result = await Task.Run(() => ProgramCache.Sweep(temp, true, true, keepVersion));
            SendNativeSuccess(requestId,new { removed = result.Removed, held = result.Held + result.Protected });
        }
        finally { programCleanup = false; }
    }
}
