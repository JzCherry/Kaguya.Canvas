#nullable enable
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace KaguyaCanvasHost;

// Only the trusted canvas bridge can create a job. Web content never supplies a command or a path.
internal sealed partial class CanvasForm
{
    private readonly LocalAgentJobs localAgentJobs = new();

    private async Task RunLocalAgentAsync(string requestId, JsonElement request)
    {
        try
        {
            var result = await localAgentJobs.HandleAsync(request);
            if (!IsDisposed) SendNativeSuccess(requestId, result);
        }
        catch (OperationCanceledException) { SendNativeError(requestId, "本地任务已取消或超时。如已提交，请核对结果后再试。"); }
        catch (LocalAgentException ex) when (ex.StopQueue)
        {
            SendNativeSuccess(requestId, new { stopQueue = true, message = ex.Message });
        }
        catch (LocalAgentException ex) { SendNativeError(requestId, ex.Message); }
        catch { SendNativeError(requestId, "本地 Agent 运行失败，请检查安装、登录和临时目录。"); }
    }
}

internal sealed class LocalAgentException(string message, bool stopQueue = false) : Exception(message)
{
    internal bool StopQueue { get; } = stopQueue;
}

internal sealed class LocalAgentJobs
{
    private readonly ConcurrentDictionary<Guid, CancellationTokenSource> jobs = new();
    private readonly LovartClient lovart = new();
    public void CancelAll()
    {
        foreach (var source in jobs.Values) TryCancel(source);
        lovart.Stop();
    }

    private static void TryCancel(CancellationTokenSource source)
    {
        try { source.Cancel(); } catch (ObjectDisposedException) { }
    }

    public async Task<object> HandleAsync(JsonElement request)
    {
        string? action = request.GetProperty("action").GetString();
        if (!Guid.TryParseExact(request.GetProperty("jobId").GetString(), "D", out Guid id))
            throw new LocalAgentException("无效的本地任务编号。");
        if (action == "cancel")
        {
            if (jobs.TryGetValue(id, out var active)) TryCancel(active);
            return new { canceled = true };
        }
        var agent = request.GetProperty("agent").GetString();
        bool viaLovart = agent == "codex" && action is "lovartModels" or "lovartDescribe" or "lovartCheck" or "lovartSubmit" or "lovartResult";
        if (agent is not ("codex" or "doubao" or "workbuddy") ||
            (!viaLovart && action is not ("status" or "test" or "image" or "chat" or "reverse")))
            throw new LocalAgentException("当前版本不支持此本地 Agent 操作。");

        using var source = new CancellationTokenSource(TimeSpan.FromSeconds(action == "status" ? 20 : action == "test" ? 90 : 600));
        if (!jobs.TryAdd(id, source)) throw new LocalAgentException("本地任务正在进行中。");
        try
        {
            if (viaLovart) return await Task.Run(() => lovart.RunAsync(action!, request, source.Token), source.Token);
            return await Task.Run(() => agent == "codex"
                ? CodexClient.RunAsync(action!, request, source.Token)
                : ChatAgentClient.RunAsync(agent, action!, request, source.Token), source.Token);
        }
        finally { jobs.TryRemove(id, out _); }
    }
}

internal static class AgentProcess
{
    internal const int MaxImageBytes = 32 * 1024 * 1024;

    internal sealed record Output(int ExitCode, string Text, string Error);
    internal static ProcessStartInfo Options(string exe, string directory, IEnumerable<string> args)
    {
        var utf8 = new UTF8Encoding(false);
        var options = new ProcessStartInfo(exe)
        {
            WorkingDirectory = directory, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardInputEncoding = utf8, StandardOutputEncoding = utf8, StandardErrorEncoding = utf8
        };
        foreach (string name in new[] { "OPENAI_API_KEY", "CODEX_API_KEY", "OPENAI_BASE_URL", "OPENAI_API_BASE",
            "CODEX_THREAD_ID", "CODEX_INTERNAL_ORIGINATOR_OVERRIDE", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN",
            "ANTHROPIC_BASE_URL", "CODEBUDDY_API_KEY", "CODEBUDDY_AUTH_TOKEN", "CODEBUDDY_BASE_URL", "CODEBUDDY_API_BASE_URL",
            "WORKBUDDY_API_KEY", "DOUBAO_API_KEY", "ARK_API_KEY", "VOLCENGINE_ACCESS_KEY_ID", "VOLCENGINE_SECRET_ACCESS_KEY" })
            options.Environment.Remove(name);
        foreach (string arg in args) options.ArgumentList.Add(arg);
        return options;
    }

