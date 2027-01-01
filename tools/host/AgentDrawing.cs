#nullable enable
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace KaguyaCanvasHost;

internal static class AgentDrawing
{
    private static readonly HttpClient ImageClient = new(new HttpClientHandler
    {
        AllowAutoRedirect = false, UseCookies = false
    }) { MaxResponseContentBufferSize = AgentProcess.MaxImageBytes, Timeout = TimeSpan.FromSeconds(60) };

    private static string? Text(JsonElement item, string key) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(key, out var value)
            && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static LocalAgentException Missing(string name) =>
        new($"没有取到本次生成的单张原图。请先在{name}核对结果，画布未自动重试。");

    private static LocalAgentException Blocked() =>
        new("生图工具请求了其他操作、文件或重复生成，已停止本次任务。");

    private static string Png(byte[] bytes, string name)
    {
        if (bytes.Length is < 24 or > AgentProcess.MaxImageBytes ||
            !bytes.AsSpan(0, 8).SequenceEqual(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }))
            throw Missing(name);
        return Convert.ToBase64String(bytes);
    }

    private static void RequireSuccess(JsonElement evt)
    {
        if (Text(evt, "subtype") != "success" || !evt.TryGetProperty("is_error", out var error) ||
            error.ValueKind != JsonValueKind.False ||
            (evt.TryGetProperty("permission_denials", out var denied) && denied.GetArrayLength() != 0))
            throw ChatAgentClient.Failure(evt.GetRawText());
    }

    internal static async Task<string> DoubaoAsync(string exe, string launchDir, string cwd, string prompt,
        IReadOnlyList<string> attachments, CancellationToken token)
    {
        var args = new[] { "-C", cwd, "--model", "seed-2-2-preview", "--permission-mode", "ask_always",
            "-p", "-", "--output-format", "stream-json" };
        string brief = "请用豆包自带的 image_gen 生图工具，可以使用内置绘图技能。只生成一张图片，直接交付本次生成的原图。"
            + (attachments.Count > 0 ? "先按顺序直接用 Read 逐个查看上方附件，文件就在当前目录，使用列出的相对文件名。"
                + "不要用 Glob、搜索目录或找其他文件。然后按照所附参考图和下方要求用内置生图工具出图。" : "")
            + "不要执行命令、访问其他文件或用代码绘图。不要重试。以下是画面要求：\n" + prompt.Trim();
        string input = string.Concat(attachments.Select(path => "@" + Path.GetFileName(path) + "\n")) + brief;
        var reader = new DoubaoTurn(cwd, attachments);
        var run = await AgentProcess.ExecuteAsync(exe, launchDir, args, input + "\n", token, (line, _) => reader.Accept(line));
        if (run.ExitCode != 0) throw ChatAgentClient.Failure(run.Error);
        // A successful stream may contain only a caption. Export exactly this new session, never the most recent one.
        var export = await AgentProcess.ExecuteAsync(exe, launchDir, ["--export", reader.Finish()], null, token);
        if (export.ExitCode != 0) throw Missing("豆包");
        Uri uri = DoubaoAttachment(export.Text, brief);
        try
        {
            using var response = await ImageClient.GetAsync(uri, token);
            if (!response.IsSuccessStatusCode || response.Content.Headers.ContentType?.MediaType != "image/png")
                throw Missing("豆包");
            return Png(await response.Content.ReadAsByteArrayAsync(token), "豆包");
        }
        catch (HttpRequestException) { throw Missing("豆包"); }
        catch (OperationCanceledException) when (!token.IsCancellationRequested) { throw Missing("豆包"); }
    }

    internal sealed class DoubaoTurn(string cwd, IReadOnlyList<string> attachments)
    {
        private readonly HashSet<string> read = new(StringComparer.OrdinalIgnoreCase);
        private string? session;
        private bool complete;
        private int generated;

        public void Accept(string line)
        {
            using var message = JsonDocument.Parse(line);
            var evt = message.RootElement;
            if (complete) throw Missing("豆包");
            switch (Text(evt, "type"))
            {
                case "system" when Text(evt, "subtype") == "init":
                    if (session != null || Text(evt, "session_id") is not string id ||
                        !Regex.IsMatch(id, @"\A[0-9]{1,32}\z")) throw Missing("豆包");
                    session = id;
                    return;
                case "system": return;
                case "stream_event":
                    var stream = evt.GetProperty("event");
                    if (stream.TryGetProperty("content_block", out var block) && Text(block, "type") == "tool_use")
                        CheckTool(block);
                    return;
                case "assistant" or "user":
                    var content = evt.GetProperty("message").GetProperty("content");
                    if (content.ValueKind == JsonValueKind.Array)
                        foreach (var part in content.EnumerateArray())
                        {
                            if (Text(part, "type") == "tool_use") CheckTool(part);
                            if (Text(part, "type") == "tool_result" && part.TryGetProperty("is_error", out var err)
                                && err.ValueKind == JsonValueKind.True) throw Missing("豆包");
                        }
                    return;
                case "result":
                    RequireSuccess(evt);
                    if (session == null || Text(evt, "session_id") != session) throw Missing("豆包");
                    complete = true;
                    return;
                default: throw Blocked();
            }
        }

        private void CheckTool(JsonElement block)
        {
            switch (Text(block, "name"))
            {
                case "Read":
                    if (Text(block.GetProperty("input"), "file_path") is string path)
                    {
                        string full = Path.GetFullPath(path, cwd);
                        if (attachments.Contains(full, StringComparer.OrdinalIgnoreCase))
                        {
                            read.Add(full);
                            return;
                        }
                    }
                    break;
                case "image_gen" or "image_edit":
                    if (++generated == 1) return;
                    break;
            }
            throw Blocked();
        }

        public string Finish()
        {
            if (!complete || session == null) throw Missing("豆包");
            if (read.Count != attachments.Count)
                throw new LocalAgentException("豆包未读取全部参考图。请先核对结果，画布未自动重试。");
            return session;
        }
    }

    internal static Uri DoubaoAttachment(string json, string brief)
    {
        using var doc = JsonDocument.Parse(json);
        var turns = doc.RootElement;
        if (turns.ValueKind != JsonValueKind.Array || turns.GetArrayLength() != 1 ||
            Text(turns[0], "query") is not string query ||
            !query.Trim().ReplaceLineEndings("\n").EndsWith(brief.ReplaceLineEndings("\n"), StringComparison.Ordinal) ||
            Text(turns[0], "response") is not string reply)
            throw Missing("豆包");
        var images = Regex.Matches(reply, @"\[Image\]\((https://[^\s()]+)\)");
        if (images.Count != 1 || !Uri.TryCreate(images[0].Groups[1].Value, UriKind.Absolute, out var uri) ||
            uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort || uri.UserInfo != "" || uri.Fragment != "" ||
            !Regex.IsMatch(uri.IdnHost, @"\Ap[0-9]+-flow-imagex-sign\.byteimg\.com\z") ||
            !uri.AbsolutePath.Contains("/rc_gen_image/", StringComparison.Ordinal) ||
            !uri.Query.Contains("x-signature=", StringComparison.Ordinal))
            throw Missing("豆包");
        return uri;
    }

    internal static async Task<string> WorkBuddyAsync(ChatAgentClient.ProgramPath program, string cwd,
        string prompt, IReadOnlyList<string> attachments, CancellationToken token)
    {
        if (attachments.Count > 5)
            throw new LocalAgentException("WorkBuddy 的 HY Image 3.5 一次最多使用 5 张参考图，请减少后再试。");
        var args = new List<string>();
        if (program.Script != null) args.Add(program.Script);
        args.AddRange(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
            "--max-turns", "3", "--no-session-persistence", "--tools", "NoDefer(ImageGen)",
            "--strict-mcp-config", "--mcp-config", "{\"mcpServers\":{}}", "--setting-sources", "",
            "--settings", "{\"disableAllHooks\":true}", "--permission-mode", "default",
            "--text-to-image-model", "hy-image-3.5", "--image-to-image-model", "hy-image-3.5",
            "--append-system-prompt", "Use only ImageGen once, model hy-image-3.5, name canvas, output_dir set to the current working directory. No commands, external files or retries."]);
        var init = JsonSerializer.Serialize(new { type = "control_request", request_id = "init", request = new { subtype = "initialize", hasPrompt = true } });
        var turn = new WorkBuddyTurn(cwd, prompt, attachments);
        try
        {
            var run = await AgentProcess.ExecuteAsync(program.Exe, cwd, args, init + "\n", token, turn.Accept, interactive: true);
            if (run.ExitCode != 0) throw ChatAgentClient.Failure(run.Error);
            return await turn.ReadAsync(token);
        }
        finally { turn.Cleanup(); }
    }

    // Inspect the actual tool arguments before authorizing a single call. Never approve ImageGen globally.
    internal sealed class WorkBuddyTurn(string cwd, string prompt, IReadOnlyList<string> attachments)
    {
        private bool ready, approved, complete;
        private string? toolId, output;

        public void Accept(string line, StreamWriter stdin)
        {
            using var message = JsonDocument.Parse(line);
            var evt = message.RootElement;
            if (complete) throw Missing("WorkBuddy");
            switch (Text(evt, "type"))
            {
                case "control_response":
                    var init = evt.GetProperty("response");
                    if (ready || Text(init, "request_id") != "init" || Text(init, "subtype") != "success") throw Blocked();
                    ready = true;
                    string content = "请直接调用一次 ImageGen，model 为 hy-image-3.5，name 为 canvas，output_dir 为当前工作目录。"
                        + (attachments.Count == 0 ? "不传 images。" : "使用以下全部参考图，images 依次为 "
                            + JsonSerializer.Serialize(attachments.Select(a => Path.GetFileName(a))) + "。")
                        + "只生成一张，禁止其他工具和重试。画面要求：\n" + prompt;
                    stdin.WriteLine(JsonSerializer.Serialize(new { type = "user", message = new { role = "user", content } }));
                    return;
                case "system": return;
                case "assistant" or "user":
                    var parts = evt.GetProperty("message").GetProperty("content");
                    if (parts.ValueKind == JsonValueKind.String) return;
                    foreach (var part in parts.EnumerateArray())
                    {
                        switch (Text(part, "type"))
                        {
                            case "text" or "thinking" or "redacted_thinking": break;
                            case "tool_use" when ready && toolId == null && Text(part, "name") == "ImageGen":
                                toolId = Text(part, "id");
                                if (string.IsNullOrEmpty(toolId)) throw Blocked();
                                break;
                            case "tool_result" when approved && output == null && Text(part, "tool_use_id") == toolId:
                                if (part.TryGetProperty("is_error", out var err) && err.ValueKind == JsonValueKind.True)
                                    throw ChatAgentClient.Failure(line);
                                output = ParseOutput(part.GetProperty("content"));
                                break;
                            default: throw Blocked();
                        }
                    }
                    return;
                case "control_request":
                    var request = evt.GetProperty("request");
                    if (!ready || approved || toolId == null || Text(request, "subtype") != "can_use_tool" ||
                        Text(request, "tool_name") != "ImageGen" || Text(request, "tool_use_id") != toolId ||
                        Text(evt, "request_id") is not string id) throw Blocked();
                    CheckInput(request.GetProperty("input"));
                    approved = true;
                    stdin.WriteLine(JsonSerializer.Serialize(new { type = "control_response", response = new {
                        subtype = "success", request_id = id, response = new { tool_use_id = toolId, allowed = true }
                    } }));
                    return;
                case "result":
                    stdin.Close();
                    RequireSuccess(evt);
                    complete = true;
                    return;
                default: throw Blocked();
            }
        }

        private void CheckInput(JsonElement input)
        {
            if (Text(input, "model") is string model && model != "hy-image-3.5" ||
                Text(input, "name") is not string name || !Regex.IsMatch(name, @"\A[a-zA-Z0-9_-]{1,80}(\.png)?\z") ||
                Text(input, "output_dir") is not string path || !SamePath(path, cwd) ||
                input.TryGetProperty("list_models", out var listing) && listing.ValueKind != JsonValueKind.False)
                throw Blocked();
            int index = 0;
            if (input.TryGetProperty("images", out var images))
            {
                if (images.ValueKind != JsonValueKind.Array) throw Blocked();
                foreach (var item in images.EnumerateArray())
                    if (index >= attachments.Count || item.GetString() is not string refPath ||
                        !SamePath(refPath, attachments[index++])) throw Blocked();
            }
            if (index != attachments.Count) throw Blocked();
        }

        private bool SamePath(string value, string expected) =>
            Path.TrimEndingDirectorySeparator(Path.GetFullPath(value, cwd)).Equals(expected, StringComparison.OrdinalIgnoreCase);

        private string ParseOutput(JsonElement parts)
        {
            string? text = parts.ValueKind == JsonValueKind.String ? parts.GetString() :
                parts.ValueKind == JsonValueKind.Array && parts.GetArrayLength() == 1 ? Text(parts[0], "text") : null;
            if (text == null) throw Missing("WorkBuddy");
            using var result = JsonDocument.Parse(text);
            var root = result.RootElement;
            if (Text(root, "type") != "image_gen_tool_result" || Text(root, "status") != "completed" ||
                Text(root, "mode") != (attachments.Count == 0 ? "generate" : "edit") ||
                !root.TryGetProperty("images", out var images) || images.GetArrayLength() != 1 ||
                Text(images[0], "localPath") is not string path) throw Missing("WorkBuddy");
            string full = Path.GetFullPath(path, cwd);
            if (!cwd.Equals(Path.GetDirectoryName(full), StringComparison.OrdinalIgnoreCase) ||
                !Regex.IsMatch(Path.GetFileName(full), @"\A[a-zA-Z0-9_-]+\.png\z", RegexOptions.IgnoreCase) ||
                attachments.Contains(full, StringComparer.OrdinalIgnoreCase))
                throw Missing("WorkBuddy");
            return full;
        }

        private bool IsOutputFile() => output != null && File.Exists(output) &&
            (File.GetAttributes(cwd) & FileAttributes.ReparsePoint) == 0 &&
            (File.GetAttributes(output) & FileAttributes.ReparsePoint) == 0;

        public async Task<string> ReadAsync(CancellationToken token)
        {
            if (!complete || !IsOutputFile()) throw Missing("WorkBuddy");
            using var stream = File.Open(output!, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (stream.Length is < 24 or > AgentProcess.MaxImageBytes) throw Missing("WorkBuddy");
            byte[] bytes = new byte[stream.Length];
            await stream.ReadExactlyAsync(bytes, token);
            return Png(bytes, "WorkBuddy");
        }

        public void Cleanup()
        {
            try { if (IsOutputFile()) File.Delete(output!); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        }
    }
}
