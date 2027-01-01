using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Win32;

namespace KaguyaCanvasHost;

internal sealed partial class CanvasForm
{
    // 在分派后台任务前登记。准备文件期间也能中止，且不会被另一批导入覆盖。
    private void QueuePhotoshopImport(string requestId, JsonElement root, bool byDocument)
    {
        JsonElement data = root.Clone();
        string id = ReadJsonString(data, "sessionId");
        var session = new PhotoshopImportSession { Id = string.IsNullOrWhiteSpace(id) ? Guid.NewGuid().ToString("N") : id };
        lock (photoshopImportLock) photoshopImports.Add(session);
        _ = Task.Run(() =>
        {
            try
            {
                if (byDocument) ImportToPhotoshopDocument(requestId, data, session);
                else ImportToPhotoshop(requestId, data, session);
            }
            catch (Exception ex)
            {
                SendNativeError(requestId, ex.Message);
            }
            finally
            {
                lock (photoshopImportLock) photoshopImports.Remove(session);
            }
        });
    }

    private bool PreparePhotoshopAbort(PhotoshopImportSession session, string abortPath, string requestId, int count)
    {
        lock (photoshopImportLock)
        {
            if (!session.Cancelled)
            {
                session.AbortPath = abortPath;
                return true;
            }
        }
        SendNativeSuccess(requestId, new { sessionId = session.Id, cancelled = true, imported = 0, requested = count });
        return false;
    }

