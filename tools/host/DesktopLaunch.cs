#nullable enable annotations
namespace KaguyaCanvasHost;

internal sealed class DesktopLaunch : IDisposable
{
    internal static readonly string Version = BuildConfig.CanvasVersion.Replace('_', '.');
    internal static readonly bool IsDevelopment = BuildConfig.AppDataSubdirectoryName.EndsWith(".Dev", StringComparison.OrdinalIgnoreCase);
    internal static readonly bool Enabled = BuildConfig.UpdateKey.Length != 0 && !IsDevelopment;
    internal static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        BuildConfig.AppDataSubdirectoryName, "versions", "Portable-" + BuildConfig.Edition);
    internal static string Executable => Environment.ProcessPath!;
    internal static bool Trial => ready != null;
    internal static bool AwaitingStartup => Trial || swapReady != null;
    internal static bool Primary { get; private set; }
    internal static string Identity { get; private set; } = "";
    internal bool Blocked { get; private set; }
    private static EventWaitHandle? ready;
    private static EventWaitHandle? swapReady;
    private FileStream? lease;

    internal static DesktopLaunch Enter()
    {
        var session = new DesktopLaunch();
        if (!Enabled) return session;
        string? token = Environment.GetEnvironmentVariable("CANVAS_UPDATE_READY");
        Environment.SetEnvironmentVariable("CANVAS_UPDATE_READY",null);
        string? swapToken = Environment.GetEnvironmentVariable("CANVAS_SWAP_VERIFY");
        Environment.SetEnvironmentVariable("CANVAS_SWAP_VERIFY",null);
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
            else if (!string.IsNullOrEmpty(swapToken) && Guid.TryParseExact(swapToken,"N",out _))
            {
                try { EventWaitHandle.TryOpenExisting("CanvasSwapReady_" + swapToken, out swapReady); }
                catch { }
            }
            try { session.lease = store.Lock("run",0); Primary = true; }
            catch (IOException) when (!trial)
            {
                store.Read();
                if (VersionStore.Number(store.Current) != Version) throw;
                // A second invocation of the same version can forward its files via the existing pipe.
            }
        }
        catch
        {
            session.Blocked = true;
            if (string.IsNullOrEmpty(token) && string.IsNullOrEmpty(swapToken))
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

    internal static void Ready()
    {
        try { ready?.Set(); } catch { }
        try { swapReady?.Set(); } catch { }
        swapReady?.Dispose();
        swapReady = null;
    }

    internal void Switch(UpdateHandoff.SwapRequest request, string tempDir)
    {
        var store = new VersionStore(Root);
        Dispose();
        UpdateHandoff.LaunchSwap(store, tempDir, Executable, Identity, Version, request);
    }

    public void Dispose()
    {
        lease?.Dispose();
        ready?.Dispose();
        ready = null;
        swapReady?.Dispose();
        swapReady = null;
    }
}
