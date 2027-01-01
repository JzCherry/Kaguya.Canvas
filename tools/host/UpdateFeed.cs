#nullable enable annotations
using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;

namespace KaguyaCanvasHost;

internal sealed class UpdateFeed
{
    internal sealed record Asset(long size, string sha256, int desktop);
    internal sealed record Release(int schema, string product, string runtime, string version, long issued, long expires,
        Asset Lite, Asset Full, JsonElement notes)
    {
        internal Asset Package => BuildConfig.Edition == "Lite" ? Lite : Full;
        internal string Id => version + "-" + Package.sha256;
    }

    private const string Product = "JzCherry/Kaguya.Canvas";
    private const string BaseUrl = "https://github.com/" + Product + "/releases/";
    private const int MaxManifest = 256 * 1024;
    private readonly HttpClient client;
    private readonly string key;

    internal UpdateFeed(string key, HttpMessageHandler? handler = null)
    {
        this.key = key;
        client = new HttpClient(handler ?? new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false,
            UseDefaultCredentials = false, AutomaticDecompression = DecompressionMethods.None });
        client.DefaultRequestHeaders.UserAgent.ParseAdd("Canvas-Updater/1");
        client.DefaultRequestHeaders.CacheControl = new() { NoCache = true };
    }

    internal Release Verify(byte[] data, DateTimeOffset now, bool historical = false, string? expectedVersion = null)
    {
        if (data.Length > MaxManifest) throw new InvalidDataException();
        var options = new JsonSerializerOptions { AllowDuplicateProperties = false, MaxDepth = 12 };
        var envelope = JsonSerializer.Deserialize<JsonElement>(data, options);
        byte[] body = envelope.GetProperty("payload").GetBytesFromBase64();
        using var rsa = RSA.Create();
        rsa.ImportSubjectPublicKeyInfo(Convert.FromBase64String(key), out _);
        if (rsa.KeySize < 3072 || !rsa.VerifyData(body, envelope.GetProperty("signature").GetBytesFromBase64(),
            HashAlgorithmName.SHA256, RSASignaturePadding.Pss)) throw new CryptographicException();
        var item = JsonSerializer.Deserialize<Release>(body, options) ?? throw new InvalidDataException();
        long time = now.ToUnixTimeSeconds();
        if (item.schema != 1 || item.product != Product || item.runtime != "win-x64" || !VersionStore.ValidVersion(item.version) ||
            item.expires <= item.issued || item.notes.ValueKind != JsonValueKind.Array ||
            item.notes.GetArrayLength() is < 1 or > 128)
            throw new InvalidDataException();
        if (historical)
        {
            if (string.IsNullOrEmpty(expectedVersion) || item.version != expectedVersion)
                throw new InvalidDataException();
        }
        else if (item.issued > time + 86400)
        {
            throw new InvalidDataException();
        }
        foreach (var asset in new[] { item.Full, item.Lite })
        {
            if (asset.size is < 1 or > 536870912 || asset.sha256.Length != 64 ||
                Convert.ToHexString(Convert.FromHexString(asset.sha256)) != asset.sha256)
                throw new InvalidDataException();
        }
        if (item.Full.desktop != 0 || item.Lite.desktop < 1 || item.Full.sha256 == item.Lite.sha256)
            throw new InvalidDataException();
        foreach (var note in item.notes.EnumerateArray())
        {
            if (note.GetProperty("kind").GetString() is not ("新增" or "优化" or "修复") ||
                note.GetProperty("area").GetString()?.Length is not (>= 1 and <= 40) ||
                note.GetProperty("text").GetString()?.Length is not (>= 1 and <= 500))
                throw new InvalidDataException();
        }
        if (item.Package.desktop > Environment.Version.Major) throw new PlatformNotSupportedException();
        return item;
    }

    private async Task<HttpResponseMessage> OpenAsync(string url, long offset, CancellationToken token)
    {
        var uri = new Uri(url);
        for (int i = 0; i < 5; i++)
        {
            if (uri.Scheme != "https" || !uri.IsDefaultPort || uri.UserInfo != "" ||
                uri.IdnHost is not ("github.com" or "release-assets.githubusercontent.com" or "objects.githubusercontent.com"))
                throw new InvalidDataException();
            using var request = new HttpRequestMessage(HttpMethod.Get, uri);
            if (offset > 0) request.Headers.Range = new(offset, null);
            var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
            if (response.StatusCode is HttpStatusCode.OK or HttpStatusCode.PartialContent) return response;
            using (response)
            {
                if ((int)response.StatusCode is not (301 or 302 or 303 or 307 or 308) || response.Headers.Location == null)
                    throw new HttpRequestException();
                uri = new Uri(uri, response.Headers.Location);
            }
        }
        throw new HttpRequestException();
    }

    // Development builds can display public release information. It is never an installable offer.
    internal async Task<(string Version, string Notes)> ReadReleaseInfoAsync(CancellationToken token)
    {
        using var response = await client.GetAsync("https://api.github.com/repos/" + Product + "/releases/latest",
            HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
        if (response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests)
        {
            // The anonymous API quota can be shared by many users. Read only the release tag, never follow the redirect.
            using var request = new HttpRequestMessage(HttpMethod.Head, BaseUrl + "latest");
            using var page = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
            const string prefix = BaseUrl + "tag/v";
            if (page.StatusCode != HttpStatusCode.Found || page.Headers.Location is not { IsAbsoluteUri: true } location ||
                !location.AbsoluteUri.StartsWith(prefix, StringComparison.Ordinal)) throw new HttpRequestException();
            string version = location.AbsoluteUri[prefix.Length..];
            if (!VersionStore.ValidVersion(version)) throw new InvalidDataException();
            return (version, "");
        }
        if (response.StatusCode != HttpStatusCode.OK || response.Content.Headers.ContentLength > MaxManifest)
            throw new HttpRequestException();
        await response.Content.LoadIntoBufferAsync(MaxManifest, token).ConfigureAwait(false);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(token).ConfigureAwait(false));
        var root = doc.RootElement;
        string tag = root.GetProperty("tag_name").GetString() ?? "";
        if (!tag.StartsWith('v') || !VersionStore.ValidVersion(tag[1..])) throw new InvalidDataException();
        return (tag[1..], root.TryGetProperty("body", out var notes) ? notes.GetString() ?? "" : "");
    }

    internal async Task<Release> CheckAsync(CancellationToken token)
    {
        using var response = await OpenAsync(BaseUrl + "latest/download/update.json", 0, token).ConfigureAwait(false);
        if (response.StatusCode != HttpStatusCode.OK || response.Content.Headers.ContentLength > MaxManifest)
            throw new InvalidDataException();
        await response.Content.LoadIntoBufferAsync(MaxManifest, token).ConfigureAwait(false);
        DateTimeOffset now = response.Headers.Date ?? DateTimeOffset.UtcNow;
        return Verify(await response.Content.ReadAsByteArrayAsync(token).ConfigureAwait(false), now, false, null);
    }

    internal async Task<Release> CheckVersionAsync(string version, CancellationToken token)
    {
        if (!VersionStore.ValidVersion(version)) throw new InvalidDataException();
        using var response = await OpenAsync(BaseUrl + "download/v" + version + "/update.json", 0, token).ConfigureAwait(false);
        if (response.StatusCode != HttpStatusCode.OK || response.Content.Headers.ContentLength > MaxManifest)
            throw new InvalidDataException();
        await response.Content.LoadIntoBufferAsync(MaxManifest, token).ConfigureAwait(false);
        DateTimeOffset now = response.Headers.Date ?? DateTimeOffset.UtcNow;
        return Verify(await response.Content.ReadAsByteArrayAsync(token).ConfigureAwait(false), now, true, version);
    }

    internal sealed class ChangedDownload : IOException { }

    private static void TryDeleteQuiet(string path)
    {
        for (int i = 0; i < 3; i++)
        {
            try { if (File.Exists(path)) File.Delete(path); return; }
            catch { if (i < 2) Thread.Sleep(80); }
        }
    }

    internal async Task DownloadAsync(Release release, string path, Action<long,long> progress, CancellationToken token)
    {
        string fullPath = Path.GetFullPath(path);
        string receipt = Path.ChangeExtension(fullPath, ".sha256");
        bool hasPart = File.Exists(fullPath);
        if (hasPart) ManagedFiles.Plain(fullPath);
        bool hasReceipt = File.Exists(receipt);
        if (hasPart && !hasReceipt && new FileInfo(fullPath).Length == 0)
        {
            TryDeleteQuiet(fullPath);
            hasPart = false;
        }
        bool resume = hasPart;
        if (resume != hasReceipt) throw new ChangedDownload();

        long finalLength = 0;
        string? lastDigest = null;
        using var hasher = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        using (var file = new FileStream(fullPath, resume ? FileMode.Open : FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536, true))
        {
            ManagedFiles.SingleFile(file);
            if ((File.GetAttributes(fullPath) & FileAttributes.ReparsePoint) != 0) throw new IOException();
            if (resume)
            {
                ManagedFiles.Plain(receipt);
                if (new FileInfo(receipt).Length != 64 || file.Length > release.Package.size)
                    throw new ChangedDownload();
                file.Position = 0;
                byte[] checkBuf = new byte[65536];
                int read;
                while ((read = file.Read(checkBuf, 0, checkBuf.Length)) > 0)
                    hasher.AppendData(checkBuf, 0, read);
                string expectedReceipt = File.ReadAllText(receipt);
                if (Convert.ToHexString(hasher.GetCurrentHash()) != expectedReceipt)
                    throw new ChangedDownload();
                file.Position = file.Length;
            }
            try
            {
                lastDigest = await TransferAsync(release, file, hasher, progress, token).ConfigureAwait(false);
            }
            finally
            {
                finalLength = file.Length;
                if (finalLength > 0)
                {
                    file.Flush(true);
                    string digest = lastDigest ?? Convert.ToHexString(hasher.GetCurrentHash());
                    try { VersionStore.AtomicWrite(receipt, System.Text.Encoding.ASCII.GetBytes(digest)); } catch { }
                }
            }
        }
        if (finalLength == 0)
        {
            TryDeleteQuiet(fullPath);
            TryDeleteQuiet(receipt);
        }
    }

    private async Task<string> TransferAsync(Release release, FileStream file, IncrementalHash hasher, Action<long,long> progress, CancellationToken token)
    {
        var asset = release.Package;
        string url = BaseUrl + "download/v" + release.version + "/Kaguya.Canvas-v" + release.version + "-win-x64-" + BuildConfig.Edition + ".exe";
        if (file.Length < asset.size)
        {
            using var headerTimeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            headerTimeout.CancelAfter(TimeSpan.FromSeconds(30));
            using var response = await OpenAsync(url, file.Length, headerTimeout.Token).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.PartialContent)
            {
                var range = response.Content.Headers.ContentRange;
                if (range?.Unit != "bytes" || range.From != file.Length || range.To != asset.size - 1 || range.Length != asset.size)
                    throw new InvalidDataException();
            }
            else
            {
                file.SetLength(0);
                file.Position = 0;
                _ = hasher.GetHashAndReset();
            }
            if (response.Content.Headers.ContentLength is long length && length != asset.size - file.Length)
                throw new InvalidDataException();
            using var stream = await response.Content.ReadAsStreamAsync(token).ConfigureAwait(false);
            long start = file.Position = file.Length;
            var timer = Stopwatch.StartNew();
            byte[] buffer = new byte[65536];
            using var idle = CancellationTokenSource.CreateLinkedTokenSource(token);
            while (true)
            {
                idle.CancelAfter(TimeSpan.FromSeconds(45));
                int count = await stream.ReadAsync(buffer, idle.Token).ConfigureAwait(false);
                if (count == 0) break;
                if (file.Position + count > asset.size) throw new InvalidDataException();
                await file.WriteAsync(buffer.AsMemory(0, count), token).ConfigureAwait(false);
                hasher.AppendData(buffer, 0, count);
                if (timer.ElapsedMilliseconds < 300) continue;
                progress(file.Position, (file.Position - start) * 1000 / timer.ElapsedMilliseconds);
                start = file.Position;
                timer.Restart();
            }
        }
        if (file.Length != asset.size) throw new EndOfStreamException();
        string actualDigest = Convert.ToHexString(hasher.GetHashAndReset());
        if (actualDigest != asset.sha256)
        {
            file.SetLength(0);
            throw new CryptographicException();
        }
        token.ThrowIfCancellationRequested();
        return actualDigest;
    }
}
