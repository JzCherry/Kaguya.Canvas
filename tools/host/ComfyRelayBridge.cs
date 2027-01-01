using System.Collections.Concurrent;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace KaguyaCanvasHost;

internal sealed partial class CanvasForm
{
    private sealed class RelayJobEntry
    {
        public string PromptId { get; init; } = string.Empty;
        public int Port { get; init; }
        public string NodeId { get; init; } = string.Empty;
        public string TabId { get; init; } = string.Empty;
        public int OutputWidth { get; init; }
        public int OutputHeight { get; init; }
        public volatile string Status = "running"; // running | success | error

        public bool TryFail(string message)
        {
            lock (this)
            {
                if (Status != "running") return false;
                Error = message;
                Status = "error";
                return true;
            }
        }
        public string Error { get; set; } = string.Empty;
        public string OutputFilename { get; set; } = string.Empty;
        public DateTime CreatedAtUtc { get; init; } = DateTime.UtcNow;
    }

    private sealed class RelayPortEntry
    {
        public int Port { get; init; }
        public HttpListener? Listener { get; set; }
        public string NodeId { get; init; } = string.Empty;
        public string TabId { get; init; } = string.Empty;
        public string Title { get; set; } = "转接";
        public string Model { get; set; } = string.Empty;
        public string ModelName { get; set; } = string.Empty;
        public string Status { get; set; } = "stopped"; // running | conflict | stopped
        public string Error { get; set; } = string.Empty;
        public readonly object DataLock = new();
        public readonly Dictionary<string, byte[]> Uploads = new(StringComparer.OrdinalIgnoreCase);
        public readonly Queue<string> UploadOrder = new();
        public readonly Dictionary<string, byte[]> Outputs = new(StringComparer.OrdinalIgnoreCase);
        public readonly Queue<string> OutputOrder = new();
        public readonly ConcurrentDictionary<string, RelayJobEntry> Jobs = new(StringComparer.OrdinalIgnoreCase);
        public int JobSeq;
    }

    private readonly object _relayLifecycleLock = new();
    private readonly Dictionary<int, RelayPortEntry> _relayPorts = new();
    private string[] _relayModels = Array.Empty<string>();
    private static readonly HttpClient _relayDownloadClient = new() { Timeout = TimeSpan.FromSeconds(120) };

    private object GetComfyRelayStatusPayload()
    {
        lock (_relayLifecycleLock)
        {
            var statuses = _relayPorts.Values
                .OrderBy(p => p.Port)
                .Select(p => new
                {
                    nodeId = p.NodeId,
                    tabId = p.TabId,
                    port = p.Port,
                    status = p.Status,
                    url = p.Status == "running" ? $"http://127.0.0.1:{p.Port}" : string.Empty,
                    error = p.Error
                })
                .ToArray();
            return new { ok = true, statuses };
        }
    }

    private void StopAllComfyRelayServers()
    {
        List<RelayPortEntry> entries;
        lock (_relayLifecycleLock)
        {
            entries = _relayPorts.Values.ToList();
            _relayPorts.Clear();
        }
        foreach (var entry in entries)
        {
            CloseRelayListener(entry);
        }
    }

    private void CloseRelayListener(RelayPortEntry entry)
    {
        try
        {
            entry.Listener?.Stop();
            entry.Listener?.Close();
        }
        catch { }
        finally
        {
            entry.Listener = null;
            entry.Status = "stopped";
        }
        foreach (var job in entry.Jobs.Values)
        {
            CancelRelayJob(job, "转接节点已关闭或画布已切换");
        }
    }

    private void CancelRelayJob(RelayJobEntry job, string reason)
    {
        if (!job.TryFail(reason) || IsDisposed || Disposing || !IsHandleCreated) return;
        try
        {
            BeginInvoke(new Action(() =>
            {
                if (!IsDisposed && !Disposing && webView.CoreWebView2 != null)
                    SendNativeEvent("comfyRelayCancel", new { promptId = job.PromptId, port = job.Port, nodeId = job.NodeId });
            }));
        }
        catch (InvalidOperationException) { /* Window already closed. */ }
    }

    private object SyncComfyRelayServers(JsonElement root)
    {
        string tabId = ReadJsonString(root, "tabId");
        var modelList = new List<string>();
        if (root.TryGetProperty("models", out JsonElement modelsEl) && modelsEl.ValueKind == JsonValueKind.Array)
        {
            foreach (JsonElement item in modelsEl.EnumerateArray())
            {
                string m = item.GetString()?.Trim() ?? string.Empty;
                if (!string.IsNullOrEmpty(m) && !modelList.Contains(m, StringComparer.OrdinalIgnoreCase))
                {
                    modelList.Add(m);
                }
            }
        }

