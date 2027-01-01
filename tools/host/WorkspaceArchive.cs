using System.Text;
using System.Text.Json;
using System.Security.Cryptography;

namespace KaguyaCanvasHost;

// 窗口只处理目标选择、消息解码和 WebView 回执。写入器不接触窗口和请求对象。
internal sealed partial class CanvasForm
{
    private async Task SaveWorkspaceNativeAsync(string requestId, JsonElement root)
    {
        try
        {
            await WriteWorkspaceNativeAsync(requestId, root);
        }
        catch (Exception ex)
        {
            // 仅按最外层异常判断。替换后若保留了恢复副本，优先把位置交给用户。
            string message = ex switch
            {
                _ when IsFileInUse(ex)
                    => "文件被占用，请关闭正在使用它的程序后重试，或另存为新文件。",
                UnauthorizedAccessException => "当前文件或目录没有访问权限，请检查权限或另存到其他目录。",
                _ => ex.Message
            };
            SendNativeError(requestId, message);
        }
    }

    private static List<WorkspaceArchiveWriter.Resource> ReadNativeArchiveResources(JsonElement root)
    {
        if (!root.TryGetProperty("resources", out JsonElement items) || items.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Missing workspace resource list.");
        if (items.GetArrayLength() > WorkspaceArchiveWriter.MaxResources)
            throw new InvalidOperationException("Too many images for .kagyv archive format (max 65535).");

        List<WorkspaceArchiveWriter.Resource> resources = new(items.GetArrayLength());
        foreach (JsonElement item in items.EnumerateArray())
        {
            var resource = new WorkspaceArchiveWriter.Resource
            {
                Id = ReadJsonString(item, "id"),
                Mime = ReadJsonString(item, "mime"),
                SourceType = ReadJsonString(item, "sourceType").ToLowerInvariant(),
                SourcePath = NormalizeFilePath(ReadJsonString(item, "sourcePath")),
                SourceVersion = ReadJsonString(item, "sourceVersion"),
                Offset = ReadJsonLong(item, "offset", -1),
                Length = ReadJsonLong(item, "length", -1),
                DataBase64 = ReadJsonString(item, "dataBase64")
            };
            resources.Add(resource);
        }
        return resources;
    }

    private async Task WriteWorkspaceNativeAsync(string requestId, JsonElement root)
    {
        string targetPath = Environment.ExpandEnvironmentVariables(ReadJsonString(root, "path").Trim());
        string expectedVersion = ReadJsonString(root, "expectedVersion");
        if (string.IsNullOrWhiteSpace(targetPath))
        {
            targetPath = ChooseWorkspaceArchiveTarget(requestId, root);
            if (string.IsNullOrEmpty(targetPath)) return;
            expectedVersion = await Task.Run(() => WorkspaceFileCommit.Version(targetPath));
        }
        if (string.IsNullOrEmpty(expectedVersion) || ReadJsonBool(root, "copyOnly", false)) expectedVersion = "missing";
        if (!root.TryGetProperty("metaJson", out JsonElement metaProp))
            throw new InvalidDataException("Missing workspace metadata.");
        string metaJsonText = metaProp.ValueKind == JsonValueKind.String ? (metaProp.GetString() ?? "") : metaProp.GetRawText();
        List<WorkspaceArchiveWriter.Resource> resources = ReadNativeArchiveResources(root);

        void Report(int index, int total, long bytesWritten, string currentId) =>
            SendNativeEvent("saveProgress", new { index, total, bytesWritten, currentId });

        await Task.Run(() =>
        {
            var result = WorkspaceArchiveWriter.Write(targetPath, expectedVersion, metaJsonText, resources, Report);
            SendNativeSuccess(requestId, new
            {
                ok = true,
                path = result.Path,
                name = Path.GetFileName(result.Path),
                size = result.Size,
                fileVersion = result.Version,
                resourceIndices = result.Indices.Select(item => new
                {
                    id = item.Id, offset = item.Offset, length = item.Length, archivePath = result.Path
                })
            });
        });
    }
}

// 独立的 KGYV 写入器。输入只含已解析的数据，输出是提交成功后的版本及原图位置。
internal static class WorkspaceArchiveWriter
{
    internal const int MaxResources = ushort.MaxValue;
    internal sealed record IndexEntry(string Id, long Offset, long Length);
    internal sealed record Result(string Path, string Version, long Size, IReadOnlyList<IndexEntry> Indices);
    internal delegate void Progress(int index, int total, long bytesWritten, string currentId);

