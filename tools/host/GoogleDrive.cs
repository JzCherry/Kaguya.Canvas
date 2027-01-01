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
    private void LoadGoogleTokenState()
    {
        try
        {
            if (!File.Exists(googleTokenFile)) return;
            string text = File.ReadAllText(googleTokenFile, Encoding.UTF8);
            GoogleTokenState? state = JsonSerializer.Deserialize<GoogleTokenState>(text);
            if (state != null)
            {
                googleTokenState = state;
            }
        }
        catch
        {
            googleTokenState = new GoogleTokenState();
        }
    }

    // 多个版本可以共用登录文件。只比对加密后的长期授权标记，不接管另一实例的凭据。
    private string ReadGoogleLoginStamp()
    {
        string text;
        try { text = File.ReadAllText(googleTokenFile, Encoding.UTF8); }
        catch (FileNotFoundException) { return ""; }
        catch (DirectoryNotFoundException) { return ""; }
        try { return JsonSerializer.Deserialize<GoogleTokenState>(text)?.RefreshTokenProtected ?? ""; }
        catch (JsonException)
        {
            // 只有在用户重新授权期间旧损坏记录没有再变化时才允许替换。
            return "invalid:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
        }
    }

    private bool MatchesGoogleLogin(string expected)
    {
        try { return ReadGoogleLoginStamp() == expected; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return false; }
    }

    private bool SaveGoogleTokenState() => SaveGoogleTokenState(googleTokenState, googleTokenState.RefreshTokenProtected);

    private bool SaveGoogleTokenState(GoogleTokenState candidate, string expectedLogin)
    {
        try
        {
            return WorkspaceFileCommit.WithTargetLock(googleTokenFile, path =>
            {
                if (string.IsNullOrWhiteSpace(candidate.RefreshTokenProtected) || !MatchesGoogleLogin(expectedLogin)) return false;
                WriteHostConfig(path, JsonSerializer.Serialize(candidate, new JsonSerializerOptions { WriteIndented = true }));
                return true;
            });
        }
        catch { return false; }
    }

    private void RemoveGoogleLogin(string expected)
    {
        WorkspaceFileCommit.WithTargetLock(googleTokenFile, path =>
        {
            if (expected.Length > 0 && ReadGoogleLoginStamp() == expected) File.Delete(path);
            return true;
        });
    }

    // 恢复出厂只取消本机登录，不撤销其他设备的授权，也不访问云端。
    private static bool ClearLocalGoogleFile(string file, string? expected)
    {
        return WorkspaceFileCommit.WithTargetLock(file, path =>
        {
            try
            {
                if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return false;
            }
            catch (FileNotFoundException) { return true; }
            catch (DirectoryNotFoundException) { return true; }
            var saved = JsonSerializer.Deserialize<GoogleTokenState>(File.ReadAllText(path, Encoding.UTF8));
            if (string.IsNullOrWhiteSpace(saved?.RefreshTokenProtected) ||
                (expected != null && saved.RefreshTokenProtected != expected)) return false;
            File.Delete(path);
            return !File.Exists(path);
        });
    }

    private bool ForgetLocalGoogleLogin()
    {
        string expected = googleTokenState.RefreshTokenProtected;
        if (!ClearLocalGoogleFile(googleTokenFile, expected)) return false;
        googleTokenState = new GoogleTokenState();
        return true;
    }

    private static string ProtectString(string value)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;
        byte[] bytes = Encoding.UTF8.GetBytes(value);
        byte[] protectedBytes = ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser);
        return Convert.ToBase64String(protectedBytes);
    }

    private static string UnprotectString(string value)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;
        try
        {
            byte[] bytes = Convert.FromBase64String(value);
            byte[] plain = ProtectedData.Unprotect(bytes, null, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(plain);
        }
        catch
        {
            return string.Empty;
        }
    }

    private static long NowMs()
    {
        return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    }

    private static void SafeOpenDirectoryOrUrl(string path)
    {
        try
        {
            Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
        }
        catch
        {
            try
            {
                if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
                {
                    // Escape basic ampersands for cmd.exe
                    string escapedPath = path.Replace("&", "^&");
                    Process.Start(new ProcessStartInfo("cmd", $"/c start \"\" \"{escapedPath}\"") { CreateNoWindow = true });
                }
                else
                {
                    throw;
                }
            }
            catch (Exception ex)
            {
                throw new InvalidOperationException("Failed to open directory or url automatically. Path: " + path, ex);
            }
        }
    }

    private Dictionary<string, object?> GetGoogleDriveStatusPayload()
    {
        bool connected = !googleDriveDisconnecting && !string.IsNullOrWhiteSpace(googleTokenState.RefreshTokenProtected)
            && MatchesGoogleLogin(googleTokenState.RefreshTokenProtected);
        if (!connected) return new() { ["connected"] = false };
        return new Dictionary<string, object?>
        {
            ["connected"] = connected,
            ["userEmail"] = googleTokenState.UserEmail ?? string.Empty,
            ["autoBackupAccount"] = googleTokenState.AutoBackupAccount,
            ["fileId"] = googleTokenState.FileId ?? string.Empty,
            ["lastSync"] = googleTokenState.LastSyncUnixMs > 0 ? googleTokenState.LastSyncUnixMs : null
        };
    }

    private async Task<Dictionary<string, object?>> StartGoogleDriveLoginAsync()
    {
        if (string.IsNullOrWhiteSpace(GoogleClientId) ||
            GoogleClientId.StartsWith("YOUR_GOOGLE_CLIENT_", StringComparison.OrdinalIgnoreCase) ||
            string.IsNullOrWhiteSpace(GoogleClientSecret) ||
            GoogleClientSecret.StartsWith("YOUR_GOOGLE_CLIENT_", StringComparison.OrdinalIgnoreCase))
        {
            return new Dictionary<string, object?>
            {
                ["ok"] = false,
                ["error"] = "Google OAuth credentials are not configured in this build. Place client_secret.json in project root and rebuild."
            };
        }

        if (googleOAuthInProgress || googleDriveDisconnecting)
        {
            throw new InvalidOperationException("Google OAuth login is already in progress.");
        }

        var owner = googleTokenState;
        string expectedLogin = ReadGoogleLoginStamp();
        googleOAuthInProgress = true;
        try
        {
            string state = CreateRandomBase64Url(32);
            string verifier = CreateRandomBase64Url(64);
            string challenge = ToBase64Url(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));

            using HttpListener listener = new();
            listener.Prefixes.Add("http://127.0.0.1:" + GoogleOAuthLoopbackPort + "/");
            try
            {
                listener.Start();
            }
            catch (HttpListenerException ex) when (ex.NativeErrorCode == 32 || ex.NativeErrorCode == 183)
            {
                throw new InvalidOperationException("Google OAuth callback port http://localhost:38438 is already in use. Close any old Kaguya Canvas login window or the app using this port, then try again.", ex);
            }

            string authUrl = "https://accounts.google.com/o/oauth2/v2/auth" +
                "?client_id=" + Uri.EscapeDataString(GoogleClientId) +
                "&redirect_uri=" + Uri.EscapeDataString(GoogleRedirectUri) +
                "&response_type=code" +
                "&scope=" + Uri.EscapeDataString(GoogleScope) +
                "&access_type=offline" +
                "&prompt=consent" +
                "&code_challenge=" + Uri.EscapeDataString(challenge) +
                "&code_challenge_method=S256" +
                "&state=" + Uri.EscapeDataString(state);

            SafeOpenDirectoryOrUrl(authUrl);

            Task<HttpListenerContext> callbackTask = listener.GetContextAsync();
            Task timeoutTask = Task.Delay(TimeSpan.FromMinutes(3));
            Task completed = await Task.WhenAny(callbackTask, timeoutTask);
            if (completed != callbackTask)
            {
                throw new TimeoutException("Google login timed out.");
            }

            HttpListenerContext context = await callbackTask;
            string code = context.Request.QueryString["code"] ?? string.Empty;
            string callbackState = context.Request.QueryString["state"] ?? string.Empty;
            string error = context.Request.QueryString["error"] ?? string.Empty;

            if (!string.IsNullOrWhiteSpace(error))
            {
                await WriteOAuthCallbackPageAsync(context, "Google authorization failed. You can close this window and return to Kaguya Canvas.");
                return new Dictionary<string, object?> { ["ok"] = false, ["error"] = error };
            }
            if (string.IsNullOrWhiteSpace(code) || callbackState != state)
            {
                await WriteOAuthCallbackPageAsync(context, "Google authorization callback is invalid. You can close this window and return to Kaguya Canvas.");
                return new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Invalid Google OAuth callback." };
            }

            bool ok = await ExchangeGoogleCodeForLongLivedTokenAsync(code, verifier, owner, expectedLogin);
            string callbackMessage = ok
                ? "Google Drive login is complete. You can close this window and return to Kaguya Canvas."
                : (lastGoogleLoginError == "MISSING_DRIVE_SCOPE"
                    ? "Google Drive permission was not granted. Please close this window, retry login, and check the Google Drive permission box on the consent screen."
                    : "Google login failed. Please confirm the OAuth client can issue offline desktop credentials.");
            await WriteOAuthCallbackPageAsync(context, callbackMessage);

            return new Dictionary<string, object?>
            {
                ["ok"] = ok,
                ["error"] = ok
                    ? string.Empty
                    : (!string.IsNullOrWhiteSpace(lastGoogleLoginError)
                        ? lastGoogleLoginError
                        : "Unable to exchange Google authorization code for long-lived credentials.")
            };
        }
        finally
        {
            googleOAuthInProgress = false;
        }
    }

    private async Task<bool> ExchangeGoogleCodeForLongLivedTokenAsync(string code, string verifier, GoogleTokenState owner, string expectedLogin)
    {
        lastGoogleLoginError = string.Empty;
        if (googleDriveDisconnecting || !ReferenceEquals(owner, googleTokenState) || !MatchesGoogleLogin(expectedLogin)) return false;
        try
        {
            using HttpRequestMessage request = new(HttpMethod.Post, "https://oauth2.googleapis.com/token")
            {
                Content = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["client_id"] = GoogleClientId,
                    ["client_secret"] = GoogleClientSecret,
                    ["code"] = code,
                    ["code_verifier"] = verifier,
                    ["grant_type"] = "authorization_code",
                    ["redirect_uri"] = GoogleRedirectUri
                })
            };

            using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
            using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            string body = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                return false;
            }

            using JsonDocument document = JsonDocument.Parse(body);
            JsonElement root = document.RootElement;
            string? access = root.TryGetProperty("access_token", out var shortLived) ? shortLived.GetString() : null;
            string? refresh = root.TryGetProperty("refresh_token", out var longLived) ? longLived.GetString() : null;
            string grantedScope = ReadJsonString(root, "scope");
            int expires = ReadJsonInt(root, "expires_in", 3600);
            if (!grantedScope.Split(' ', StringSplitOptions.RemoveEmptyEntries).Contains("https://www.googleapis.com/auth/drive.file", StringComparer.OrdinalIgnoreCase))
            {
                lastGoogleLoginError = "MISSING_DRIVE_SCOPE";
                return false;
            }
            // 无法从旧凭据证明是同一账号。新授权必须独立完整，不能继承原备份编号或同步时间。
            if (string.IsNullOrWhiteSpace(access) || string.IsNullOrWhiteSpace(refresh))
            {
                lastGoogleLoginError = "INCOMPLETE_GOOGLE_LOGIN";
                return false;
            }

            RequireGoogleBackupSession(owner, expectedLogin);
            var next = new GoogleTokenState
            {
                RefreshTokenProtected = ProtectString(refresh),
                AccessTokenProtected = ProtectString(access),
                ExpiresAtUnixMs = NowMs() + Math.Max(60, expires - 60) * 1000L
            };
            await FillGoogleUserInfoAsync(access, next);
            RequireGoogleBackupSession(owner, expectedLogin);
            // 先完整保存，失败时不发布半套状态。替换对象也会使旧任务的归属检查失效。
            if (!SaveGoogleTokenState(next, expectedLogin))
            {
                lastGoogleLoginError = "GOOGLE_LOGIN_SAVE_FAILED";
                return false;
            }
            googleTokenState = next;
            return true;
        }
        catch
        {
            return false;
        }
    }

    private async Task FillGoogleUserInfoAsync(string accessToken, GoogleTokenState next)
    {
        if (string.IsNullOrWhiteSpace(accessToken)) return;
        try
        {
            using HttpRequestMessage request = new(HttpMethod.Get, "https://www.googleapis.com/oauth2/v2/userinfo");
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + accessToken);
            using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
            using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            if (!response.IsSuccessStatusCode) return;
            string body = await response.Content.ReadAsStringAsync();
            using JsonDocument document = JsonDocument.Parse(body);
            next.UserEmail = ReadJsonString(document.RootElement, "email");
            string accountId = ReadJsonString(document.RootElement, "id").Trim();
            if (accountId.Length > 0)
                next.AutoBackupAccount = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("canvas-drive:" + accountId)));
        }
        catch
        {
            // Manual backup and restore remain available without the account identifier.
        }
    }

    // Older sessions have no account identifier. Resolve it only on the storage panel.
    private bool resolvingGoogleBackupAccount;
    private async Task ResolveGoogleBackupAccountAsync()
    {
        var owner = googleTokenState;
        if (!string.IsNullOrEmpty(owner.AutoBackupAccount) || string.IsNullOrWhiteSpace(owner.RefreshTokenProtected)
            || googleDriveDisconnecting || !MatchesGoogleLogin(owner.RefreshTokenProtected)) return;
        if (resolvingGoogleBackupAccount) return;
        resolvingGoogleBackupAccount = true;
        try
        {
            string access = await EnsureGoogleAccessTokenAsync();
            if (string.IsNullOrWhiteSpace(access) || access.StartsWith("__ERR_", StringComparison.Ordinal)) return;
            RequireGoogleBackupSession(owner);
            var identity = new GoogleTokenState();
            await FillGoogleUserInfoAsync(access, identity);
            RequireGoogleBackupSession(owner);
            if (string.IsNullOrEmpty(identity.AutoBackupAccount)) return;
            owner.AutoBackupAccount = identity.AutoBackupAccount;
            if (!string.IsNullOrWhiteSpace(identity.UserEmail)) owner.UserEmail = identity.UserEmail;
            SaveGoogleTokenState();
        }
        catch (InvalidOperationException) { /* Account changed while waiting. */ }
        finally { resolvingGoogleBackupAccount = false; }
    }

    private async Task<string> EnsureGoogleAccessTokenAsync()
    {
        var owner = googleTokenState;
        if (!MatchesGoogleLogin(owner.RefreshTokenProtected)) return string.Empty;
        string access = UnprotectString(owner.AccessTokenProtected ?? string.Empty);
        if (!string.IsNullOrWhiteSpace(access) && googleTokenState.ExpiresAtUnixMs > NowMs() + 2 * 60 * 1000)
        {
            return access;
        }

        string refresh = UnprotectString(googleTokenState.RefreshTokenProtected ?? string.Empty);
        if (string.IsNullOrWhiteSpace(refresh)) return string.Empty;

        try
        {
            using HttpRequestMessage request = new(HttpMethod.Post, "https://oauth2.googleapis.com/token")
            {
                Content = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["client_id"] = GoogleClientId,
                    ["client_secret"] = GoogleClientSecret,
                    ["refresh_token"] = refresh,
                    ["grant_type"] = "refresh_token"
                })
            };

            using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
            using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            string body = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode) return string.Empty;
            using JsonDocument document = JsonDocument.Parse(body);
            JsonElement root = document.RootElement;
            // 等待刷新期间可能已退出，旧响应不能恢复已结束的会话。
            if (!ReferenceEquals(owner, googleTokenState) || !MatchesGoogleLogin(owner.RefreshTokenProtected)) return string.Empty;
            access = ReadJsonString(root, "access_token");
            int expires = ReadJsonInt(root, "expires_in", 3600);
            googleTokenState.AccessTokenProtected = ProtectString(access);
            googleTokenState.ExpiresAtUnixMs = NowMs() + Math.Max(60, expires - 60) * 1000L;
            SaveGoogleTokenState();
            return access;
        }
        catch
        {
            return "__ERR_NETWORK__";
        }
    }

    private async Task<string> GoogleApiAsync(HttpMethod method, string url, string? body = null, string contentType = "application/json")
    {
        try
        {
            var owner = googleTokenState;
            string token = await EnsureGoogleAccessTokenAsync();
            RequireGoogleBackupSession(owner);
            if (token == "__ERR_NETWORK__")
            {
                return "{\"ok\":false,\"error\":" + JsonSerializer.Serialize("Unable to connect to Google servers (SSL handshake failed). Please check your network and proxy/VPN settings.") + "}";
            }
            if (string.IsNullOrWhiteSpace(token))
            {
                return "{\"ok\":false,\"auth\":false,\"error\":\"Google Drive is not logged in or authorization expired.\"}";
            }

            using HttpRequestMessage request = new(method, url);
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
            if (body != null)
            {
                request.Content = new StringContent(body, Encoding.UTF8, contentType);
            }

            using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
            using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            string text = await response.Content.ReadAsStringAsync();
            RequireGoogleBackupSession(owner);
            if (!response.IsSuccessStatusCode)
            {
                return "{\"ok\":false,\"status\":" + (int)response.StatusCode + ",\"error\":" + JsonSerializer.Serialize(text.Length > 300 ? text[..300] : text) + "}";
            }
            return text;
        }
        catch (Exception ex)
        {
            return "{\"ok\":false,\"error\":" + JsonSerializer.Serialize("Unable to connect to Google servers: " + ex.Message + ". Please check your network and proxy/VPN settings.") + "}";
        }
    }

    // 仅为云盘文件操作启用可空引用标注，保留宿主其余部分的编译设置。