        var desired = new List<(string nodeId, int port, string title, string model, string modelName)>();
        if (root.TryGetProperty("endpoints", out JsonElement endpointsEl) && endpointsEl.ValueKind == JsonValueKind.Array)
        {
            foreach (JsonElement ep in endpointsEl.EnumerateArray())
            {
                string nodeId = ReadJsonString(ep, "nodeId").Trim();
                int port = ReadJsonInt(ep, "port", 8188);
                if (string.IsNullOrEmpty(nodeId) || port < 1024 || port > 65535) continue;
                string title = ReadJsonString(ep, "title");
                string model = ReadJsonString(ep, "model");
                string modelName = ReadJsonString(ep, "modelName");
                desired.Add((nodeId, port, string.IsNullOrWhiteSpace(title) ? "转接" : title, model, modelName));
            }
        }

        var resultStatuses = new List<object>();
        var activePorts = new HashSet<int>();

        lock (_relayLifecycleLock)
        {
            _relayModels = modelList.ToArray();

            foreach (var item in desired)
            {
                // 同一个激活标签页内若两个节点填了相同端口，后者标记为冲突
                if (!activePorts.Add(item.port))
                {
                    resultStatuses.Add(new
                    {
                        nodeId = item.nodeId,
                        tabId,
                        port = item.port,
                        status = "conflict",
                        url = string.Empty,
                        error = $"端口 {item.port} 已被当前画布中的另一个转接节点占用"
                    });
                    continue;
                }

                if (_relayPorts.TryGetValue(item.port, out RelayPortEntry? existing)
                    && existing.TabId == tabId && existing.NodeId == item.nodeId
                    && existing.Listener != null
                    && existing.Listener.IsListening)
                {
                    existing.Title = item.title;
                    existing.Model = item.model;
                    existing.ModelName = item.modelName;
                    existing.Status = "running";
                    existing.Error = string.Empty;
                    resultStatuses.Add(new
                    {
                        nodeId = item.nodeId,
                        tabId,
                        port = item.port,
                        status = "running",
                        url = $"http://127.0.0.1:{item.port}",
                        error = string.Empty
                    });
                    continue;
                }

                if (existing != null)
                {
                    CloseRelayListener(existing);
                    _relayPorts.Remove(item.port);
                }

                var entry = new RelayPortEntry
                {
                    Port = item.port,
                    NodeId = item.nodeId,
                    TabId = tabId,
                    Title = item.title,
                    Model = item.model,
                    ModelName = item.modelName
                };

                HttpListener? listener = null;
                try
                {
                    listener = new HttpListener();
                    listener.Prefixes.Add($"http://127.0.0.1:{item.port}/");
                    listener.Start();
                    entry.Listener = listener;
                    entry.Status = "running";
                    entry.Error = string.Empty;
                    _relayPorts[item.port] = entry;
                    listener.BeginGetContext(OnComfyRelayRequestReceived, entry);
                    resultStatuses.Add(new
                    {
                        nodeId = item.nodeId,
                        tabId,
                        port = item.port,
                        status = "running",
                        url = $"http://127.0.0.1:{item.port}",
                        error = string.Empty
                    });
                }
                catch (Exception ex)
                {
                    try { listener?.Close(); } catch { }
                    entry.Status = "conflict";
                    entry.Error = $"端口 {item.port} 启动失败：{ex.Message}";
                    resultStatuses.Add(new
                    {
                        nodeId = item.nodeId,
                        tabId,
                        port = item.port,
                        status = "conflict",
                        url = string.Empty,
                        error = entry.Error
                    });
                }
            }

            // 停止并释放不再属于当前激活标签页的所有端口
            var stalePorts = _relayPorts.Keys.Where(p => !activePorts.Contains(p)).ToList();
            foreach (int stalePort in stalePorts)
            {
                if (_relayPorts.TryGetValue(stalePort, out RelayPortEntry? staleEntry))
                {
                    _relayPorts.Remove(stalePort);
                    CloseRelayListener(staleEntry);
                }
            }
        }

        return new { ok = true, statuses = resultStatuses };
    }

