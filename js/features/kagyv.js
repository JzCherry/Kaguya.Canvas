// === .kagyv canvas open/save entrypoints ===
window.canvasImageResources = window.canvasImageResources || new Map();
window.canvasBlobUrls = window.canvasBlobUrls || [];
window.currentCanvasFileName = window.currentCanvasFileName || '';
window.currentCanvasFilePath = window.currentCanvasFilePath || '';
window.currentCanvasFileHandle = window.currentCanvasFileHandle || null;
window.currentCanvasFileSize = window.currentCanvasFileSize || 0;
let activeWorkspaceImportController = null;
let activeWorkspaceSaveController = null;
let workspaceSaveDialogActive = false;
let currentSaveGeneratingConfirmResolver = null;
const WORKSPACE_SAVE_CHUNK_SIZE = 1024 * 1024;
const WORKSPACE_SAVE_BASE64_FALLBACK_MAX_BYTES = 32 * 1024 * 1024;

function formatKagyvBytes(bytes) {
    const size = Number(bytes || 0);
    if (size >= 1024 * 1024 * 1024) return (size / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (size >= 1024 * 1024) return (size / 1024 / 1024).toFixed(1) + ' MB';
    if (size >= 1024) return (size / 1024).toFixed(1) + ' KB';
    return size + ' B';
}

function showSaveProgress(title, detail, pct) {
    const overlay = document.getElementById('save-progress-overlay');
    if (!overlay) return;
    overlay.classList.add('show');
    const titleEl = document.getElementById('progress-title');
    const detailEl = document.getElementById('progress-detail');
    const fillEl = document.getElementById('progress-bar-fill');
    if (titleEl) titleEl.textContent = title || '';
    if (detailEl) detailEl.textContent = detail || '';
    if (fillEl) fillEl.style.width = Math.min(100, Math.max(0, Number(pct || 0))) + '%';
}

function setWorkspaceImportCancelVisible(visible) {
    const button = document.getElementById('workspace-import-cancel');
    if (button) button.classList.toggle('show', !!visible);
}

function setWorkspaceSaveControlsVisible(visible) {
    const abortButton = document.getElementById('workspace-save-abort');
    if (abortButton) abortButton.classList.toggle('show', !!visible);
}

function hideSaveProgress() {
    const overlay = document.getElementById('save-progress-overlay');
    if (overlay) overlay.classList.remove('show');
    setWorkspaceImportCancelVisible(false);
    setWorkspaceSaveControlsVisible(false);
}

function showOpenWorkspacePending(detail = '正在准备导入...') {
    showSaveProgress('正在打开画布...', detail, 4);
    setWorkspaceImportCancelVisible(true);
}

function hideOpenWorkspacePending() {
    hideSaveProgress();
}

function waitSaveProgressFrame() {
    return new Promise(resolve => setTimeout(resolve, 50));
}

function createWorkspaceImportAbortError() {
    return new DOMException('导入已中止', 'AbortError');
}

function throwIfWorkspaceImportAborted(signal) {
    if (signal?.aborted) throw createWorkspaceImportAbortError();
}

function beginWorkspaceImportSession() {
    if (activeWorkspaceImportController && !activeWorkspaceImportController.signal.aborted) {
        return activeWorkspaceImportController;
    }
    activeWorkspaceImportController = new AbortController();
    setWorkspaceImportCancelVisible(true);
    return activeWorkspaceImportController;
}

function endWorkspaceImportSession(controller) {
    if (controller && activeWorkspaceImportController !== controller) return;
    activeWorkspaceImportController = null;
    setWorkspaceImportCancelVisible(false);
}

function cancelWorkspaceImport() {
    if (!activeWorkspaceImportController || activeWorkspaceImportController.signal.aborted) return;
    activeWorkspaceImportController.abort();
    showToast('正在中止画布导入...');
}

function beginWorkspaceSaveSession() {
    if (activeWorkspaceSaveController && !activeWorkspaceSaveController.signal.aborted) return activeWorkspaceSaveController;
    activeWorkspaceSaveController = new AbortController();
    setWorkspaceSaveControlsVisible(true);
    return activeWorkspaceSaveController;
}

function endWorkspaceSaveSession(controller) {
    if (controller && activeWorkspaceSaveController !== controller) return;
    activeWorkspaceSaveController = null;
    setWorkspaceSaveControlsVisible(false);
}

function cancelWorkspaceSave() {
    if (!activeWorkspaceSaveController || activeWorkspaceSaveController.signal.aborted) return;
    activeWorkspaceSaveController.abort();
    showToast('正在中止画布保存...');
}

function getGeneratingNodesCount() {
    const nodes = Array.isArray(window.state?.nodes) ? window.state.nodes : [];
    let count = 0;
    nodes.forEach(node => {
        if (!node) return;
        if (node.isGenerating || node.cropResultPending) {
            count++;
        }
    });
    return count;
}

function resolveSaveGeneratingConfirm(shouldContinue) {
    const modal = document.getElementById('save-generating-confirm-modal');
    if (modal) modal.classList.remove('show');
    if (currentSaveGeneratingConfirmResolver) {
        const resolver = currentSaveGeneratingConfirmResolver;
        currentSaveGeneratingConfirmResolver = null;
        resolver(!!shouldContinue);
    }
}

function openSaveGeneratingConfirmModal(generatingCount) {
    return new Promise(resolve => {
        currentSaveGeneratingConfirmResolver = resolve;
        const modal = document.getElementById('save-generating-confirm-modal');
        const countEl = document.getElementById('save-generating-count');
        if (countEl) countEl.textContent = String(generatingCount || 0);
        if (modal) modal.classList.add('show');
        else resolve(true);
    });
}

function createProgressReporter(title) {
    let lastUpdate = 0;
    return progress => {
        const now = performance.now();
        if (now - lastUpdate < 70 && progress.pct < 100) return;
        lastUpdate = now;
        const bytesText = progress.bytes ? `，${formatKagyvBytes(progress.bytes)}` : '';
        showSaveProgress(title, (progress.detail || '') + bytesText, progress.pct || 0);
    };
}

function startSaveProgressEasing(startPct, endPct, maxDurationMs = 3000, detailText = '正在写入文件...', stateRef = { paused: false }) {
    let current = startPct;
    const startTime = performance.now();
    const timerId = setInterval(() => {
        if (stateRef.paused) return;
        const elapsed = performance.now() - startTime;
        const ratio = Math.min(elapsed / maxDurationMs, 0.99);
        const easeRatio = 1 - Math.pow(1 - ratio, 2);
        current = startPct + (endPct - startPct) * easeRatio;
        showSaveProgress('正在保存画布...', detailText, Math.floor(current));
    }, 100);
    return () => clearInterval(timerId);
}

function isNativeWorkspaceAvailable() {
    return !!(window.nativeBridge && window.nativeBridge.isAvailable && window.nativeBridge.isAvailable());
}

function ensureKagyvExtension(filename) {
    const name = filename || (typeof defaultWorkspaceFileName === 'function' ? defaultWorkspaceFileName() : 'KaguyaCanvas.kagyv');
    return /\.kagyv$/i.test(name) ? name : name.replace(/\.[^.]*$/, '') + '.kagyv';
}

function getSuggestedWorkspaceName() {
    const pathBase = window.currentCanvasFilePath ? String(window.currentCanvasFilePath).split(/[/\\]/).pop() : '';
    return ensureKagyvExtension(window.currentCanvasFileName || pathBase || (typeof defaultWorkspaceFileName === 'function' ? defaultWorkspaceFileName() : 'KaguyaCanvas.kagyv'));
}

function updateCurrentWorkspaceFileInfo(info = {}) {
    if (info.name !== undefined) window.currentCanvasFileName = info.name || '';
    if (info.path !== undefined) window.currentCanvasFilePath = info.path || '';
    if (info.handle !== undefined) window.currentCanvasFileHandle = info.handle || null;
    if (info.size !== undefined) window.currentCanvasFileSize = Number(info.size || 0);
    if (typeof updateActiveCanvasTabFileInfo === 'function') {
        updateActiveCanvasTabFileInfo({
            name: window.currentCanvasFileName,
            path: window.currentCanvasFilePath,
            handle: window.currentCanvasFileHandle,
            size: window.currentCanvasFileSize,
            dirty: info.dirty ?? false
        });
    }
    window.updateCanvasStatus?.();
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(new Error('读取画布文件失败'));
        reader.readAsDataURL(blob);
    });
}