#nullable enable annotations
    private readonly System.Threading.SemaphoreSlim googleBackupGate = new(1, 1);

    // 主文件下载也会更新缓存编号。页面超时不表示操作已结束，不让另一次操作穿插或排队跨过换号。
    private async Task<Dictionary<string, object?>> RunGoogleFileOperationAsync(Func<Task<Dictionary<string, object?>>> operation)
    {
        if (!await googleBackupGate.WaitAsync(0))
            return new() { ["ok"] = false, ["error"] = "已有云盘文件操作正在执行，请稍后重试" };
        try { return await operation(); }
        finally { googleBackupGate.Release(); }
    }

    private Task<Dictionary<string, object?>> RunGoogleBackupAsync(string json, string? dateStr = null,
        int maxDays = 15, string? autoBackupAccount = null) =>
        RunGoogleFileOperationAsync(() =>
        {
            if (dateStr == null) return UploadGoogleConfigAsync(json);
            // The account may have changed between the UI status check and this request.
            if (string.IsNullOrWhiteSpace(autoBackupAccount) || autoBackupAccount != googleTokenState.AutoBackupAccount)
                return Task.FromResult(new Dictionary<string, object?> { ["ok"] = false, ["stage"] = "account" });
            return GoogleDriveAutoBackupAsync(json, dateStr, maxDays);
        });

    // 查找与清理共用同一完整性检查。只收到部分结果时，不能认定文件不存在。
    private static JsonElement ReadCompleteGoogleBackupList(JsonElement root)
    {
        if ((root.TryGetProperty("nextPageToken", out var page) && !string.IsNullOrEmpty(page.GetString())) ||
            (root.TryGetProperty("incompleteSearch", out var partial) && partial.GetBoolean()))
            throw new InvalidDataException("云端文件列表不完整");
        return root.GetProperty("files");
    }

    private async Task<string?> FindGoogleConfigFileAsync(string name = GoogleConfigFileName)
    {
        string query = Uri.EscapeDataString("name='" + name + "' and trashed=false");
        string text = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files?q=" + query + "&fields=nextPageToken,incompleteSearch,files(id,name)");
        using JsonDocument document = JsonDocument.Parse(text);
        JsonElement files = ReadCompleteGoogleBackupList(document.RootElement);
        if (files.GetArrayLength() == 0) return null;
        string id = ReadJsonString(files[0], "id");
        if (string.IsNullOrWhiteSpace(id) || ReadJsonString(files[0], "name") != name)
            throw new InvalidDataException("无法确认云端文件");
        return id;
    }

    private static string UploadedGoogleFileId(string text, string? expected)
    {
        using JsonDocument document = JsonDocument.Parse(text);
        string id = document.RootElement.GetProperty("id").GetString() ?? "";
        if (string.IsNullOrWhiteSpace(id) || (!string.IsNullOrWhiteSpace(expected) && id != expected))
            throw new InvalidDataException("上传回执未确认目标文件");
        return id;
    }

    private async Task<bool> MatchesGoogleBackupAsync(string id, string name, string modified = "")
    {
        string current = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files/" +
            Uri.EscapeDataString(id) + "?fields=id,name,modifiedTime,trashed");
        using JsonDocument metadata = JsonDocument.Parse(current);
        JsonElement item = metadata.RootElement;
        return ReadJsonString(item, "id") == id && ReadJsonString(item, "name") == name &&
            (modified.Length == 0 || ReadJsonString(item, "modifiedTime") == modified) &&
            item.TryGetProperty("trashed", out var trashed) && trashed.ValueKind == JsonValueKind.False;
    }

    private async Task<bool> VerifyGoogleBackupAsync(string id, string json)
    {
        string saved = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files/" +
            Uri.EscapeDataString(id) + "?alt=media");
        return saved == json;
    }

    // 退出会替换整个登录状态。旧任务不得借用下一次登录继续写入、清理或记成功。
    private void RequireGoogleBackupSession(GoogleTokenState owner, string? expectedLogin = null)
    {
        if (googleDriveDisconnecting || !ReferenceEquals(owner, googleTokenState) ||
            !MatchesGoogleLogin(expectedLogin ?? owner.RefreshTokenProtected)) throw new InvalidOperationException();
    }

    private bool MarkGoogleSync()
    {
        long previous = googleTokenState.LastSyncUnixMs;
        googleTokenState.LastSyncUnixMs = NowMs();
        if (SaveGoogleTokenState()) return true;
        googleTokenState.LastSyncUnixMs = previous;
        return false;
    }

    private async Task<Dictionary<string, object?>> UploadGoogleConfigAsync(string json, bool markSync = true)
    {
        var owner = googleTokenState;
        try
        {
            string token = await EnsureGoogleAccessTokenAsync();
            RequireGoogleBackupSession(owner);
            if (token == "__ERR_NETWORK__")
            {
                return new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Unable to connect to Google servers (SSL handshake failed). Please check your network and proxy/VPN settings." };
            }
            if (string.IsNullOrWhiteSpace(token))
            {
                return new Dictionary<string, object?> { ["ok"] = false, ["auth"] = false, ["error"] = "Google Drive is not logged in or authorization expired." };
            }

            var (verified, fileId) = await ResolveGoogleConfigFileAsync(owner);
            if (!verified) return new() { ["ok"] = false, ["error"] = "无法确认原主备份，请检查云端文件名和回收站" };
            RequireGoogleBackupSession(owner);
            using HttpRequestMessage request = CreateGoogleFileUploadRequest(fileId, GoogleConfigFileName, json);
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);

            using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
            using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            string text = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                return new Dictionary<string, object?>
                {
                    ["ok"] = false,
                    ["status"] = (int)response.StatusCode,
                    ["error"] = text.Length > 300 ? text[..300] : text
                };
            }

            RequireGoogleBackupSession(owner);
            string uploadedId = UploadedGoogleFileId(text, fileId);
            // 自动备份统一核对主文件和每日副本。手动备份在此处核实，未确认时不更新时间。
            if (markSync && !await VerifyGoogleBackupAsync(uploadedId, json))
                return new() { ["ok"] = false, ["error"] = "已上传，但未能核对主备份内容，请检查云端文件" };
            RequireGoogleBackupSession(owner);
            owner.FileId = uploadedId;
            if (markSync && !MarkGoogleSync())
                return new() { ["ok"] = false, ["stage"] = "state", ["error"] = "未能保存同步时间" };
            return new() { ["ok"] = true };
        }
        catch
        {
            return new() { ["ok"] = false, ["error"] = "未能确认 Google Drive 主备份，请检查连接和云端文件" };
        }
    }

    // 手动上传、自动备份和恢复对同一个主文件使用相同的身份核对。
    private async Task<(bool Verified, string? FileId)> ResolveGoogleConfigFileAsync(GoogleTokenState owner)
    {
        string? id = owner.FileId;
        bool verified = true;
        if (string.IsNullOrWhiteSpace(id)) id = await FindGoogleConfigFileAsync();
        else verified = await MatchesGoogleBackupAsync(id, GoogleConfigFileName);
        RequireGoogleBackupSession(owner);
        return (verified, id);
    }

    private Task<Dictionary<string, object?>> DownloadGoogleConfigAsync() =>
        RunGoogleFileOperationAsync(ReadGoogleMainConfigAsync);

    private async Task<Dictionary<string, object?>> ReadGoogleMainConfigAsync()
    {
        var owner = googleTokenState;
        try
        {
            var (verified, fileId) = await ResolveGoogleConfigFileAsync(owner);
            if (!verified) return new() { ["ok"] = false, ["error"] = "无法确认原主备份，请检查云端文件名和回收站" };
            if (string.IsNullOrWhiteSpace(fileId))
                return new() { ["ok"] = false, ["missing"] = true, ["error"] = "No Google Drive config file found." };

            RequireGoogleBackupSession(owner);
            var result = await DownloadGoogleConfigByIdAsync(fileId);
            RequireGoogleBackupSession(owner);
            if (result.TryGetValue("ok", out var ok) && ok is true) owner.FileId = fileId;
            return result;
        }
        catch
        {
            return new() { ["ok"] = false, ["error"] = "未能确认 Google Drive 主备份，请检查连接和云端文件" };
        }
    }

    private static HttpRequestMessage CreateGoogleFileUploadRequest(string? fileId, string fileName, string json, bool snapshot = false)
    {
        if (!string.IsNullOrWhiteSpace(fileId))
        {
            return new HttpRequestMessage(new HttpMethod("PATCH"), "https://www.googleapis.com/upload/drive/v3/files/" + fileId + "?uploadType=media")
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json")
            };
        }

        string boundary = "kaguyav_boundary_" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        string multipart = "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
            (snapshot ? JsonSerializer.Serialize(new { name = fileName, appProperties = new { kaguyaSnapshot = GoogleSnapshotDigest(fileName, json) } })
                : JsonSerializer.Serialize(new { name = fileName })) +
            "\r\n--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
            json +
            "\r\n--" + boundary + "--";
        HttpRequestMessage request = new(HttpMethod.Post, "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart")
        {
            Content = new StringContent(multipart, Encoding.UTF8)
        };
        request.Content.Headers.ContentType = System.Net.Http.Headers.MediaTypeHeaderValue.Parse("multipart/related; boundary=" + boundary);
        return request;
    }

    private async Task<Dictionary<string, object?>> ListGoogleDriveFilesAsync()
    {
        try
        {
            string query = Uri.EscapeDataString("trashed=false and (name contains 'kaguyav-canvas' or name contains 'kaguya')");
            var files = await ListGoogleBackupPagesAsync(query, "id,name,size,createdTime,modifiedTime,description");
            return new Dictionary<string, object?> { ["ok"] = true, ["files"] = files };
        }
        catch (Exception ex)
        {
            return new Dictionary<string, object?> { ["ok"] = false, ["error"] = ex.Message };
        }
    }

    private Task<Dictionary<string, object?>> DeleteGoogleDriveFileAsync(string fileId) =>
        RunGoogleFileOperationAsync(() => DeleteGoogleFileCoreAsync(fileId));

    // 手动删除和已持有操作锁的自动清理共用请求与会话核对。
    private async Task<Dictionary<string, object?>> DeleteGoogleFileCoreAsync(string fileId)
    {
        if (string.IsNullOrWhiteSpace(fileId)) return new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Invalid file ID" };
        try
        {
            var owner = googleTokenState;
            string text = await GoogleApiAsync(HttpMethod.Delete, "https://www.googleapis.com/drive/v3/files/" + fileId);
            RequireGoogleBackupSession(owner);
            if (text.StartsWith("{\"ok\":false", StringComparison.Ordinal))
            {
                try
                {
                    Dictionary<string, object?>? errorPayload = JsonSerializer.Deserialize<Dictionary<string, object?>>(text);
                    if (errorPayload != null) return errorPayload;
                }
                catch
                {
                    return new Dictionary<string, object?> { ["ok"] = false, ["error"] = text };
                }
            }
            if (fileId == googleTokenState.FileId)
            {
                googleTokenState.FileId = string.Empty;
                SaveGoogleTokenState();
            }
            return new Dictionary<string, object?> { ["ok"] = true };
        }
        catch (Exception ex)
        {
            return new Dictionary<string, object?> { ["ok"] = false, ["error"] = ex.Message };
        }
    }

    private async Task<Dictionary<string, object?>> DownloadGoogleConfigByIdAsync(string fileId)
    {
        if (string.IsNullOrWhiteSpace(fileId)) return new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Invalid file ID" };
        try
        {
            string text = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media");
            if (text.StartsWith("{\"ok\":false", StringComparison.Ordinal))
            {
                try
                {
                    Dictionary<string, object?>? errorPayload = JsonSerializer.Deserialize<Dictionary<string, object?>>(text);
                    if (errorPayload != null) return errorPayload;
                }
                catch
                {
                    return new Dictionary<string, object?> { ["ok"] = false, ["error"] = text };
                }
            }
            using JsonDocument document = JsonDocument.Parse(text);
            return new Dictionary<string, object?>
            {
                ["ok"] = true,
                ["config"] = document.RootElement.Clone()
            };
        }
        catch (Exception ex)
        {
            return new Dictionary<string, object?> { ["ok"] = false, ["error"] = ex.Message };
        }
    }

    // 仅新版自动副本在创建时写入私有摘要。旧文件、主文件和同名手工文件不参与自动整理。
    private static string GoogleSnapshotDigest(string name, string json) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(name + "\n" + json)));

    private static string GoogleSnapshotTag(JsonElement snapshot) =>
        snapshot.TryGetProperty("appProperties", out var properties) && properties.ValueKind == JsonValueKind.Object
            ? ReadJsonString(properties, "kaguyaSnapshot") : "";

    private async Task<List<JsonElement>> ListGoogleBackupPagesAsync(string query, string fields)
    {
        var owner = googleTokenState;
        var items = new List<JsonElement>();
        var seen = new HashSet<string>();
        string page = "";
        do
        {
            string text = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files?q=" + query +
                "&pageSize=1000&fields=nextPageToken,incompleteSearch,files(" + fields + ")&orderBy=modifiedTime%20desc" +
                (page.Length == 0 ? "" : "&pageToken=" + Uri.EscapeDataString(page)));
            RequireGoogleBackupSession(owner);
            using JsonDocument doc = JsonDocument.Parse(text);
            JsonElement root = doc.RootElement;
            if (root.TryGetProperty("incompleteSearch", out var partial) && partial.GetBoolean())
                throw new InvalidDataException("云端文件列表不完整");
            foreach (JsonElement snapshot in root.GetProperty("files").EnumerateArray()) items.Add(snapshot.Clone());
            page = root.TryGetProperty("nextPageToken", out var next) ? next.GetString() ?? "" : "";
            if (!seen.Add(page) || seen.Count > 100) throw new InvalidDataException("云端分页异常");
        } while (page.Length != 0);
        return items;
    }

    private sealed record GoogleSnapshot(string Id, string Name, string Day, string Modified, DateTimeOffset Time, string Tag);

    private async Task<bool> CheckGoogleSnapshotAsync(GoogleSnapshot snapshot)
    {
        string text = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files/" +
            Uri.EscapeDataString(snapshot.Id) + "?fields=id,name,modifiedTime,trashed,appProperties");
        using JsonDocument doc = JsonDocument.Parse(text);
        JsonElement current = doc.RootElement;
        return ReadJsonString(current, "id") == snapshot.Id && ReadJsonString(current, "name") == snapshot.Name &&
            ReadJsonString(current, "modifiedTime") == snapshot.Modified && GoogleSnapshotTag(current) == snapshot.Tag &&
            current.TryGetProperty("trashed", out var trashed) && trashed.ValueKind == JsonValueKind.False;
    }

    // 只接收列表和当前备份的预期信息。这里不读取登录状态，也不执行云端操作。
    private static class GoogleSnapshotRetention
    {
        public static Dictionary<string, GoogleSnapshot> ReadIndex(IEnumerable<JsonElement> files, string mainId,
            string prefix, string today, string todayId, string dailyName, string json)
        {
            var snapshots = new Dictionary<string, GoogleSnapshot>();
            var ids = new HashSet<string>();
            foreach (var snapshot in files)
            {
                string id = ReadJsonString(snapshot, "id");
                if (string.IsNullOrWhiteSpace(id) || !ids.Add(id)) throw new InvalidDataException();
                string name = ReadJsonString(snapshot, "name");
                string tag = GoogleSnapshotTag(snapshot);
                if (id == mainId || string.IsNullOrEmpty(tag)) continue;
                if (!name.StartsWith(prefix, StringComparison.Ordinal) || !name.EndsWith(".json", StringComparison.Ordinal)
                    || name.Length != prefix.Length + 48 || name[prefix.Length + 10] != '-' ||
                    !Guid.TryParseExact(name.Substring(prefix.Length + 11, 32), "N", out _)) continue;
                string day = name.Substring(prefix.Length, 10);
                string modified = ReadJsonString(snapshot, "modifiedTime");
                if (tag.Length != 64 || !modified.EndsWith("Z", StringComparison.Ordinal) ||
                    !DateTimeOffset.TryParse(modified, System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.None, out var time) ||
                    time.UtcDateTime.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture) != day ||
                    string.CompareOrdinal(day, today) > 0) throw new InvalidDataException();
                snapshots.Add(id, new(id, name, day, modified, time, tag));
            }
            if (!snapshots.TryGetValue(todayId, out var listed) || listed.Name != dailyName ||
                listed.Tag != GoogleSnapshotDigest(dailyName, json)) throw new InvalidDataException();
            return snapshots;
        }

        // 当天全部保留。此前各备份日只选最新的一份，时间重复时拒绝清理。
        public static (List<GoogleSnapshot> Retained, List<GoogleSnapshot> Remove) Select(
            IEnumerable<GoogleSnapshot> snapshots, string today, int keepCount)
        {
            var remove = new List<GoogleSnapshot>();
            var retained = new List<GoogleSnapshot>();
            int dates = 1;
            foreach (var group in snapshots.Where(f => f.Day != today).GroupBy(f => f.Day)
                .OrderByDescending(group => group.Key, StringComparer.Ordinal))
            {
                var ordered = group.OrderByDescending(f => f.Time).ToList();
                if (ordered.Select(f => f.Time).Distinct().Count() != ordered.Count) throw new InvalidDataException();
                int retain = ++dates <= keepCount ? 1 : 0;
                if (retain == 1) retained.Add(ordered[0]);
                remove.AddRange(ordered.Skip(retain));
            }
            return (retained, remove);
        }
    }

    private async Task<List<GoogleSnapshot>> PlanGoogleSnapshotCleanupAsync(GoogleTokenState owner, string prefix,
        string today, string todayId, string dailyName, string json, int keepCount)
    {
        var files = await ListGoogleBackupPagesAsync(Uri.EscapeDataString("trashed=false and name contains '" + prefix + "'"),
            "id,name,modifiedTime,appProperties");
        RequireGoogleBackupSession(owner);
        var snapshots = GoogleSnapshotRetention.ReadIndex(files, owner.FileId, prefix, today, todayId, dailyName, json);
        if (!await VerifyGoogleBackupAsync(owner.FileId, json)) throw new InvalidDataException();
        RequireGoogleBackupSession(owner);
        if (!await VerifyGoogleBackupAsync(todayId, json)) throw new InvalidDataException();
        RequireGoogleBackupSession(owner);

        var (retained, remove) = GoogleSnapshotRetention.Select(snapshots.Values, today, keepCount);
        if (remove.Count == 0) return remove;
        // 不用损坏的单份记录凑足 15 天。先核对全部旧日期，再复核待保留项和每个删除目标。
        foreach (var snapshot in retained.Concat(remove))
        {
            string saved = await GoogleApiAsync(HttpMethod.Get, "https://www.googleapis.com/drive/v3/files/" +
                Uri.EscapeDataString(snapshot.Id) + "?alt=media");
            RequireGoogleBackupSession(owner);
            if (GoogleSnapshotDigest(snapshot.Name, saved) != snapshot.Tag) throw new InvalidDataException();
            using JsonDocument document = JsonDocument.Parse(saved);
            if (document.RootElement.GetProperty("favoriteModels").ValueKind != JsonValueKind.Array)
                throw new InvalidDataException();
        }
        foreach (var snapshot in retained)
        {
            if (!await CheckGoogleSnapshotAsync(snapshot)) throw new InvalidDataException();
            RequireGoogleBackupSession(owner);
        }
        return remove;
    }

    private async Task<Dictionary<string, object?>> GoogleDriveAutoBackupAsync(string json, string dateStr, int maxDays)
    {
        var owner = googleTokenState;
        // 按 UTC 日期计算，含当日。当日所有副本保留，跨日后才整理。
        int keepCount = maxDays > 0 ? maxDays : 15;
        const string prefix = "kaguyav-canvas-backup-";
        string stage = "main";
        int deleted = 0;
        Dictionary<string, object?> Result(bool ok) => new()
        {
            ["ok"] = ok, ["stage"] = stage, ["mainSaved"] = stage != "main",
            ["dailySaved"] = stage == "cleanup" || stage == "state" || stage == "done",
            ["deletedCount"] = deleted, ["lastSync"] = googleTokenState.LastSyncUnixMs
        };
        try
        {
            var main = await UploadGoogleConfigAsync(json, markSync: false);
            RequireGoogleBackupSession(owner);
            if (!main.TryGetValue("ok", out var uploaded) || uploaded is not true) return Result(false);

            stage = "daily";
            if (string.IsNullOrWhiteSpace(dateStr)) dateStr = DateTime.UtcNow.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
            if (!DateOnly.TryParseExact(dateStr, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out _)) return Result(false);
            string dailyName = prefix + dateStr + "-" + Guid.NewGuid().ToString("N") + ".json";
            string? todayId = null;
            string token = await EnsureGoogleAccessTokenAsync();
            if (string.IsNullOrWhiteSpace(token) || token == "__ERR_NETWORK__") return Result(false);
            RequireGoogleBackupSession(owner);
            using HttpRequestMessage dailyReq = CreateGoogleFileUploadRequest(null, dailyName, json, snapshot: true);
            dailyReq.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
            using (CancellationTokenSource cts = new(TimeSpan.FromSeconds(25)))
            {
                using HttpResponseMessage response = await HttpClient.SendAsync(dailyReq, cts.Token);
                if (!response.IsSuccessStatusCode) return Result(false);
                todayId = UploadedGoogleFileId(await response.Content.ReadAsStringAsync(), todayId);
                RequireGoogleBackupSession(owner);
                if (todayId == googleTokenState.FileId) return Result(false);
            }

            stage = "cleanup";
            var planned = await PlanGoogleSnapshotCleanupAsync(owner, prefix, dateStr, todayId, dailyName, json, keepCount);
            RequireGoogleBackupSession(owner);
            foreach (var old in planned)
            {
                if (old.Id == owner.FileId || old.Id == todayId || !await CheckGoogleSnapshotAsync(old)) return Result(false);
                RequireGoogleBackupSession(owner);
                var removed = await DeleteGoogleFileCoreAsync(old.Id);
                if (!removed.TryGetValue("ok", out var ok) || ok is not true) return Result(false);
                deleted++;
                RequireGoogleBackupSession(owner);
            }
            stage = "state";
            if (!MarkGoogleSync()) return Result(false);
            stage = "done";
            return Result(true);
        }
        catch { return Result(false); }
    }

