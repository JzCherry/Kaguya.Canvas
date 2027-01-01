        function buildWebDAVTargetUrl() {
            const base = (storageConfig.webdavUrl || '').trim().replace(/[\\/]+$/, '');
            const file = (storageConfig.webdavFile || 'kaguyav-canvas-config-v2.json').trim().replace(/^[\\/]+/, '');
            return base ? `${base}/${file}` : '';
        }

        function encodeUtf8Base64(str) {
            try {
                const bytes = new TextEncoder().encode(String(str ?? ''));
                let binary = '';
                for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
                return btoa(binary);
            } catch (e) {
                return btoa(unescape(encodeURIComponent(String(str ?? ''))));
            }
        }

        function getWebDAVHeaders() {
            const headers = { 'Content-Type': 'application/json' };
            if (storageConfig.webdavUser || storageConfig.webdavPass) {
                headers.Authorization = 'Basic ' + encodeUtf8Base64(`${storageConfig.webdavUser || ''}:${storageConfig.webdavPass || ''}`);
            }
            return headers;
        }

        // WebDAV 请求统一带超时：服务器无响应时原实现会永久挂起，界面既无进度也无失败提示
        const WEBDAV_REQUEST_TIMEOUT_MS = 30000;
        async function webdavFetch(url, options = {}) {
            // 缺少协议时浏览器会把地址当成本页的相对路径，不能向网页所在站点提交授权和备份。
            if (!/^https?:\/\/[^/\\\s]/i.test(url) || /[\\?#]/.test(url)) {
                throw new Error('请填写以 https:// 或 http:// 开头的完整 WebDAV 地址，不含查询参数');
            }
            const target = new URL(url);
            if (target.username || target.password) throw new Error('请在单独的账号和密码栏填写 WebDAV 凭据');
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), WEBDAV_REQUEST_TIMEOUT_MS);
            try {
                const response = await fetch(url, { ...options, redirect: 'error', signal: controller.signal });
                // 收到响应头时正文可能还没到。读完或中止后才让出同步队列。
                if (options.method === 'GET' && response.ok) {
                    const body = await response.text();
                    return { ok: true, text: async () => body };
                }
                return response;
            } catch (e) {
                if (e && e.name === 'AbortError') {
                    throw new Error('WebDAV 请求超时（30 秒无响应），请检查地址与网络');
                }
                throw e;
            } finally {
                clearTimeout(timer);
            }
        }

        async function webDAVTest() {
            if (!readStorageSettingsFromForm() || !persistStorageSettings()) return;
            const targetUrl = buildWebDAVTargetUrl();
            if (!targetUrl) { showToast('请先填写 WebDAV 地址'); openModal('storage-modal'); return; }
            const headers = getWebDAVHeaders();
            showToast('正在测试 WebDAV 连接...');
            try {
                const resp = await webdavFetch(targetUrl, { method: 'PROPFIND', headers });
                if (resp.ok) {
                    showToast('✅ WebDAV 连接成功');
                    return;
                }
                throw new Error(`${resp.status} ${resp.statusText}`);
            } catch (e) {
                try {
                    const dirUrl = targetUrl.replace(/\/[^/]+$/, '/');
                    const resp = await webdavFetch(dirUrl, { method: 'PROPFIND', headers });
                    if (resp.ok) { showToast('✅ 目录可达，请检查文件路径'); return; }
                } catch(e2) {
                    console.warn('[webdav] 目录级连通性探测同样失败', e2);
                }
                showToast('WebDAV 测试失败：' + (e.message || 'CORS 或网络错误'));
            }
        }

        // 串行处理同一页面的上传与恢复。排队期间更换账号或整份配置时，放弃过期请求。
        let davTail = Promise.resolve();
        function queueWebDAV(job) {
            if (!flushPendingSettings() || !readStorageSettingsFromForm() || !persistStorageSettings()) return;
            const url = buildWebDAVTargetUrl();
            const headers = getWebDAVHeaders();
            const revision = configRevision;
            const result = davTail.then(async () => {
                if (!syncConfiguration() || revision !== configRevision || url !== buildWebDAVTargetUrl() ||
                    headers.Authorization !== getWebDAVHeaders().Authorization) {
                    showToast('WebDAV 配置已变化，请重新操作');
                    return;
                }
                await job();
            });
            davTail = result.catch(() => {});
            return result;
        }
        async function uploadToWebDAV() { return queueWebDAV(uploadCurrentWebDAV); }
        async function downloadFromWebDAV() { return queueWebDAV(downloadCurrentWebDAV); }

        async function uploadCurrentWebDAV() {
            const targetUrl = buildWebDAVTargetUrl();
            if (!targetUrl) { showToast('请先填写 WebDAV 地址'); openModal('storage-modal'); return; }
            try {
                const resp = await webdavFetch(targetUrl, {
                    method: 'PUT',
                    headers: getWebDAVHeaders(),
                    body: JSON.stringify(collectCloudConfig(), null, 2)
                });
                if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}`);
                showToast('✅ 配置已上传到 WebDAV');
            } catch (e) {
                showToast('WebDAV 上传失败：' + (e.message || '网络或 CORS 错误'));
            }
        }

        async function downloadCurrentWebDAV() {
            const revision = configRevision;
            const before = captureRestoreSettings();
            const targetUrl = buildWebDAVTargetUrl();
            if (!targetUrl) { showToast('请先填写 WebDAV 地址'); openModal('storage-modal'); return; }
            try {
                const headers = getWebDAVHeaders();
                const resp = await webdavFetch(targetUrl, { method: 'GET', headers });
                if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}`);
                // 有些 WebDAV 代理会在 200 里返回登录页 HTML，直接 .json() 只会抛出难以理解的 SyntaxError
                const raw = await resp.text();
                let config;
                try {
                    config = JSON.parse(raw);
                } catch (parseErr) {
                    throw new Error('服务器返回了非 JSON 格式的响应，请检查地址是否指向配置文件');
                }
                // 下载来源也属于本次恢复的前提，即使旧备份根本不含 WebDAV 字段。
                await finishConfigurationRestore(config, revision, before, () => {
                    const changed = Object.values(webdavStorageKeys).some(key => localStorage.getItem(key) !== (before.get(key) ?? null));
                    if (changed || targetUrl !== buildWebDAVTargetUrl() || headers.Authorization !== getWebDAVHeaders().Authorization) {
                        throw new Error('WebDAV 配置已变化，已保留本机设置，请重新操作');
                    }
                }, true);
                reloadAfterConfigChange('✅ 已从 WebDAV 恢复配置', 1200);
            } catch (e) {
                showToast('WebDAV 恢复失败：' + (e.message || '网络或 CORS 错误'));
            }
        }

window.buildWebDAVTargetUrl = buildWebDAVTargetUrl;
window.getWebDAVHeaders = getWebDAVHeaders;
window.webDAVTest = webDAVTest;
window.uploadToWebDAV = uploadToWebDAV;
window.downloadFromWebDAV = downloadFromWebDAV;