    internal static async Task<Output> ExecuteAsync(string exe, string directory, IEnumerable<string> args,
        string? input, CancellationToken token, Action<string, StreamWriter>? onEvent = null, bool interactive = false)
    {
        var options = Options(exe, directory, args);
        token.ThrowIfCancellationRequested();
        using var process = Process.Start(options) ?? throw new LocalAgentException("无法启动本机命令行工具。");
        using var registration = token.Register(() =>
        {
            try { if (!process.HasExited) process.Kill(entireProcessTree: true); }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
        });
        var stdout = onEvent == null ? process.StandardOutput.ReadToEndAsync(token) : null;
        var stderr = process.StandardError.ReadToEndAsync(token);
        try
        {
            if (input != null) await process.StandardInput.WriteAsync(input.AsMemory(), token);
            if (!interactive) process.StandardInput.Close();
            if (onEvent != null)
            {
                while (await process.StandardOutput.ReadLineAsync(token) is string line)
                {
                    if (!string.IsNullOrWhiteSpace(line)) onEvent(line, process.StandardInput);
                }
            }
            await process.WaitForExitAsync(token);
            return new Output(process.ExitCode, stdout == null ? "" : await stdout, await stderr);
        }
        finally
        {
            if (!process.HasExited)
            {
                try { process.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
                await process.WaitForExitAsync();
            }
        }
    }

    internal static (string, byte[]) ReadAttachment(string value)
    {
        int comma = value.IndexOf(',');
        if (comma < 0 || comma > 64 || value.Length > 4L * (MaxImageBytes + 2) / 3 + 64)
            throw new LocalAgentException("参考图格式不支持或超过 32 MB，请压缩后再试。");
        string type = value[..comma].ToLowerInvariant() switch
        {
            "data:image/png;base64" => "png",
            "data:image/jpeg;base64" or "data:image/jpg;base64" => "jpg",
            "data:image/webp;base64" => "webp",
            "data:image/gif;base64" => "gif",
            _ => throw new LocalAgentException("请使用 PNG、JPEG、WebP 或 GIF 参考图。")
        };
        byte[] bytes = Convert.FromBase64String(value[(comma + 1)..]);
        if (bytes.Length is 0 or > MaxImageBytes) throw new LocalAgentException("参考图为空或超过 32 MB。");
        return (type, bytes);
    }
}

internal static class CodexClient
{
    private const int MaxImageBytes = AgentProcess.MaxImageBytes;
    internal static string? FindProgram()
    {
        // Desktop installs expose a versioned bin folder even when the GUI inherited an older PATH.
        string folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "OpenAI", "Codex", "bin");
        if (Directory.Exists(folder))
        {
            var installed = new DirectoryInfo(folder).EnumerateDirectories()
                .Select(dir => new FileInfo(Path.Combine(dir.FullName, "codex.exe")))
                .Where(file => file.Exists).OrderByDescending(file => file.LastWriteTimeUtc).FirstOrDefault();
            if (installed != null) return installed.FullName;
        }
        foreach (string part in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
        {
            string dir = part.Trim().Trim('"');
            if (!Path.IsPathFullyQualified(dir) || dir.StartsWith(@"\\", StringComparison.Ordinal)) continue;
            string file = Path.Combine(dir, "codex.exe");
            if (File.Exists(file)) return file;
        }
        return null;
    }

    internal static async Task<object> RunAsync(string action, JsonElement request, CancellationToken token)
    {
        string? exe = FindProgram();
        if (exe == null)
        {
            if (action is "status" or "test") return new { installed = false, signedIn = false, connected = false };
            throw new LocalAgentException("未找到 Codex，请安装后重启画布。", true);
        }
        var dir = Directory.CreateTempSubdirectory("Kaguya-Agent-");
        var inputs = new List<string>();
        try
        {
            var login = await AgentProcess.ExecuteAsync(exe, dir.FullName, ["login", "status"], null, token);
            bool signedIn = login.ExitCode == 0 && (login.Text + login.Error).Contains("ChatGPT", StringComparison.OrdinalIgnoreCase);
            if (action == "status" || (action == "test" && !signedIn))
                return new { installed = true, signedIn, connected = false };
            if (!signedIn) throw new LocalAgentException("请先在本机 Codex 中使用 ChatGPT 账号登录。", true);
            bool draw = action == "image";
            var args = new List<string> { "exec", "--json", "--ephemeral", "--skip-git-repo-check",
                "--ignore-user-config", "--ignore-rules", "--sandbox", "read-only",
                "-c", "approval_policy=\"never\"", "-c", "web_search=\"disabled\"" };
            foreach (string feature in new[] { "shell_tool", "unified_exec", "apps", "plugins", "browser_use",
                "computer_use", "multi_agent", "multi_agent_v2", "memories" })
                args.AddRange(["--disable", feature]);
            args.AddRange([draw ? "--enable" : "--disable", "image_generation"]);
            string prompt;
            if (action == "test") prompt = "Respond with just OK.";
            else
            {
                prompt = request.GetProperty("prompt").GetString() ?? "";
                if (string.IsNullOrWhiteSpace(prompt)) throw new LocalAgentException("请输入任务内容。");
                foreach (var item in request.GetProperty("images").EnumerateArray())
                {
                    token.ThrowIfCancellationRequested();
                    var (fileType, bytes) = AgentProcess.ReadAttachment(item.GetString() ?? "");
                    var name = Path.Combine(dir.FullName, $"ref-{inputs.Count}.{fileType}");
                    inputs.Add(name);
                    await File.WriteAllBytesAsync(name, bytes, token);
                    args.AddRange(["--image", name]);
                }
                prompt = (draw
                    ? "Use the built-in image generation tool exactly once. Generate one image for the following brief, using the attached images in order when present. Do not run commands or access other files. Do not substitute a text answer.\n"
                    : "Respond to the following canvas request as text. Use only the supplied content and attachments. Do not invoke tools, inspect files, or generate images.\n") + prompt;
            }
            args.Add("-");
            var started = DateTime.UtcNow;
            var output = await AgentProcess.ExecuteAsync(exe, dir.FullName, args, prompt, token);
            token.ThrowIfCancellationRequested();
            if (output.ExitCode != 0)
            {
                if (output.Error.Contains("unexpected argument") || output.Error.Contains("Unknown feature"))
                    throw new LocalAgentException("Codex 版本不兼容，请更新 Codex 后再试。", true);
                if ((output.Error + output.Text).Contains("usage_limit_reached", StringComparison.OrdinalIgnoreCase))
                    throw new LocalAgentException("Codex 可用额度已用完，请稍后再试。", true);
                if ((output.Error + output.Text).Contains("rate_limit_exceeded", StringComparison.OrdinalIgnoreCase))
                    throw new LocalAgentException("Codex 请求过于频繁，已停止提交等待中的任务。", true);
                throw new LocalAgentException("Codex 未完成任务，请检查网络和账号额度。画布未自动重试。");
            }
            var (thread, reply) = ReadTurn(output.Text);
            if (draw) return new { png = await ReadImageAsync(thread, started, token) };
            if (string.IsNullOrWhiteSpace(reply)) throw new LocalAgentException("Codex 未返回有效文字。");
            if (action == "test")
            {
                if (!reply.Trim().Equals("OK", StringComparison.OrdinalIgnoreCase))
                    throw new LocalAgentException("Codex 未返回预期的测试结果，请检查登录状态和额度。");
                return new { installed = true, signedIn = true, connected = true };
            }
            return new { reply };
        }
        finally
        {
            // Only the attachments created here are ours. Never clean the CLI image library.
            foreach (string file in inputs) { try { File.Delete(file); } catch (IOException) { } }
            try { dir.Delete(false); } catch (IOException) { }
        }
    }