    internal sealed class Resource
    {
        public string Id { get; init; } = string.Empty;
        public string Mime { get; init; } = string.Empty;
        public string SourceType { get; init; } = string.Empty;
        public string SourcePath { get; init; } = string.Empty;
        public string SourceVersion { get; init; } = string.Empty;
        public long Offset { get; init; }
        public long Length { get; init; }
        public string DataBase64 { get; init; } = string.Empty;
    }

    // 元数据可包含大量缩略图。复用即将写入的字节，只校验结构，不复制整棵 JSON。
    private static void ValidateWorkspaceMetadata(byte[] bytes)
    {
        var reader = new System.Text.Json.Utf8JsonReader(bytes);
        if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
            throw new InvalidDataException("Invalid workspace metadata.");
        bool nodes = false, edges = false;
        while (reader.Read() && reader.TokenType == JsonTokenType.PropertyName)
        {
            bool isNodes = reader.ValueTextEquals("nodes");
            bool isEdges = reader.ValueTextEquals("edges");
            if (!reader.Read() || ((isNodes || isEdges) && reader.TokenType != JsonTokenType.StartArray)
                || (isNodes && nodes) || (isEdges && edges))
                throw new InvalidDataException("Invalid workspace graph.");
            nodes |= isNodes;
            edges |= isEdges;
            reader.Skip();
        }
        if (!nodes || !edges || reader.TokenType != JsonTokenType.EndObject || reader.Read())
            throw new InvalidDataException("Incomplete workspace metadata.");
    }
    private static void ValidateResources(IReadOnlyList<Resource> resources)
    {
        if (resources.Count > MaxResources)
            throw new InvalidOperationException("Too many images for .kagyv archive format (max 65535).");
        HashSet<string> ids = new(StringComparer.Ordinal);
        foreach (Resource resource in resources)
        {
            if (string.IsNullOrWhiteSpace(resource.Id) || !ids.Add(resource.Id))
                throw new InvalidDataException("Missing or duplicate workspace resource ID.");
            if (resource.SourceType != "file" && resource.SourceType != "base64" && resource.SourceType != "slice")
                throw new InvalidDataException("Invalid workspace resource type.");
            if (resource.SourceType == "slice" && (resource.Offset < 0 || resource.Length <= 0 || resource.Length > uint.MaxValue))
                throw new InvalidDataException("Invalid workspace resource slice.");
        }
    }

    internal static Result Write(string targetPath, string expectedVersion, string metaJsonText,
        IReadOnlyList<Resource> resources, Progress? report = null)
    {
        ValidateResources(resources);
        string fullPath = Path.GetFullPath(targetPath);
        if (!string.Equals(Path.GetExtension(fullPath), ".kagyv", StringComparison.OrdinalIgnoreCase))
        {
            throw new IOException("请另存为扩展名为 .kagyv 的新文件。");
        }
        string? directory = Path.GetDirectoryName(fullPath);
        if (string.IsNullOrWhiteSpace(directory))
        {
            throw new InvalidOperationException("Invalid save path.");
        }
        Directory.CreateDirectory(directory);
        string tempPath = fullPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        List<IndexEntry> indices = new(resources.Count);
        long size;
        bool created = false;
        try
        {
            using var original = WorkspaceFileCommit.LockOriginal(fullPath, expectedVersion);
            using var digest = SHA256.Create();
            byte[] metadata = Encoding.UTF8.GetBytes(metaJsonText);
            ValidateWorkspaceMetadata(metadata);
            using (FileStream output = new(tempPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1024 * 1024, FileOptions.SequentialScan))
            {
                created = true;
                // 写入的同时计算预期内容，提交后仍独立读回。临时文件无需再整份读取。
                using var hashing = new CryptoStream(output, digest, CryptoStreamMode.Write, leaveOpen: true);
                WritePayload(output, hashing, metadata, resources, indices, report, original, expectedVersion);
                hashing.FlushFinalBlock();
                output.Flush(true);
                size = output.Length;
            }
            string version = WorkspaceFileCommit.Replace(tempPath, fullPath, expectedVersion,
                Convert.ToHexString(digest.Hash!), original);
            return new Result(fullPath, version, size, indices);
        }
        catch
        {
            try { if (created && File.Exists(tempPath)) File.Delete(tempPath); } catch {}
            throw;
        }
    }