#nullable restore annotations

    private async Task RevokeGoogleSessionAsync()
    {
        try
        {
            string token = await EnsureGoogleAccessTokenAsync();
            if (!string.IsNullOrWhiteSpace(token) && token != "__ERR_NETWORK__")
            {
                using HttpRequestMessage request = new(HttpMethod.Post, "https://oauth2.googleapis.com/revoke")
                {
                    Content = new StringContent("token=" + Uri.EscapeDataString(token), Encoding.UTF8, "application/x-www-form-urlencoded")
                };
                using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
                using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
            }
        }
        catch { /* 离线也要断开本机连接。 */ }
    }

    private async Task<Dictionary<string, object?>> LogoutGoogleDriveAsync()
    {
        if (googleDriveDisconnecting) return new() { ["ok"] = false };
        googleDriveDisconnecting = true;
        try
        {
            // 等待远端撤销期间，旧备份不能继续读写，也不能接受迟到的登录。
            await RevokeGoogleSessionAsync();

            string expectedLogin = googleTokenState.RefreshTokenProtected;
            googleTokenState = new GoogleTokenState();
            try { RemoveGoogleLogin(expectedLogin); }
            catch { return new() { ["ok"] = false, ["error"] = "GOOGLE_LOGIN_CLEAR_FAILED" }; }
            return new() { ["ok"] = true };
        }
        finally { googleDriveDisconnecting = false; }
    }

    private async Task StartGoogleOAuthAsync(string requestId, JsonElement root)
    {
        string clientId = ReadJsonString(root, "clientId").Trim();
        string scope = ReadJsonString(root, "scope").Trim();
        if (string.IsNullOrWhiteSpace(clientId))
        {
            throw new InvalidOperationException("Missing Google OAuth client ID.");
        }
        if (string.IsNullOrWhiteSpace(scope))
        {
            scope = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";
        }

        if (googleOAuthInProgress || googleDriveDisconnecting)
        {
            throw new InvalidOperationException("Google OAuth login is already in progress.");
        }

        var owner = googleTokenState;
        string expectedLogin = ReadGoogleLoginStamp();
        googleOAuthInProgress = true;
        try
        {
            string state = CreateRandomBase64Url(32);
            string verifier = CreateRandomBase64Url(64);
            string challenge = ToBase64Url(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));
            string redirectUri = "http://localhost:" + GoogleOAuthLoopbackPort;

            using HttpListener listener = new();
            listener.Prefixes.Add(redirectUri + "/");
            try
            {
                listener.Start();
            }
            catch (HttpListenerException ex) when (ex.NativeErrorCode == 32 || ex.NativeErrorCode == 183)
            {
                throw new InvalidOperationException("Google OAuth callback port http://localhost:38438 is already in use. Close any old Kaguya Canvas login window or the app using this port, then try again.", ex);
            }

            string authUrl = "https://accounts.google.com/o/oauth2/v2/auth" +
                "?client_id=" + Uri.EscapeDataString(clientId) +
                "&redirect_uri=" + Uri.EscapeDataString(redirectUri) +
                "&response_type=code" +
                "&scope=" + Uri.EscapeDataString(scope) +
                "&state=" + Uri.EscapeDataString(state) +
                "&code_challenge=" + Uri.EscapeDataString(challenge) +
                "&code_challenge_method=S256" +
                "&access_type=online" +
                "&prompt=consent";

            SafeOpenDirectoryOrUrl(authUrl);

            Task<HttpListenerContext> callbackTask = listener.GetContextAsync();
            Task timeoutTask = Task.Delay(TimeSpan.FromMinutes(3));
            Task completed = await Task.WhenAny(callbackTask, timeoutTask);
            if (completed != callbackTask)
            {
                throw new TimeoutException("Google login timed out.");
            }

            HttpListenerContext context = await callbackTask;
            string code = context.Request.QueryString["code"] ?? string.Empty;
            string callbackState = context.Request.QueryString["state"] ?? string.Empty;
            string error = context.Request.QueryString["error"] ?? string.Empty;

            if (!string.IsNullOrWhiteSpace(error))
            {
                await WriteOAuthCallbackPageAsync(context, "Google authorization failed. You can close this window and return to Kaguya Canvas.");
                SendNativeSuccess(requestId, new Dictionary<string, object?> { ["ok"] = false, ["error"] = error });
                return;
            }
            if (string.IsNullOrWhiteSpace(code) || callbackState != state)
            {
                await WriteOAuthCallbackPageAsync(context, "Google authorization callback is invalid. You can close this window and return to Kaguya Canvas.");
                SendNativeSuccess(requestId, new Dictionary<string, object?> { ["ok"] = false, ["error"] = "Invalid Google OAuth callback." });
                return;
            }

            bool ok = await ExchangeGoogleCodeForLongLivedTokenAsync(code, verifier, owner, expectedLogin);
            await WriteOAuthCallbackPageAsync(context, ok
                ? "Google Drive login is complete. You can close this window and return to Kaguya Canvas."
                : "Google login failed. Please confirm the OAuth client can issue offline desktop credentials.");

            SendNativeSuccess(requestId, new Dictionary<string, object?>
            {
                ["ok"] = ok,
                ["error"] = ok ? string.Empty : "Unable to exchange Google authorization code for long-lived credentials."
            });
        }
        finally
        {
            googleOAuthInProgress = false;
        }
    }

    private static async Task<JsonElement> ExchangeGoogleTokenAsync(string clientId, string code, string verifier, string redirectUri)
    {
        using HttpRequestMessage request = new(HttpMethod.Post, "https://oauth2.googleapis.com/token")
        {
            Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["client_id"] = clientId,
                ["code"] = code,
                ["code_verifier"] = verifier,
                ["grant_type"] = "authorization_code",
                ["redirect_uri"] = redirectUri
            })
        };

        using CancellationTokenSource cts = new(TimeSpan.FromSeconds(15));
        using HttpResponseMessage response = await HttpClient.SendAsync(request, cts.Token);
        string body = await response.Content.ReadAsStringAsync();
        using JsonDocument document = JsonDocument.Parse(body);
        if (!response.IsSuccessStatusCode)
        {
            string error = ReadJsonString(document.RootElement, "error_description");
            if (string.IsNullOrWhiteSpace(error))
            {
                error = ReadJsonString(document.RootElement, "error");
            }
            throw new InvalidOperationException(string.IsNullOrWhiteSpace(error) ? "Google token exchange failed." : error);
        }

        return document.RootElement.Clone();
    }

    private static async Task WriteOAuthCallbackPageAsync(HttpListenerContext context, string message)
    {
        byte[] bytes = Encoding.UTF8.GetBytes("<!doctype html><html><head><meta charset=\"utf-8\"><title>Google Login</title></head><body style=\"font-family:Segoe UI,Arial,sans-serif;padding:32px;color:#0f172a;\"><h3>" + WebUtility.HtmlEncode(message) + "</h3></body></html>");
        context.Response.ContentType = "text/html; charset=utf-8";
        context.Response.ContentLength64 = bytes.Length;
        await context.Response.OutputStream.WriteAsync(bytes);
        context.Response.Close();
    }

    private static string CreateRandomBase64Url(int byteLength)
    {
        byte[] bytes = RandomNumberGenerator.GetBytes(byteLength);
        return ToBase64Url(bytes);
    }

    private static string ToBase64Url(byte[] bytes)
    {
        return Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }
}
