#nullable enable annotations
using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace KaguyaCanvasHost;



internal static class UpdateHandoff
{
    internal sealed record SwapRequest(string TargetId, string TargetVersion, string TargetExePath, bool IsUpgrade);

    private sealed class SwapPlan
    {
        public int ParentPid { get; set; }
        public string OriginalExePath { get; set; } = "";
        public string BackupExePath { get; set; } = "";
        public string CurrentId { get; set; } = "";
        public string CurrentVersion { get; set; } = "";
        public string TargetExePath { get; set; } = "";
        public string TargetId { get; set; } = "";
        public string TargetVersion { get; set; } = "";
        public bool IsUpgrade { get; set; }
        public string StoreRoot { get; set; } = "";
    }

    internal static string HistoryDirectory(string tempDir) =>
        Path.Combine(Path.GetFullPath(tempDir), "VersionHistory", BuildConfig.Edition);

    internal static string HistoryExePath(string tempDir, string version) =>
        Path.Combine(HistoryDirectory(tempDir), "Kaguya.Canvas-v" + version + "-win-x64-" + BuildConfig.Edition + ".exe");

    internal static bool IsInsideDirectory(string path, string directory)
    {
        if (string.IsNullOrWhiteSpace(path) || string.IsNullOrWhiteSpace(directory)) return false;
        string fullFile = Path.GetFullPath(path);
        string fullDir = Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory)) + Path.DirectorySeparatorChar;
        return fullFile.StartsWith(fullDir, StringComparison.OrdinalIgnoreCase);
    }

    internal static bool IsValidX64Pe(string path)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) return false;
            var info = new FileInfo(path);
            if (info.Length < 1048576 || info.Length > 536870912) return false;
            using var stream = File.OpenRead(path);
            using var reader = new BinaryReader(stream);
            stream.Position = 60;
            uint peOffset = reader.ReadUInt32();
            if (peOffset > stream.Length - 6) return false;
            stream.Position = peOffset;
            return reader.ReadUInt32() == 0x4550 && reader.ReadUInt16() == 0x8664;
        }
        catch { return false; }
    }

    internal static string FileHash(string path)
    {
        using var input = File.OpenRead(path);
        return VersionStore.Digest(input);
    }

    private static void CopyAtomic(string source, string destination, string expectedHash)
    {
        string destDir = Path.GetDirectoryName(destination)!;
        ManagedFiles.EnsureDirectory(destDir);
        string temp = destination + ".kaguya-tmp-" + Guid.NewGuid().ToString("N");
        try
        {
            using (var input = File.OpenRead(source))
            using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536))
            {
                input.CopyTo(output);
                output.Flush(true);
            }
            if (!string.IsNullOrEmpty(expectedHash) && !string.Equals(FileHash(temp), expectedHash, StringComparison.Ordinal))
                throw new InvalidDataException("Program verification failed.");
            if (File.Exists(destination)) File.Replace(temp, destination, null, true);
            else File.Move(temp, destination);
        }
        finally
        {
            try { if (File.Exists(temp)) File.Delete(temp); } catch { }
        }
    }

    private static void TryDelete(string path)
    {
        try { if (!string.IsNullOrEmpty(path) && File.Exists(path)) File.Delete(path); } catch { }
    }

    private static void WaitForParentExit(int pid)
    {
        if (pid <= 0) return;
        try
        {
            using var parent = Process.GetProcessById(pid);
            if (!parent.HasExited) parent.WaitForExit(15000);
        }
        catch {
        }
    }

    private static void ClearAnnouncedOnDowngrade(string storeRoot)
    {
        try
        {
            string settingsPath = Path.Combine(storeRoot, "updates.json");
            if (!File.Exists(settingsPath)) return;
            ManagedFiles.Plain(settingsPath);
            var node = JsonNode.Parse(File.ReadAllText(settingsPath)) as JsonObject;
            if (node == null) return;
            node["Announced"] = "";
            node["Next"] = 0L;
            node["Offer"] = null;
            VersionStore.AtomicWrite(settingsPath, System.Text.Encoding.UTF8.GetBytes(node.ToJsonString()));
        }
        catch {
        }
    }

    private static bool StartNormal(string exePath)
    {
        try
        {
            using var proc = Process.Start(new ProcessStartInfo(exePath)
            {
                UseShellExecute = false,
                WorkingDirectory = Path.GetDirectoryName(exePath)!
            });
            return proc != null;
        }
        catch { return false; }
    }

    internal static bool TryRunSwapHelper()
    {
        string? planPath = Environment.GetEnvironmentVariable("CANVAS_SWAP_PLAN");
        if (string.IsNullOrWhiteSpace(planPath)) return false;
        Environment.SetEnvironmentVariable("CANVAS_SWAP_PLAN", null);

        string newTmp = "";
        string oldBak = "";
        SwapPlan? plan = null;
        try
        {
            if (!File.Exists(planPath)) return true;
            ManagedFiles.Plain(planPath);
            plan = JsonSerializer.Deserialize<SwapPlan>(File.ReadAllText(planPath));
            if (plan == null || string.IsNullOrWhiteSpace(plan.TargetExePath) ||
                string.IsNullOrWhiteSpace(plan.OriginalExePath) ||
                string.IsNullOrWhiteSpace(plan.StoreRoot) ||
                !VersionStore.ValidId(plan.TargetId))
                return true;

            WaitForParentExit(plan.ParentPid);

            if (!File.Exists(plan.TargetExePath)) throw new FileNotFoundException("Target executable missing.");
            ManagedFiles.Plain(plan.TargetExePath);
            if (!IsValidX64Pe(plan.TargetExePath)) throw new InvalidDataException("Invalid executable.");
            string targetHash = plan.TargetId.Split('-')[1];
            if (!string.Equals(FileHash(plan.TargetExePath), targetHash, StringComparison.Ordinal))
                throw new InvalidDataException("Target checksum mismatch.");

            var store = new VersionStore(plan.StoreRoot);
            string origDir = Path.GetDirectoryName(Path.GetFullPath(plan.OriginalExePath))!;
            string historyDir = Path.GetDirectoryName(Path.GetFullPath(plan.BackupExePath)) ?? "";
            bool samePath = string.Equals(Path.GetFullPath(plan.OriginalExePath), Path.GetFullPath(plan.TargetExePath), StringComparison.OrdinalIgnoreCase);
            bool inHistory = !string.IsNullOrEmpty(historyDir) && IsInsideDirectory(plan.OriginalExePath, historyDir);


            if (samePath || inHistory)
            {
                try
                {
                    using (store.Lock("start", 100))
                    {
                        store.Read();
                        store.ApplySwitched(plan.TargetId, plan.CurrentId, plan.IsUpgrade);
                    }
                    if (!plan.IsUpgrade) ClearAnnouncedOnDowngrade(plan.StoreRoot);
                }
                catch { }
                StartNormal(plan.TargetExePath);
                return true;
            }


            bool replaced = false;
            try
            {
                newTmp = plan.OriginalExePath + ".kaguya-new-" + Guid.NewGuid().ToString("N") + ".tmp";
                oldBak = plan.OriginalExePath + ".kaguya-old-" + Guid.NewGuid().ToString("N") + ".bak";
                using (var input = File.OpenRead(plan.TargetExePath))
                using (var output = new FileStream(newTmp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536))
                {
                    input.CopyTo(output);
                    output.Flush(true);
                }
                if (!string.Equals(FileHash(newTmp), targetHash, StringComparison.Ordinal))
                    throw new InvalidDataException("Staged checksum mismatch.");

                for (int i = 0; i < 20; i++)
                {
                    try
                    {
                        if (File.Exists(plan.OriginalExePath))
                            File.Replace(newTmp, plan.OriginalExePath, oldBak, true);
                        else
                            File.Move(newTmp, plan.OriginalExePath);
                        replaced = true;
                        newTmp = "";
                        break;
                    }
                    catch (IOException) when (i < 19)
                    {
                        Thread.Sleep(250);
                    }
                }
            }
            catch (Exception ex) when (ex is UnauthorizedAccessException or IOException)
            {
                TryDelete(newTmp);
                newTmp = "";
                replaced = false;
            }

            if (!replaced)
            {

                try
                {
                    using (store.Lock("start", 100))
                    {
                        store.Read();
                        store.ApplySwitched(plan.TargetId, plan.CurrentId, plan.IsUpgrade);
                    }
                    if (!plan.IsUpgrade) ClearAnnouncedOnDowngrade(plan.StoreRoot);
                }
                catch { }
                StartNormal(plan.TargetExePath);
                MessageBox.Show("无法覆盖原程序文件（可能缺少目录权限或文件被占用），已从程序缓存启动 v" + plan.TargetVersion + "。", "Canvas");
                return true;
            }


            string prevSnapshot = "";
            try
            {
                using (store.Lock("start", 100))
                {
                    store.Read();
                    prevSnapshot = store.SnapshotRaw();
                    store.ApplySwitched(plan.TargetId, plan.CurrentId, plan.IsUpgrade);
                }
                if (!plan.IsUpgrade) ClearAnnouncedOnDowngrade(plan.StoreRoot);
            }
            catch { }


            string token = Guid.NewGuid().ToString("N");
            using var ready = new EventWaitHandle(false, EventResetMode.ManualReset, "CanvasSwapReady_" + token);
            var start = new ProcessStartInfo(plan.OriginalExePath)
            {
                UseShellExecute = false,
                WorkingDirectory = origDir
            };
            start.Environment["CANVAS_SWAP_VERIFY"] = token;
            using var next = Process.Start(start);
            bool ok = false;
            if (next != null)
            {
                var sw = Stopwatch.StartNew();
                while (true)
                {
                    if (ready.WaitOne(150)) { ok = true; break; }
                    if (next.HasExited)
                    {
                        ok = store.Running();
                        break;
                    }
                    if (sw.Elapsed.TotalSeconds >= 6)
                    {

                        ok = true;
                        break;
                    }
                }
            }

            if (ok)
            {
                TryDelete(oldBak);
                return true;
            }


            try
            {
                if (!string.IsNullOrEmpty(oldBak) && File.Exists(oldBak))
                    File.Replace(oldBak, plan.OriginalExePath, null, true);
            }
            catch { }
            try
            {
                using (store.Lock("start", 100))
                {
                    if (!string.IsNullOrEmpty(prevSnapshot)) store.RestoreRaw(prevSnapshot);
                    else store.Read();
                    if (plan.IsUpgrade) store.Failed = store.Retired = plan.TargetId;
                    store.Notice = plan.TargetId;
                    store.Pending = "";
                    store.Trial = "";
                    store.Save();
                }
            }
            catch { }
            StartNormal(plan.OriginalExePath);
            MessageBox.Show("未能切换到 v" + plan.TargetVersion + "，已自动恢复原版本。", "Canvas");
            return true;
        }
        catch
        {
            if (plan != null && !string.IsNullOrEmpty(plan.OriginalExePath) && File.Exists(plan.OriginalExePath))
                StartNormal(plan.OriginalExePath);
            MessageBox.Show("未能切换版本，已保留原程序文件。", "Canvas");
            return true;
        }
        finally
        {
            TryDelete(newTmp);
            TryDelete(planPath);
        }
    }

    internal static void LaunchSwap(VersionStore store, string tempDir, string origExePath, string currentId, string currentVersion, SwapRequest request)
    {
        string planPath = "";
        try
        {
            string historyDir = HistoryDirectory(tempDir);
            ManagedFiles.EnsureDirectory(historyDir);
            string backupPath = HistoryExePath(tempDir, currentVersion);
            string currentHash = VersionStore.ValidId(currentId) ? currentId.Split('-')[1] : FileHash(origExePath);


            if (!string.Equals(Path.GetFullPath(origExePath), Path.GetFullPath(backupPath), StringComparison.OrdinalIgnoreCase))
            {
                bool backupValid = false;
                if (File.Exists(backupPath))
                {
                    try { backupValid = string.Equals(FileHash(backupPath), currentHash, StringComparison.Ordinal); }
                    catch { backupValid = false; }
                }
                if (!backupValid)
                    CopyAtomic(origExePath, backupPath, currentHash);
            }


            if (!File.Exists(request.TargetExePath) || !IsValidX64Pe(request.TargetExePath))
                throw new InvalidDataException("Target executable missing or invalid.");

            var plan = new SwapPlan
            {
                ParentPid = Environment.ProcessId,
                OriginalExePath = Path.GetFullPath(origExePath),
                BackupExePath = Path.GetFullPath(backupPath),
                CurrentId = currentId,
                CurrentVersion = currentVersion,
                TargetExePath = Path.GetFullPath(request.TargetExePath),
                TargetId = request.TargetId,
                TargetVersion = request.TargetVersion,
                IsUpgrade = request.IsUpgrade,
                StoreRoot = store.Root
            };
            ManagedFiles.EnsureDirectory(store.Root);
            planPath = Path.Combine(store.Root, "swap-plan-" + Guid.NewGuid().ToString("N") + ".json");
            VersionStore.AtomicWrite(planPath, JsonSerializer.SerializeToUtf8Bytes(plan));

            var start = new ProcessStartInfo(backupPath)
            {
                UseShellExecute = false,
                WorkingDirectory = store.Root
            };
            start.Environment["CANVAS_SWAP_PLAN"] = planPath;
            using var helper = Process.Start(start);
            if (helper == null) throw new IOException("Could not start swap helper.");
        }
        catch
        {
            TryDelete(planPath);
            StartNormal(origExePath);
            MessageBox.Show("未能启动版本切换流程，已保留并重新打开原版本。", "Canvas");
        }
    }


    internal static bool Open(VersionStore store, string target)
    {
        string token = Guid.NewGuid().ToString("N");
        using var ready = new EventWaitHandle(false, EventResetMode.ManualReset, "CanvasReady_" + token);
        string path = store.Exe(target);
        using var input = store.Verified(path, target);
        var start = new ProcessStartInfo(path) { WorkingDirectory = store.Root, UseShellExecute = false };
        start.Environment["CANVAS_UPDATE_READY"] = token;
        using var next = Process.Start(start);
        if (next == null) return false;
        var timer = Stopwatch.StartNew();
        while (!ready.WaitOne(200))
        {
            if (next.HasExited) return false;
            if (timer.Elapsed.TotalSeconds < 90) continue;
            MessageBox.Show("新版仍在启动。请等候，或正常关闭新版后再从原文件打开画布。", "Canvas");
            return !next.HasExited;
        }
        return true;
    }
}
