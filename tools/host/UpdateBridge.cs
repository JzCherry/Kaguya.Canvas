#nullable enable annotations
namespace KaguyaCanvasHost;

internal sealed partial class CanvasForm
{
    private DesktopUpdates? desktopUpdates;
    private UpdateFeed? readOnlyFeed;
    private bool checkingReleaseInfo;
    private bool updateClose, switchRequested, desktopLoaded, confirmingStartup;
    private Maintenance? maintenance;

    private bool CanSwitchVersion() =>
        HasExclusiveProfile() && !programCleanup && !nativeDialogOpen && !googleOAuthInProgress && !googleDriveDisconnecting &&
        !_imageCleanupPending && _pendingMcpRequests.IsEmpty && binaryWriteSessions.Count == 0 &&
        string.IsNullOrWhiteSpace(LoadHostSettings().pendingMainTarget);

    private async Task OnDesktopLoaded(bool success)
    {
        if (desktopLoaded || IsDisposed) return;
        desktopLoaded = true;
        if (!DesktopLaunch.Enabled)
        {
            if (success && webView.CoreWebView2?.Source == appRootUriPrefix + "index.html")
            {
                readOnlyFeed = new UpdateFeed("");
                SendNativeEvent("desktopUpdate", ReadOnlyUpdateView());
            }
            RegisterDesktopEntry();
            LoadInitialCanvasFile();
            await ProgramCache.ConfirmAsync(tempDirectory);
            return;
        }
        try
        {
            var core = webView.CoreWebView2;
            if (!success || core.Source != appRootUriPrefix + "index.html" ||
                await core.ExecuteScriptAsync("Boolean(window.canvasAppReady && window.canvasTabs && window.nativeBridge?.isAvailable() && window.beginNativeCloseConfirm && window.canvasUpdateReady)").WaitAsync(TimeSpan.FromSeconds(15)) != "true")
                throw new InvalidDataException();
            if (IsDisposed || Disposing) return;
            if (DesktopLaunch.Primary)
            {
                var store = new VersionStore(DesktopLaunch.Root);
                if (DesktopLaunch.Trial && !HasExclusiveProfile()) throw new IOException();
                bool current;
                confirmingStartup = true;
                try { current = await Task.Run(() => DesktopLaunch.Confirm(store)); }
                finally { confirmingStartup = false; }
                if (IsDisposed || Disposing) return;
                if (!current)
                {
                    if (DesktopLaunch.AwaitingStartup) throw new IOException();
                    SendNativeEvent("desktopUpdate", UnavailableUpdateView("你打开的是旧文件，请从最新版本的画布检查更新。"));
                }
                else
                {
                    webView.Enabled = true;
                    DesktopLaunch.Ready();
                    maintenance = new Maintenance(store,new CurrentUserRegistration(),
                        Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
                    try { maintenance.Associate(DesktopLaunch.Executable); }
                    catch { SendNativeEvent("desktopUpdate", new { error = "未能更新工程打开方式，仍可直接打开画布。" }); }
                    try { maintenance.Shortcut(DesktopLaunch.Executable,BuildConfig.WindowTitle,false); }
                    catch { SendNativeEvent("desktopUpdate", new { error = "未能更新桌面快捷方式，仍可直接打开画布。" }); }
                    try
                    {
                        desktopUpdates = new DesktopUpdates(store,new UpdateFeed(BuildConfig.UpdateKey),
                            () => tempDirectory, state => SendNativeEvent("desktopUpdate",state));
                        SendNativeEvent("desktopUpdate",desktopUpdates.View());
                    }
                    catch { SendNativeEvent("desktopUpdate", UnavailableUpdateView("无法读取更新记录，请检查目录权限后重新打开画布。")); }
                    _ = ProgramCache.ConfirmAsync(tempDirectory);
                }
            }
            webView.Enabled = true;
            LoadInitialCanvasFile();
        }
        catch
        {
            if (DesktopLaunch.AwaitingStartup) { closeConfirmed = true; BeginInvoke(new Action(Close)); return; }
            if (success && webView.CoreWebView2?.Source == appRootUriPrefix + "index.html")
            {
                webView.Enabled = true;
                LoadInitialCanvasFile();
                SendNativeEvent("desktopUpdate",UnavailableUpdateView("未能确认当前版本，请检查本地程序目录或重新打开画布。"));
                return;
            }
            MessageBox.Show("画布未能完成初始化，请重新打开或下载完整版。",Text);
            closeConfirmed = true;
            BeginInvoke(new Action(Close));
        }
    }

    private static object UnavailableUpdateView(string message) => new {
        version = DesktopLaunch.Version, edition = BuildConfig.Edition, phase = "unavailable",
        message, history = Array.Empty<object>()
    };

    private static object ReadOnlyUpdateView(string phase = "idle", string latestVersion = "", string releaseNotes = "", string message = "") => new
    {
        version = DesktopLaunch.Version, edition = BuildConfig.Edition, readOnly = true, development = DesktopLaunch.IsDevelopment,
        phase, latestVersion, releaseNotes, message, history = DesktopUpdates.History
    };

    private async void HandleDesktopUpdate(string requestId, string action, System.Text.Json.JsonElement request)
    {
        if (readOnlyFeed != null)
        {
            if (action != "check" || checkingReleaseInfo || closeAttempt != "" || closeConfirmed)
            {
                SendNativeError(requestId, "此版本仅支持手动查看正式版本。");
                return;
            }
            checkingReleaseInfo = true;
            try
            {
                SendNativeEvent("desktopUpdate", ReadOnlyUpdateView("checking"));
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
                var info = await readOnlyFeed.ReadReleaseInfoAsync(timeout.Token);
                if (!IsDisposed && !Disposing)
                    SendNativeSuccess(requestId, ReadOnlyUpdateView("current", info.Version, info.Notes));
            }
            catch
            {
                if (!IsDisposed && !Disposing)
                    SendNativeSuccess(requestId, ReadOnlyUpdateView(message: "暂时无法获取 GitHub 正式版信息，请稍后重试。"));
            }
            finally { checkingReleaseInfo = false; }
            return;
        }
        if (closeAttempt != "" || closeConfirmed || switchRequested || desktopUpdates == null)
        {
            SendNativeError(requestId, "暂时无法操作更新。");
            return;
        }
        try
        {
            if (action == "shortcut" && maintenance != null)
            {
                maintenance.Shortcut(DesktopLaunch.Executable,BuildConfig.WindowTitle,true);
                SendNativeSuccess(requestId, desktopUpdates.View("桌面快捷方式已就绪。"));
                return;
            }
            if (action == "folder") desktopUpdates.ShowFolder();
            else if (action == "open" && desktopUpdates.Ready)
            {
                if (!CanSwitchVersion()) desktopUpdates.Defer();
                else if (await desktopUpdates.CheckReadyAsync())
                {
                    if (IsDisposed || Disposing || closeConfirmed || closeAttempt != "") return;
                    if (!CanSwitchVersion()) desktopUpdates.Defer();
                    else
                    {
                        switchRequested = true;
                        BeginInvoke(new Action(Close));
                    }
                }
            }
            else if (action == "switchVersion")
            {
                string ver = request.TryGetProperty("version", out var vProp) ? vProp.GetString() ?? "" : "";
                if (!CanSwitchVersion()) desktopUpdates.Defer();
                else if (await desktopUpdates.PrepareCachedVersionSwitchAsync(ver))
                {
                    if (IsDisposed || Disposing || closeConfirmed || closeAttempt != "") return;
                    if (!CanSwitchVersion()) desktopUpdates.Defer();
                    else
                    {
                        switchRequested = true;
                        BeginInvoke(new Action(Close));
                    }
                }
            }
            else if (action == "fetchVersion")
            {
                string ver = request.TryGetProperty("version", out var vProp) ? vProp.GetString() ?? "" : "";
                desktopUpdates.Command(action, [], ver);
            }
            else
            {
                string[] seen = action == "read" && request.TryGetProperty("seen", out var ids)
                    ? ids.EnumerateArray().Take(256).Select(id => id.GetString() ?? "").Where(id => id.Length <= 64).ToArray()
                    : [];
                desktopUpdates.Command(action, seen);
            }
            if (!IsDisposed && !Disposing) SendNativeSuccess(requestId, desktopUpdates.View());
        }
        catch
        {
            if (!IsDisposed && !Disposing)
                SendNativeError(requestId, action == "shortcut" ? "无法创建快捷方式，已保留桌面同名文件。"
                    : "未能完成操作，请检查下载文件、磁盘空间和目录权限。");
        }
    }

    internal UpdateHandoff.SwapRequest? FinishDesktopUpdate()
    {
        try
        {
            ProgramCache.Release();
            return desktopUpdates?.Finish(switchRequested && closeConfirmed && updateClose && closeAttempt != "", CanSwitchVersion);
        }
        finally { _instanceLockStream?.Dispose(); }
    }
}