function isUnknownNativeMessageError(err) {
    return /Unknown native message type/i.test(String(err?.message || err || ''));
}



async function writeBlobToFileHandle(handle, blob) {
    if (handle && typeof handle.queryPermission === 'function') {
        let permission = await handle.queryPermission({ mode: 'readwrite' });
        if (permission !== 'granted') {
            if (typeof handle.requestPermission === 'function') {
                permission = await handle.requestPermission({ mode: 'readwrite' });
            }
        }
        if (permission !== 'granted') {
            throw new DOMException('未授予画布文件写入权限，保存已被用户拒绝。', 'NotAllowedError');
        }
    }
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
}

async function requestWorkspaceSaveHandle(filename) {
    if (!window.showSaveFilePicker) return null;
    return await window.showSaveFilePicker({
        suggestedName: ensureKagyvExtension(filename),
        types: [{ description: 'Kagyv 画布文件', accept: { 'application/octet-stream': ['.kagyv'] } }]
    });
}

async function requestWorkspaceOpenHandle() {
    if (!window.showOpenFilePicker) return null;
    const [handle] = await window.showOpenFilePicker({
        types: [{ description: 'Kagyv 画布文件', accept: { 'application/octet-stream': ['.kagyv'] } }],
        multiple: false
    });
    return handle || null;
}