    private void CancelPhotoshopImport(string requestId, JsonElement root)
    {
        string requestedSessionId = ReadJsonString(root, "sessionId");
        bool aborted = false;
        lock (photoshopImportLock)
        {
            var session = photoshopImports.FindLast(item =>
                string.IsNullOrWhiteSpace(requestedSessionId) || string.Equals(requestedSessionId, item.Id, StringComparison.Ordinal));
            if (session != null)
            {
                try
                {
                    if (session.AbortPath != null && !session.Cancelled)
                        WritePhotoshopTempFile(session.AbortPath, Encoding.UTF8.GetBytes("abort"));
                    session.Cancelled = true;
                    aborted = true;
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
        SendNativeSuccess(requestId, new { ok = true, cancelled = aborted });
    }

    private static string ResolvePhotoshopCacheDirectory(string configuredDirectory)
    {
        return ResolveAppDirectory(configuredDirectory, "tempDirectory");
    }

    private static string CreatePhotoshopImportDirectory(string cacheDirectory)
    {
        Directory.CreateDirectory(cacheDirectory);
        string importRoot = Path.Combine(
            cacheDirectory,
            "PhotoshopImport",
            DateTime.Now.ToString("yyyyMMdd_HHmmss_fff"));
        Directory.CreateDirectory(importRoot);
        return importRoot;
    }

    private void RecordPhotoshopResult(string path, string result)
    {
        if (result.StartsWith("success:", StringComparison.OrdinalIgnoreCase) ||
            result.StartsWith("aborted:", StringComparison.OrdinalIgnoreCase) ||
            result.StartsWith("error:", StringComparison.OrdinalIgnoreCase))
            ManagedImageCache.Record(mainDataDirectory, GetConfiguredTempDirectory(), path, "photoshop");
    }

    private void WritePhotoshopTempFile(string path, byte[] content)
    {
        using (FileStream output = new(path, FileMode.CreateNew, FileAccess.Write)) output.Write(content);
        ManagedImageCache.Record(mainDataDirectory, GetConfiguredTempDirectory(), path, "photoshop");
    }

    // 逐张回执按原数组下标关联。文件缺失或内容变化时，不把后面的图片错配给前面的文档。
    private static string[] CheckPhotoshopSources(List<PhotoshopImportItem> items, JsonElement files)
    {
        if (items.Count != files.GetArrayLength())
            throw new IOException("部分图片已失效，请重新选择图片。");
        string[] digests = new string[items.Count];
        for (int i = 0; i < items.Count; i++)
        {
            JsonElement file = files[i];
            using var input = File.OpenRead(items[i].path);
            digests[i] = Convert.ToHexString(SHA256.HashData(input));
            if (!file.TryGetProperty("retryDocumentId", out var document)) continue;
            if (!document.TryGetInt32(out int id) || id <= 0 || ReadJsonString(file, "retryDigest") != digests[i])
                throw new IOException("待补导图片或目标已变化，请核对原文件。");
            items[i].retryDocumentId = id;
        }
        return digests;
    }

    private void ImportToPhotoshop(string requestId, JsonElement root, PhotoshopImportSession session)
    {
        if (!root.TryGetProperty("files", out JsonElement filesElement) || filesElement.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidOperationException("No images were provided for Photoshop import.");
        }

        string cacheDirectory = ResolvePhotoshopCacheDirectory(ReadJsonString(root, "cacheDirectory"));
        string importRoot = CreatePhotoshopImportDirectory(cacheDirectory);
        bool openPhotoshopAfterImport = ReadJsonBool(root, "openPhotoshopAfterImport", ReadJsonBool(root, "openPhotoshop", true));

        List<PhotoshopImportItem> imageItems = new();
        int index = 0;
        foreach (JsonElement fileElement in filesElement.EnumerateArray())
        {
            string customLayerName = ReadJsonString(fileElement, "layerName").Trim();
            if (string.IsNullOrWhiteSpace(customLayerName))
            {
                string fn = ReadJsonString(fileElement, "filename").Trim();
                if (!string.IsNullOrWhiteSpace(fn))
                {
                    customLayerName = Path.GetFileNameWithoutExtension(fn);
                }
            }

            string existingPath = Environment.ExpandEnvironmentVariables(ReadJsonString(fileElement, "path").Trim());
            if (!string.IsNullOrWhiteSpace(existingPath) && Path.IsPathFullyQualified(existingPath))
            {
                string fullExistingPath = Path.GetFullPath(existingPath);
                if (File.Exists(fullExistingPath) && FolderImageExtensions.Contains(Path.GetExtension(fullExistingPath)))
                {
                    if (string.IsNullOrWhiteSpace(customLayerName))
                    {
                        customLayerName = Path.GetFileNameWithoutExtension(fullExistingPath);
                    }
                    imageItems.Add(new PhotoshopImportItem { path = fullExistingPath, layerName = customLayerName });
                    index++;
                    continue;
                }
            }

            string dataBase64 = ReadJsonString(fileElement, "dataBase64");
            if (string.IsNullOrWhiteSpace(dataBase64)) continue;
            int commaIndex = dataBase64.IndexOf(',');
            if (commaIndex >= 0) dataBase64 = dataBase64[(commaIndex + 1)..];

            string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(fileElement, "filename")));
            if (string.IsNullOrWhiteSpace(filename))
            {
                filename = "AI_Gen_" + index.ToString("000") + ".png";
            }
            if (string.IsNullOrWhiteSpace(Path.GetExtension(filename)))
            {
                filename += GetImageExtensionFromMime(ReadJsonString(fileElement, "mimeType"));
            }

            string outputPath = GetUniqueFilePath(Path.Combine(importRoot, filename));
            WritePhotoshopTempFile(outputPath, Convert.FromBase64String(dataBase64));
            if (string.IsNullOrWhiteSpace(customLayerName))
            {
                customLayerName = Path.GetFileNameWithoutExtension(filename);
            }
            imageItems.Add(new PhotoshopImportItem { path = outputPath, layerName = customLayerName });
            index++;
        }

        if (imageItems.Count == 0)
        {
            throw new InvalidOperationException("No valid image data was provided for Photoshop import.");
        }

        string[] sourceDigests = CheckPhotoshopSources(imageItems, filesElement);
        string templatePath = Path.Combine(appFilesDirectory, "assets", "import-to-ps.jsx");
        if (!File.Exists(templatePath))
        {
            throw new FileNotFoundException("Photoshop import script is missing.", templatePath);
        }

        string sessionId = session.Id;
        string resultPath = Path.Combine(importRoot, "import-result.txt");
        string progressPath = Path.Combine(importRoot, "import-progress.txt");
        string abortPath = Path.Combine(importRoot, "import-abort.txt");

        if (!PreparePhotoshopAbort(session, abortPath, requestId, filesElement.GetArrayLength())) return;

        string scriptText = File.ReadAllText(templatePath, Encoding.UTF8);

        List<string> jsxItems = new();
        string firstImagePath = "";
        foreach (PhotoshopImportItem item in imageItems)
        {
            string p = item.path;
            string l = item.layerName;
            if (string.IsNullOrEmpty(firstImagePath)) firstImagePath = p;
            string pathJson = JsonSerializer.Serialize(p);
            string layerNameJson = JsonSerializer.Serialize(l);
            jsxItems.Add($"{{ path: {pathJson}, layerName: {layerNameJson}, retryDocumentId: {item.retryDocumentId} }}");
        }
        string pathList = string.Join(",\n", jsxItems);
        scriptText = scriptText
            .Replace("__KAGUYA_IMAGE_PATH__", EscapeJsxLiteral(firstImagePath))
            .Replace("__KAGUYA_IMAGE_PATH_LIST__", pathList)
            .Replace("__KAGUYA_RESULT_PATH__", EscapeJsxLiteral(resultPath))
            .Replace("__KAGUYA_PROGRESS_PATH__", EscapeJsxLiteral(progressPath))
            .Replace("__KAGUYA_ABORT_PATH__", EscapeJsxLiteral(abortPath));
        if (ContainsPhotoshopTemplatePlaceholder(scriptText))
        {
            throw new InvalidOperationException("Photoshop import script placeholders were not replaced. Please rebuild with the latest package script.");
        }

        string scriptPath = Path.Combine(importRoot, "import-to-ps-run.jsx");
        WritePhotoshopTempFile(scriptPath, Encoding.UTF8.GetBytes("\uFEFF" + scriptText));
        FileInfo scriptInfo = new(scriptPath);
        if (!scriptInfo.Exists || scriptInfo.Length <= 0)
        {
            throw new InvalidOperationException("Photoshop import script was not written correctly.");
        }

        StartPhotoshopScript(scriptPath);

        DateTime deadline = DateTime.Now.AddSeconds(180);
        while (DateTime.Now < deadline)
        {
            if (File.Exists(resultPath))
            {
                string resultText = "";
                try
                {
                    using FileStream fs = new(resultPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                    using StreamReader sr = new(fs, Encoding.UTF8);
                    resultText = sr.ReadToEnd();
                }
                catch { }

                if (!string.IsNullOrWhiteSpace(resultText))
                {
                    RecordPhotoshopResult(resultPath, resultText);
                    if (resultText.StartsWith("error:", StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidOperationException(resultText[6..]);
                    }

                    bool isAborted = resultText.StartsWith("aborted:", StringComparison.OrdinalIgnoreCase);
                    int importedCount = imageItems.Count;
                    JsonElement parsedResultElement = default;
                    string payloadJson = isAborted ? resultText[8..] : (resultText.StartsWith("success:", StringComparison.OrdinalIgnoreCase) ? resultText[8..] : "");
                    if (!string.IsNullOrWhiteSpace(payloadJson))
                    {
                        try
                        {
                            using JsonDocument resultDocument = JsonDocument.Parse(payloadJson);
                            parsedResultElement = resultDocument.RootElement.Clone();
                            if (parsedResultElement.TryGetProperty("imported", out JsonElement importedElement) &&
                                importedElement.TryGetInt32(out int parsedImported))
                            {
                                importedCount = parsedImported;
                            }
                        }
                        catch
                        {
                            importedCount = imageItems.Count;
                        }
                    }

                    // 关键时序：所有图片完全导入成功之后，才根据配置唤醒激活 Photoshop 窗口
                    if (!isAborted && openPhotoshopAfterImport)
                    {
                        TryActivatePhotoshopWindow();
                    }

                    SendNativeSuccess(requestId, new {
                        sessionId,
                        cancelled = isAborted,
                        imported = importedCount,
                        requested = imageItems.Count,
                        sourceDigests,
                        result = resultText,
                        details = parsedResultElement.ValueKind != JsonValueKind.Undefined ? parsedResultElement : (object)null,
                        cacheDirectory,
                        importDirectory = importRoot
                    });
                    return;
                }
            }
            Thread.Sleep(50);
        }
        throw new TimeoutException("Photoshop import timed out (no completion signal received within 180 seconds). Please check if Photoshop is unresponsive or blocked by a dialog.");
    }

    private void ImportToPhotoshopDocument(string requestId, JsonElement root, PhotoshopImportSession session)
    {
        if (!root.TryGetProperty("files", out JsonElement filesElement) || filesElement.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidOperationException("No images were provided for Photoshop document import.");
        }

        string cacheDirectory = ResolvePhotoshopCacheDirectory(ReadJsonString(root, "cacheDirectory"));
        string importRoot = CreatePhotoshopImportDirectory(cacheDirectory);
        bool openPhotoshopAfterImport = ReadJsonBool(root, "openPhotoshopAfterImport", ReadJsonBool(root, "openPhotoshop", true));

        List<PhotoshopImportItem> fileItems = new();
        int index = 0;
        foreach (JsonElement fileElement in filesElement.EnumerateArray())
        {
            string customLayerName = ReadJsonString(fileElement, "layerName").Trim();
            if (string.IsNullOrWhiteSpace(customLayerName))
            {
                string fn = ReadJsonString(fileElement, "filename").Trim();
                if (!string.IsNullOrWhiteSpace(fn))
                {
                    customLayerName = Path.GetFileNameWithoutExtension(fn);
                }
            }

            string existingPath = Environment.ExpandEnvironmentVariables(ReadJsonString(fileElement, "path").Trim());
            string documentName = ReadJsonString(fileElement, "documentName").Trim();
            string finalPath = "";

            if (!string.IsNullOrWhiteSpace(existingPath) && Path.IsPathFullyQualified(existingPath))
            {
                string fullExistingPath = Path.GetFullPath(existingPath);
                if (File.Exists(fullExistingPath) && FolderImageExtensions.Contains(Path.GetExtension(fullExistingPath)))
                {
                    finalPath = fullExistingPath;
                    if (string.IsNullOrWhiteSpace(customLayerName))
                    {
                        customLayerName = Path.GetFileNameWithoutExtension(fullExistingPath);
                    }
                }
            }

            if (string.IsNullOrWhiteSpace(finalPath))
            {
                string dataBase64 = ReadJsonString(fileElement, "dataBase64");
                if (string.IsNullOrWhiteSpace(dataBase64))
                {
                    index++;
                    continue;
                }
                int commaIndex = dataBase64.IndexOf(',');
                if (commaIndex >= 0) dataBase64 = dataBase64[(commaIndex + 1)..];

                string filename = SanitizeFileName(Path.GetFileName(ReadJsonString(fileElement, "filename")));
                if (string.IsNullOrWhiteSpace(filename))
                {
                    filename = "AI_Gen_" + index.ToString("000") + ".png";
                }
                if (string.IsNullOrWhiteSpace(Path.GetExtension(filename)))
                {
                    filename += GetImageExtensionFromMime(ReadJsonString(fileElement, "mimeType"));
                }

                string outputPath = GetUniqueFilePath(Path.Combine(importRoot, filename));
                WritePhotoshopTempFile(outputPath, Convert.FromBase64String(dataBase64));
                finalPath = outputPath;
                if (string.IsNullOrWhiteSpace(customLayerName))
                {
                    customLayerName = Path.GetFileNameWithoutExtension(filename);
                }
            }

            if (!string.IsNullOrWhiteSpace(finalPath))
            {
                fileItems.Add(new PhotoshopImportItem { path = finalPath, documentName = documentName, layerName = customLayerName });
            }
            index++;
        }

        if (fileItems.Count == 0)
        {
            throw new InvalidOperationException("No valid image data was provided for Photoshop document import.");
        }

        string[] sourceDigests = CheckPhotoshopSources(fileItems, filesElement);
        string templatePath = Path.Combine(appFilesDirectory, "assets", "import-to-ps-document.jsx");
        if (!File.Exists(templatePath))
        {
            throw new FileNotFoundException("Photoshop document import script is missing.", templatePath);
        }

        string sessionId = session.Id;
        string resultPath = Path.Combine(importRoot, "import-result.txt");
        string progressPath = Path.Combine(importRoot, "import-progress.txt");
        string abortPath = Path.Combine(importRoot, "import-abort.txt");

        if (!PreparePhotoshopAbort(session, abortPath, requestId, filesElement.GetArrayLength())) return;

        string scriptText = File.ReadAllText(templatePath, Encoding.UTF8);

        List<string> jsxItems = new();
        foreach (PhotoshopImportItem item in fileItems)
        {
            string pathJson = JsonSerializer.Serialize(item.path);
            string docNameJson = JsonSerializer.Serialize(item.documentName);
            string layerNameJson = JsonSerializer.Serialize(item.layerName);
            jsxItems.Add($"{{ path: {pathJson}, documentName: {docNameJson}, layerName: {layerNameJson}, retryDocumentId: {item.retryDocumentId} }}");
        }
        string pathList = string.Join(",\n", jsxItems);

        scriptText = scriptText
            .Replace("__KAGUYA_IMAGE_PATH_LIST__", pathList)
            .Replace("__KAGUYA_RESULT_PATH__", EscapeJsxLiteral(resultPath))
            .Replace("__KAGUYA_PROGRESS_PATH__", EscapeJsxLiteral(progressPath))
            .Replace("__KAGUYA_ABORT_PATH__", EscapeJsxLiteral(abortPath));

        if (scriptText.Contains("__KAGUYA_", StringComparison.Ordinal))
        {
            throw new InvalidOperationException("Photoshop document import script placeholders were not replaced.");
        }

        string scriptPath = Path.Combine(importRoot, "import-to-ps-document-run.jsx");
        WritePhotoshopTempFile(scriptPath, Encoding.UTF8.GetBytes("\uFEFF" + scriptText));
        FileInfo scriptInfo = new(scriptPath);
        if (!scriptInfo.Exists || scriptInfo.Length <= 0)
        {
            throw new InvalidOperationException("Photoshop document import script was not written correctly.");
        }

        StartPhotoshopScript(scriptPath);

        DateTime deadline = DateTime.Now.AddSeconds(180);
        while (DateTime.Now < deadline)
        {
            if (File.Exists(resultPath))
            {
                string resultText = "";
                try
                {
                    using FileStream fs = new(resultPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                    using StreamReader sr = new(fs, Encoding.UTF8);
                    resultText = sr.ReadToEnd();
                }
                catch { }

                if (!string.IsNullOrWhiteSpace(resultText))
                {
                    RecordPhotoshopResult(resultPath, resultText);
                    if (resultText.StartsWith("error:", StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidOperationException(resultText[6..]);
                    }

                    bool isAborted = resultText.StartsWith("aborted:", StringComparison.OrdinalIgnoreCase);
                    int importedCount = fileItems.Count;
                    JsonElement parsedResultElement = default;
                    string payloadJson = isAborted ? resultText[8..] : (resultText.StartsWith("success:", StringComparison.OrdinalIgnoreCase) ? resultText[8..] : "");
                    if (!string.IsNullOrWhiteSpace(payloadJson))
                    {
                        try
                        {
                            using JsonDocument resultDocument = JsonDocument.Parse(payloadJson);
                            parsedResultElement = resultDocument.RootElement.Clone();
                            if (parsedResultElement.TryGetProperty("imported", out JsonElement importedElement) &&
                                importedElement.TryGetInt32(out int parsedImported))
                            {
                                importedCount = parsedImported;
                            }
                        }
                        catch
                        {
                            importedCount = fileItems.Count;
                        }
                    }

                    // 关键时序：所有图片完全导入成功之后，才根据配置唤醒激活 Photoshop 窗口
                    if (!isAborted && openPhotoshopAfterImport)
                    {
                        TryActivatePhotoshopWindow();
                    }

                    SendNativeSuccess(requestId, new {
                        sessionId,
                        cancelled = isAborted,
                        imported = importedCount,
                        requested = fileItems.Count,
                        sourceDigests,
                        result = resultText,
                        details = parsedResultElement.ValueKind != JsonValueKind.Undefined ? parsedResultElement : (object)null,
                        cacheDirectory,
                        importDirectory = importRoot
                    });
                    return;
                }
            }
            Thread.Sleep(50);
        }
        throw new TimeoutException("Photoshop document import timed out (no completion signal received within 180 seconds). Please check if Photoshop is unresponsive or blocked by a dialog.");
    }

    private static bool ContainsPhotoshopTemplatePlaceholder(string scriptText)
    {
        if (string.IsNullOrEmpty(scriptText)) return false;
        if (scriptText.Contains("__KAGUYA_", StringComparison.Ordinal)) return true;
        string compactText = scriptText.Replace(" ", string.Empty).Replace("\t", string.Empty).Replace("\r", string.Empty).Replace("\n", string.Empty);
        return compactText.Contains("varimagePath=\"{", StringComparison.Ordinal) ||
            compactText.Contains("varresultPath=\"{", StringComparison.Ordinal);
    }

    private static readonly string[] PhotoshopProgIdCandidates = new[]
    {
        "Photoshop.Application",
        "Photoshop.Application.BETA.1",
        "Photoshop.Application.BETA",
        "Photoshop.Application.210.1",
        "Photoshop.Application.200.1",
        "Photoshop.Application.160"
    };

    private static object? GetActiveComObject(string progId)
    {
        try
        {
            CLSIDFromProgID(progId, out Guid clsid);
            GetActiveObject(ref clsid, IntPtr.Zero, out object obj);
            return obj;
        }
        catch
        {
            return null;
        }
    }

    private void StartPhotoshopScript(string scriptPath)
    {
        // 1. 优先尝试从已运行的 Photoshop 实例中通过 COM 纯后台静默派发！
        // 耗时 < 5ms，ROT 命中则直接调用 DoJavaScript 执行，未命中瞬间返回 false，绝不挂起卡死！
        if (RunPhotoshopScriptSilentlyViaCom(scriptPath))
        {
            return;
        }

        // 2. 如果 COM 连接未命中（Photoshop 桌面客户端默认未注册到 ROT），降级通过 ShellExecute 派发给已运行的 Photoshop
        // 必须使用 UseShellExecute = true 配合 WindowStyle = Minimized，Windows Shell 才会利用 DDE/IPC 将脚本参数正确转发给已存在的 Photoshop 窗口，且不会弹出阻断焦点的前台窗口！
        string? photoshopExe = FindPhotoshopExecutable();
        if (!string.IsNullOrWhiteSpace(photoshopExe))
        {
            ProcessStartInfo startInfo = new(photoshopExe)
            {
                UseShellExecute = true,
                WindowStyle = ProcessWindowStyle.Minimized
            };
            startInfo.ArgumentList.Add(scriptPath);
            Process.Start(startInfo);
            return;
        }

        Process.Start(new ProcessStartInfo(scriptPath)
        {
            UseShellExecute = true,
            WindowStyle = ProcessWindowStyle.Minimized
        });
    }

    private static bool RunPhotoshopScriptSilentlyViaCom(string scriptPath)
    {
        try
        {
            // 从 ROT 快速获取已运行的 Photoshop COM 对象实例（几毫秒内返回）
            // 绝不调用 Activator.CreateInstance！当 Photoshop 已在运行或未以管理员提权时，CreateInstance 会在 DCOM 中死锁阻塞 30~90 秒！
            object? photoshopApp = null;
            foreach (string candidate in PhotoshopProgIdCandidates)
            {
                photoshopApp = GetActiveComObject(candidate);
                if (photoshopApp != null) break;
            }

            if (photoshopApp == null)
            {
                return false;
            }

            Type photoshopType = photoshopApp.GetType();
            string evalCommand = $"$.evalFile('{scriptPath.Replace("\\", "/")}')";

            // 在后台任务中调用 Photoshop 标准 COM 接口 DoJavaScript
            Task comTask = Task.Run(() =>
            {
                photoshopType.InvokeMember(
                    "DoJavaScript",
                    BindingFlags.InvokeMethod,
                    null,
                    photoshopApp,
                    new object[] { evalCommand });
            });

            // 快速等待 200ms 检测 COM 调用是否立即抛错（如 RPC 通信失败或方法不支持）
            // 如果 200ms 内出现 Fault 异常，则判定 COM 失败降级走 ShellExecute
            bool waitCompleted = comTask.Wait(200);
            if (waitCompleted && comTask.IsFaulted)
            {
                return false;
            }

            return true;
        }
        catch
        {
            return false;
        }
    }

    private static void TryActivatePhotoshopWindow()
    {
        try
        {
            Task.Run(async () =>
            {
                for (int attempt = 0; attempt < 3; attempt++)
                {
                    bool activated = false;
                    foreach (Process process in Process.GetProcessesByName("Photoshop"))
                    {
                        process.Refresh();
                        IntPtr handle = process.MainWindowHandle;
                        if (handle == IntPtr.Zero) continue;
                        if (IsIconic(handle)) ShowWindowAsync(handle, 9);
                        else ShowWindowAsync(handle, 5);
                        SwitchToThisWindow(handle, true);
                        SetForegroundWindow(handle);
                        activated = true;
                        break;
                    }
                    if (activated)
                    {
                        if (attempt == 0) await Task.Delay(120);
                        else break;
                    }
                    else
                    {
                        await Task.Delay(150);
                    }
                }
            });
        }
        catch
        {
            // Best effort only.
        }
    }

    private static string? FindPhotoshopExecutable()
    {
        try
        {
            foreach (Process p in Process.GetProcessesByName("Photoshop"))
            {
                try
                {
                    string? fn = p.MainModule?.FileName;
                    if (!string.IsNullOrWhiteSpace(fn) && File.Exists(fn)) return fn;
                }
                catch {}
            }
        }
        catch {}

        try
        {
            using var key = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Photoshop.exe");
            string? regPath = key?.GetValue("") as string;
            if (!string.IsNullOrWhiteSpace(regPath) && File.Exists(regPath)) return regPath;
        }
        catch {}

        try
        {
            string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string adobeRoot = Path.Combine(programFiles, "Adobe");
            if (Directory.Exists(adobeRoot))
            {
                foreach (string subDir in Directory.EnumerateDirectories(adobeRoot, "Adobe Photoshop*"))
                {
                    string exe = Path.Combine(subDir, "Photoshop.exe");
                    if (File.Exists(exe)) return exe;
                }
            }
        }
        catch {}

        return null;
    }
}
