#nullable enable annotations
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Security.Cryptography;

namespace KaguyaCanvasHost;

internal sealed class DesktopUpdates
{
    private sealed class CachedOffer
    {
        public string Id { get; set; } = "";
        public string Version { get; set; } = "";
        public long Size { get; set; }
        public long Issued { get; set; }
        public string NotesJson { get; set; } = "";
        public bool IsHistory { get; set; }
    }

    private sealed class Preferences
    {
        public bool Auto { get; set; } = true;
        public long Next { get; set; }
        public bool Retry { get; set; }
        public string Announced { get; set; } = "";
        public string Highest { get; set; } = "";
        public string Part { get; set; } = "";
        public string PartFile { get; set; } = "";
        public bool Alternate { get; set; }
        public string Read { get; set; } = "";
        public string[] Seen { get; set; } = [];
        public string Message { get; set; } = "";
        public CachedOffer? Offer { get; set; }
    }

    private readonly VersionStore store;
    private readonly UpdateFeed feed;
    private readonly Func<string> getTempDir;
    private readonly Action<object> publish;
    internal static JsonElement History { get; } = JsonSerializer.Deserialize<JsonElement>(Convert.FromBase64String(BuildConfig.History));
    private readonly Preferences prefs;
    private readonly string settings;
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 5000 };
    private CancellationTokenSource? operation;
    private Task? transfer;
    private UpdateFeed.Release? offer;
    private CachedOffer? savedOffer;
    private string phase = "idle", message = "", popupFrom = "";
    private string readyExePath = "", readyId = "", readyVersion = "";
    private bool isHistoryTarget;
    private long bytes, speed;
    private bool cancel, stopped, manual;
    private UpdateHandoff.SwapRequest? approvedSwap;

    private string HistoryDir => UpdateHandoff.HistoryDirectory(getTempDir());

    private string CurrentPartFileName()
    {
        if (!string.IsNullOrEmpty(prefs.PartFile) && Regex.IsMatch(prefs.PartFile, @"\Adownload(?:-[a-f0-9]{8}|\.retry)?\.part\z"))
            return prefs.PartFile;
        return prefs.Alternate ? "download.retry.part" : "download.part";
    }

    private string Partial => Path.Combine(store.Root, CurrentPartFileName());
    private string Receipt => Path.ChangeExtension(Partial, ".sha256");

    private bool SelectFreeSlot()
    {
        if (!File.Exists(Partial) && !File.Exists(Receipt)) return true;
        foreach (string name in new[] { "download.part", "download.retry.part" })
        {
            string p = Path.Combine(store.Root, name);
            string r = Path.ChangeExtension(p, ".sha256");
            if (!File.Exists(p) && !File.Exists(r))
            {
                prefs.PartFile = name;
                prefs.Alternate = name == "download.retry.part";
                return true;
            }
        }
        for (int i = 0; i < 8; i++)
        {
            string dynamicName = "download-" + Guid.NewGuid().ToString("N")[..8] + ".part";
            string p = Path.Combine(store.Root, dynamicName);
            string r = Path.ChangeExtension(p, ".sha256");
            if (!File.Exists(p) && !File.Exists(r))
            {
                prefs.PartFile = dynamicName;
                prefs.Alternate = false;
                return true;
            }
        }
        return false;
    }

    private static long Now => DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    internal string ProtectedVersion => phase == "downloading" ? offer?.version ?? "" : readyVersion;
    internal bool Ready => phase == "ready" && !string.IsNullOrEmpty(readyExePath) && !string.IsNullOrEmpty(readyId) && File.Exists(readyExePath);
    private void Save() => VersionStore.AtomicWrite(settings, JsonSerializer.SerializeToUtf8Bytes(prefs));

    private static bool ValidCachedOffer(CachedOffer? c) =>
        c != null && !string.IsNullOrEmpty(c.Id) && VersionStore.ValidId(c.Id) &&
        VersionStore.ValidVersion(c.Version) && c.Size is > 0 and <= 536870912 &&
        (string.IsNullOrEmpty(c.NotesJson) || c.NotesJson.Length <= 262144);

    private Preferences LoadPreferences(out bool recovered)
    {
        recovered = false;
        if (!File.Exists(settings)) return new();
        ManagedFiles.Plain(settings);
        using (var input = File.OpenRead(settings))
        {
            ManagedFiles.SingleFile(input);
            if (input.Length > 1048576) throw new IOException();
            try
            {
                var p = JsonSerializer.Deserialize<Preferences>(input, new JsonSerializerOptions { AllowDuplicateProperties = false });
                if (p != null && p.Seen != null && p.Seen.Length <= 256 && p.Seen.All(s => s is { Length: <= 64 }) &&
                    p.Message != null && p.Announced != null && p.Read != null &&
                    (p.Read == "" || VersionStore.ValidVersion(p.Read)) &&
                    (p.Part == "" || VersionStore.ValidId(p.Part)) &&
                    (p.Highest == "" || VersionStore.ValidId(p.Highest)))
                {
                    if (p.PartFile == null) p.PartFile = "";
                    if (p.Offer != null && !ValidCachedOffer(p.Offer)) p.Offer = null;
                    return p;
                }
            }
            catch (JsonException) { }
        }
        ManagedFiles.PreserveDamaged(settings);
        recovered = true;
        return new() { Auto = false, Message = "更新设置损坏，已保留原文件。请手动检查更新，按需重新开启自动检查。" };
    }

    private static CachedOffer ToCachedOffer(UpdateFeed.Release release, bool isHistory) => new()
    {
        Id = release.Id,
        Version = release.version,
        Size = release.Package.size,
        Issued = release.issued,
        NotesJson = release.notes.GetRawText(),
        IsHistory = isHistory
    };

    private static JsonElement? ParseNotes(string? notesJson)
    {
        if (string.IsNullOrWhiteSpace(notesJson)) return null;
        try { return JsonSerializer.Deserialize<JsonElement>(notesJson); }
        catch { return null; }
    }

    private static readonly Regex ExeNameRegex = new(
        @"\AKaguya\.Canvas-v([0-9]+(?:\.[0-9]+){1,2})-win-x64-(Lite|Full)\.exe\z",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private Dictionary<string, string> ListCachedVersionMap()
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        // Priority: HistoryDir first, then legacy Portable-{Edition} directory.
        foreach (string dir in new[] { HistoryDir, store.Root })
        {
            try
            {
                if (!Directory.Exists(dir)) continue;
                ManagedFiles.Plain(dir);
                foreach (string file in Directory.EnumerateFiles(dir, "Kaguya.Canvas-v*-win-x64-" + BuildConfig.Edition + ".exe"))
                {
                    var match = ExeNameRegex.Match(Path.GetFileName(file));
                    if (!match.Success) continue;
                    string ver = match.Groups[1].Value;
                    string ed = match.Groups[2].Value;
                    if (!string.Equals(ed, BuildConfig.Edition, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!VersionStore.ValidVersion(ver) || map.ContainsKey(ver)) continue;
                    var info = new FileInfo(file);
                    if ((info.Attributes & FileAttributes.ReparsePoint) != 0 || info.Length < 1048576 || info.Length > 536870912) continue;
                    map[ver] = file;
                }
            }
            catch { }
        }
        return map;
    }

    private string[] ListCachedVersions() =>
        ListCachedVersionMap().Keys
            .OrderByDescending(VersionStore.ParseVersion)
            .ToArray();

    private string LocateTargetExe(string id)
    {
        if (!VersionStore.ValidId(id)) return "";
        string version = VersionStore.Number(id);
        string historyCandidate = UpdateHandoff.HistoryExePath(getTempDir(), version);
        if (File.Exists(historyCandidate)) return historyCandidate;
        try
        {
            string legacyCandidate = store.Exe(id);
            if (File.Exists(legacyCandidate)) return legacyCandidate;
        }
        catch { }
        return "";
    }

    private void CancelSelection()
    {
        if (isHistoryTarget || (offer != null && !VersionStore.Newer(offer.Id, store.Current))) offer = null;
        ClearPart();
        ClearReady();
        prefs.Offer = savedOffer = null;
        phase = offer == null ? "idle" : "available";
    }

    private void ClearReady()
    {
        readyExePath = readyId = readyVersion = "";
        isHistoryTarget = false;
        approvedSwap = null;
    }

    internal DesktopUpdates(VersionStore store, UpdateFeed feed, Func<string> getTempDir, Action<object> publish)
    {
        this.store = store;
        this.feed = feed;
        this.getTempDir = getTempDir;
        this.publish = publish;
        settings = Path.Combine(store.Root, "updates.json");
        prefs = LoadPreferences(out bool recovered);
        savedOffer = prefs.Offer;

        if (!recovered && prefs.Part == "" && File.Exists(Receipt)) ClearPart();
        if (store.Notice != "")
        {
            prefs.Message = store.Notice == store.Failed
                ? "新版启动失败，已恢复原版本。点「检查更新」可重新下载。"
                : "上次切换未完成，已自动恢复原版本。";
            ClearPart();
        }
        if (prefs.Part != "")
        {
            bool partExists = File.Exists(Partial);
            long partLen = partExists ? new FileInfo(Partial).Length : 0;
            bool allowHistoricalPart = savedOffer is { IsHistory: true } && savedOffer.Id == prefs.Part;
            if (!partExists || partLen == 0 || (!allowHistoricalPart && !VersionStore.Newer(prefs.Part, store.Current)))
                ClearPart();
        }

        // Restore ready state from either store.Pending (upgrade) or savedOffer (history download).
        if (store.Pending != "")
        {
            string exe = LocateTargetExe(store.Pending);
            if (string.IsNullOrEmpty(exe)) DiscardDownload();
            else
            {
                if (prefs.Part == store.Pending) ClearPart();
                readyId = store.Pending;
                readyVersion = VersionStore.Number(store.Pending);
                readyExePath = exe;
                isHistoryTarget = false;
                phase = "ready";
                bytes = savedOffer?.Id == readyId ? savedOffer.Size : new FileInfo(exe).Length;
            }
        }
        else if (savedOffer is { IsHistory: true } && prefs.Part == "")
        {
            string exe = LocateTargetExe(savedOffer.Id);
            if (!string.IsNullOrEmpty(exe) && VersionStore.Compare(savedOffer.Version, DesktopLaunch.Version) != 0)
            {
                readyId = savedOffer.Id;
                readyVersion = savedOffer.Version;
                readyExePath = exe;
                isHistoryTarget = true;
                phase = "ready";
                bytes = savedOffer.Size;
            }
            else
            {
                prefs.Offer = null;
                savedOffer = null;
            }
        }
        else if (prefs.Part != "")
        {
            phase = "paused";
            bytes = File.Exists(Partial) ? new FileInfo(Partial).Length : 0;
            if (savedOffer?.Id == prefs.Part) isHistoryTarget = savedOffer.IsHistory;
        }

        if (store.Notice == "" && store.Previous != "" && VersionStore.Newer(store.Current, prefs.Read))
            popupFrom = VersionStore.Number(store.Previous);
        message = prefs.Message;
        prefs.Message = "";
        Save();
        if (store.Notice != "") { store.Notice = ""; store.Save(); }
        timer.Tick += (_, _) =>
        {
            timer.Interval = 60000;
            if (prefs.Auto && Now >= prefs.Next && operation == null) _ = CheckAsync(false);
        };
        timer.Start();
    }

    internal object View(string hint = "")
    {
        CachedOffer? activeSaved = offer == null ? savedOffer : null;
        string targetVer = offer?.version
            ?? (!string.IsNullOrEmpty(readyVersion) ? readyVersion
            : prefs.Part != "" ? VersionStore.Number(prefs.Part)
            : "");
        bool matchSaved = activeSaved != null && !string.IsNullOrEmpty(targetVer) && activeSaved.Version == targetVer;
        long? displaySize = offer?.Package.size ?? (matchSaved ? activeSaved!.Size : null);
        long? displayIssued = offer?.issued ?? (matchSaved ? activeSaved!.Issued : null);
        JsonElement? displayNotes = offer?.notes ?? (matchSaved ? ParseNotes(activeSaved!.NotesJson) : null);

        return new
        {
            version = DesktopLaunch.Version,
            edition = BuildConfig.Edition,
            auto = prefs.Auto,
            phase,
            message,
            bytes,
            speed,
            hint,
            target = targetVer,
            size = displaySize,
            issued = displayIssued,
            notes = displayNotes,
            popupFrom,
            seen = prefs.Seen,
            ready = Ready,
            isHistoryTarget,
            cachedVersions = ListCachedVersions(),
            historyDir = HistoryDir,
            retry = phase == "available" && offer?.Id == store.Failed && !isHistoryTarget,
            history = History
        };
    }

    internal void Defer()
    {
        message = "请先完成当前操作、目录迁移或关闭其他画布窗口。完成后再点击切换。";
        publish(View(message));
    }

    internal void ResetPreferences()
    {
        // Keep downgrade protection, in-flight download, and rollback metadata intact.
        prefs.Auto = true;
        prefs.Next = 0;
        prefs.Retry = false;
        prefs.Announced = prefs.Read = "";
        prefs.Seen = [];
        Save();
        publish(View());
    }

    internal void Command(string action, string[] seen, string version = "")
    {
        if (stopped) return;
        if (action is "enable" or "disable")
        {
            prefs.Auto = action == "enable";
            Save();
            if (!prefs.Auto && !manual && phase == "checking") operation?.Cancel();
        }
        if (action == "read")
        {
            prefs.Read = DesktopLaunch.Version;
            prefs.Seen = seen.Concat(prefs.Seen).Distinct().Take(256).ToArray();
            popupFrom = "";
            Save();
        }
        if (operation != null)
        {
            if (action is "pause" or "cancel")
            {
                cancel = action == "cancel";
                operation.Cancel();
            }
            return;
        }
        switch (action)
        {
            case "check": _ = CheckAsync(true); break;
            case "download" when !Ready && offer != null: _ = DownloadAsync(offer, isHistoryTarget); break;
            case "resume" when !Ready && prefs.Part != "": _ = CheckAsync(true, true); break;
            case "fetchVersion" when !string.IsNullOrEmpty(version): _ = FetchVersionAsync(version); break;
            case "cancel":
                CancelSelection();
                DiscardDownload();
                message = "";
                Save();
                break;
        }
    }

    private void DiscardDownload()
    {
        ClearReady();
        if (store.Pending == "") return;
        using var gate = store.Lock("start", 80);
        store.Read();
        if (store.Trial != "") throw new IOException();
        store.Retired = store.Pending;
        store.Pending = "";
        store.Save();
        try { store.Reclaim(true, new ResourceCache.Result()); } catch (IOException) { }
    }

    private static bool TryDeleteWithRetry(string path)
    {
        for (int i = 0; i < 3; i++)
        {
            try
            {
                if (File.Exists(path)) File.Delete(path);
                return true;
            }
            catch { if (i < 2) Thread.Sleep(120); }
        }
        return !File.Exists(path);
    }

    private void ClearPart()
    {
        string partPath = Partial;
        string receiptPath = Receipt;
        prefs.Part = "";
        prefs.PartFile = "";
        prefs.Alternate = false;
        bytes = speed = 0;
        try
        {
            bool partExists = File.Exists(partPath);
            bool receiptExists = File.Exists(receiptPath);
            if (!partExists && !receiptExists) return;
            if (partExists && !receiptExists && new FileInfo(partPath).Length == 0)
            {
                TryDeleteWithRetry(partPath);
                return;
            }
            if (receiptExists && new FileInfo(receiptPath).Length == 64)
            {
                ManagedFiles.Plain(receiptPath);
                string hash = File.ReadAllText(receiptPath);
                if (Regex.IsMatch(hash, @"\A[A-F0-9]{64}\z"))
                {
                    for (int i = 0; i < 3; i++)
                    {
                        try
                        {
                            if (File.Exists(partPath)) ManagedFiles.RemoveChecked(partPath, hash, true);
                            ManagedFiles.RemoveRecord(receiptPath);
                            return;
                        }
                        catch (InvalidDataException) { break; }
                        catch { if (i < 2) Thread.Sleep(120); }
                    }
                }
            }
        }
        catch { message = "下载文件已更改或正在使用，已保留。"; }
    }

    private async Task CheckAsync(bool user, bool resume = false)
    {
        string old = phase;
        phase = "checking";
        manual = user;
        message = "";
        cancel = false;
        using var check = operation = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        bool download = false;
        bool resumeHistory = false;
        string hint = "";
        try
        {
            if (resume && savedOffer is { IsHistory: true } && savedOffer.Id == prefs.Part)
            {
                var hist = await feed.CheckVersionAsync(savedOffer.Version, check.Token);
                if (stopped || check.IsCancellationRequested) return;
                if (hist.Id != prefs.Part) throw new InvalidDataException();
                offer = hist;
                savedOffer = prefs.Offer = ToCachedOffer(hist, true);
                isHistoryTarget = true;
                download = true;
                resumeHistory = true;
            }
            else
            {
                var latest = await feed.CheckAsync(check.Token);
                if (stopped || check.IsCancellationRequested) return;
                if (VersionStore.Newer(prefs.Highest, latest.Id) ||
                    (VersionStore.Number(prefs.Highest) == latest.version && prefs.Highest != latest.Id))
                    throw new InvalidDataException();
                prefs.Highest = latest.Id;
                prefs.Next = Now + 86400;
                prefs.Retry = false;
                // A background check must not replace a historical version the user just chose.
                if (!user && old == "ready" && isHistoryTarget) return;
                if (prefs.Part != "" && prefs.Part != latest.Id && !(savedOffer is { IsHistory: true })) ClearPart();
                if (store.Pending != "" && store.Pending != latest.Id) DiscardDownload();
                if (!VersionStore.Newer(latest.Id, store.Current))
                {
                    offer = null;
                    if (!isHistoryTarget)
                    {
                        prefs.Offer = null;
                        savedOffer = null;
                        phase = "current";
                    }
                    else
                    {
                        phase = old == "checking" ? "current" : old;
                    }
                }
                else if (store.Failed != "" && latest.Id != store.Failed && !VersionStore.Newer(latest.Id, store.Failed))
                {
                    offer = null;
                    phase = "blocked";
                    message = "更新包与上次失败的版本不匹配，已保留当前版本。";
                }
                else
                {
                    ClearReady();
                    offer = latest;
                    savedOffer = prefs.Offer = ToCachedOffer(latest, false);
                    isHistoryTarget = false;
                    if (store.Pending == latest.Id)
                    {
                        string exe = LocateTargetExe(latest.Id);
                        if (!string.IsNullOrEmpty(exe))
                        {
                            readyId = latest.Id;
                            readyVersion = latest.version;
                            readyExePath = exe;
                            phase = "ready";
                            bytes = latest.Package.size;
                        }
                        else phase = "available";
                    }
                    else phase = prefs.Part == latest.Id ? "paused" : "available";
                    download = resume && prefs.Part == latest.Id;
                    if (!user && latest.Id != store.Failed && prefs.Announced != latest.version)
                        hint = "发现画布新版 v" + latest.version + "，可在设置中查看。";
                    prefs.Announced = latest.version;
                }
            }
        }
        catch (Exception ex)
        {
            phase = old;
            if (user) message = Explain(ex);
            if (!user && prefs.Auto)
            {
                prefs.Next = Now + (prefs.Retry ? 86400 : 3600);
                prefs.Retry = !prefs.Retry;
            }
        }
        finally
        {
            operation = null;
            if (!stopped)
            {
                if (phase == "checking") phase = old;
                if (cancel) CancelSelection();
                TrySave();
                publish(View(hint));
            }
        }
        if (download && !stopped && !cancel) _ = DownloadAsync(offer!, resumeHistory);
    }

    private async Task FetchVersionAsync(string version)
    {
        if (!VersionStore.ValidVersion(version))
        {
            message = "版本号格式无效。";
            publish(View());
            return;
        }
        if (VersionStore.Compare(version, DesktopLaunch.Version) == 0)
        {
            message = "当前已是 v" + version + "。";
            publish(View());
            return;
        }
        var cached = ListCachedVersionMap();
        if (cached.TryGetValue(version, out string? existingExe))
        {
            try
            {
                string hash = await Task.Run(() => UpdateHandoff.FileHash(existingExe));
                if (stopped || operation != null) return;
                SelectCached(version, existingExe, hash);
                TrySave();
                publish(View("本地已缓存 v" + version + "，可立即切换。"));
            }
            catch (Exception ex)
            {
                message = Explain(ex);
                publish(View());
            }
            return;
        }

        string old = phase;
        phase = "checking";
        manual = true;
        message = "";
        cancel = false;
        UpdateFeed.Release? targetRelease = null;
        using var check = operation = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        try
        {
            publish(View());
            targetRelease = await feed.CheckVersionAsync(version, check.Token);
            if (stopped || check.IsCancellationRequested) return;
            isHistoryTarget = VersionStore.Compare(targetRelease.version, DesktopLaunch.Version) < 0;
            offer = targetRelease;
            savedOffer = prefs.Offer = ToCachedOffer(targetRelease, isHistoryTarget);
        }
        catch (Exception ex)
        {
            phase = old;
            message = ex is HttpRequestException ? "未能从 GitHub 找到 v" + version + " 的签名更新包，请稍后重试或前往发布页手动下载。" : Explain(ex);
            targetRelease = null;
        }
        finally
        {
            operation = null;
            if (!stopped && cancel) CancelSelection();
            if (!stopped && (targetRelease == null || cancel))
            {
                TrySave();
                publish(View());
            }
        }
        if (targetRelease != null && !stopped && !cancel)
            _ = DownloadAsync(targetRelease, isHistoryTarget);
    }

    private void TrySave()
    {
        try { Save(); }
        catch { phase = Ready ? "ready" : prefs.Part == "" ? "idle" : "paused"; message = "更新记录写入失败，请检查磁盘空间和权限。"; }
    }

    private static string Explain(Exception ex) => ex switch
    {
        PlatformNotSupportedException => "该版本需要更高版本的桌面运行时，请手动下载完整版。",
        CryptographicException or InvalidDataException => "更新校验未通过，已保留当前版本。",
        IOException or UnauthorizedAccessException => "文件读写失败，请检查磁盘空间和目录权限后重试。",
        _ => "未能连接更新源，请稍后重试。"
    };

    private static void CopyToHistoryAtomic(string source, string destPath, string expectedHash)
    {
        string dir = Path.GetDirectoryName(destPath)!;
        ManagedFiles.EnsureDirectory(dir);
        if (File.Exists(destPath))
        {
            try
            {
                if (string.Equals(UpdateHandoff.FileHash(destPath), expectedHash, StringComparison.Ordinal))
                    return;
            }
            catch { }
        }
        string temp = destPath + ".staging-" + Guid.NewGuid().ToString("N");
        try
        {
            using (var input = File.OpenRead(source))
            using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536))
            {
                input.CopyTo(output);
                output.Flush(true);
            }
            if (!string.Equals(UpdateHandoff.FileHash(temp), expectedHash, StringComparison.Ordinal))
                throw new CryptographicException();
            if (File.Exists(destPath)) File.Replace(temp, destPath, null, true);
            else File.Move(temp, destPath);
        }
        finally
        {
            try { if (File.Exists(temp)) File.Delete(temp); } catch { }
        }
    }

    private async Task DownloadAsync(UpdateFeed.Release release, bool isHistory = false)
    {
        using var job = operation = new CancellationTokenSource();
        manual = true;
        cancel = false;
        isHistoryTarget = isHistory;
        offer = release;
        savedOffer = prefs.Offer = ToCachedOffer(release, isHistory);
        phase = "downloading";
        message = "";
        bool shouldClearOnZero = false;
        try
        {
            if (prefs.Part != release.Id)
            {
                ClearPart();
                if (!SelectFreeSlot()) throw new UpdateFeed.ChangedDownload();
            }
            prefs.Part = release.Id;
            Save();
            bytes = File.Exists(Partial) ? new FileInfo(Partial).Length : 0;
            var progress = new Progress<(long, long)>(p =>
            {
                if (stopped || job != operation) return;
                (bytes, speed) = p;
                publish(View());
            });
            publish(View());
            string partPath = Partial;
            transfer = Task.Run(() => feed.DownloadAsync(release, partPath, (n, rate) =>
                ((IProgress<(long, long)>)progress).Report((n, rate)), job.Token));
            await transfer;
            job.Token.ThrowIfCancellationRequested();

            string historyDest = UpdateHandoff.HistoryExePath(getTempDir(), release.version);
            string expectedHash = release.Package.sha256;
            await Task.Run(() => CopyToHistoryAtomic(partPath, historyDest, expectedHash), job.Token);

            job.Token.ThrowIfCancellationRequested();
            if (!isHistory && VersionStore.Newer(release.Id, store.Current))
            {
                using (store.Lock("start", 80))
                {
                    store.Read();
                    // Only a completed, verified download may retire the failed launch marker.
                    if (store.Failed == release.Id) store.Failed = "";
                    store.Pending = release.Id;
                    store.Save();
                }
            }
            ClearPart();
            readyId = release.Id;
            readyVersion = release.version;
            readyExePath = historyDest;
            phase = "ready";
            bytes = release.Package.size;
            prefs.Offer = savedOffer;
        }
        catch (Exception ex)
        {
            long currentBytes = File.Exists(Partial) ? new FileInfo(Partial).Length : 0;
            bytes = currentBytes;
            if (!job.IsCancellationRequested) message = Explain(ex);

            if (cancel) CancelSelection();
            else if (ex is UpdateFeed.ChangedDownload)
            {
                message = "原下载文件已变化，已保留。请点继续重新下载。";
                if (prefs.Part == "" || !SelectFreeSlot())
                {
                    phase = isHistory ? "idle" : "available";
                    message = "下载位置有无法核实的文件，已保留。请手动下载目标版本。";
                }
                else phase = "paused";
                bytes = 0;
            }
            else if (currentBytes == 0)
            {
                // Avoid showing "paused" when zero bytes were received.
                shouldClearOnZero = true;
                phase = isHistory ? "idle" : (offer == null ? "idle" : "available");
            }
            else
            {
                phase = "paused";
            }
        }
        finally
        {
            transfer = null;
            speed = 0;
            operation = null;
            if (shouldClearOnZero) ClearPart();
            if (!stopped) { TrySave(); publish(View()); }
        }
    }

    // Local-only integrity check before switching; never blocks on a second GitHub round-trip.
    internal async Task<bool> CheckReadyAsync()
    {
        if (!Ready || stopped || operation != null) return false;
        approvedSwap = null;
        string expectedExe = readyExePath;
        string expectedId = readyId;
        string expectedVersion = readyVersion;
        bool isUpgrade = !isHistoryTarget && VersionStore.Newer(expectedId, store.Current);
        message = "";
        try
        {
            await Task.Run(() =>
            {
                if (!File.Exists(expectedExe)) throw new FileNotFoundException();
                ManagedFiles.Plain(expectedExe);
                if (!UpdateHandoff.IsValidX64Pe(expectedExe)) throw new InvalidDataException();
                string actualHash = UpdateHandoff.FileHash(expectedExe);
                if (!expectedId.EndsWith("-" + actualHash, StringComparison.Ordinal))
                    throw new CryptographicException();
            });
            if (stopped || !Ready || readyId != expectedId || readyExePath != expectedExe) return false;
            approvedSwap = new UpdateHandoff.SwapRequest(expectedId, expectedVersion, expectedExe, isUpgrade);
            return true;
        }
        catch (Exception ex)
        {
            message = Explain(ex);
            publish(View());
            return false;
        }
    }

    private void SelectCached(string version, string path, string hash)
    {
        long size = new FileInfo(path).Length;
        approvedSwap = null;
        offer = null;
        message = "";
        readyId = version + "-" + hash;
        readyVersion = version;
        readyExePath = path;
        isHistoryTarget = !VersionStore.Newer(readyId, store.Current);
        bytes = size;
        phase = "ready";
        savedOffer = prefs.Offer = new CachedOffer
        {
            Id = readyId, Version = version, Size = size, IsHistory = isHistoryTarget
        };
    }

    internal async Task<bool> PrepareCachedVersionSwitchAsync(string version)
    {
        if (stopped || operation != null) return false;
        if (!VersionStore.ValidVersion(version) || VersionStore.Compare(version, DesktopLaunch.Version) == 0)
        {
            message = "无法切换到该版本。";
            publish(View());
            return false;
        }
        approvedSwap = null;
        var map = ListCachedVersionMap();
        if (!map.TryGetValue(version, out string? exePath))
        {
            message = "本地未找到 v" + version + " 的缓存文件，请先从云端获取。";
            publish(View());
            return false;
        }
        try
        {
            string actualHash = await Task.Run(() =>
            {
                ManagedFiles.Plain(exePath);
                if (!UpdateHandoff.IsValidX64Pe(exePath)) throw new InvalidDataException();
                return UpdateHandoff.FileHash(exePath);
            });
            if (stopped || operation != null) return false;
            SelectCached(version, exePath, actualHash);
            approvedSwap = new UpdateHandoff.SwapRequest(readyId, version, exePath, !isHistoryTarget);
            return true;
        }
        catch (Exception ex)
        {
            message = Explain(ex);
            publish(View());
            return false;
        }
    }

    internal void ShowFolder()
    {
        string explorer = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe");
        if (Ready && File.Exists(readyExePath))
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(explorer)
            { UseShellExecute = true, Arguments = "/select,\"" + readyExePath + "\"" })?.Dispose();
            return;
        }
        Directory.CreateDirectory(HistoryDir);
        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(explorer)
        { UseShellExecute = true, Arguments = "\"" + HistoryDir + "\"" })?.Dispose();
    }

    internal UpdateHandoff.SwapRequest? Finish(bool accepted, Func<bool> canSwitch)
    {
        stopped = true;
        timer.Dispose();
        operation?.Cancel();
        if (transfer != null)
        {
            try { transfer.Wait(TimeSpan.FromSeconds(5)); } catch { }
        }
        if (accepted && approvedSwap != null && canSwitch()) return approvedSwap;
        return null;
    }
}