async function writeWorkspaceBlobToNativePath(blob, options = {}) {
    if (!isNativeWorkspaceAvailable()) throw new Error('当前环境不支持本地保存接口');
    if (options.signal?.aborted) throw new DOMException('保存已中止', 'AbortError');
    const filename = options.filename || getSuggestedWorkspaceName();
    let targetPath = options.path || '';
    const timeoutMs = Number(options.timeoutMs || 300000);

    // 如果启用了本地极速 HTTP 服务，直接采用 HTTP 流式写入
    if (window.__KAGUYA_HTTP_PORT__) {
        try {
            // 首次保存，若路径为空则先调用原生对话框获取路径
            if (!targetPath) {
                const pickRes = await window.nativeBridge.request('chooseSavePath', {
                    filename,
                    currentPath: ''
                }, { timeoutMs });
                targetPath = pickRes.path || '';
            }
            if (!targetPath) throw new DOMException('保存被取消', 'AbortError');

            const fileUrl = `http://127.0.0.1:${window.__KAGUYA_HTTP_PORT__}/local-file/write?path=${encodeURIComponent(targetPath)}`;
            const response = await fetch(fileUrl, {
                method: 'PUT',
                headers: {
                    'X-Kaguya-Token': window.__KAGUYA_HTTP_TOKEN__ || '',
                    'Content-Type': 'application/octet-stream'
                },
                body: blob,
                signal: options.signal || null
            });
            if (!response.ok) {
                const errMsg = await response.text().catch(() => '保存失败');
                throw new Error(errMsg);
            }
            const res = await response.json();
            return {
                path: res.path || targetPath,
                name: res.name || filename,
                size: Number(res.size || blob.size)
            };
        } catch (err) {
            if (err.name === 'AbortError' || err.message === 'cancelled') throw err;
            console.warn('[Save] 本地极速 HTTP 保存失败，降级使用 RPC 接口:', err);
        }
    }

    // 1. 如果文件小于等于 32MB，直接调用 C# 的一次性写接口，避免多次 IPC 通信和分块循环
    if (blob.size <= WORKSPACE_SAVE_BASE64_FALLBACK_MAX_BYTES) {
        try {
            const dataBase64 = await blobToBase64(blob);
            const saved = await window.nativeBridge.request('saveWorkspaceFile', {
                path: targetPath,
                filename,
                dataBase64
            }, { timeoutMs });
            return {
                path: saved.path || targetPath,
                name: saved.name || saved.filename || filename,
                size: Number(saved.size || saved.bytesWritten || blob.size)
            };
        } catch (err) {
            console.warn('[Save] 一次性保存失败，降级使用分块保存接口:', err);
        }
    }

    // 2. 否则走分块保存 (调大默认分块为 4MB 以极大减少 IPC 往返次数)
    const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024;
    const chunkSize = Math.max(256 * 1024, Number(options.chunkSize || DEFAULT_CHUNK_SIZE));
    let beginResult;

    try {
        beginResult = await window.nativeBridge.request('beginWorkspaceFileWrite', {
            path: targetPath,
            filename
        }, { timeoutMs });
    } catch (err) {
        if (!isUnknownNativeMessageError(err)) throw err;
        if (blob.size > WORKSPACE_SAVE_BASE64_FALLBACK_MAX_BYTES) {
            throw new Error('当前 exe 缺少低内存保存接口，请重新打包后再保存大画布');
        }
        const dataBase64 = await blobToBase64(blob);
        return await window.nativeBridge.request('saveWorkspaceFile', {
            path: targetPath,
            filename,
            dataBase64
        }, { timeoutMs });
    }

    const sessionId = beginResult.sessionId;
    if (!sessionId) throw new Error('本地保存接口没有返回写入会话');

    try {
        let written = 0;
        for (let offset = 0; offset < blob.size; offset += chunkSize) {
            if (options.signal?.aborted) throw new DOMException('保存已中止', 'AbortError');
            const chunk = blob.slice(offset, Math.min(offset + chunkSize, blob.size));
            const dataBase64 = await (window.blobChunkToBase64 || blobToBase64)(chunk);
            const result = await window.nativeBridge.request('appendBinaryFileChunk', {
                sessionId,
                dataBase64
            }, { timeoutMs });
            written = Number(result.bytesWritten || Math.min(offset + chunk.size, blob.size));
            options.onProgress?.({ bytes: written, total: blob.size });
        }
        const saved = await window.nativeBridge.request('endBinaryFileWrite', { sessionId }, { timeoutMs });
        return {
            ...beginResult,
            ...saved,
            path: saved.path || beginResult.path || targetPath,
            name: saved.name || beginResult.name || filename,
            size: Number(saved.bytesWritten || blob.size)
        };
    } catch (err) {
        try { await window.nativeBridge.request('abortBinaryFileWrite', { sessionId }, { timeoutMs: 30000 }); } catch (abortErr) {}
        throw err;
    }
}

async function readNativeWorkspaceFile(path, name = '', options = {}) {
    const normalizedPath = String(path || '').trim();
    const signal = options.signal || null;
    if (!normalizedPath) throw new Error('画布文件路径为空');
    if (!isNativeWorkspaceAvailable()) throw new Error('当前环境不支持本地文件接口');

    throwIfWorkspaceImportAborted(signal);

    // 极速通道：由 C# 宿主直接 Seek 扫描 .kagyv 元数据与图片偏移索引（零整文件拷贝）
    try {
        const indexRes = await window.nativeBridge.request('readWorkspaceArchiveIndex', {
            path: normalizedPath
        }, { timeoutMs: 30000 });
        throwIfWorkspaceImportAborted(signal);
        if (indexRes && typeof indexRes.metaJson === 'string' && Array.isArray(indexRes.images)) {
            return {
                __kagyvPreindexedArchive: true,
                name: name || indexRes.name || normalizedPath.split(/[/\\]/).pop() || 'canvas.kagyv',
                path: indexRes.path || normalizedPath,
                nativePath: indexRes.path || normalizedPath,
                size: Number(indexRes.size || options.size || options.lastFileSize || 0),
                metaJson: indexRes.metaJson,
                images: indexRes.images
            };
        }
    } catch (indexErr) {
        if (indexErr?.name === 'AbortError') throw indexErr;
        console.warn('[Import] 原生极速索引读取不可用，降级走兼容路径:', indexErr);
    }

    // 兼容兜底路径：通过 WebView2 虚拟主机拦截器一次性 HTTP GET 获取整个文件为 Blob
    // 后续解析走零拷贝 Blob.slice()，比逐图片 Range 请求快 10~50 倍（1 次往返 vs N 次）
    // 注意：拦截器对 local-file/read 设置了 immutable 缓存策略，需加时间戳防止读到旧版本
    const getFileBlobOnce = async () => {
        const fileUrl = `/local-file/read?path=${encodeURIComponent(normalizedPath)}&_t=${Date.now()}`;
        const response = await fetch(fileUrl, { signal });
        if (response.ok) {
            const blob = await response.blob();
            throwIfWorkspaceImportAborted(signal);
            const fileName = name || normalizedPath.split(/[/\\]/).pop() || 'canvas.kagyv';
            const fileBlob = new File([blob], fileName, { type: 'application/octet-stream' });
            fileBlob.path = normalizedPath;
            return fileBlob;
        }
        return null;
    };

    try {
        const firstTry = await getFileBlobOnce();
        if (firstTry) return firstTry;
        // 刚启动或磁盘稍慢时做一次极速重试（等待 100ms）
        await new Promise(r => setTimeout(r, 100));
        throwIfWorkspaceImportAborted(signal);
        const secondTry = await getFileBlobOnce();
        if (secondTry) return secondTry;
    } catch (fetchErr) {
        if (fetchErr?.name === 'AbortError') throw fetchErr;
        console.warn('[Import] 整文件 HTTP GET 失败，降级使用分片读取:', fetchErr);
    }

    // 降级：分片读取（旧路径，兼容无 HTTP 拦截器的情况）
    if (typeof window.createNativePathArchiveSource !== 'function') throw new Error('当前版本缺少本地画布片段读取器');
    return window.createNativePathArchiveSource(normalizedPath, {
        name: name || options.name || '',
        path: normalizedPath,
        handle: null,
        size: Number(options.size || options.lastFileSize || 0),
        signal
    });
}

