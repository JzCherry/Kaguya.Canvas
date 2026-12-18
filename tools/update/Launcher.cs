using System.Diagnostics;

namespace KaguyaCanvasHost;


internal static class UpdateHandoff
{
    internal static bool Open(VersionStore store, string target)
    {
        string token = Guid.NewGuid().ToString("N");
        using var ready = new EventWaitHandle(false,EventResetMode.ManualReset,"CanvasReady_" + token);
        string path = store.Exe(target);
        using var input = store.Verified(path,target);
        var start = new ProcessStartInfo(path) { WorkingDirectory = store.Root, UseShellExecute = false };
        start.Environment["CANVAS_UPDATE_READY"] = token;
        using var next = Process.Start(start);
        if (next == null) return false;
        var timer = Stopwatch.StartNew();
        while (!ready.WaitOne(200))
        {
            if (next.HasExited) return false;
            if (timer.Elapsed.TotalSeconds < 90) continue;

            MessageBox.Show("新版仍在启动。请等候，或正常关闭新版后再从原文件打开画布。","Canvas");
            return !next.HasExited;
        }
        return true;
    }
}