    private async Task<object> HandleComfyRelayJobUpdateAsync(JsonElement root)
    {
        string promptId = ReadJsonString(root, "promptId");
        int port = ReadJsonInt(root, "port", 8188);
        string status = ReadJsonString(root, "status").Trim().ToLowerInvariant();
        string error = ReadJsonString(root, "error");
        string pngBase64 = ReadJsonString(root, "pngBase64");
        string imageUrl = ReadJsonString(root, "imageUrl");

        RelayPortEntry? entry;
        lock (_relayLifecycleLock)
        {
            _relayPorts.TryGetValue(port, out entry);
        }
        if (entry == null || string.IsNullOrEmpty(promptId) || !entry.Jobs.TryGetValue(promptId, out RelayJobEntry? job))
        {
            return new { ok = false, message = "Relay job not found" };
        }

        if (job.Status != "running") return new { ok = false, message = job.Error };
        if (status == "success")
        {
            try
            {
                byte[]? rawBytes = null;
                if (!string.IsNullOrWhiteSpace(pngBase64))
                {
                    string clean = pngBase64.Trim();
                    int comma = clean.IndexOf(',');
                    if (clean.StartsWith("data:", StringComparison.OrdinalIgnoreCase) && comma >= 0)
                    {
                        clean = clean[(comma + 1)..];
                    }
                    rawBytes = Convert.FromBase64String(clean);
                }
                else if (!string.IsNullOrWhiteSpace(imageUrl))
                {
                    if (imageUrl.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                    {
                        int comma = imageUrl.IndexOf(',');
                        if (comma >= 0) rawBytes = Convert.FromBase64String(imageUrl[(comma + 1)..]);
                    }
                    else
                    {
                        rawBytes = await _relayDownloadClient.GetByteArrayAsync(imageUrl).ConfigureAwait(false);
                    }
                }

                if (rawBytes == null || rawBytes.Length == 0)
                {
                    job.TryFail("画布未返回有效的图片数据");
                    return new { ok = false, message = job.Error };
                }

                byte[] finalPng = EnsureExactPngBytes(rawBytes, job.OutputWidth, job.OutputHeight);
                string shortId = promptId.Length >= 8 ? promptId[..8] : promptId;
                string filename = $"photon-{shortId}.png";
                lock (job)
                {
                    if (job.Status != "running") return new { ok = false, message = job.Error };
                    SaveRelayCappedBytes(entry.Outputs, entry.OutputOrder, entry.DataLock, $"photon/{filename}", finalPng, 16);
                    job.OutputFilename = filename;
                    job.Status = "success";
                }
                return new { ok = true, filename, bytes = finalPng.Length };
            }
            catch (Exception ex)
            {
                job.TryFail($"处理输出图片失败：{ex.Message}");
                return new { ok = false, message = job.Error };
            }
        }

        job.TryFail(string.IsNullOrWhiteSpace(error) ? "画布生图失败" : error);
        return new { ok = true };
    }

    private async void OnComfyRelayRequestReceived(IAsyncResult result)
    {
        if (result.AsyncState is not RelayPortEntry entry) return;
        HttpListener? listener = entry.Listener;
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
            if (entry.Listener == listener && listener.IsListening)
            {
                listener.BeginGetContext(OnComfyRelayRequestReceived, entry);
            }
        }
        catch { }

        try
        {
            await HandleComfyRelayHttpRequestAsync(entry, context);
        }
        catch (Exception ex)
        {
            try
            {
                WriteRelayJson(context.Response, 500, new { error = ex.Message });
            }
            catch { }
        }
        finally
        {
            try { context.Response.Close(); } catch { }
        }
    }