async function saveArchiveToNativePath(archive, forceSaveAs = false, options = {}) {
    if (!isNativeWorkspaceAvailable()) throw new Error('当前环境不支持本地保存接口');
    const blob = archive.blob;
    const targetPath = options.targetPath || (forceSaveAs ? '' : (window.currentCanvasFilePath || ''));
    const filename = archive.filename || getSuggestedWorkspaceName();
    
    const estimatedMs = Math.max(1500, Math.floor((blob.size / (30 * 1024 * 1024)) * 1000));
    let lastWriteProgress = 0;
    const easingState = { paused: false };
    
    const stopEasing = startSaveProgressEasing(60, 98, estimatedMs, `正在写入文件: ${filename} (${formatKagyvBytes(blob.size)})...`, easingState);
    
    try {
        const saved = await writeWorkspaceBlobToNativePath(blob, {
            path: targetPath,
            filename: filename,
            signal: options.signal || null,
            onProgress: progress => {
                easingState.paused = true;
                const now = performance.now();
                if (now - lastWriteProgress < 80 && progress.bytes < progress.total) return;
                lastWriteProgress = now;
                const pct = 60 + Math.floor((progress.bytes / Math.max(progress.total, 1)) * 38);
                showSaveProgress('正在保存画布...', `正在写入文件: ${filename} (${formatKagyvBytes(progress.bytes)} / ${formatKagyvBytes(progress.total)})...`, pct);
            }
        });
        return {
            name: saved.name || saved.filename || archive.filename || '',
            path: saved.path || targetPath || '',
            handle: null,
            size: Number(saved.size || saved.bytesWritten || blob.size)
        };
    } finally {
        if (stopEasing) stopEasing();
    }
}

async function buildWorkspaceFileBuffer(options = {}) {
    const archive = await buildCurrentWorkspaceArchive({
        filename: options.filename || getSuggestedWorkspaceName(),
        onProgress: options.onProgress || createProgressReporter('正在打包画布...')
    });
    return {
        buffer: await archive.blob.arrayBuffer(),
        blob: archive.blob,
        filename: archive.filename,
        size: archive.blob.size,
        archive
    };
}

function markImageNodesMissing(skippedImages) {
    if (!skippedImages || skippedImages.length === 0 || !window.state?.nodes) return;
    const skippedRefs = new Set(skippedImages.map(item => String(item.ref || '')).filter(Boolean));
    let changed = false;
    window.state.nodes.forEach(node => {
        const prefix = 'img_' + node.id;
        const directMatch = (node.imageRef && skippedRefs.has(String(node.imageRef)))
            || skippedRefs.has(prefix)
            || [...skippedRefs].some(ref => ref.startsWith(prefix + '_'));
        const resultMatch = Array.isArray(node.results) && node.results.some(r => r && r.imageRef && skippedRefs.has(String(r.imageRef)));
        if (directMatch || resultMatch) {
            node.imageMissing = true;
            if (typeof markNodeDirty === 'function') markNodeDirty(node.id);
            changed = true;
        }
    });
    if (changed && typeof renderNodes === 'function') renderNodes();
}

