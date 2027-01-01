using System.Collections.Concurrent;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace KaguyaCanvasHost;

internal sealed partial class CanvasForm
{
    private HttpListener? _mcpServer;
    private int _mcpPort = 38439;
    private int _mcpRequestedPort = 38439;
    private bool _mcpEnabled = false;
    private string _mcpStatus = "stopped";
    private string _mcpStatusMessage = string.Empty;
    private string _mcpAuthToken = string.Empty;
    private readonly object _mcpLifecycleLock = new();
    private readonly ConcurrentDictionary<string, TaskCompletionSource<string>> _pendingMcpRequests = new(StringComparer.Ordinal);

    private object GetMcpStatusPayload()
    {
        lock (_mcpLifecycleLock)
        {
            bool running = _mcpServer != null && _mcpServer.IsListening;
            return new
            {
                enabled = _mcpEnabled,
                running,
                requestedPort = _mcpRequestedPort,
                actualPort = running ? _mcpPort : _mcpRequestedPort,
                status = _mcpStatus,
                message = _mcpStatusMessage,
                authConfigured = !string.IsNullOrWhiteSpace(_mcpAuthToken),
                endpointUrl = running ? $"http://127.0.0.1:{_mcpPort}/mcp" : string.Empty
            };
        }
    }

    private void StopMcpServer()
    {
        lock (_mcpLifecycleLock)
        {
            try
            {
                _mcpServer?.Stop();
                _mcpServer?.Close();
            }
            catch { }
            finally
            {
                _mcpServer = null;
            }
            _mcpStatus = "stopped";
            _mcpStatusMessage = "MCP service stopped";
        }
        foreach (var kvp in _pendingMcpRequests)
        {
            if (_pendingMcpRequests.TryRemove(kvp.Key, out var tcs))
            {
                tcs.TrySetCanceled();
            }
        }
    }

    private object ConfigureMcpServer(bool enabled, int requestedPort, string authToken)
    {
        int clampedPort = Math.Clamp(requestedPort, 1024, 65535);
        lock (_mcpLifecycleLock)
        {
            if (!string.IsNullOrWhiteSpace(authToken))
            {
                _mcpAuthToken = authToken.Trim();
            }
            else if (string.IsNullOrWhiteSpace(_mcpAuthToken))
            {
                _mcpAuthToken = Guid.NewGuid().ToString("N");
            }
            try
            {
                _mcpServer?.Stop();
                _mcpServer?.Close();
            }
            catch { }
            finally
            {
                _mcpServer = null;
            }

            _mcpEnabled = enabled;
            _mcpRequestedPort = clampedPort;

            if (!enabled)
            {
                _mcpPort = clampedPort;
                _mcpStatus = "stopped";
                _mcpStatusMessage = "MCP service disabled";
                return GetMcpStatusPayload();
            }

            string lastError = string.Empty;
            for (int offset = 0; offset <= 20; offset++)
            {
                int candidatePort = clampedPort + offset;
                if (candidatePort > 65535) break;
                HttpListener? listener = null;
                try
                {
                    listener = new HttpListener();
                    listener.Prefixes.Add($"http://127.0.0.1:{candidatePort}/");
                    listener.Start();
                    _mcpServer = listener;
                    _mcpPort = candidatePort;
                    if (offset == 0)
                    {
                        _mcpStatus = "running";
                        _mcpStatusMessage = $"MCP listening on 127.0.0.1:{candidatePort}";
                    }
                    else
                    {
                        _mcpStatus = "fallback";
                        _mcpStatusMessage = $"Port {clampedPort} in use, auto-shifted to {candidatePort}";
                    }
                    _mcpServer.BeginGetContext(new AsyncCallback(OnMcpHttpRequestReceived), listener);
                    return GetMcpStatusPayload();
                }
                catch (Exception ex)
                {
                    lastError = ex.Message;
                    try { listener?.Close(); } catch { }
                }
            }

            _mcpStatus = "error";
            _mcpStatusMessage = $"Failed to bind MCP port {clampedPort}..{Math.Min(65535, clampedPort + 20)}: {lastError}";
            return GetMcpStatusPayload();
        }
    }