    private async Task HandleComfyRelayHttpRequestAsync(RelayPortEntry entry, HttpListenerContext context)
    {
        HttpListenerRequest req = context.Request;
        HttpListenerResponse resp = context.Response;
        string method = (req.HttpMethod ?? "GET").ToUpperInvariant();
        string path = (req.Url?.AbsolutePath ?? "/").TrimEnd('/');
        if (string.IsNullOrEmpty(path)) path = "/";

        if (method == "OPTIONS")
        {
            WriteRelayBytes(resp, 204, "text/plain", Array.Empty<byte>());
            return;
        }

        if (method == "GET" && path == "/system_stats")
        {
            WriteRelayJson(resp, 200, new
            {
                system = new
                {
                    os = "win32",
                    comfyui_version = "0.3.28-kaguya-relay",
                    python_version = "3.12",
                    pytorch_version = "2.5.1",
                    ram_total = 34359738368L,
                    ram_free = 17179869184L
                },
                devices = new[]
                {
                    new
                    {
                        name = $"Kaguya.Canvas Relay ({entry.Title})",
                        type = "cuda",
                        index = 0,
                        vram_total = 17179869184L,
                        vram_free = 17179869184L,
                        torch_vram_total = 17179869184L,
                        torch_vram_free = 17179869184L
                    }
                }
            });
            return;
        }

        if (method == "GET" && (path == "/object_info/CheckpointLoaderSimple" || path == "/object_info"))
        {
            string[] allModels;
            lock (_relayLifecycleLock)
            {
                allModels = _relayModels;
            }
            var ordered = new List<string>();
            if (!string.IsNullOrWhiteSpace(entry.Model))
            {
                string label = string.IsNullOrWhiteSpace(entry.ModelName) || entry.ModelName.Equals(entry.Model, StringComparison.OrdinalIgnoreCase)
                    ? entry.Model
                    : $"{entry.Model} ({entry.ModelName})";
                ordered.Add(label);
            }
            foreach (string m in allModels)
            {
                if (!ordered.Any(x => x.Equals(m, StringComparison.OrdinalIgnoreCase)
                    || ExtractRelayModelId(x).Equals(ExtractRelayModelId(m), StringComparison.OrdinalIgnoreCase)))
                {
                    ordered.Add(m);
                }
            }
            if (ordered.Count == 0) ordered.Add("kaguya-default (当前节点模型)");

            WriteRelayJson(resp, 200, new
            {
                CheckpointLoaderSimple = new
                {
                    input = new
                    {
                        required = new
                        {
                            ckpt_name = new object[] { ordered.ToArray() }
                        }
                    },
                    output = new[] { "MODEL", "CLIP", "VAE" },
                    output_name = new[] { "MODEL", "CLIP", "VAE" },
                    name = "CheckpointLoaderSimple",
                    display_name = "Load Checkpoint (Kaguya Relay)",
                    category = "loaders"
                }
            });
            return;
        }

        if (method == "POST" && path == "/upload/image")
        {
            byte[] rawBody = await ReadRelayRequestBytesAsync(req.InputStream);
            var parsed = ParseRelayMultipart(req.ContentType ?? string.Empty, rawBody);
            if (parsed.FileBytes == null || parsed.FileBytes.Length == 0)
            {
                WriteRelayJson(resp, 400, new { error = "No image data in multipart upload" });
                return;
            }
            string fileName = Path.GetFileName(string.IsNullOrEmpty(parsed.FileName)
                ? $"upload-{Guid.NewGuid():N}.png"
                : parsed.FileName);
            string subfolder = parsed.Subfolder.Trim('/');
            string relKey = string.IsNullOrEmpty(subfolder) ? fileName : $"{subfolder}/{fileName}";
            SaveRelayCappedBytes(entry.Uploads, entry.UploadOrder, entry.DataLock, relKey, parsed.FileBytes, 20);
            WriteRelayJson(resp, 200, new
            {
                name = fileName,
                subfolder,
                type = string.IsNullOrEmpty(parsed.Type) ? "input" : parsed.Type
            });
            return;
        }

        if (method == "POST" && path == "/prompt")
        {
            byte[] rawBody = await ReadRelayRequestBytesAsync(req.InputStream);
            string jsonText = Encoding.UTF8.GetString(rawBody);
            using JsonDocument doc = JsonDocument.Parse(jsonText);
            if (!doc.RootElement.TryGetProperty("prompt", out JsonElement wf) || wf.ValueKind != JsonValueKind.Object)
            {
                WriteRelayJson(resp, 400, new { error = new { type = "invalid_prompt", message = "Missing prompt object" } });
                return;
            }

            string positive = string.Empty;
            string negative = string.Empty;
            string checkpoint = string.Empty;
            string imageName = string.Empty;
            string maskName = string.Empty;
            bool expectsImage = false, expectsMask = false;
            int outW = 0, outH = 0, latentW = 0, latentH = 0;

            foreach (JsonProperty prop in wf.EnumerateObject())
            {
                if (prop.Value.ValueKind != JsonValueKind.Object) continue;
                string classType = ReadJsonString(prop.Value, "class_type");
                expectsImage |= classType == "LoadImage";
                expectsMask |= classType == "LoadImageMask";
                if (!prop.Value.TryGetProperty("inputs", out JsonElement inputs) || inputs.ValueKind != JsonValueKind.Object) continue;

                if (classType == "CheckpointLoaderSimple")
                {
                    string ckpt = ReadJsonString(inputs, "ckpt_name");
                    if (!string.IsNullOrEmpty(ckpt)) checkpoint = ckpt;
                }
                else if (classType == "CLIPTextEncode")
                {
                    string txt = ReadJsonString(inputs, "text");
                    if (prop.Name.Equals("positive", StringComparison.OrdinalIgnoreCase)) positive = txt;
                    else if (prop.Name.Equals("negative", StringComparison.OrdinalIgnoreCase)) negative = txt;
                    else if (string.IsNullOrEmpty(positive)) positive = txt;
                }
                else if (classType == "LoadImage" && string.IsNullOrEmpty(imageName))
                {
                    imageName = ReadJsonString(inputs, "image");
                }
                else if (classType == "LoadImageMask" && string.IsNullOrEmpty(maskName))
                {
                    maskName = ReadJsonString(inputs, "image");
                }
                else if (classType == "ImageScale")
                {
                    int w = ReadJsonInt(inputs, "width", 0);
                    int h = ReadJsonInt(inputs, "height", 0);
                    if (w > 0 && h > 0 && (prop.Name.Equals("scale", StringComparison.OrdinalIgnoreCase) || outW == 0))
                    {
                        outW = w;
                        outH = h;
                    }
                }
                else if (classType == "EmptyLatentImage")
                {
                    int w = ReadJsonInt(inputs, "width", 0);
                    int h = ReadJsonInt(inputs, "height", 0);
                    if (w > 0 && h > 0)
                    {
                        latentW = w;
                        latentH = h;
                    }
                }
            }

            byte[]? srcBytes = GetRelayStoredBytes(entry.Uploads, entry.DataLock, imageName);
            byte[]? maskBytes = GetRelayStoredBytes(entry.Uploads, entry.DataLock, maskName);
            if (((expectsImage || expectsMask) && srcBytes == null) || (expectsMask && maskBytes == null))
            {
                string missing = srcBytes == null ? "原图" : "蒙版";
                WriteRelayJson(resp, 400, new { error = new { type = "invalid_prompt", message = $"找不到{missing}，请重新上传后再提交。" } });
                return;
            }
            string mode = (srcBytes != null && maskBytes != null) ? "fill" : (srcBytes != null ? "expand" : "create");

            if (outW <= 0 || outH <= 0)
            {
                if (latentW > 0 && latentH > 0)
                {
                    outW = latentW;
                    outH = latentH;
                }
                else if (srcBytes != null)
                {
                    var sz = GetImageSizeSafe(srcBytes);
                    outW = sz.width;
                    outH = sz.height;
                }
                else
                {
                    outW = 1024;
                    outH = 1024;
                }
            }

            string promptId = Guid.NewGuid().ToString("N");
            int number = Interlocked.Increment(ref entry.JobSeq);
            var job = new RelayJobEntry
            {
                PromptId = promptId,
                Port = entry.Port,
                NodeId = entry.NodeId,
                TabId = entry.TabId,
                OutputWidth = outW,
                OutputHeight = outH,
                Status = "running"
            };
            entry.Jobs[promptId] = job;
            CleanupOldRelayJobs(entry);

            var payload = new
            {
                promptId,
                port = entry.Port,
                nodeId = entry.NodeId,
                tabId = entry.TabId,
                mode,
                positive,
                negative,
                checkpoint = ExtractRelayModelId(checkpoint),
                outputWidth = outW,
                outputHeight = outH,
                imageBase64 = srcBytes != null ? Convert.ToBase64String(srcBytes) : string.Empty,
                maskBase64 = maskBytes != null ? Convert.ToBase64String(maskBytes) : string.Empty
            };

            BeginInvoke(new Action(() =>
            {
                if (job.Status != "running") return;
                if (entry.Listener == null || IsDisposed || Disposing || webView.CoreWebView2 == null)
                {
                    job.TryFail("转接节点已关闭或画布窗口尚未就绪");
                    return;
                }
                SendNativeEvent("comfyRelayPrompt", payload);
            }));

            WriteRelayJson(resp, 200, new
            {
                prompt_id = promptId,
                number,
                node_errors = new { }
            });
            return;
        }

        if (method == "GET" && path == "/queue")
        {
            var running = entry.Jobs.Values
                .Where(j => j.Status == "running")
                .Select((j, idx) => new object[] { idx, j.PromptId })
                .ToArray();
            WriteRelayJson(resp, 200, new
            {
                queue_running = running,
                queue_pending = Array.Empty<object>()
            });
            return;
        }

        if (method == "POST" && path == "/queue")
        {
            byte[] rawBody = await ReadRelayRequestBytesAsync(req.InputStream);
            try
            {
                using JsonDocument doc = JsonDocument.Parse(Encoding.UTF8.GetString(rawBody));
                if (doc.RootElement.TryGetProperty("delete", out JsonElement delEl) && delEl.ValueKind == JsonValueKind.Array)
                {
                    foreach (JsonElement idEl in delEl.EnumerateArray())
                    {
                        string id = idEl.GetString() ?? string.Empty;
                        if (!string.IsNullOrEmpty(id) && entry.Jobs.TryGetValue(id, out RelayJobEntry? job))
                        {
                            CancelRelayJob(job, "任务已取消");
                        }
                    }
                }
            }
            catch { }
            WriteRelayJson(resp, 200, new { });
            return;
        }

        if (method == "GET" && (path == "/history" || path.StartsWith("/history/", StringComparison.OrdinalIgnoreCase)))
        {
            var history = new Dictionary<string, object>();
            if (path == "/history")
            {
                foreach (var kv in entry.Jobs)
                {
                    object? h = BuildRelayHistoryEntry(kv.Value);
                    if (h != null) history[kv.Key] = h;
                }
            }
            else
            {
                string id = path["/history/".Length..].Trim('/');
                if (entry.Jobs.TryGetValue(id, out RelayJobEntry? job))
                {
                    object? h = BuildRelayHistoryEntry(job);
                    // 运行中必须返回 {}，绝不包含 prompt_id 键
                    if (h != null) history[id] = h;
                }
            }
            WriteRelayJson(resp, 200, history);
            return;
        }

        if (method == "GET" && path == "/view")
        {
            string filename = req.QueryString["filename"] ?? string.Empty;
            string subfolder = (req.QueryString["subfolder"] ?? string.Empty).Trim('/');
            string key = string.IsNullOrEmpty(subfolder) ? filename : $"{subfolder}/{filename}";
            byte[]? imgBytes = GetRelayStoredBytes(entry.Outputs, entry.DataLock, key)
                ?? GetRelayStoredBytes(entry.Outputs, entry.DataLock, filename);
            if (imgBytes == null)
            {
                WriteRelayJson(resp, 404, new { error = "Image not found" });
                return;
            }
            WriteRelayBytes(resp, 200, "image/png", imgBytes);
            return;
        }

        WriteRelayJson(resp, 404, new { error = "Not Found", path });
    }

