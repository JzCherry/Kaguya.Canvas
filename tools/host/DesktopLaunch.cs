#nullable enable annotations
namespace KaguyaCanvasHost;

internal sealed class DesktopLaunch : IDisposable
{
    internal static readonly string Version = BuildConfig.CanvasVersion.Replace('_', '.');
    internal static readonly bool Enabled = BuildConfig.UpdateKey.Length != 0 &&
        !BuildConfig.AppDataSubdirectoryName.EndsWith(".Dev", StringComparison.OrdinalIgnoreCase);
    internal static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        BuildConfig.AppDataSubdirectoryName, "versions", "Portable-" + BuildConfig.Edition);
    internal static string Executable => Environment.ProcessPath!;
    internal static bool Trial => ready != null;
    internal static bool Primary { get; private set; }
    internal static string Identity { get; private set; } = "";
    internal bool Blocked { get; private set; }
    private static EventWaitHandle? ready;
    private FileStream? lease;

    internal static DesktopLaunch Enter()
    {
        var session = new DesktopLaunch();
        if (!Enabled) return session;
        string? token = Environment.GetEnvironmentVariable("CANVAS_UPDATE_READY");
        Environment.SetEnvironmentVariable("CANVAS_UPDATE_READY",null);
        var store = new VersionStore(Root);
        try
        {
            ManagedFiles.EnsureDirectory(Root);
            bool trial = !string.IsNullOrEmpty(token);
            using var gate = trial ? null : store.Lock("switch",0);
            if (trial)
            {
                store.Read();
                if (store.Trial == "" || VersionStore.Number(store.Trial) != Version ||
                    !string.Equals(Executable,store.Exe(store.Trial),StringComparison.OrdinalIgnoreCase) ||
                    !Guid.TryParseExact(token,"N",out _) ||
                    !EventWaitHandle.TryOpenExisting("CanvasReady_" + token,out ready))
                    throw new InvalidDataException();
            }
            try { session.lease = store.Lock("run",0); Primary = true; }
            catch (IOException) when (!trial)
            {
                store.Read();
                if (VersionStore.Number(store.Current) != Version) throw;

            }
        }
        catch
        {
            session.Blocked = true;
            if (string.IsNullOrEmpty(token))
                MessageBox.Show("请先关闭同类型的其他画布窗口，或检查本地程序目录是否可写。","Canvas");
        }
        return session;
    }

    internal static bool Confirm(VersionStore store)
    {
        using var gate = store.Lock("start",200);
        store.Read();
        using var input = File.OpenRead(Executable);
        Identity = Version + "-" + VersionStore.Digest(input);
        return store.Confirm(Identity, Trial);
    }

    internal static void Ready() => ready?.Set();

    internal void Switch(string target)
    {
        var store = new VersionStore(Root);
        try
        {
            using (store.Lock("switch",0))
            {
                using (store.Lock("start",100))
                {
                    store.Read();
                    if (store.Current != Identity || store.Pending != target || store.Trial != "")
                        throw new InvalidDataException();
                    store.Trial = target;
                    store.Save();
                }
                Dispose();
                if (UpdateHandoff.Open(store,target)) return;
                using (store.Lock("start",100))
                {
                    store.Read();
                    if (store.Running() || store.Current == target) return;
                    store.Reject();
                }
            }
        }
        catch
        {
            Dispose();
            if (store.Running()) return;
        }

        try
        {
            using var input = File.OpenRead(Executable);
            if (Identity != Version + "-" + VersionStore.Digest(input)) throw new InvalidDataException();
            using var previous = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(Executable)
                { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(Executable)! });
            if (previous == null) throw new IOException();
        }
        catch { MessageBox.Show("未能切换版本，请从原文件重新打开画布。","Canvas"); }
    }

    public void Dispose()
    {
        lease?.Dispose();
        ready?.Dispose();
        ready = null;
    }
}
