#nullable enable
using System.Text.Json;

namespace KaguyaCanvasHost;

internal static class ChatAgentClient
{
    internal sealed record ProgramPath(string Exe, string? Script = null);

    private static IEnumerable<string> SearchPath()
    {
        foreach (string entry in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
        {
            string dir = entry.Trim().Trim('"');
            if (Path.IsPathFullyQualified(dir) && !dir.StartsWith(@"\\", StringComparison.Ordinal)) yield return dir;
        }
    }

    private static ProgramPath? FindProgram(string agent)
    {
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (agent == "doubao")
        {
            // The desktop browser is also called Doubao.exe. Never start that for a status check.
            foreach (var dir in SearchPath().Prepend(Path.Combine(local, "doubao_cli", "app", "current")))
            {
                string file = Path.Combine(dir, "doubao.exe");
                if (File.Exists(file) && File.Exists(Path.Combine(dir, "agent_infra.dll")) &&
                    File.Exists(Path.Combine(dir, "aha_net.dll"))) return new ProgramPath(file);
            }
        }
        if (agent == "workbuddy")
        {
            var dirs = SearchPath().ToArray();
            string path = (Environment.GetEnvironmentVariable("CODEBUDDY_CODE_PATH") ?? "").Trim().Trim('"');
            if (path.Length != 0 && (!Path.IsPathFullyQualified(path) || path.StartsWith(@"\\", StringComparison.Ordinal)
                || !File.Exists(path))) return null;
            if (path.Length == 0)
            {
                var native = dirs.Append(Path.Combine(local, "codebuddy", "bin"))
                    .Select(dir => Path.Combine(dir, "codebuddy.exe")).FirstOrDefault(File.Exists);
                if (native != null) return new ProgramPath(native);
                var roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                path = dirs.Append(Path.Combine(roaming, "npm")).Select(dir =>
                    Path.Combine(dir, "node_modules", "@tencent-ai", "codebuddy-code", "bin", "codebuddy"))
                    .FirstOrDefault(File.Exists) ?? "";
            }
            if (Path.GetFileName(path).Equals("codebuddy.exe", StringComparison.OrdinalIgnoreCase))
                return new ProgramPath(path);
            if (Path.GetFileName(path) == "codebuddy" && Path.GetFileName(Path.GetDirectoryName(path)) == "bin")
            {
                var node = dirs.Select(dir => Path.Combine(dir, "node.exe")).FirstOrDefault(File.Exists);
                if (node != null) return new ProgramPath(node, path);
            }
        }
        return null;
    }

    internal static async Task<object> RunAsync(string agent, string action, JsonElement request, CancellationToken token)
    {
        string name = agent == "doubao" ? "豆包 CLI" : "WorkBuddy Code CLI";
        var program = FindProgram(agent);
        if (program == null)
        {
            if (action is "status" or "test") return new { installed = false, signedIn = false, connected = false };
            throw new LocalAgentException($"未找到{name}，请先安装命令行工具，再重新打开画布。", true);
        }

        var directory = Directory.CreateTempSubdirectory("Kaguya-Agent-");
        var attachments = new List<string>();
        var parts = new List<object>();
        try
        {
            string cwd = directory.FullName;
            // Doubao helpers inherit the process working directory. Use -C to scope only the task to its scratch folder.
            string launchDir = agent == "doubao" ? Path.GetDirectoryName(program.Exe)! : cwd;
            bool? signedIn = await CheckLoginAsync(agent, program, launchDir, token);
            if (action == "status" || (action == "test" && signedIn == false))
                return new { installed = true, signedIn, connected = false };
            if (signedIn == false) throw new LocalAgentException($"请先登录{name}。", true);

            string prompt = action == "test" ? "只回复 OK，禁止调用工具。" : request.GetProperty("prompt").GetString() ?? "";
            if (string.IsNullOrWhiteSpace(prompt)) throw new LocalAgentException("请输入任务内容。");
            if (action != "test")
            {
                foreach (var image in request.GetProperty("images").EnumerateArray())
                {
                    token.ThrowIfCancellationRequested();
                    var (ext, bytes) = AgentProcess.ReadAttachment(image.GetString() ?? "");
                    if (agent == "workbuddy" && action != "image")
                    {
                        string mime = ext == "jpg" ? "image/jpeg" : "image/" + ext;
                        parts.Add(new { type = "image", source = new { type = "base64", media_type = mime, data = Convert.ToBase64String(bytes) } });
                        continue;
                    }
                    string file = Path.Combine(cwd, $"ref-{attachments.Count}.{ext}");
                    attachments.Add(file);
                    await File.WriteAllBytesAsync(file, bytes, token);
                }
            }

            if (action == "image")
            {
                string png = agent == "doubao"
                    ? await AgentDrawing.DoubaoAsync(program.Exe, launchDir, cwd, prompt, attachments, token)
                    : await AgentDrawing.WorkBuddyAsync(program, cwd, prompt, attachments, token);
                return new { png };
            }

            var args = new List<string>();
            if (program.Script != null) args.Add(program.Script);
            string input;
            if (agent == "doubao")
            {
                args.AddRange(["-C", cwd, "--permission-mode", "ask_always", "-p", "-", "--output-format", "stream-json"]);
                if (action == "reverse") args.AddRange(["--model", "seed-2-2-preview"]);
                input = string.Concat(attachments.Select(file => "@" + Path.GetFileName(file) + "\n")) +
                    (attachments.Count == 0 ? "只根据本条消息以纯文字回复。禁止调用任何工具。\n"
                        : "按上面的顺序，直接用 Read 查看每个附件，路径是当前目录下所列的相对文件名。"
                            + "禁止搜索目录、执行命令、调用其他工具或读取其他文件。看图后按问题只返回纯文字。\n") + prompt;
            }
            else if (agent == "workbuddy")
            {
                args.AddRange(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
                    "--max-turns", "1", "--no-session-persistence", "--tools", "",
                    "--strict-mcp-config", "--mcp-config", "{\"mcpServers\":{}}", "--setting-sources", "",
                    "--settings", "{\"disableAllHooks\":true}", "--permission-mode", "dontAsk",
                    "--system-prompt", "Reply only to the supplied message and images. Return plain text. No tools, files, or commands."]);
                parts.Insert(0, new { type = "text", text = prompt });
                object content = parts.Count == 1 ? prompt : parts;
                input = JsonSerializer.Serialize(new { type = "user", message = new { role = "user", content } });
            }
            else throw new LocalAgentException("此版本不支持该服务。");

            var events = new ReplyReader(agent, cwd, attachments);
            var result = await AgentProcess.ExecuteAsync(program.Exe, launchDir, args, input + "\n", token, (line, _) => events.Accept(line));
            token.ThrowIfCancellationRequested();
            if (result.ExitCode != 0) throw Failure(result.Error);
            string reply = events.Finish();
            if (action == "test")
            {
                if (!reply.Equals("OK", StringComparison.OrdinalIgnoreCase))
                    throw new LocalAgentException($"{name}未返回预期的测试结果。");
                return new { installed = true, signedIn = true, connected = true };
            }
            return new { reply };
        }
        finally
        {
            // Some CLI helpers release their working directory shortly after the main process exits.
            for (int retry = 0; ; retry++)
            {
                try
                {
                    directory.Refresh();
                    if (!directory.Exists || (directory.Attributes & FileAttributes.ReparsePoint) != 0) break;
                    foreach (string file in attachments) File.Delete(file);
                    directory.Delete(false);
                    break;
                }
                catch (DirectoryNotFoundException) { break; }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    if (retry == 3 || (ex.HResult & 0xffff) is not (32 or 33)) break;
                    directory.Refresh();
                    if (!directory.Exists || (directory.Attributes & FileAttributes.ReparsePoint) != 0) break;
                    await Task.Delay(50 << retry);
                }
            }
        }
    }

    private static async Task<bool?> CheckLoginAsync(string agent, ProgramPath program, string cwd, CancellationToken token)
    {
        // WorkBuddy Code has no offline login status command. Only a successful sample proves connectivity.
        if (agent == "workbuddy") return null;
        var status = await AgentProcess.ExecuteAsync(program.Exe, cwd, ["auth", "status"], null, token);
        var text = status.Text + status.Error;
        return status.ExitCode == 0 && (text.Contains("登录成功") || text.Contains("已登录") ||
            text.Contains("Logged in", StringComparison.OrdinalIgnoreCase));
    }

    internal static LocalAgentException Failure(string text)
    {
        if (text.Contains("未登录") || text.Contains("请先登录") || text.Contains("login_required", StringComparison.OrdinalIgnoreCase)
            || text.Contains("not logged in", StringComparison.OrdinalIgnoreCase))
            return new LocalAgentException("请先登录对应的命令行工具。", true);
        if (text.Contains("额度已") || text.Contains("限流") || text.Contains("请求过于频繁")
            || text.Contains("rate_limit", StringComparison.OrdinalIgnoreCase) || text.Contains("quota exceeded", StringComparison.OrdinalIgnoreCase))
            return new LocalAgentException("该服务暂时限流或额度不足，已停止它的等待任务。", true);
        return new LocalAgentException("命令行工具未完成本次请求，请检查版本、网络与账号状态。");
    }

    internal sealed class ReplyReader(string agent, string cwd, IReadOnlyList<string> attachments)
    {
        private readonly HashSet<string> read = new(StringComparer.OrdinalIgnoreCase);
        private string? answer;
        private static string? Text(JsonElement item, string key) =>
            item.ValueKind == JsonValueKind.Object && item.TryGetProperty(key, out var value)
                && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

        private static LocalAgentException Blocked() => new("已停止本次请求。本地 Agent 请求了与本次任务无关的工具或文件。");

        private void CheckBlock(JsonElement block)
        {
            switch (Text(block, "type"))
            {
                case "text" or "thinking" or "redacted_thinking" or "image": return;
                case "tool_use" when agent == "doubao" && Text(block, "name") == "Read":
                    if (block.TryGetProperty("input", out var input) && Text(input, "file_path") is string file)
                    {
                        string path = Path.GetFullPath(file, cwd);
                        if (attachments.Contains(path, StringComparer.OrdinalIgnoreCase)) { read.Add(path); return; }
                        throw new LocalAgentException("豆包尝试读取本次附件之外的文件，已停止请求。");
                    }
                    break;
                case "tool_use": throw new LocalAgentException("当前操作只支持对话和查看随附图片，已拦截其他工具请求。");
                case "tool_result" when agent == "doubao" && read.Count > 0:
                    if (block.TryGetProperty("is_error", out var error) && error.ValueKind == JsonValueKind.True)
                        throw new LocalAgentException("命令行工具未能读取参考图。");
                    return;
            }
            throw Blocked();
        }

        public void Accept(string line)
        {
            using var json = JsonDocument.Parse(line);
            var evt = json.RootElement;
            switch (Text(evt, "type"))
            {
                case "system": return;
                case "stream_event":
                    var stream = evt.GetProperty("event");
                    if (stream.TryGetProperty("content_block", out var block)) CheckBlock(block);
                    if (stream.TryGetProperty("delta", out var delta) && Text(delta, "type") == "input_json_delta") throw Blocked();
                    return;
                case "assistant" or "user":
                    var content = evt.GetProperty("message").GetProperty("content");
                    if (content.ValueKind == JsonValueKind.String) return;
                    foreach (var part in content.EnumerateArray()) CheckBlock(part);
                    return;
                case "result":
                    if (answer != null || Text(evt, "subtype") != "success" ||
                        !evt.TryGetProperty("is_error", out var err) || err.ValueKind != JsonValueKind.False ||
                        (evt.TryGetProperty("permission_denials", out var denied) && denied.ValueKind == JsonValueKind.Array && denied.GetArrayLength() > 0))
                        throw Failure(line);
                    var result = evt.GetProperty("result");
                    answer = (agent == "doubao" && Text(result, "type") == "text" ? Text(result, "content") : Text(evt, "result"))?.Trim();
                    if (agent == "doubao" && answer == "出了点问题，请稍后重试。")
                        throw new LocalAgentException("豆包没有返回有效内容，请稍后重试。画布未自动重发。");
                    if (string.IsNullOrEmpty(answer) || answer.StartsWith("<tool_calls:", StringComparison.OrdinalIgnoreCase))
                        throw Failure(line);
                    return;
                default: throw Blocked();
            }
        }

        public string Finish()
        {
            if (string.IsNullOrWhiteSpace(answer)) throw new LocalAgentException("命令行工具未返回有效回复。");
            if (agent == "doubao" && read.Count != attachments.Count)
                throw new LocalAgentException("豆包未读取全部参考图，请检查附件后重试。");
            return answer;
        }
    }
}