    private static void WritePayload(FileStream output, Stream hashing, byte[] metadata, IReadOnlyList<Resource> resources,
        List<IndexEntry> indices, Progress? report, FileStream? original, string expectedVersion)
    {
        using BinaryWriter writer = new(hashing, Encoding.UTF8, leaveOpen: true);
        writer.Write("KGYV"u8);
        writer.Write((ushort)1);
        writer.Write((uint)metadata.Length);
        writer.Write(metadata);
        writer.Write((ushort)resources.Count);
        byte[] buffer = new byte[1024 * 1024];
        var sources = new Dictionary<string, FileStream>(StringComparer.OrdinalIgnoreCase);
        var versions = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (original != null)
        {
            sources.Add(original.Name, original);
            versions.Add(original.Name, expectedVersion);
        }
        long lastProgress = Environment.TickCount64;
        try
        {
            for (int i = 0; i < resources.Count; i++)
            {
                Resource item = resources[i];
                byte[] id = Encoding.UTF8.GetBytes(item.Id);
                byte[] mime = Encoding.UTF8.GetBytes(string.IsNullOrWhiteSpace(item.Mime) ? "image/png" : item.Mime);
                if (id.Length > 255) throw new InvalidOperationException($"Image resource ID is too long: {item.Id}");
                if (mime.Length > 255) throw new InvalidOperationException($"Image resource MIME is too long: {item.Id}");

                FileStream? source = null;
                byte[]? inline = null;
                long length;
                if (item.SourceType == "base64")
                {
                    string data = item.DataBase64;
                    inline = Convert.FromBase64String(data[(data.IndexOf(',') + 1)..]);
                    length = inline.Length;
                }
                else
                {
                    source = OpenSource(item, sources, versions);
                    length = item.SourceType == "slice" ? item.Length : source.Length;
                }
                if (item.Length > 0 && length != item.Length)
                    throw new InvalidDataException("原图长度已变化，保存已停止，请重试。");
                if (length == 0) throw new InvalidDataException($"Empty image resource: {item.Id}");
                if (length > uint.MaxValue) throw new InvalidOperationException($"Resource file exceeds .kagyv 4GB limit: {item.SourcePath}");

                writer.Write((byte)id.Length);
                writer.Write(id);
                writer.Write((byte)mime.Length);
                writer.Write(mime);
                writer.Write((uint)length);
                writer.Flush();
                indices.Add(new IndexEntry(item.Id, output.Position, length));
                if (inline != null) hashing.Write(inline);
                else CopyExactly(source!, hashing, length, buffer, item.Id);

                long now = Environment.TickCount64;
                if (report != null && (now - lastProgress > 60 || i == resources.Count - 1))
                {
                    lastProgress = now;
                    report(i + 1, resources.Count, output.Position, item.Id);
                }
            }
        }
        finally
        {
            foreach (FileStream source in sources.Values)
            {
                if (ReferenceEquals(source, original)) continue;
                try { source.Dispose(); } catch {}
            }
        }
    }

    // 流和版本只在本次写入内复用。整图的长度、切片的范围和实际复制都使用同一个打开的文件。
    private static FileStream OpenSource(Resource item, Dictionary<string, FileStream> sources, Dictionary<string, string> versions)
    {
        string path = item.SourcePath;
        if (string.IsNullOrWhiteSpace(path)) throw new InvalidOperationException($"Invalid file path for image: {item.Id}");
        if (!sources.TryGetValue(path, out FileStream? source))
        {
            source = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 1024 * 1024, FileOptions.SequentialScan);
            sources.Add(path, source);
        }
        if (item.SourceType == "slice")
        {
            if (!versions.TryGetValue(path, out string? version))
                versions[path] = version = WorkspaceFileCommit.Version(path);
            if (!WorkspaceFileCommit.SameVersion(version, item.SourceVersion))
                throw new IOException("原图所在的画布文件已变化，无法按旧位置读取原图。请先保留编辑并检查原件。");
            if (item.Offset > source.Length - item.Length)
                throw new EndOfStreamException($"Archive slice truncated for resource {item.Id}.");
            source.Position = item.Offset;
        }
        else source.Position = 0;
        return source;
    }

    private static void CopyExactly(Stream source, Stream output, long remaining, byte[] buffer, string id)
    {
        while (remaining > 0)
        {
            int read = source.Read(buffer, 0, (int)Math.Min(buffer.Length, remaining));
            if (read == 0) throw new EndOfStreamException($"Source file truncated for resource {id}: {remaining} bytes remaining.");
            output.Write(buffer, 0, read);
            remaining -= read;
        }
    }
}