    private static object? BuildRelayHistoryEntry(RelayJobEntry job)
    {
        if (job.Status == "running") return null;
        if (job.Status == "error")
        {
            return new
            {
                prompt = Array.Empty<object>(),
                outputs = new { },
                status = new
                {
                    status_str = "error",
                    completed = false,
                    messages = new object[]
                    {
                        new object[]
                        {
                            "execution_error",
                            new { exception_message = string.IsNullOrWhiteSpace(job.Error) ? "Unknown error" : job.Error }
                        }
                    }
                }
            };
        }
        return new
        {
            prompt = Array.Empty<object>(),
            outputs = new
            {
                photon_output = new
                {
                    images = new[]
                    {
                        new
                        {
                            filename = job.OutputFilename,
                            subfolder = "photon",
                            type = "output"
                        }
                    }
                }
            },
            status = new
            {
                status_str = "success",
                completed = true,
                messages = Array.Empty<object>()
            }
        };
    }

    private static void CleanupOldRelayJobs(RelayPortEntry entry)
    {
        if (entry.Jobs.Count <= 100) return;
        var stale = entry.Jobs.Values
            .Where(j => j.Status != "running")
            .OrderBy(j => j.CreatedAtUtc)
            .Take(20)
            .Select(j => j.PromptId)
            .ToList();
        foreach (string id in stale)
        {
            entry.Jobs.TryRemove(id, out _);
        }
    }

