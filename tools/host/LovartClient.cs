#nullable enable
using System.Diagnostics;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace KaguyaCanvasHost;

// One short-lived, private stdio connection per canvas window. Only this class chooses RPCs and tools.
internal sealed class LovartClient
{
    private const string Connect = "请在本机 Codex 连接并授权 Lovart，然后刷新模型列表。";
    private const string Lost = "Lovart 回执不完整。如已提交，请先核对任务，画布未重新生成。";
    private readonly SemaphoreSlim gate = new(1);
    private Process? server;
    private string? thread;
    private int serial;
    private CancellationTokenSource? idle;
    private static readonly HttpClient download = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });

    internal void Stop()
    {
        // CancelAll can also be called on the UI thread during navigation.
        if (!gate.Wait(0)) return;
        try { Close(); }
        finally { gate.Release(); }
    }

    private void Close()
    {
        idle?.Cancel();
        idle?.Dispose();
        idle = null;
        thread = null;
        if (server == null) return;
        try
        {
            if (!server.HasExited)
            {
                try { server.StandardInput.Close(); } catch (IOException) { }
                if (!server.WaitForExit(500))
                {
                    server.Kill(entireProcessTree: true);
                    server.WaitForExit(1000);
                }
            }
        }
        catch (InvalidOperationException) { }
        catch (System.ComponentModel.Win32Exception) { }
        server.Dispose();
        if (work != null) RemoveEmpty(work);
        work = null;
        server = null;
    }

    private async Task ExpireAsync(CancellationToken token)
    {
        try
        {
            await Task.Delay(TimeSpan.FromMinutes(2), token);
            await gate.WaitAsync(token);
            try { if (!token.IsCancellationRequested) Close(); }
            finally { gate.Release(); }
        }
        catch (OperationCanceledException) { }
    }

    private async Task StartAsync(CancellationToken token)
    {
        string exe = CodexClient.FindProgram() ?? throw new LocalAgentException("未找到本机 Codex。", true);
        var dir = Directory.CreateTempSubdirectory("Kaguya-Lovart-");
        try
        {
            var listing = await AgentProcess.ExecuteAsync(exe, dir.FullName, ["mcp", "list", "--json"], null, token);
            if (listing.ExitCode != 0) throw new LocalAgentException(Connect, true);
            using var config = JsonDocument.Parse(listing.Text);
            var args = new List<string> { "app-server", "--stdio", "--disable", "apps", "--disable", "plugins" };
            bool found = false;
            foreach (var entry in config.RootElement.EnumerateArray())
            {
                if (!entry.GetProperty("enabled").GetBoolean()) continue;
                string name = Text(entry, "name");
                var transport = entry.GetProperty("transport");
                if (name == "lovart")
                {
                    found = Text(transport, "url").TrimEnd('/') == "https://lgw.lovart.ai/v1/openapi/mcp/widgets";
                    continue;
                }
                if (!Regex.IsMatch(name, @"^[a-zA-Z0-9_-]+\z")) throw new LocalAgentException("无法隔离其他 Codex 服务。");
                // A CLI override needs a valid transport even when the entry is disabled.
                string off = Text(transport, "type") == "stdio" ? "command=\"disabled\"" : "url=\"https://invalid.invalid\"";
                args.AddRange(["-c", $"mcp_servers.{name}={{enabled=false,{off}}}"]);
            }
            if (!found) throw new LocalAgentException(Connect, true);
            server = Process.Start(AgentProcess.Options(exe, dir.FullName, args)) ?? throw new LocalAgentException(Connect);
            work = dir;
            server.BeginErrorReadLine();
            await RpcAsync("initialize", new { clientInfo = new { name = "kaguya_canvas", version = "1.0" },
                capabilities = new { experimentalApi = true } }, token);
            await server.StandardInput.WriteLineAsync("{\"method\":\"initialized\"}".AsMemory(), token);
            var session = await RpcAsync("thread/start", new { ephemeral = true, cwd = dir.FullName, approvalPolicy = "never", sandbox = "read-only" }, token);
            thread = session.GetProperty("thread").GetProperty("id").GetString();
            var status = await RpcAsync("mcpServerStatus/list", new { threadId = thread, serverName = "lovart", detail = "toolsAndAuthOnly" }, token);
            if (!status.GetProperty("data").EnumerateArray().Any(item => Text(item, "name") == "lovart" &&
                item.GetProperty("tools").TryGetProperty("generate_image", out _))) throw new LocalAgentException(Connect, true);
        }
        finally { if (work != dir) RemoveEmpty(dir); }
    }

    private DirectoryInfo? work;
    private static void RemoveEmpty(DirectoryInfo dir)
    {
        try { dir.Delete(false); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    private static string Text(JsonElement item, string name) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String
            ? v.GetString() ?? "" : "";

    private async Task<JsonElement> RpcAsync(string method, object parameters, CancellationToken token)
    {
        int id = ++serial;
        var line = JsonSerializer.Serialize(new { id, method, @params = parameters });
        await server!.StandardInput.WriteLineAsync(line.AsMemory(), token);
        while (await server.StandardOutput.ReadLineAsync(token) is string response)
        {
            using var doc = JsonDocument.Parse(response);
            var root = doc.RootElement;
            if (!root.TryGetProperty("id", out var value)) continue;
            if (root.TryGetProperty("method", out _)) throw new LocalAgentException(Connect);
            if (value.GetInt32() != id || !root.TryGetProperty("result", out var result))
                throw new LocalAgentException(method == "mcpServer/tool/call" ? Lost : Connect);
            return result.Clone();
        }
        throw new LocalAgentException(thread == null ? "无法启动 Codex App Server，请检查 Codex 版本或 Lovart 授权。" : Lost);
    }

    private async Task<JsonElement> CallAsync(string tool, object arguments, CancellationToken token)
    {
        await gate.WaitAsync(token);
        try
        {
            idle?.Cancel();
            idle?.Dispose();
            idle = null;
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
            deadline.CancelAfter(TimeSpan.FromSeconds(90));
            if (server == null || server.HasExited)
            {
                if (server != null) Close();
                await StartAsync(deadline.Token);
            }
            var result = await RpcAsync("mcpServer/tool/call", new { threadId = thread, server = "lovart", tool, arguments }, deadline.Token);
            idle = new CancellationTokenSource();
            _ = ExpireAsync(idle.Token);
            if (!result.TryGetProperty("structuredContent", out var data))
                throw new LocalAgentException(tool == "generate_image" ? Lost : "Lovart 未能完成操作，请检查授权和模型参数。");
            if (result.TryGetProperty("isError", out var error) && error.ValueKind == JsonValueKind.True)
            {
                CheckResult(data);
                throw new LocalAgentException(tool == "generate_image" ? Lost : "请检查 Lovart 授权和模型参数。");
            }
            return data;
        }
        catch (Exception ex)
        {
            Close();
            if (ex is LocalAgentException || token.IsCancellationRequested) throw;
            throw new LocalAgentException(tool == "generate_image" ? Lost : "Lovart 连接失败，请检查本机 Codex 版本、网络和授权。");
        }
        finally { gate.Release(); }
    }

    private static string Identifier(string id)
    {
        if (!Regex.IsMatch(id, @"^[A-Za-z0-9_-]{1,128}\z")) throw new LocalAgentException(Lost);
        return id;
    }

    private static void CheckResult(JsonElement data)
    {
        if (Text(data, "status") is not ("failed" or "moderated" or "not_found")) return;
        string code = data.TryGetProperty("error", out var error) ? Text(error, "code") : "";
        throw code switch {
            "INSUFFICIENT_CREDITS" => new LocalAgentException("Lovart 积分不足，已停止排队。", true),
            "CONCURRENCY_LIMIT" => new LocalAgentException("Lovart 已达到并发上限，请等现有任务完成。", true),
            _ => new LocalAgentException(Text(data, "status") == "moderated" ? "Lovart 未通过内容审核。" :
                "Lovart 未完成任务，请核对模型、参数和项目记录。" + (Regex.IsMatch(code, @"^[A-Z0-9_]{1,48}\z") ? " (" + code + ")" : ""))
        };
    }

    internal async Task<object> RunAsync(string action, JsonElement request, CancellationToken token)
    {
        if (action == "lovartModels")
        {
            if (request.TryGetProperty("refresh", out var refresh) && refresh.ValueKind == JsonValueKind.True) Stop();
            var list = await CallAsync("list_models", new { kind = "image" }, token);
            return new { models = list.GetProperty("models").EnumerateArray().Where(m => Text(m, "kind") == "image")
                .Select(m => new { id = Text(m, "name"), name = Text(m, "display_name"), membersOnly = m.GetProperty("members_only").GetBoolean() }).ToArray() };
        }
        string project = Text(request, "project");
        if (project.Length > 0) Identifier(project);
        if (action == "lovartResult")
        {
            string task = Identifier(Text(request, "task"));
            var args = new { task_ids = new[] { task }, project_id = Identifier(project), include_images = false };
            while (true)
            {
                var status = await CallAsync("get_task_status", args, token);
                CheckResult(status);
                if (Text(status, "status") == "completed") break;
                if (Text(status, "status") != "pending") throw new LocalAgentException(Lost);
                int seconds = status.TryGetProperty("poll_after_seconds", out var delay) && delay.TryGetInt32(out int n) ? n : 3;
                await Task.Delay(TimeSpan.FromSeconds(Math.Clamp(seconds, 2, 20)), token);
            }
            var result = await CallAsync("get_task", args, token);
            CheckResult(result);
            if (Text(result, "project_id") != project) throw new LocalAgentException(Lost);
            return await OriginalAsync(result, token);
        }
        string model = Text(request, "model");
        if (!Regex.IsMatch(model, @"^[A-Za-z0-9_-][A-Za-z0-9_./:-]{0,180}\z")) throw new LocalAgentException("Lovart 模型名称无效。");
        if (action == "lovartDescribe")
        {
            var modelInfo = await CallAsync("describe_model", new { model }, token);
            if (Text(modelInfo, "model") != model) throw new LocalAgentException("请刷新 Lovart 列表并重新选择模型。");
            return new { schema = modelInfo.GetProperty("schema") };
        }
        if (action == "lovartCheck")
        {
            var credits = await CallAsync("get_credits", new { }, token);
            return new { limit = credits.GetProperty("concurrency_limit").GetInt32() };
        }
        if (action != "lovartSubmit") throw new LocalAgentException("无效的 Lovart 请求。");
        string prompt = Text(request, "prompt");
        if (string.IsNullOrWhiteSpace(prompt)) throw new LocalAgentException("请输入提示词。");
        var fields = new Dictionary<string, object> { ["model"] = model, ["prompt"] = prompt, ["n"] = 1 };
        string ratio = Text(request, "ratio");
        if (ratio.Length > 0) fields["aspect_ratio"] = ratio;
        var options = new Dictionary<string, object>();
        foreach (string key in new[] { "resolution", "size", "quality", "mode" })
        {
            string value = Text(request, key);
            if (value.Length > 0) options[key] = value;
        }
        if (request.TryGetProperty("transparent", out var transparent) && transparent.ValueKind == JsonValueKind.True)
            options["transparent_background"] = true;
        if (options.Count > 0) fields["params"] = options;
        var refs = new List<string>();
        foreach (var item in request.GetProperty("images").EnumerateArray())
        {
            var (type, bytes) = AgentProcess.ReadAttachment(item.GetString() ?? "");
            var upload = new Dictionary<string, string> { ["filename"] = $"ref-{refs.Count}.{type}", ["data_base64"] = Convert.ToBase64String(bytes) };
            if (project.Length > 0) upload["project_id"] = project;
            var file = await CallAsync("upload_asset", upload, token);
            project = Identifier(Text(file, "project_id"));
            refs.Add(Asset(Text(file, "url")).AbsoluteUri);
        }
        if (refs.Count > 0) fields["ref_images"] = refs;
        if (project.Length > 0) fields["project_id"] = project;
        var submission = await CallAsync("generate_image", fields, token);
        CheckResult(submission);
        if (Text(submission, "status") == "completed") return await OriginalAsync(submission, token);
        if (Text(submission, "status") != "pending" || !submission.TryGetProperty("task_ids", out var ids) ||
            ids.GetArrayLength() != 1) throw new LocalAgentException(Lost);
        return new { task = Identifier(ids[0].GetString() ?? ""), project = Identifier(Text(submission, "project_id")) };
    }

    private static Uri Asset(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) || uri.Scheme != "https" || !uri.IsDefaultPort ||
            uri.UserInfo.Length > 0 || !uri.IdnHost.EndsWith(".lovart.ai", StringComparison.OrdinalIgnoreCase))
            throw new LocalAgentException("Lovart 原图地址无效，请核对项目。");
        return uri;
    }

    private static async Task<object> OriginalAsync(JsonElement result, CancellationToken token)
    {
        const string failed = "Lovart 已生成，原图下载失败。请取回原图或在 Lovart 核对项目。";
        try
        {
            string project = Identifier(Text(result, "project_id"));
            var images = result.GetProperty("artifacts").EnumerateArray().Where(a => Text(a, "type") == "image").ToArray();
            if (images.Length != 1) throw new LocalAgentException(failed);
            using var reply = await download.GetAsync(Asset(Text(images[0], "url")), HttpCompletionOption.ResponseHeadersRead, token);
            reply.EnsureSuccessStatusCode();
            await reply.Content.LoadIntoBufferAsync(AgentProcess.MaxImageBytes, token);
            var bytes = await reply.Content.ReadAsByteArrayAsync(token);
            string mime = bytes.AsSpan().StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }) ? "png" :
                bytes.AsSpan().StartsWith(new byte[] { 255, 216, 255 }) ? "jpeg" :
                bytes.Length > 12 && bytes.AsSpan().StartsWith("RIFF"u8) && bytes.AsSpan(8).StartsWith("WEBP"u8) ? "webp" : "";
            if (mime == "") throw new LocalAgentException(failed);
            return new { project, image = Convert.ToBase64String(bytes), mime };
        }
        catch (Exception) when (!token.IsCancellationRequested) { throw new LocalAgentException(failed); }
    }
}