async function saveWorkspaceWithDialog(options = {}) {
    if (workspaceSaveDialogActive) return false;
    workspaceSaveDialogActive = true;
    const forceSaveAs = !!options.forceSaveAs;
    let saveController = null;
    let removeProgressListener = null;
    try {
        const generatingCount = getGeneratingNodesCount();
        if (generatingCount > 0) {
            const continueSave = await openSaveGeneratingConfirmModal(generatingCount);
            if (!continueSave) return false;
        }

        console.time('[SavePerformance] Total Save Session');
        setWorkspaceImportCancelVisible(false);
        const suggestedName = getSuggestedWorkspaceName();
        saveController = beginWorkspaceSaveSession();

        // 1. 优先使用 C# 原生流式直写引擎 (Native Streaming Pipeline)
        if (isNativeWorkspaceAvailable()) {
            let targetPath = forceSaveAs ? '' : String(window.currentCanvasFilePath || '').trim();
            let sourceMissing = false;

            // 若当前绑定的原文件已被删除或移动，自动引导用户另存为新文件
            if (!forceSaveAs && targetPath && typeof window.checkLocalFilesExist === 'function') {
                const existsMap = await window.checkLocalFilesExist([targetPath]);
                if (existsMap instanceof Map && existsMap.get(targetPath) === false) {
                    sourceMissing = true;
                    targetPath = '';
                    if (typeof showToast === 'function') {
                        showToast('原画布文件已被删除或移动，请重新选择保存位置（另存为）', 3500);
                    }
                }
            }
            
            // 如果需要另存为、尚无保存路径或原文件已不存在，先弹出 SaveFileDialog 获取保存路径
            if (!targetPath) {
                console.time('[SavePerformance] Native Path Dialog Wait Time');
                const pickRes = await window.nativeBridge.request('chooseSavePath', {
                    filename: suggestedName,
                    currentPath: window.currentCanvasFilePath || '',
                    title: sourceMissing ? '原画布文件已不存在，请另存为' : '保存画布'
                }, { timeoutMs: 0 });
                console.timeEnd('[SavePerformance] Native Path Dialog Wait Time');
                if (!pickRes || !pickRes.path) {
                    throw new DOMException('用户取消了保存', 'AbortError');
                }
                targetPath = pickRes.path;
            }

            showSaveProgress('正在保存画布...', '正在整理画布资源清单...', 12);
            await waitSaveProgressFrame();

            // 毫秒级生成轻量 Manifest (零大内存开销)
            console.time('[SavePerformance] Build Save Manifest');
            const manifest = await window.buildWorkspaceSaveManifest({
                filename: suggestedName,
                signal: saveController.signal,
                onProgress: progress => {
                    const rawPct = progress.pct || 0;
                    const mappedPct = Math.min(35, Math.floor((rawPct / 40) * 35));
                    let detail = progress.detail || '正在整理资源清单...';
                    showSaveProgress('正在保存画布...', detail, mappedPct);
                }
            });
            console.timeEnd('[SavePerformance] Build Save Manifest');

            // 注册 C# 原生写入流进度监听
            if (typeof window.nativeBridge.on === 'function') {
                removeProgressListener = window.nativeBridge.on('saveProgress', prog => {
                    const total = prog.total || 1;
                    const idx = prog.index || 0;
                    const bytes = prog.bytesWritten || 0;
                    const pct = 35 + Math.floor((idx / Math.max(total, 1)) * 60);
                    const bytesText = bytes > 0 ? ` (已写入 ${formatKagyvBytes(bytes)})` : '';
                    showSaveProgress('正在保存画布...', `正在流式写入画布数据 ${idx}/${total}${bytesText}...`, pct);
                });
            }

            showSaveProgress('正在保存画布...', '正在启动原生流式直写引擎...', 38);

            console.time('[SavePerformance] saveWorkspaceNative');
            const metaJsonPayload = typeof manifest.metaJson === 'string'
                ? manifest.metaJson
                : JSON.stringify(manifest.metaJson, typeof createWorkspaceJsonReplacer === 'function' ? createWorkspaceJsonReplacer() : undefined);

            const saved = await window.nativeBridge.request('saveWorkspaceNative', {
                path: targetPath,
                filename: suggestedName,
                metaJson: metaJsonPayload,
                resources: manifest.resources,
                cleanStagedPaths: manifest.cleanStagedPaths || []
            }, { timeoutMs: 600000 });
            console.timeEnd('[SavePerformance] saveWorkspaceNative');

            if (removeProgressListener) {
                removeProgressListener();
                removeProgressListener = null;
            }

            // 保存成功后，将所有已入库资源的索引信息升级为 .kagyv 归档切片引用，并释放 tempPath
            const finalSavedPath = saved.path || targetPath;
            let needRehydrateUrls = false;
            if (Array.isArray(saved.resourceIndices) && window.canvasImageResources) {
                saved.resourceIndices.forEach(item => {
                    if (!item || !item.id) return;
                    const entry = window.canvasImageResources.get(item.id);
                    if (entry) {
                        entry.archiveSourcePath = item.archivePath || finalSavedPath;
                        entry.archiveOffset = Number(item.offset || 0);
                        entry.size = Number(item.length || entry.size || 0);
                        entry.tempPath = ''; // 暂存文件已被清理，清空 tempPath
                        entry.sliceSource = null;
                        if (entry.url && typeof entry.url === 'string' && (entry.url.includes('/local-file/read') || entry.url.includes('/local-image'))) {
                            entry.url = '';
                            needRehydrateUrls = true;
                        }
                    }
                });
            }
            if (needRehydrateUrls && typeof window.hydrateWorkspaceNodeResourceUrls === 'function' && window.state?.nodes) {
                window.hydrateWorkspaceNodeResourceUrls(window.state.nodes);
            }

            const fileInfo = {
                name: saved.name || saved.filename || suggestedName,
                path: saved.path || targetPath,
                handle: null,
                size: Number(saved.size || 0)
            };

            updateCurrentWorkspaceFileInfo({ ...fileInfo, dirty: false });
            markCanvasClean();

            const skippedCount = Number(manifest.skippedImages?.length || 0);
            if (skippedCount > 0) markImageNodesMissing(manifest.skippedImages);

            const successMsg = skippedCount > 0 ? `保存完成，已略过 ${skippedCount} 张丢失图片` : '保存完成';
            showSaveProgress('正在保存画布...', successMsg, 100);
            setTimeout(hideSaveProgress, 180);
            showToast(skippedCount > 0 ? `画布已保存，已略过 ${skippedCount} 张丢失图片` : '画布已保存');
            console.timeEnd('[SavePerformance] Total Save Session');
            return true;
        }

        // 2. 降级走原有的 Web / FileSystemAccess 逻辑
        let saveHandle = null;
        let canUseExistingHandle = !forceSaveAs && window.currentCanvasFileHandle;
        if (canUseExistingHandle) {
            saveHandle = window.currentCanvasFileHandle;
            if (typeof saveHandle.getFile === 'function') {
                try {
                    await saveHandle.getFile();
                } catch (handleErr) {
                    if (handleErr?.name === 'NotFoundError') {
                        if (typeof showToast === 'function') {
                            showToast('原画布文件已被删除或移动，请重新选择保存位置（另存为）', 3500);
                        }
                        saveHandle = window.showSaveFilePicker ? await requestWorkspaceSaveHandle(suggestedName) : null;
                        if (window.showSaveFilePicker && !saveHandle) {
                            throw new DOMException('用户取消了保存', 'AbortError');
                        }
                    }
                }
            }
        } else if (window.showSaveFilePicker) {
            saveHandle = await requestWorkspaceSaveHandle(suggestedName);
        }

        showSaveProgress('正在保存画布...', '准备归档...', 4);
        await waitSaveProgressFrame();
        const archive = await buildCurrentWorkspaceArchive({
            filename: suggestedName,
            signal: saveController.signal,
            concurrency: 6,
            onProgress: progress => {
                const bytesText = progress.bytes ? ` (已打包 ${formatKagyvBytes(progress.bytes)})` : '';
                const rawPct = progress.pct || 0;
                const mappedPct = Math.min(60, Math.floor((rawPct / 86) * 60));
                showSaveProgress('正在保存画布...', (progress.detail || '') + bytesText, mappedPct);
            }
        });

        let fileInfo = null;
        if (saveHandle) {
            await writeBlobToFileHandle(saveHandle, archive.blob);
            fileInfo = { name: saveHandle.name || archive.filename, path: '', handle: saveHandle, size: archive.blob.size };
        } else {
            const downloadName = ensureKagyvExtension(archive.filename);
            if (typeof browserDownloadBlob === 'function') browserDownloadBlob(archive.blob, downloadName);
            fileInfo = { name: downloadName, path: '', handle: null, size: archive.blob.size };
        }

        updateCurrentWorkspaceFileInfo({ ...fileInfo, dirty: false });
        markCanvasClean();
        showSaveProgress('正在保存画布...', '保存完成', 100);
        setTimeout(hideSaveProgress, 180);
        showToast('画布已保存');
        console.timeEnd('[SavePerformance] Total Save Session');
        return true;
    } catch (err) {
        if (removeProgressListener) {
            removeProgressListener();
            removeProgressListener = null;
        }
        hideSaveProgress();
        if ((err && err.name === 'AbortError') || String(err?.message || err || '').toLowerCase() === 'cancelled') return false;
        console.error('[SaveWorkspace] 保存失败:', err);
        showToast('保存画布失败：' + (err?.message || err || '未知错误'), 5000);
        return false;
    } finally {
        workspaceSaveDialogActive = false;
        endWorkspaceSaveSession(saveController);
    }
}

