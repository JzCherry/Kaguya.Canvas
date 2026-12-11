function readStorageSettingsFromForm() {
            const cacheEl = document.getElementById('cfg-path-cache');
            const autoEl = document.getElementById('cfg-auto-download');
            const manualDownloadPathEl = document.getElementById('cfg-manual-download-path');
            const autoDownloadPathEl = document.getElementById('cfg-auto-download-path');
            const mainDataDirectoryEl = document.getElementById('cfg-main-data-directory');
            const tempDirectoryEl = document.getElementById('cfg-temp-directory');
            const webdavUrlEl = document.getElementById('cfg-webdav-url');
            const webdavUserEl = document.getElementById('cfg-webdav-user');
            const webdavPassEl = document.getElementById('cfg-webdav-pass');
            const webdavFileEl = document.getElementById('cfg-webdav-file');
            if (cacheEl) storageConfig.cachePath = cacheEl.value.trim();
            if (autoEl) storageConfig.autoDownload = autoEl.checked;
            if (manualDownloadPathEl) storageConfig.manualDownloadPath = manualDownloadPathEl.value.trim();
            if (autoDownloadPathEl) storageConfig.autoDownloadPath = autoDownloadPathEl.value.trim();
            if (mainDataDirectoryEl) storageConfig.mainDataDirectory = mainDataDirectoryEl.value.trim();
            if (tempDirectoryEl) storageConfig.tempDirectory = tempDirectoryEl.value.trim();
            if (webdavUrlEl) storageConfig.webdavUrl = webdavUrlEl.value.trim();
            if (webdavUserEl) storageConfig.webdavUser = webdavUserEl.value.trim();
            if (webdavPassEl) storageConfig.webdavPass = webdavPassEl.value.trim();
            if (webdavFileEl) storageConfig.webdavFile = webdavFileEl.value.trim() || 'kaguyav-canvas-config-v2.json';
        }

        function persistStorageSettings() {
            safeLocalStorageSet('sys_path_cache', storageConfig.cachePath || '');
            safeLocalStorageSet('sys_auto_download', String(!!storageConfig.autoDownload));
            safeLocalStorageSet('sys_manual_download_path', storageConfig.manualDownloadPath || '');
            safeLocalStorageSet('sys_auto_download_path', storageConfig.autoDownloadPath || '');
            safeLocalStorageSet('sys_main_data_directory', storageConfig.mainDataDirectory || '');
            safeLocalStorageSet('sys_temp_directory', storageConfig.tempDirectory || '');
            localStorage.removeItem('sys_photoshop_cache_path');
            if (window.nativeBridge && window.nativeBridge.isAvailable && window.nativeBridge.isAvailable()) {
                window.nativeBridge.request('setMainDataDirectory', { path: storageConfig.mainDataDirectory || '' }, { timeoutMs: 30000 })
                    .then(result => {
                        if (result && result.restartRequired && storageConfig.mainDataDirectory) {
                            showToast('主数据目录将在下次启动后完全生效');
                        }
                    })
                    .catch(e => console.warn('主数据目录保存到宿主失败：', e));
                window.nativeBridge.request('setTempDirectory', { path: storageConfig.tempDirectory || '' }, { timeoutMs: 30000 })
                    .catch(e => console.warn('临时目录保存到宿主失败：', e));
            }
            if (typeof refreshAppDirectoryInfo === 'function') refreshAppDirectoryInfo();
            safeLocalStorageSet('sys_webdav_url', storageConfig.webdavUrl || '');
            safeLocalStorageSet('sys_webdav_user', storageConfig.webdavUser || '');
            safeLocalStorageSet('sys_webdav_pass', storageConfig.webdavPass || '');
            safeLocalStorageSet('sys_webdav_file', storageConfig.webdavFile || 'kaguyav-canvas-config-v2.json');
        }

        function saveStorageSettings() {
            readStorageSettingsFromForm();
            persistStorageSettings();
            closeModal('settings-modal'); showToast('存储设置已保存');
            forcePersistConfig();
        }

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
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), WEBDAV_REQUEST_TIMEOUT_MS);
            try {
                return await fetch(url, { ...options, signal: controller.signal });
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
            readStorageSettingsFromForm();
            persistStorageSettings();
            forcePersistConfig();
            const targetUrl = buildWebDAVTargetUrl();
            if (!targetUrl) { showToast('请先填写 WebDAV 地址'); openModal('storage-modal'); return; }
            showToast('正在测试 WebDAV 连接...');
            try {
                const resp = await webdavFetch(targetUrl, { method: 'PROPFIND', headers: getWebDAVHeaders() });
                if (resp.ok) {
                    showToast('✅ WebDAV 连接成功');
                    return;
                }
                throw new Error(`${resp.status} ${resp.statusText}`);
            } catch (e) {
                try {
                    const dirUrl = targetUrl.replace(/\/[^/]+$/, '/');
                    const resp = await webdavFetch(dirUrl, { method: 'PROPFIND', headers: getWebDAVHeaders() });
                    if (resp.ok) { showToast('✅ 目录可达，请检查文件路径'); return; }
                } catch(e2) {
                    console.warn('[webdav] 目录级连通性探测同样失败', e2);
                }
                showToast('WebDAV 测试失败：' + (e.message || 'CORS 或网络错误'));
            }
        }

        async function uploadToWebDAV() {
            readStorageSettingsFromForm();
            persistStorageSettings();
            forcePersistConfig();
            const targetUrl = buildWebDAVTargetUrl();
            if (!targetUrl) { showToast('请先填写 WebDAV 地址'); openModal('storage-modal'); return; }
            try {
                const resp = await webdavFetch(targetUrl, {
                    method: 'PUT',
                    headers: getWebDAVHeaders(),
                    body: JSON.stringify(collectFullConfig(), null, 2)
                });
                if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}`);
                showToast('✅ 配置已上传到 WebDAV');
            } catch (e) {
                showToast('WebDAV 上传失败：' + (e.message || '网络或 CORS 错误'));
            }
        }

        async function downloadFromWebDAV() {
            readStorageSettingsFromForm();
            persistStorageSettings();
            forcePersistConfig();
            const targetUrl = buildWebDAVTargetUrl();
            if (!targetUrl) { showToast('请先填写 WebDAV 地址'); openModal('storage-modal'); return; }
            try {
                const resp = await webdavFetch(targetUrl, { method: 'GET', headers: getWebDAVHeaders() });
                if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}`);
                // 有些 WebDAV 代理会在 200 里返回登录页 HTML，直接 .json() 只会抛出难以理解的 SyntaxError
                const raw = await resp.text();
                let config;
                try {
                    config = JSON.parse(raw);
                } catch (parseErr) {
                    throw new Error('服务器返回了非 JSON 格式的响应，请检查地址是否指向配置文件');
                }
                applyConfigFromCloud(config);
                forcePersistConfig();
                showToast('✅ 已从 WebDAV 恢复配置，即将刷新');
                setTimeout(() => location.reload(), 1200);
            } catch (e) {
                showToast('WebDAV 恢复失败：' + (e.message || '网络或 CORS 错误'));
            }
        }

window.readStorageSettingsFromForm = readStorageSettingsFromForm;
window.persistStorageSettings = persistStorageSettings;
window.saveStorageSettings = saveStorageSettings;
window.buildWebDAVTargetUrl = buildWebDAVTargetUrl;
window.getWebDAVHeaders = getWebDAVHeaders;
window.webDAVTest = webDAVTest;
window.uploadToWebDAV = uploadToWebDAV;
window.downloadFromWebDAV = downloadFromWebDAV;