    private static bool IsAllowedMcpHost(string? hostHeader)
    {
        if (string.IsNullOrWhiteSpace(hostHeader)) return false;
        string hostOnly = hostHeader.Trim();
        int colonIdx = hostOnly.LastIndexOf(':');
        if (colonIdx > 0 && !hostOnly.EndsWith("]", StringComparison.Ordinal))
        {
            hostOnly = hostOnly[..colonIdx];
        }
        return hostOnly.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase)
            || hostOnly.Equals("localhost", StringComparison.OrdinalIgnoreCase)
            || hostOnly.Equals("[::1]", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsAllowedMcpOrigin(string? originHeader)
    {
        // Reject any browser cross-origin request (including Origin: null from sandboxed iframes).
        // Native MCP clients do not send an Origin header.
        return string.IsNullOrWhiteSpace(originHeader);
    }

    private bool IsValidMcpBearerToken(string? authHeader)
    {
        string expectedToken;
        lock (_mcpLifecycleLock)
        {
            expectedToken = _mcpAuthToken;
        }
        if (string.IsNullOrWhiteSpace(expectedToken) || string.IsNullOrWhiteSpace(authHeader))
        {
            return false;
        }
        string trimmed = authHeader.Trim();
        const string prefix = "Bearer ";
        if (!trimmed.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }
        string providedToken = trimmed[prefix.Length..].Trim();
        if (string.IsNullOrEmpty(providedToken))
        {
            return false;
        }
        byte[] providedBytes = Encoding.UTF8.GetBytes(providedToken);
        byte[] expectedBytes = Encoding.UTF8.GetBytes(expectedToken);
        return CryptographicOperations.FixedTimeEquals(providedBytes, expectedBytes);
    }

    private async void OnMcpHttpRequestReceived(IAsyncResult result)
    {
        HttpListener? listener = result.AsyncState as HttpListener;
        if (listener == null || !listener.IsListening) return;

        HttpListenerContext context;
        try
        {
            context = listener.EndGetContext(result);
        }
        catch
        {
            return;
        }

        try
        {
            if (listener.IsListening)
            {
                listener.BeginGetContext(new AsyncCallback(OnMcpHttpRequestReceived), listener);
            }
        }
        catch { }

        HttpListenerRequest request = context.Request;
        HttpListenerResponse response = context.Response;

        try
        {
            string? origin = request.Headers["Origin"];
            string? host = request.Headers["Host"];
            if (!IsAllowedMcpHost(host) || !IsAllowedMcpOrigin(origin))
            {
                await WriteMcpJsonResponseAsync(response, 403, "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32000,\"message\":\"Forbidden origin or host\"}}");
                return;
            }

            string path = request.Url?.AbsolutePath ?? "/";
            if (request.HttpMethod == "GET" && path.Equals("/health", StringComparison.OrdinalIgnoreCase))
            {
                await WriteMcpJsonResponseAsync(response, 200, JsonSerializer.Serialize(new
                {
                    ok = true,
                    service = "kaguya-canvas-mcp",
                    port = _mcpPort,
                    status = _mcpStatus
                }));
                return;
            }

            if (path.Equals("/mcp", StringComparison.OrdinalIgnoreCase))
            {
                if (!IsValidMcpBearerToken(request.Headers["Authorization"]))
                {
                    response.Headers["WWW-Authenticate"] = "Bearer realm=\"kaguya-canvas-mcp\"";
                    await WriteMcpJsonResponseAsync(response, 401, "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32001,\"message\":\"Unauthorized: invalid or missing Bearer token\"}}");
                    return;
                }

                if (request.HttpMethod == "DELETE")
                {
                    response.StatusCode = 200;
                    response.Close();
                    return;
                }

                if (request.HttpMethod == "GET")
                {
                    response.StatusCode = 405;
                    response.Close();
                    return;
                }

                if (request.HttpMethod == "POST")
                {
                    string contentType = request.ContentType ?? string.Empty;
                    if (!contentType.Contains("application/json", StringComparison.OrdinalIgnoreCase))
                    {
                        await WriteMcpJsonResponseAsync(response, 415, "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32600,\"message\":\"Unsupported Media Type: expected application/json\"}}");
                        return;
                    }
                    string bodyText;
                using (var reader = new StreamReader(request.InputStream, request.ContentEncoding ?? Encoding.UTF8))
                {
                    bodyText = await reader.ReadToEndAsync();
                }

                if (string.IsNullOrWhiteSpace(bodyText))
                {
                    await WriteMcpJsonResponseAsync(response, 400, "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32700,\"message\":\"Empty request body\"}}");
                    return;
                }

                using JsonDocument rpcDoc = JsonDocument.Parse(bodyText);
                JsonElement root = rpcDoc.RootElement;
                if (root.ValueKind != JsonValueKind.Object)
                {
                    await WriteMcpJsonResponseAsync(response, 400, "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32600,\"message\":\"Invalid Request: expected JSON object\"}}");
                    return;
                }

                bool hasId = root.TryGetProperty("id", out JsonElement idElem);
                string idJson = hasId ? idElem.GetRawText() : "null";
                string method = ReadJsonString(root, "method");

                if (!hasId)
                {
                    // JSON-RPC notification (e.g. notifications/initialized)
                    response.StatusCode = 202;
                    response.Close();
                    return;
                }

                if (method == "initialize")
                {
                    string initResult = JsonSerializer.Serialize(new
                    {
                        protocolVersion = "2024-11-05",
                        capabilities = new
                        {
                            tools = new { listChanged = false }
                        },
                        serverInfo = new
                        {
                            name = "kaguya-canvas",
                            version = BuildConfig.CanvasVersion
                        }
                    });
                    await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"result\":{initResult}}}");
                    return;
                }

                if (method == "ping")
                {
                    await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"result\":{{}}}}");
                    return;
                }

                if (method == "tools/list")
                {
                    string bridgeResult = await SendMcpBridgeRequestAsync("tools_list", "{}", 15000);
                    await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"result\":{bridgeResult}}}");
                    return;
                }

                if (method == "tools/call")
                {
                    if (!root.TryGetProperty("params", out JsonElement paramsElem) || paramsElem.ValueKind != JsonValueKind.Object)
                    {
                        await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"error\":{{\"code\":-32602,\"message\":\"Invalid or missing params\"}}}}");
                        return;
                    }
                    string toolName = ReadJsonString(paramsElem, "name");
                    string argsJson = (paramsElem.TryGetProperty("arguments", out JsonElement argsElem) && argsElem.ValueKind == JsonValueKind.Object)
                        ? argsElem.GetRawText()
                        : "{}";

                    if (toolName == "capture_canvas_screenshot")
                    {
                        string screenshotResultJson = await CaptureMcpScreenshotResultAsync();
                        // Record in frontend MCP operation log asynchronously (swallow errors safely)
                        _ = SendMcpBridgeRequestAsync("record_external_log", JsonSerializer.Serialize(new
                        {
                            toolName = "capture_canvas_screenshot",
                            summary = "Capture canvas WebView2 screenshot",
                            status = "success"
                        }), 5000).ContinueWith(_ => { }, TaskContinuationOptions.OnlyOnFaulted);
                        await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"result\":{screenshotResultJson}}}");
                        return;
                    }

                    string callPayloadJson;
                    using (JsonDocument argsDoc = JsonDocument.Parse(argsJson))
                    {
                        callPayloadJson = JsonSerializer.Serialize(new
                        {
                            name = toolName,
                            arguments = argsDoc.RootElement
                        });
                    }
                    string toolResultJson = await SendMcpBridgeRequestAsync("tools_call", callPayloadJson, 120000);
                    await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"result\":{toolResultJson}}}");
                    return;
                }

                    string errMsg = JsonSerializer.Serialize($"Method not found: {method}");
                    await WriteMcpJsonResponseAsync(response, 200, $"{{\"jsonrpc\":\"2.0\",\"id\":{idJson},\"error\":{{\"code\":-32601,\"message\":{errMsg}}}}}");
                    return;
                }
            }

            response.StatusCode = 404;
            response.Close();
        }
        catch (Exception ex)
        {
            try
            {
                string errMsg = JsonSerializer.Serialize(ex.Message);
                await WriteMcpJsonResponseAsync(response, 500, $"{{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{{\"code\":-32603,\"message\":{errMsg}}}}}");
            }
            catch
            {
                try { response.Close(); } catch { }
            }
        }
    }

    private static async Task WriteMcpJsonResponseAsync(HttpListenerResponse response, int statusCode, string json)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(json);
        response.StatusCode = statusCode;
        response.ContentType = "application/json; charset=utf-8";
        response.ContentLength64 = bytes.Length;
        await response.OutputStream.WriteAsync(bytes, 0, bytes.Length);
        response.Close();
    }

    private async Task<string> SendMcpBridgeRequestAsync(string kind, string payloadJson, int timeoutMs)
    {
        string callId = "mcp_" + Guid.NewGuid().ToString("N");
        var tcs = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pendingMcpRequests[callId] = tcs;

        try
        {
            using var doc = JsonDocument.Parse(payloadJson);
            JsonElement cloned = doc.RootElement.Clone();
            if (IsDisposed || Disposing || !IsHandleCreated)
            {
                throw new InvalidOperationException("Canvas window is not ready.");
            }

            BeginInvoke(new Action(() =>
            {
                if (IsDisposed || Disposing || webView.CoreWebView2 == null)
                {
                    tcs.TrySetException(new InvalidOperationException("Canvas WebView2 is not ready."));
                    return;
                }
                SendNativeEvent("mcpBridgeRequest", new
                {
                    callId,
                    kind,
                    payload = cloned
                });
            }));

            using var cts = new CancellationTokenSource(timeoutMs);
            using (cts.Token.Register(() => tcs.TrySetException(new TimeoutException($"MCP bridge timeout ({timeoutMs}ms)"))))
            {
                return await tcs.Task;
            }
        }
        finally
        {
            _pendingMcpRequests.TryRemove(callId, out _);
        }
    }

    private async Task<string> CaptureMcpScreenshotResultAsync()
    {
        if (IsDisposed || Disposing || !IsHandleCreated)
        {
            return JsonSerializer.Serialize(new
            {
                isError = true,
                content = new object[] { new { type = "text", text = "Canvas window is not available." } }
            });
        }

        string callId = "mcp_shot_" + Guid.NewGuid().ToString("N");
        var tcs = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pendingMcpRequests[callId] = tcs;
        try
        {
            BeginInvoke(new Action(async () =>
            {
                try
                {
                    if (IsDisposed || Disposing || webView.IsDisposed || webView.CoreWebView2 == null)
                    {
                        tcs.TrySetResult(JsonSerializer.Serialize(new
                        {
                            isError = true,
                            content = new object[] { new { type = "text", text = "WebView2 is not initialized." } }
                        }));
                        return;
                    }
                    using var ms = new MemoryStream();
                    await webView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, ms);
                    string base64 = Convert.ToBase64String(ms.ToArray());
                    tcs.TrySetResult(JsonSerializer.Serialize(new
                    {
                        content = new object[]
                        {
                            new { type = "image", data = base64, mimeType = "image/png" },
                            new { type = "text", text = $"Captured canvas screenshot ({webView.Width}x{webView.Height})" }
                        }
                    }));
                }
                catch (Exception ex)
                {
                    tcs.TrySetResult(JsonSerializer.Serialize(new
                    {
                        isError = true,
                        content = new object[] { new { type = "text", text = $"Screenshot failed: {ex.Message}" } }
                    }));
                }
            }));

            using var cts = new CancellationTokenSource(15000);
            using (cts.Token.Register(() => tcs.TrySetResult(JsonSerializer.Serialize(new
            {
                isError = true,
                content = new object[] { new { type = "text", text = "Screenshot capture timed out (15000ms)." } }
            }))))
            {
                return await tcs.Task;
            }
        }
        finally
        {
            _pendingMcpRequests.TryRemove(callId, out _);
        }
    }
}