async function saveWorkspaceAs() {
    return await saveWorkspaceWithDialog({ forceSaveAs: true });
}

async function saveWorkspaceForNativeClose() {
    return await saveWorkspaceWithDialog();
}



async function loadWorkspaceSource(source, options = {}) {
    if (!options.openInCurrentTab && window.canvasTabs && typeof window.canvasTabs.openWorkspaceSourceInNewTab === 'function') {
        return await window.canvasTabs.openWorkspaceSourceInNewTab(source, options);
    }
    const controller = options.importController || beginWorkspaceImportSession();
    const ownsController = !options.importController;
    try {
        showSaveProgress('正在导入画布...', '准备读取...', 6);
        setWorkspaceImportCancelVisible(true);
        await waitSaveProgressFrame();
        throwIfWorkspaceImportAborted(controller.signal);
        const snapshot = await createWorkspaceSnapshotFromSource(source, {
            name: options.name || source?.name || '',
            path: options.path || source?.path || '',
            fileHandle: options.fileHandle || source?.handle || null,
            size: options.size || options.lastFileSize || source?.size || 0,
            signal: controller.signal,
            onProgress: createProgressReporter('正在导入画布...')
        });
        showSaveProgress('正在导入画布...', '刷新画布...', 88);
        applyWorkspaceSnapshot(snapshot, { releaseCurrent: true, recordInitialHistory: true });
        updateCurrentWorkspaceFileInfo({
            name: snapshot.fileName,
            path: snapshot.filePath,
            handle: snapshot.fileHandle,
            size: snapshot.lastFileSize,
            dirty: false
        });
        showSaveProgress('正在导入画布...', '导入完成', 100);
        setTimeout(hideSaveProgress, 150);
        showToast('画布已导入');
        return snapshot;
    } catch (err) {
        hideSaveProgress();
        if (err && err.name === 'AbortError') {
            showToast('已中止画布导入');
            return null;
        }
        showToast('导入画布失败：' + (err.message || err));
        throw err;
    } finally {
        if (ownsController) endWorkspaceImportSession(controller);
    }
}

async function loadWorkspaceFile(file, options = {}) {
    return await loadWorkspaceSource(file, {
        ...options,
        name: options.name || file?.name || '',
        path: options.path || file?.path || '',
        size: options.lastFileSize || file?.size || 0,
        fileHandle: options.fileHandle || null
    });
}

async function loadWorkspaceFromNativePath(path, name = '', options = {}) {
    const fileData = await readNativeWorkspaceFile(path, name, {
        signal: options.signal || options.importController?.signal || null,
        size: options.size || options.lastFileSize || 0
    });
    return await loadWorkspaceSource(fileData, {
        ...options,
        name: name || fileData.name || '',
        path: fileData.path || path || '',
        size: fileData.size || 0
    });
}

