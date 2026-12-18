#nullable enable annotations
using System.Text.Json;
using System.Security.Cryptography;

namespace KaguyaCanvasHost;

internal sealed class DesktopUpdates
{
    private sealed class Preferences
    {
        public bool Auto { get; set; } = true;
        public long Next { get; set; }
        public bool Retry { get; set; }
        public string Announced { get; set; } = "";
        public string Highest { get; set; } = "";
        public string Part { get; set; } = "";
        public bool Alternate { get; set; }
        public string Read { get; set; } = "";
        public string[] Seen { get; set; } = [];
        public string Message { get; set; } = "";
    }

    private readonly VersionStore store;
    private readonly UpdateFeed feed;
    private readonly Action<object> publish;
    private readonly JsonElement history = JsonSerializer.Deserialize<JsonElement>(Convert.FromBase64String(BuildConfig.History));
    private readonly Preferences prefs;
    private readonly string settings;
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 5000 };
    private CancellationTokenSource? operation;
    private Task? transfer;
    private UpdateFeed.Release? offer;
    private string phase = "idle", message = "", popupFrom = "";
    private long bytes, speed;
    private bool cancel, stopped, manual;
    private string Partial => Path.Combine(store.Root, prefs.Alternate ? "download.retry.part" : "download.part");
    private string Receipt => Path.ChangeExtension(Partial,".sha256");
    private bool SelectFreeSlot()
    {
        if (!File.Exists(Partial) && !File.Exists(Receipt)) return true;
        prefs.Alternate = !prefs.Alternate;
        if (!File.Exists(Partial) && !File.Exists(Receipt)) return true;
        prefs.Alternate = !prefs.Alternate;
        return false;
    }
    private static long Now => DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    private string approved = "";
    internal bool Ready => phase == "ready" && store.Pending != "";
    private void Save() => VersionStore.AtomicWrite(settings, JsonSerializer.SerializeToUtf8Bytes(prefs));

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
                    (p.Part == "" || VersionStore.ValidId(p.Part)) && (p.Highest == "" || VersionStore.ValidId(p.Highest))) return p;
            }
            catch (JsonException) { }
        }
        ManagedFiles.PreserveDamaged(settings);
        recovered = true;
        return new() { Auto = false, Message = "更新设置损坏，已保留原文件。请手动检查更新，按需重新开启自动检查。" };
    }

    internal DesktopUpdates(VersionStore store, UpdateFeed feed, Action<object> publish)
    {
        this.store = store;
        this.feed = feed;
        this.publish = publish;
        settings = Path.Combine(store.Root, "updates.json");
        prefs = LoadPreferences(out bool recovered);
        if (!recovered && prefs.Part == "" && File.Exists(Receipt)) ClearPart();
        if (store.Notice != "")
        {
            prefs.Message = "上次切换未完成，已保留原版本。";
            ClearPart();
        }
        if (prefs.Part != "" && (!File.Exists(Partial) || !VersionStore.Newer(prefs.Part, store.Current)))
            ClearPart();
        if (store.Pending != "" && !File.Exists(store.Exe(store.Pending))) DiscardDownload();
        if (store.Pending != "")
        {
            if (prefs.Part == store.Pending) ClearPart();
            phase = "ready";
        }
        else if (prefs.Part != "") phase = "paused";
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

    internal object View(string hint = "") => new
    {
        version = DesktopLaunch.Version, edition = BuildConfig.Edition, auto = prefs.Auto, phase, message, bytes, speed, hint,
        target = offer?.version ?? VersionStore.Number(store.Pending != "" ? store.Pending : prefs.Part), size = offer?.Package.size,
        issued = offer?.issued, notes = offer?.notes, popupFrom, seen = prefs.Seen, ready = Ready,
        history
    };

    internal void Defer()
    {
        message = "请先完成当前操作、目录迁移或关闭其他画布窗口。完成后再点“打开新版”。";
        publish(View(message));
    }

    internal void ResetPreferences()
    {

        prefs.Auto = true;
        prefs.Next = 0;
        prefs.Retry = false;
        prefs.Announced = prefs.Read = "";
        prefs.Seen = [];
        Save();
        publish(View());
    }

    internal void Command(string action, string[] seen)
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
            case "download" when !Ready && offer != null: _ = DownloadAsync(offer); break;
            case "resume" when !Ready && prefs.Part != "": _ = CheckAsync(true, true); break;
            case "cancel":
                DiscardDownload();
                ClearPart();
                phase = offer == null ? "idle" : "available";
                message = "";
                Save();
                break;
        }
    }

    private void DiscardDownload()
    {
        if (store.Pending == "") return;
        using var gate = store.Lock("start",80);
        store.Read();
        if (store.Trial != "") throw new IOException();
        store.Retired = store.Pending;
        store.Pending = approved = "";
        store.Save();
        try { store.Reclaim(true,new ResourceCache.Result()); } catch (IOException) { }
    }

    private void ClearPart()
    {
        prefs.Part = "";
        bytes = speed = 0;
        try
        {
            if (!File.Exists(Receipt) || new FileInfo(Receipt).Length != 64) return;
            ManagedFiles.Plain(Receipt);
            string hash = File.ReadAllText(Receipt);
            if (!System.Text.RegularExpressions.Regex.IsMatch(hash,@"\A[A-F0-9]{64}\z")) return;
            if (File.Exists(Partial)) ManagedFiles.RemoveChecked(Partial,hash,true);
            ManagedFiles.RemoveRecord(Receipt);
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
        string hint = "";
        try
        {
            var latest = await feed.CheckAsync(check.Token);
            if (stopped || check.IsCancellationRequested) return;
            if (VersionStore.Newer(prefs.Highest, latest.Id) ||
                (VersionStore.Number(prefs.Highest) == latest.version && prefs.Highest != latest.Id))
                throw new InvalidDataException();
            prefs.Highest = latest.Id;
            prefs.Next = Now + 86400;
            prefs.Retry = false;
            if (prefs.Part != "" && prefs.Part != latest.Id) ClearPart();
            if (store.Pending != "" && store.Pending != latest.Id) DiscardDownload();
            if (!VersionStore.Newer(latest.Id, store.Current))
            {
                offer = null;
                phase = "current";
            }
            else if (!VersionStore.Newer(latest.Id, store.Failed))
            {
                offer = null;
                phase = "blocked";
                message = "新版曾启动失败，已保留当前版本。请等待后续版本。";
            }
            else
            {
                offer = latest;
                phase = store.Pending == latest.Id ? "ready" : prefs.Part != "" ? "paused" : "available";
                download = resume && prefs.Part == latest.Id;
                if (!user && prefs.Announced != latest.version) hint = "发现画布新版 v" + latest.version + "，可在设置中查看。";
                prefs.Announced = latest.version;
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
                if (cancel) { ClearPart(); phase = offer == null ? "idle" : "available"; }
                TrySave();
                publish(View(hint));
            }
        }
        if (download && !stopped && !cancel) _ = DownloadAsync(offer!);
    }

    private void TrySave()
    {
        try { Save(); }
        catch { phase = store.Pending != "" ? "ready" : prefs.Part == "" ? "idle" : "paused"; message = "更新记录写入失败，请检查磁盘空间和权限。"; }
    }

    private static string Explain(Exception ex) => ex switch
    {
        PlatformNotSupportedException => "新版需要更高版本的桌面运行时，请手动下载完整版。",
        CryptographicException or InvalidDataException => "更新校验未通过，已保留当前版本。",
        IOException or UnauthorizedAccessException => "文件读写失败，请检查磁盘空间和目录权限后重试。",
        _ => "未能连接更新源，请稍后重试。"
    };

    private async Task DownloadAsync(UpdateFeed.Release release)
    {
        using var job = operation = new CancellationTokenSource();
        manual = true;
        cancel = false;
        phase = "downloading";
        message = "";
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
            var progress = new Progress<(long,long)>(p =>
            {
                if (stopped || job != operation) return;
                (bytes, speed) = p;
                publish(View());
            });
            publish(View());
            transfer = Task.Run(() => feed.DownloadAsync(release, Partial, (n, rate) =>
                ((IProgress<(long,long)>)progress).Report((n, rate)), job.Token));
            await transfer;
            job.Token.ThrowIfCancellationRequested();
            using (store.Lock("start",80))
            {
                store.Read();
                store.Stage(Partial,release.Id);
            }
            ClearPart();
            phase = "ready";
            bytes = release.Package.size;
        }
        catch (Exception ex)
        {
            phase = "paused";
            if (!job.IsCancellationRequested) message = Explain(ex);
            if (ex is UpdateFeed.ChangedDownload)
            {
                message = "原下载文件已变化，已保留。请点继续重新下载。";
                if (prefs.Part == "" || !SelectFreeSlot())
                {
                    phase = "available";
                    message = "下载位置有无法核实的文件，已保留。请手动下载新版。";
                }
                bytes = 0;
            }
            if (cancel) { ClearPart(); phase = "available"; }
        }
        finally
        {
            transfer = null;
            speed = 0;
            operation = null;
            if (!stopped) { TrySave(); publish(View()); }
        }
    }

    internal async Task<bool> CheckReadyAsync()
    {
        if (!Ready || stopped || operation != null) return false;
        approved = "";
        string expected = store.Pending;
        phase = "checking";
        message = "";
        manual = true;
        using var check = operation = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        try
        {
            publish(View());
            var latest = await feed.CheckAsync(check.Token);
            if (stopped || check.IsCancellationRequested) return false;
            if (latest.Id != expected || !VersionStore.Newer(expected,store.Current) ||
                !VersionStore.Newer(expected,store.Failed) || VersionStore.Newer(prefs.Highest,expected))
                throw new InvalidDataException();
            await Task.Run(() =>
            {
                using var input = store.Verified(store.Exe(expected),expected);
                if (input.Length != latest.Package.size) throw new InvalidDataException();
            });
            if (stopped || check.IsCancellationRequested) return false;
            approved = expected;
            return true;
        }
        catch (Exception ex)
        {
            message = Explain(ex);
            return false;
        }
        finally
        {
            operation = null;
            phase = "ready";
            if (!stopped) publish(View());
        }
    }

    internal void ShowFolder()
    {
        if (!Ready) return;
        using var file = store.Verified(store.Exe(store.Pending),store.Pending);
        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"))
            { UseShellExecute = true, Arguments = "/select,\"" + store.Exe(store.Pending) + "\"" })?.Dispose();
    }

    internal string Finish(bool accepted, Func<bool> canSwitch)
    {
        stopped = true;
        timer.Dispose();
        operation?.Cancel();
        if (transfer != null)
        {
            try { transfer.Wait(TimeSpan.FromSeconds(2)); } catch { }
        }
        return accepted && Ready && approved == store.Pending && canSwitch() ? approved : "";
    }
}