    private static string ExtractRelayModelId(string raw)
    {
        string s = (raw ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(s)) return string.Empty;
        int idx = s.IndexOf(" (", StringComparison.Ordinal);
        if (idx > 0) return s[..idx].Trim();
        int idx2 = s.IndexOf('(');
        if (idx2 > 0 && s.EndsWith(')')) return s[..idx2].Trim();
        return s;
    }

    private static void SaveRelayCappedBytes(Dictionary<string, byte[]> store, Queue<string> order, object sync, string key, byte[] bytes, int maxCount)
    {
        lock (sync)
        {
            bool existed = store.ContainsKey(key);
            store[key] = bytes;
            if (!existed)
            {
                order.Enqueue(key);
            }
            while (store.Count > maxCount && order.Count > 0)
            {
                string old = order.Dequeue();
                store.Remove(old);
            }
        }
    }

    private static byte[]? GetRelayStoredBytes(Dictionary<string, byte[]> store, object sync, string key)
    {
        if (string.IsNullOrEmpty(key)) return null;
        lock (sync)
        {
            key = key.Replace('\\', '/');
            if (store.TryGetValue(key, out byte[]? b)) return b;
            if (key.Contains('/')) return null;
            // Some clients send only a basename. Never guess between matching folders.
            byte[]? found = null;
            foreach (var kv in store)
            {
                if (!kv.Key.EndsWith("/" + key, StringComparison.OrdinalIgnoreCase)) continue;
                if (found != null) return null;
                found = kv.Value;
            }
            return found;
        }
    }