async function openKagyvFile() {
    try {
        // 1. 原生桌面环境优先：通过原生对话框提取系统绝对物理路径，确保流式切片与归档零内存直读拥有物理磁盘依据
        if (isNativeWorkspaceAvailable()) {
            const picked = await window.nativeBridge.request('openWorkspaceFile', {}, { timeoutMs: 0 });
            const path = picked?.path || '';
            if (!path) return;
            showOpenWorkspacePending('正在读取本地画布...');
            if (typeof window.openKagyvFileFromNativePath === 'function') {
                await window.openKagyvFileFromNativePath(path, picked.name || '', picked);
                return;
            }
            await loadWorkspaceFromNativePath(path, picked.name || '', { size: picked.size || 0 });
            return;
        }

        // 2. 现代 Web 浏览器环境：通过 File System Access API 打开文件句柄
        if (window.showOpenFilePicker) {
            const handle = await requestWorkspaceOpenHandle();
            if (!handle) return;
            const file = await handle.getFile();
            showOpenWorkspacePending('正在创建画布标签...');
            await loadWorkspaceFile(file, { fileHandle: handle });
            return;
        }

        document.getElementById('kagyv-file-input')?.click();
    } catch (err) {
        hideOpenWorkspacePending();
        if ((err && err.name === 'AbortError') || String(err?.message || err || '').toLowerCase() === 'cancelled') return;
        showToast('导入画布失败：' + (err.message || err));
    }
}

let startupWorkspaceOpened = false;

async function openExternalWorkspaceFile(fileInfo = {}, options = {}) {
    const path = String(fileInfo.path || '').trim();
    if (!path || !isNativeWorkspaceAvailable()) return false;
    if (options.once && startupWorkspaceOpened) return false;
    if (options.once) startupWorkspaceOpened = true;
    showOpenWorkspacePending('正在打开画布文件...');
    await loadWorkspaceFromNativePath(path, fileInfo.name || '', {
        size: fileInfo.size || 0
    });
    return true;
}

async function openStartupWorkspaceFile(fileInfo = {}) {
    return await openExternalWorkspaceFile(fileInfo, { once: true });
}

let nativeCloseConfirmResolver = null;
let nativeCloseConfirmHostMode = false;
let nativeCloseConfirmBusy = false;

function getNativeCloseCanvasName() {
    return window.currentCanvasFileName || '未保存画布';
}

function openNativeCloseConfirmModal() {
    const modal = document.getElementById('native-close-confirm-modal');
    const titleEl = modal?.querySelector('.native-close-confirm-title');
    const fileEl = document.getElementById('native-close-confirm-file');
    const detailEl = document.getElementById('native-close-confirm-detail');
    const canvasName = getNativeCloseCanvasName();
    if (titleEl) titleEl.textContent = `是否将所做更改保存到 ${canvasName}？`;
    if (fileEl) fileEl.textContent = canvasName;
    if (detailEl) {
        const nodeCount = Array.isArray(state.nodes) ? state.nodes.length : 0;
        const edgeCount = Array.isArray(state.edges) ? state.edges.length : 0;
        detailEl.textContent = `当前画布包含 ${nodeCount} 个节点、${edgeCount} 条连线。关闭前保存可保留这些修改。`;
    }
    if (modal) {
        modal.classList.add('show');
        const primaryBtn = modal.querySelector('.btn-primary');
        if (primaryBtn) setTimeout(() => primaryBtn.focus(), 30);
    }
}

function closeNativeCloseConfirmModal() {
    document.getElementById('native-close-confirm-modal')?.classList.remove('show');
}

function setNativeCloseConfirmBusy(isBusy) {
    nativeCloseConfirmBusy = !!isBusy;
    const modal = document.getElementById('native-close-confirm-modal');
    if (!modal) return;
    modal.querySelectorAll('button').forEach(button => { button.disabled = nativeCloseConfirmBusy; });
}

function postNativeCloseConfirmResult(action) {
    if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') {
        window.chrome.webview.postMessage({ type: 'nativeCloseConfirmResult', action: action || 'cancel' });
    }
}

async function handleNativeCloseHostAction(action) {
    if (nativeCloseConfirmBusy) return 'busy';
    const nextAction = action || 'cancel';
    if (nextAction === 'cancel' || nextAction === 'discard') {
        closeNativeCloseConfirmModal();
        nativeCloseConfirmResolver = null;
        nativeCloseConfirmHostMode = false;
        postNativeCloseConfirmResult(nextAction);
        return nextAction;
    }
    if (nextAction !== 'save') {
        postNativeCloseConfirmResult('cancel');
        return 'cancel';
    }
    setNativeCloseConfirmBusy(true);
    try {
        const saved = await saveWorkspaceForNativeClose();
        setNativeCloseConfirmBusy(false);
        if (saved) {
            closeNativeCloseConfirmModal();
            nativeCloseConfirmResolver = null;
            nativeCloseConfirmHostMode = false;
            postNativeCloseConfirmResult('save');
            return 'save';
        }
        closeNativeCloseConfirmModal();
        nativeCloseConfirmResolver = null;
        nativeCloseConfirmHostMode = false;
        postNativeCloseConfirmResult('cancel');
        return 'cancel';
    } catch (err) {
        setNativeCloseConfirmBusy(false);
        showToast('保存画布失败：' + (err.message || err));
        closeNativeCloseConfirmModal();
        nativeCloseConfirmResolver = null;
        nativeCloseConfirmHostMode = false;
        postNativeCloseConfirmResult('cancel');
        return 'cancel';
    }
}

function resolveNativeCloseConfirm(action) {
    if (!nativeCloseConfirmResolver) return;
    if (nativeCloseConfirmHostMode) {
        nativeCloseConfirmResolver(action || 'cancel');
        return;
    }
    closeNativeCloseConfirmModal();
    const resolve = nativeCloseConfirmResolver;
    nativeCloseConfirmResolver = null;
    resolve(action || 'cancel');
}

