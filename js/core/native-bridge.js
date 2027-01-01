// WebView2 消息桥接和原生文件流
window.nativeBridge = (function createNativeBridge() {
    let requestSeq = 0;
    const pending = {};

    function isAvailable() {
        return !!(window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function');
    }

    function request(type, payload = {}, options = {}) {
        if (!isAvailable()) {
            return Promise.reject(new Error('nativeBridge is not available'));
        }
        const requestId = `native_${Date.now()}_${++requestSeq}`;
        return new Promise((resolve, reject) => {
            const rawTimeout = options.timeoutMs !== undefined
                ? options.timeoutMs
                : (payload.timeoutMs !== undefined ? payload.timeoutMs : 30000);
            const requestedTimeoutMs = Number(rawTimeout);
            const hasTimeout = Number.isFinite(requestedTimeoutMs) && requestedTimeoutMs > 0;
            const timer = hasTimeout
                ? setTimeout(() => {
                    delete pending[requestId];
                    reject(new Error(`request timeout: ${type}`));
                }, requestedTimeoutMs)
                : null;
            pending[requestId] = { resolve, reject, timer };
            try {
                window.chrome.webview.postMessage({ type, requestId, ...payload });
            } catch (error) {
                clearTimeout(timer);
                delete pending[requestId];
                reject(error);
            }
        });
    }

    function onMessage(jsonString) {
        try {
            let data = {};
            if (typeof jsonString === 'string') {
                data = JSON.parse(jsonString);
            } else {
                data = jsonString || {};
            }
            const seq = data.seq || data.requestId;
            if (seq && pending[seq]) {
                const current = pending[seq];
                clearTimeout(current.timer);
                delete pending[seq];
                if (data.error) {
                    current.reject(new Error(data.error));
                } else {
                    current.resolve(data.result !== undefined ? data.result : (data.payload || {}));
                }
            }
        } catch (e) {
            console.error('onNativeBridgeMessage parse error', e);
        }
    }

    const eventListeners = {};

    function on(eventName, handler) {
        if (!eventName || typeof handler !== 'function') return () => {};
        if (!eventListeners[eventName]) eventListeners[eventName] = [];
        eventListeners[eventName].push(handler);
        return () => off(eventName, handler);
    }

    function off(eventName, handler) {
        if (!eventName || !eventListeners[eventName]) return;
        if (!handler) {
            delete eventListeners[eventName];
            return;
        }
        eventListeners[eventName] = eventListeners[eventName].filter(h => h !== handler);
    }

    if (isAvailable()) {
        window.chrome.webview.addEventListener('message', event => {
            try {
                let data = event.data || {};
                if (typeof data === 'string') {
                    try {
                        data = JSON.parse(data);
                    } catch (e) {}
                }
                if (data.type === 'nativeEvent' && data.eventName) {
                    const list = eventListeners[data.eventName];
                    if (Array.isArray(list)) {
                        list.forEach(handler => {
                            try { handler(data.payload); } catch (e) { console.error('nativeEvent handler error', e); }
                        });
                    }
                    return;
                }
                if (data.type === 'nativeResponse' && data.requestId && pending[data.requestId]) {
                    const current = pending[data.requestId];
                    clearTimeout(current.timer);
                    delete pending[data.requestId];
                    if (data.ok) {
                        current.resolve(data.payload || {});
                    } else {
                        current.reject(new Error(data.error || '本地文件接口执行失败'));
                    }
                    return;
                }
                // 兼容可能存在的带 seq / result 的旧格式
                const seq = data.seq || data.requestId;
                if (seq && pending[seq]) {
                    const current = pending[seq];
                    clearTimeout(current.timer);
                    delete pending[seq];
                    if (data.error) {
                        current.reject(new Error(data.error));
                    } else {
                        current.resolve(data.result !== undefined ? data.result : (data.payload || {}));
                    }
                }
            } catch (err) {
                console.error('nativeBridge message listener error', err);
            }
        });
    }

    window.onNativeBridgeMessage = onMessage;

    return { isAvailable, request, on, off };
})();

window.blobChunkToBase64 = function blobChunkToBase64(chunk) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(new Error('读取图片分块失败'));
        reader.readAsDataURL(chunk);
    });
};