    internal static (Guid Thread, string Reply) ReadTurn(string jsonLines)
    {
        Guid thread = default;
        string reply = "";
        bool completed = false;
        using var lines = new StringReader(jsonLines);
        while (lines.ReadLine() is string line)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            using var message = JsonDocument.Parse(line);
            var root = message.RootElement;
            var type = root.GetProperty("type").GetString();
            switch (type)
            {
                case "thread.started":
                    if (thread != Guid.Empty || !Guid.TryParseExact(root.GetProperty("thread_id").GetString(), "D", out thread))
                        throw new LocalAgentException("无法确认 Codex 会话归属。");
                    break;
                case "item.completed":
                    var item = root.GetProperty("item");
                    if (item.GetProperty("type").GetString() == "agent_message") reply = item.GetProperty("text").GetString() ?? "";
                    break;
                case "turn.completed": completed = true; break;
                case "turn.failed": throw new LocalAgentException("Codex 未完成本轮请求。");
            }
        }
        if (thread == Guid.Empty || !completed)
            throw new LocalAgentException("Codex 回执不完整，请先核对结果，画布未重发。");
        return (thread, reply);
    }

    internal static async Task<string> ReadImageAsync(Guid thread, DateTime started, CancellationToken token)
    {
        string? home = Environment.GetEnvironmentVariable("CODEX_HOME");
        if (string.IsNullOrEmpty(home)) home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex");
        var images = new DirectoryInfo(Path.Combine(home, "generated_images"));
        var folder = new DirectoryInfo(Path.Combine(images.FullName, thread.ToString("D")));
        const string missing = "未取得本次生成的单张原图，请先在 Codex 核对结果，避免重复生成。";
        if (!Path.IsPathFullyQualified(home) || !folder.Exists || folder.CreationTimeUtc < started.AddSeconds(-2) ||
            (images.Attributes & FileAttributes.ReparsePoint) != 0 || (folder.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new LocalAgentException(missing);
        var files = folder.EnumerateFiles("*.png", SearchOption.TopDirectoryOnly).Take(2).ToArray();
        if (files.Length != 1 || (files[0].Attributes & FileAttributes.ReparsePoint) != 0 ||
            files[0].LastWriteTimeUtc < started.AddSeconds(-2) || files[0].Length is < 24 or > MaxImageBytes) throw new LocalAgentException(missing);
        // Never follow paths printed in the assistant's reply.
        using var stream = files[0].Open(FileMode.Open, FileAccess.Read, FileShare.Read);
        if (stream.Length is < 24 or > MaxImageBytes) throw new LocalAgentException(missing);
        byte[] bytes = new byte[stream.Length];
        await stream.ReadExactlyAsync(bytes, token);
        if (!bytes.AsSpan(0, 8).SequenceEqual(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }))
            throw new LocalAgentException(missing);
        return Convert.ToBase64String(bytes);
    }
}