    private static async Task<byte[]> ReadRelayRequestBytesAsync(Stream stream)
    {
        using var ms = new MemoryStream();
        await stream.CopyToAsync(ms);
        return ms.ToArray();
    }

    private static void WriteRelayJson(HttpListenerResponse resp, int statusCode, object payload)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload));
        WriteRelayBytes(resp, statusCode, "application/json; charset=utf-8", bytes);
    }

    private static void WriteRelayBytes(HttpListenerResponse resp, int statusCode, string contentType, byte[] data)
    {
        resp.StatusCode = statusCode;
        resp.ContentType = contentType;
        resp.Headers["Access-Control-Allow-Origin"] = "*";
        resp.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
        resp.Headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, x-goog-api-key";
        resp.Headers["Cache-Control"] = "no-store";
        resp.ContentLength64 = data.Length;
        if (data.Length > 0)
        {
            resp.OutputStream.Write(data, 0, data.Length);
        }
    }

    private static (string FileName, string Subfolder, string Type, byte[]? FileBytes) ParseRelayMultipart(string contentType, byte[] body)
    {
        Match m = Regex.Match(contentType, "boundary=(?:\"([^\"]+)\"|([^;\\s]+))", RegexOptions.IgnoreCase);
        if (!m.Success) return (string.Empty, string.Empty, "input", null);
        string boundary = m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value;
        byte[] sep = Encoding.ASCII.GetBytes("--" + boundary);

        var positions = new List<int>();
        int search = 0;
        while (search <= body.Length - sep.Length)
        {
            int idx = IndexOfBytesRelay(body, sep, search, -1);
            if (idx < 0) break;
            positions.Add(idx);
            search = idx + sep.Length;
        }

        string fileName = string.Empty;
        string subfolder = string.Empty;
        string typeVal = "input";
        byte[]? fileBytes = null;
        byte[] crlfcrlf = new byte[] { 13, 10, 13, 10 };
        byte[] lflf = new byte[] { 10, 10 };

        for (int i = 0; i < positions.Count - 1; i++)
        {
            int start = positions[i] + sep.Length;
            if (start + 2 <= body.Length && body[start] == '-' && body[start + 1] == '-') break;
            if (start + 2 <= body.Length && body[start] == 13 && body[start + 1] == 10) start += 2;
            else if (start + 1 <= body.Length && body[start] == 10) start += 1;

            int end = positions[i + 1];
            if (end >= 2 && body[end - 2] == 13 && body[end - 1] == 10) end -= 2;
            else if (end >= 1 && body[end - 1] == 10) end -= 1;
            if (end <= start) continue;

            int hdrEnd = IndexOfBytesRelay(body, crlfcrlf, start, end - start);
            int sepLen = 4;
            if (hdrEnd < 0)
            {
                hdrEnd = IndexOfBytesRelay(body, lflf, start, end - start);
                sepLen = 2;
                if (hdrEnd < 0) continue;
            }
            string hdr = Encoding.UTF8.GetString(body, start, hdrEnd - start);
            int contentStart = hdrEnd + sepLen;
            int contentLen = end - contentStart;
            if (contentLen < 0) continue;

            Match nm = Regex.Match(hdr, "name=\"([^\"]+)\"", RegexOptions.IgnoreCase);
            string fieldName = nm.Success ? nm.Groups[1].Value : string.Empty;
            Match fm = Regex.Match(hdr, "filename=\"([^\"]+)\"", RegexOptions.IgnoreCase);
            if (fm.Success || fieldName == "image")
            {
                if (fm.Success) fileName = fm.Groups[1].Value;
                fileBytes = new byte[contentLen];
                Buffer.BlockCopy(body, contentStart, fileBytes, 0, contentLen);
            }
            else if (fieldName == "subfolder")
            {
                subfolder = Encoding.UTF8.GetString(body, contentStart, contentLen).Trim();
            }
            else if (fieldName == "type")
            {
                typeVal = Encoding.UTF8.GetString(body, contentStart, contentLen).Trim();
            }
        }

        return (fileName, subfolder, typeVal, fileBytes);
    }

    private static int IndexOfBytesRelay(byte[] haystack, byte[] needle, int start, int count)
    {
        if (start < 0 || start >= haystack.Length || needle.Length == 0) return -1;
        int sliceLen = count < 0
            ? haystack.Length - start
            : Math.Min(count, haystack.Length - start);
        if (sliceLen < needle.Length) return -1;
        int idx = haystack.AsSpan(start, sliceLen).IndexOf(needle);
        return idx >= 0 ? start + idx : -1;
    }

    private static (int width, int height) GetImageSizeSafe(byte[] bytes)
    {
        if (bytes.Length >= 24 && bytes[0] == 137 && bytes[1] == 80 && bytes[2] == 78 && bytes[3] == 71)
        {
            int w = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
            int h = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
            if (w > 0 && h > 0) return (w, h);
        }
        try
        {
            using var ms = new MemoryStream(bytes);
            using var img = Image.FromStream(ms, useEmbeddedColorManagement: false, validateImageData: false);
            return (Math.Max(1, img.Width), Math.Max(1, img.Height));
        }
        catch
        {
            return (1024, 1024);
        }
    }

    private static byte[] EnsureExactPngBytes(byte[] rawBytes, int targetW, int targetH)
    {
        if (rawBytes.Length >= 24 && rawBytes[0] == 137 && rawBytes[1] == 80 && rawBytes[2] == 78 && rawBytes[3] == 71)
        {
            int w = (rawBytes[16] << 24) | (rawBytes[17] << 16) | (rawBytes[18] << 8) | rawBytes[19];
            int h = (rawBytes[20] << 24) | (rawBytes[21] << 16) | (rawBytes[22] << 8) | rawBytes[23];
            if (w > 0 && h > 0 && (targetW <= 0 || w == targetW) && (targetH <= 0 || h == targetH))
            {
                return rawBytes;
            }
        }

        using var inStream = new MemoryStream(rawBytes);
        using var src = new Bitmap(inStream);
        bool isPng = rawBytes.Length >= 8 && rawBytes[0] == 137 && rawBytes[1] == 80 && rawBytes[2] == 78 && rawBytes[3] == 71;
        if (isPng && src.Width == targetW && src.Height == targetH)
        {
            return rawBytes;
        }

        int tw = targetW > 0 ? targetW : src.Width;
        int th = targetH > 0 ? targetH : src.Height;

        using var dst = new Bitmap(tw, th, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(dst))
        {
            g.Clear(Color.Transparent);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.CompositingQuality = CompositingQuality.HighQuality;

            double sr = (double)src.Width / src.Height;
            double dr = (double)tw / th;
            Rectangle srcRect;
            if (Math.Abs(sr - dr) > 0.015)
            {
                if (sr > dr)
                {
                    int cw = Math.Max(1, (int)Math.Round(src.Height * dr));
                    int cx = (src.Width - cw) / 2;
                    srcRect = new Rectangle(cx, 0, cw, src.Height);
                }
                else
                {
                    int ch = Math.Max(1, (int)Math.Round(src.Width / dr));
                    int cy = (src.Height - ch) / 2;
                    srcRect = new Rectangle(0, cy, src.Width, ch);
                }
            }
            else
            {
                srcRect = new Rectangle(0, 0, src.Width, src.Height);
            }
            g.DrawImage(src, new Rectangle(0, 0, tw, th), srcRect, GraphicsUnit.Pixel);
        }

        using var outStream = new MemoryStream();
        dst.Save(outStream, ImageFormat.Png);
        return outStream.ToArray();
    }
}