function confirmNativeCloseWithUnsavedChanges() {
    if (!window.canvasDirty) return Promise.resolve('discard');
    if (nativeCloseConfirmResolver) return Promise.resolve('cancel');
    nativeCloseConfirmHostMode = false;
    openNativeCloseConfirmModal();
    return new Promise(resolve => { nativeCloseConfirmResolver = resolve; });
}

function beginNativeCloseConfirm() {
    if (!window.canvasDirty) {
        postNativeCloseConfirmResult('discard');
        return true;
    }
    if (nativeCloseConfirmResolver) return false;
    nativeCloseConfirmHostMode = true;
    setNativeCloseConfirmBusy(false);
    openNativeCloseConfirmModal();
    nativeCloseConfirmResolver = action => { handleNativeCloseHostAction(action || 'cancel'); };
    return true;
}

window.addEventListener('beforeunload', event => {
    if (!window.canvasDirty) return;
    event.preventDefault();
    event.returnValue = '';
});

window.addEventListener('keydown', event => {
    const saveGenModal = document.getElementById('save-generating-confirm-modal');
    if (saveGenModal && saveGenModal.classList.contains('show')) {
        if (event.isComposing) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            resolveSaveGeneratingConfirm(false);
            return;
        }
        if (event.key === 'Enter') {
            event.preventDefault();
            resolveSaveGeneratingConfirm(true);
            return;
        }
        return;
    }

    const modal = document.getElementById('native-close-confirm-modal');
    if (!modal || !modal.classList.contains('show')) return;
    if (event.isComposing) return;
    
    // 防御输入框输入
    const active = document.activeElement;
    const isEditing = active && (
        active.tagName === 'INPUT' || 
        (active.tagName === 'TEXTAREA' && !active.readOnly) ||
        active.isContentEditable
    );
    if (isEditing) return;

    if (event.key === 'Escape') {
        event.preventDefault();
        resolveNativeCloseConfirm('cancel');
        return;
    }
    if (event.key === 'Enter') {
        if (active && modal.contains(active) && active.tagName === 'BUTTON' && !active.classList.contains('btn-primary')) {
            return;
        }
        event.preventDefault();
        resolveNativeCloseConfirm('save');
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        resolveNativeCloseConfirm('save');
        return;
    }
    if (event.key.toLowerCase() === 'y') {
        event.preventDefault();
        resolveNativeCloseConfirm('save');
        return;
    }
    if (event.key.toLowerCase() === 'n') {
        event.preventDefault();
        resolveNativeCloseConfirm('discard');
        return;
    }
});

if (window.chrome && window.chrome.webview && typeof window.chrome.webview.addEventListener === 'function') {
    window.chrome.webview.addEventListener('message', event => {
        const data = event.data || {};
        if (data.type === 'startupWorkspaceFile') {
            openStartupWorkspaceFile(data).catch(err => showToast('打开启动画布失败：' + (err.message || err)));
            return;
        }
        if (data.type === 'externalWorkspaceFile') {
            openExternalWorkspaceFile(data).catch(err => showToast('打开画布文件失败：' + (err.message || err)));
        }
    });
}

document.addEventListener('DOMContentLoaded', () => {
    const input = document.getElementById('kagyv-file-input');
    if (input) {
        input.addEventListener('change', async event => {
            const file = event.target.files && event.target.files[0];
            if (!file) return;
            showOpenWorkspacePending('正在创建画布标签...');
            try { await loadWorkspaceFile(file); }
            catch (err) {
                hideOpenWorkspacePending();
                hideSaveProgress();
                showToast('导入画布失败：' + (err.message || err));
            }
            event.target.value = '';
        });
    }
    if (isNativeWorkspaceAvailable()) {
        window.nativeBridge.request('getStartupWorkspaceFile', {}, { timeoutMs: 30000 })
            .then(info => openStartupWorkspaceFile(info))
            .catch(() => {});
    }
});

window.showSaveProgress = showSaveProgress;
window.hideSaveProgress = hideSaveProgress;
window.showOpenWorkspacePending = showOpenWorkspacePending;
window.hideOpenWorkspacePending = hideOpenWorkspacePending;
window.waitSaveProgressFrame = waitSaveProgressFrame;
window.beginWorkspaceImportSession = beginWorkspaceImportSession;
window.endWorkspaceImportSession = endWorkspaceImportSession;
window.cancelWorkspaceImport = cancelWorkspaceImport;
window.throwIfWorkspaceImportAborted = throwIfWorkspaceImportAborted;
window.formatKagyvBytes = formatKagyvBytes;
window.buildWorkspaceFileBuffer = buildWorkspaceFileBuffer;
window.saveWorkspaceWithDialog = saveWorkspaceWithDialog;
window.saveWorkspaceAs = saveWorkspaceAs;
window.saveWorkspace = saveWorkspaceWithDialog;
window.openKagyvFile = openKagyvFile;
window.loadWorkspaceSource = loadWorkspaceSource;
window.loadWorkspaceFile = loadWorkspaceFile;
window.loadWorkspaceFromNativePath = loadWorkspaceFromNativePath;
window.readNativeWorkspaceFile = readNativeWorkspaceFile;
window.saveWorkspaceForNativeClose = saveWorkspaceForNativeClose;
window.confirmNativeCloseWithUnsavedChanges = confirmNativeCloseWithUnsavedChanges;
window.beginNativeCloseConfirm = beginNativeCloseConfirm;
window.resolveNativeCloseConfirm = resolveNativeCloseConfirm;
window.resolveSaveGeneratingConfirm = resolveSaveGeneratingConfirm;
