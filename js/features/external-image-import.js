// 外部图片路径导入模块
// 通过命令行参数 / 单实例命名管道 / getStartupImageFiles 通道接收宿主传入的本地图片绝对路径，
// 读取为 Blob 后复用 importImageJobsInBatches 把图片落到当前画布视口中心。

(function setupExternalImageImport() {
    const STARTUP_PULL_DELAY_MS = 600;
    const STARTUP_PULL_TIMEOUT_MS = 1500;
    const READ_TIMEOUT_MS = 60000;

    function isNativeAvailable() {
        return !!(window.nativeBridge && typeof window.nativeBridge.isAvailable === 'function' && window.nativeBridge.isAvailable());
    }

    function isImportRuntimeReady() {
        return typeof window.importImageJobsInBatches === 'function'
            && typeof window.prepareImageFileForCanvas === 'function'
            && typeof window.screenToWorld === 'function';
    }

    function base64ToUint8Array(base64) {
        const binary = atob(base64 || '');
        const length = binary.length;
        const bytes = new Uint8Array(length);
        for (let i = 0; i < length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }

    function inferMimeFromName(name) {
        const lower = (name || '').toLowerCase();
        if (lower.endsWith('.png')) return 'image/png';
        if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
        if (lower.endsWith('.webp')) return 'image/webp';
        if (lower.endsWith('.gif')) return 'image/gif';
        if (lower.endsWith('.bmp')) return 'image/bmp';
        if (lower.endsWith('.avif')) return 'image/avif';
        return 'image/png';
    }

    function extractBaseName(path) {
        if (!path) return '';
        const idx = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
        return idx >= 0 ? path.slice(idx + 1) : path;
    }

    function computeImportPlacement() {
        if (typeof window.screenToWorld !== 'function') return { x: 0, y: 0 };
        const w = window.innerWidth || 1280;
        const h = window.innerHeight || 800;
        try {
            return window.screenToWorld(w / 2, h / 2);
        } catch (e) {
            return { x: 0, y: 0 };
        }
    }

    async function readNativeImageAsFile(absPath, hintName) {
        if (!absPath) throw new Error('图片路径为空');
        const result = await window.nativeBridge.request('readFolderImage', { path: absPath }, { timeoutMs: READ_TIMEOUT_MS });
        const bytes = base64ToUint8Array(result.dataBase64 || '');
        const mime = result.mimeType || inferMimeFromName(result.name || hintName || '');
        const blob = new Blob([bytes], { type: mime });
        const fileName = result.name || hintName || extractBaseName(absPath) || 'image';
        return new File([blob], fileName, { type: blob.type });
    }

    async function importExternalImagePaths(entries) {
        const list = Array.isArray(entries) ? entries.filter(item => item && item.path) : [];
        if (list.length === 0) return [];
        if (!isNativeAvailable()) {
            if (typeof window.showToast === 'function') window.showToast('当前环境不支持外部图片路径导入');
            return [];
        }
        if (!isImportRuntimeReady()) {
            if (typeof window.showToast === 'function') window.showToast('画布未就绪，无法导入外部图片');
            return [];
        }

        const placement = computeImportPlacement();
        const jobs = list.map(entry => {
            const titleHint = entry.name || extractBaseName(entry.path) || '外部图片';
            return {
                x: placement.x,
                y: placement.y,
                title: titleHint,
                file: { size: Number(entry.size || 0) || 0 },
                getSrc: (signal) => readNativeImageAsFile(entry.path, entry.name).then(file => {
                    if (signal && signal.aborted) {
                        throw new DOMException('导入已中止', 'AbortError');
                    }
                    return window.prepareImageFileForCanvas(file, signal, {
                        title: file.name || titleHint,
                        sourceKind: 'external-path'
                    });
                })
            };
        });

        return window.importImageJobsInBatches(jobs, { x: placement.x, y: placement.y });
    }

    function bindExternalImageMessages() {
        if (!(window.chrome && window.chrome.webview && typeof window.chrome.webview.addEventListener === 'function')) return;
        window.chrome.webview.addEventListener('message', event => {
            const data = event.data || {};
            if (data.type !== 'externalImageFiles' && data.type !== 'startupImageFiles') return;
            const files = Array.isArray(data.files) ? data.files : [];
            if (files.length === 0) return;
            importExternalImagePaths(files).catch(err => {
                if (typeof window.showToast === 'function') {
                    window.showToast('导入外部图片失败：' + (err && err.message ? err.message : err));
                }
            });
        });
    }

    async function pullStartupExternalImages() {
        if (!isNativeAvailable()) return;
        try {
            const result = await window.nativeBridge.request('getStartupImageFiles', {}, { timeoutMs: STARTUP_PULL_TIMEOUT_MS });
            const files = (result && Array.isArray(result.files)) ? result.files : [];
            if (files.length === 0) return;
            await importExternalImagePaths(files);
        } catch (e) {
            // 启动兜底拉取失败保持静默，pipe 推送和命令行直传仍可继续工作。
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        bindExternalImageMessages();
        setTimeout(pullStartupExternalImages, STARTUP_PULL_DELAY_MS);
    });

    window.importExternalImagePaths = importExternalImagePaths;
    window.readNativeImageAsFile = readNativeImageAsFile;
})();