window.writeBlobToNativePath = async function writeBlobToNativePath(blob, filename, directory, options = {}) {
    let targetDir = String(directory || '').trim();
    if (!targetDir) {
        targetDir = window.getConfiguredDirectoryPath('tempDirectory') || window.__KAGUYA_TEMP_DIR__ || '';
    }
    if (!targetDir) {
        throw new Error('未配置保存目录');
    }
    const timeoutMs = Number(options.timeoutMs || 120000);
    const cleanDir = targetDir.replace(/[\\/]+$/, '');
    const cleanFile = String(filename || '').trim();
    const cacheKind = ['history', 'staging', 'clipboard', 'photoshop'].includes(options.cacheKind) ? options.cacheKind : '';
    const targetPath = `${cleanDir}\\${cleanFile}`;

    // 1. 优先通过本地 HTTP 直写管道，零 Base64，零内存占用，毫秒级流式直写落盘
    if (window.__KAGUYA_HTTP_PORT__ && blob instanceof Blob) {
        try {
            const fileUrl = `http://127.0.0.1:${window.__KAGUYA_HTTP_PORT__}/local-file/write?path=${encodeURIComponent(targetPath)}`
                + (cacheKind ? `&cacheKind=${cacheKind}` : '');
            const response = await fetch(fileUrl, {
                method: 'POST',
                headers: { 'X-Kaguya-Token': window.__KAGUYA_HTTP_TOKEN__ || '' },
                body: blob,
                ...(cacheKind && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(timeoutMs) } : {})
            });
            if (response.ok) {
                const resJson = await response.json();
                return resJson || { ok: true, path: targetPath, name: cleanFile, size: blob.size };
            }
        } catch (httpErr) {
            console.warn('[writeBlobToNativePath] HTTP 直写失败，降级走 RPC:', httpErr);
        }
    }

    // 2. 降级走原生 RPC 分块写入
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        throw new Error('当前环境不支持本地文件接口');
    }
    const chunkSize = Math.max(256 * 1024, Number(options.chunkSize || 1024 * 1024));
    let beginResult;
    try {
        beginResult = await window.nativeBridge.request('beginBinaryFileWrite', {
            directory: cleanDir,
            cacheKind,
            filename: cleanFile
        }, { timeoutMs });
    } catch (e) {
        if (cacheKind && blob.size > WORKSPACE_SAVE_BASE64_FALLBACK_MAX_BYTES) throw e;
        const dataBase64 = await window.blobChunkToBase64(blob);
        return window.nativeBridge.request('saveFile', {
            directory: cleanDir,
            cacheKind,
            filename: cleanFile,
            dataBase64
        }, { timeoutMs });
    }

    const sessionId = beginResult.sessionId;
    try {
        for (let offset = 0; offset < blob.size; offset += chunkSize) {
            const chunk = blob.slice(offset, Math.min(offset + chunkSize, blob.size));
            const dataBase64 = await window.blobChunkToBase64(chunk);
            await window.nativeBridge.request('appendBinaryFileChunk', {
                sessionId,
                dataBase64
            }, { timeoutMs });
        }
        return window.nativeBridge.request('endBinaryFileWrite', { sessionId }, { timeoutMs });
    } catch (e) {
        try { await window.nativeBridge.request('abortBinaryFileWrite', { sessionId }, { timeoutMs: 30000 }); } catch (abortErr) {}
        throw e;
    }
};

window.saveBlobToNativePath = async function saveBlobToNativePath(blob, filename, directory) {
    return window.writeBlobToNativePath(blob, filename, directory);
};
