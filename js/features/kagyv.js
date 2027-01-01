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
let workspaceSaveNumber = 0;
const pendingWorkspaceDownloads = new WeakMap();

function workspaceDraftNotice(nodes) {
    return nodes?.some(node => node.type === 'chat' && node.chatDraft)
        ? '未发送的聊天草稿会随工程保存，收件人可见。' : '';
}
let currentSaveGeneratingConfirmResolver = null;
const WORKSPACE_SAVE_CHUNK_SIZE = 1024 * 1024;

function formatKagyvBytes(bytes) {
    const size = Number(bytes || 0);
    if (size >= 1024 * 1024 * 1024) return (size / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (size >= 1024 * 1024) return (size / 1024 / 1024).toFixed(1) + ' MB';
    if (size >= 1024) return (size / 1024).toFixed(1) + ' KB';
    return size + ' B';
}

let hideWorkspaceProgressTimer = null;

function scheduleHideWorkspaceProgress(delay) {
    clearTimeout(hideWorkspaceProgressTimer);
    hideWorkspaceProgressTimer = setTimeout(hideSaveProgress, delay);
}

function showSaveProgress(title, detail, pct) {
    clearTimeout(hideWorkspaceProgressTimer);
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

// 浏览器写入流在 close 前仍能放弃，桌面请求一旦发给宿主就没有中止接口。
function startWorkspaceCommit(controller, pct = 65) {
    if (controller?.signal.aborted) throw new DOMException('保存已中止', 'AbortError');
    if (!controller || controller !== activeWorkspaceSaveController) return;
    controller.committing = true;
    setWorkspaceSaveControlsVisible(false);
    showSaveProgress('正在保存画布...', '正在写入文件，请等待完成', pct);
}

function cancelWorkspaceSave() {
    if (!activeWorkspaceSaveController || activeWorkspaceSaveController.committing || activeWorkspaceSaveController.signal.aborted) return;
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
    window.canvasTabs.updateActiveFileInfo({ ...info, dirty: info.dirty ?? false });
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



async function assertWorkspaceVersion(handle, expected, verifyContent) {
    const file = await handle.getFile();
    if (expected === 'empty' && file.size === 0) return;
    if (expected.startsWith(file.size + ':')) {
        if (!verifyContent && expected.startsWith(file.size + ':' + file.lastModified + ':')) return;
        const version = await window.workspaceFileVersion(file, verifyContent);
        if (version.split(':')[2] === expected.split(':')[2]) return { file, version };
    }
    throw new Error('文件已被其他画布或程序修改，请另存为新文件，再核对两个版本');
}

async function writeBlobToFileHandle(handle, blob, checkBeforeWrite, expected, controller) {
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
    // 两种保存入口对同一个空文件使用相同标记。不同版本仍由写入前后的原件核对区分。
    // 文件内容相同只改时间的两个窗口仍须争用同一把写入锁。
    const version = expected.startsWith('0:') ? 'empty' : expected.split(':')[2] || expected;
    const key = 'kaguya:save:' + handle.name + ':' + version;
    return withWorkspaceCommitLock(key, renew =>
        commitWorkspaceBlob(handle, blob, checkBeforeWrite, expected, controller, renew));
}

async function commitWorkspaceBlob(handle, blob, checkBeforeWrite, expected, controller, renew) {
    checkBeforeWrite?.();
    const writable = await handle.createWritable({ mode: 'exclusive' });
    try {
        await assertWorkspaceVersion(handle, expected);
        checkBeforeWrite?.();
        // 关流后原归档的 File 切片可能失效，先记住将要写入的完整内容。
        const planned = await window.workspaceFileVersion(blob, checkBeforeWrite);
        checkBeforeWrite();
        await writable.write(blob);
        // 已开始写入的是点击保存时的快照。之后的新编辑由 finishWrite 保留为未保存，
        // 此处仍须响应主动中止并拒绝覆盖外部改写。
        const verify = async () => {
            await assertWorkspaceVersion(handle, expected, () => {
                if (controller?.signal.aborted) throw new DOMException('保存已中止', 'AbortError');
            });
            // 复查分块读取期间的文件变化。最后一次读取也可能跨过挂起，读完再确认写入权。
            await assertWorkspaceVersion(handle, expected);
        };
        if (renew) await renew(verify);
        else await verify();
        startWorkspaceCommit(controller);
        await writable.close();
        return planned;
    } catch (err) {
        try { await writable.abort?.(); } catch {}
        throw err;
    }
}

// 同一文件可在不同标签中打开。桌面依赖原文件的偏移，网页的 File 切片也会随覆盖失效。
// 只保留仍被其他标签引用的压缩图片，不更新它们的文件版本，以免旧副本覆盖新内容。
async function protectOtherWorkspaceImages(path, ownResources, check, handle = null) {
    const key = value => String(value || '').trim().replaceAll('\\', '/').toLowerCase();
    const affected = [];
    window.canvasTabs?.forEachWorkspaceSnapshot(snapshot => {
        const images = snapshot.imageResources;
        if (!images || images === ownResources) return;
        for (const [ref, entry] of images) {
            if (!(entry?.archiveOffset > 0)) continue;
            const otherPath = entry.archiveSourcePath || snapshot.filePath;
            if (handle ? otherPath : key(otherPath) !== key(path)) continue;
            affected.push({ images, ref, entry, other: entry.archiveHandle || snapshot.fileHandle });
        }
    });
    // 同一旧版本的同一段只保留一份。读取失败时不改任何索引。
    const matches = new Map();
    const copies = new Map();
    for (const item of affected) {
        check();
        const { entry, images, ref, other } = item;
        if (handle) {
            if (other && !matches.has(other)) {
                const same = other === handle || await handle.isSameEntry?.(other);
                matches.set(other, same);
                check();
            }
            // 通过文件输入框打开的工程没有句柄，无法排除同名原件。
            if (!(matches.get(other) ?? (entry.archiveSourceName === handle.name))) continue;
        }
        const id = entry.archiveVersion && JSON.stringify([entry.archiveVersion, entry.archiveOffset, entry.size, entry.mime]);
        if (id && copies.has(id)) {
            item.blob = copies.get(id);
            continue;
        }
        const blob = await window.getWorkspaceImageBlob(ref, { images, filePath: path });
        if (!blob || blob.size !== entry.size) throw new Error('另一张画布仍需原图，读取失败，已停止覆盖。请另存为新文件');
        item.blob = handle ? new Blob([await blob.arrayBuffer()], { type: entry.mime || blob.type }) : blob;
        if (id) copies.set(id, item.blob);
    }
    check();
    for (const { entry, blob } of affected) {
        if (!blob) continue;
        entry.archiveHandle = null;
        entry.blob = blob;
        entry.archiveOffset = 0;
        entry.archiveSourcePath = '';
        entry.archiveVersion = '';
        entry.sliceSource = null;
        if (handle || !entry.url?.startsWith('blob:')) entry.url = '';
    }
}

// 替换或删除图片后，旧原图可能只在撤销记录中。覆盖前保留它的压缩数据。
async function retainHistoryImages(fileEntries, imageResources, checkBeforeWrite) {
    if (!imageResources?.size) return;
    const included = new Set(fileEntries.values());
    for (const ref of window.getCanvasHistoryImageRefs()) {
        const entry = imageResources.get(ref);
        if (!entry?.archiveOffset || included.has(entry)) continue;
        checkBeforeWrite();
        const blob = await window.getWorkspaceImageBlob(ref);
        if (!blob || blob.size !== entry.size) throw new Error('无法保留撤销所需的原图，请检查原文件后重试');
        const bytes = await blob.arrayBuffer();
        checkBeforeWrite();
        entry.blob = new Blob([bytes], { type: entry.mime || blob.type });
        entry.archiveHandle = null;
        entry.archiveSourcePath = '';
        entry.archiveOffset = 0;
        entry.sliceSource = null;
        entry.url = '';
    }
}

// 桌面写入后先核对完整回执。只计量 UTF-8 字节，不重新读图或复制整份元数据。
function verifyNativeWorkspaceReceipt(saved, request) {
    const invalid = () => { throw new Error('保存结果与画布不符，文件可能已写入，请核对原文件或另存为新文件'); };
    const pathKey = path => typeof path === 'string' ? path.replaceAll('/', '\\').toLowerCase() : '';
    const expectedPath = pathKey(request.path);
    if (saved?.ok !== true || !expectedPath || pathKey(saved.path) !== expectedPath ||
        typeof saved.fileVersion !== 'string' || !saved.fileVersion.trim() || saved.fileVersion === 'missing' ||
        !Number.isSafeInteger(saved.size) || !Array.isArray(saved.resourceIndices) ||
        saved.resourceIndices.length !== request.resources.length) invalid();

    const encoder = new TextEncoder();
    const buffer = new Uint8Array(32768);
    function byteLength(text) {
        let bytes = 0;
        while (text.length) {
            const { read, written } = encoder.encodeInto(text, buffer);
            bytes += written;
            text = text.slice(read);
        }
        return bytes;
    }
    // KGYV v1 固定头 10 字节，资源数 2 字节。每项另有两个单字节长度和 4 字节数据长度。
    let end = 12 + byteLength(request.metaJson);
    const seen = new Set();
    for (const [i, resource] of request.resources.entries()) {
        const item = saved.resourceIndices[i];
        const mime = resource.mime?.trim() ? resource.mime : 'image/png';
        const offset = end + 6 + byteLength(resource.id) + byteLength(mime);
        if (!item?.id || item.id !== resource.id || seen.has(item.id) ||
            pathKey(item.archivePath) !== expectedPath || item.offset !== offset ||
            !Number.isSafeInteger(item.length) || item.length <= 0 || item.length > 0xffffffff ||
            (resource.length > 0 && item.length !== resource.length)) invalid();
        seen.add(item.id);
        end = offset + item.length;
    }
    if (end !== saved.size) invalid();
}

// 覆盖文件后，原 File 上的切片可能立即失效。只重新索引文件，不整包复制图片。
async function verifySavedWorkspace(handle, archive, planned, readImages = false) {
    const file = await handle.getFile();
    if (file.size !== archive.size) throw new Error('写入后文件大小发生变化');
    const version = await window.workspaceFileVersion(file);
    if (version.split(':')[2] !== planned.split(':')[2]) throw new Error('写入后文件内容发生变化');
    const saved = readImages && archive.fileEntries?.size ? await parseKagyvArchive(file) : null;
    // 散列和解析依赖同一份 File 快照，完成后再看句柄是否还指向这份文件。
    await assertWorkspaceVersion(handle, version);
    return { file, saved, version };
}

async function refreshSavedFileSlices(handle, archive, imageResources, planned) {
    const { file, saved, version } = await verifySavedWorkspace(handle, archive, planned, true);
    if (!saved) return version;
    for (const [id] of archive.fileEntries) {
        const fresh = saved.images.get(id);
        if (!fresh?.blob || fresh.size !== archive.resources.get(id)?.size) {
            throw new Error('写入后原图索引不一致');
        }
    }
    for (const [id, entry] of archive.fileEntries) {
        const fresh = saved.images.get(id);
        entry.blob = fresh.blob;
        entry.archiveOffset = fresh.archiveOffset;
        entry.archiveSourceName = file.name;
        entry.archiveHandle = handle;
        entry.size = fresh.size;
        entry.url = '';
    }
    if (window.canvasImageResources === imageResources) window.hydrateWorkspaceNodeResourceUrls(state.nodes);
    return version;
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
    // 旧 Blob 入口没有工程版本与原图索引，仅可新建副本。正常覆盖必须走清单提交。
    const targetPath = options.path || '';
    const timeoutMs = Number(options.timeoutMs || 300000);
    const copy = { path: targetPath, filename, copyOnly: true, expectedVersion: 'missing' };
    if (blob.size <= WORKSPACE_SAVE_BASE64_FALLBACK_MAX_BYTES) {
        const dataBase64 = await blobToBase64(blob);
        if (options.signal?.aborted) throw new DOMException('保存已中止', 'AbortError');
        const saved = await window.nativeBridge.request('saveWorkspaceFile', { ...copy, dataBase64 }, { timeoutMs });
        return {
            path: saved.path || targetPath,
            name: saved.name || saved.filename || filename,
            size: Number(saved.size || saved.bytesWritten || blob.size)
        };
    }

    const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024;
    const chunkSize = Math.max(256 * 1024, Number(options.chunkSize || DEFAULT_CHUNK_SIZE));
    let beginResult;

    try {
        beginResult = await window.nativeBridge.request('beginWorkspaceFileWrite', copy, { timeoutMs });
    } catch (err) {
        if (!isUnknownNativeMessageError(err)) throw err;
        throw new Error('当前 exe 缺少低内存保存接口，请重新打包后再保存大画布');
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

// 只放弃索引读取的等待。宿主可能稍后才返回，迟到的结果不能再触发兼容读取或切换画布。
async function readNativeWorkspaceIndex(path, signal) {
    const read = window.nativeBridge.request('readWorkspaceArchiveIndex', { path }, { timeoutMs: 30000 });
    if (!signal) return read;
    let onAbort;
    const cancelled = new Promise((_, reject) => {
        onAbort = () => reject(createWorkspaceImportAbortError());
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
    });
    try {
        return await Promise.race([read, cancelled]);
    } finally {
        signal.removeEventListener('abort', onAbort);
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
        const indexRes = await readNativeWorkspaceIndex(normalizedPath, signal);
        throwIfWorkspaceImportAborted(signal);
        if (indexRes && typeof indexRes.metaJson === 'string' && Array.isArray(indexRes.images)) {
            return {
                __kagyvPreindexedArchive: true,
                name: name || indexRes.name || normalizedPath.split(/[/\\]/).pop() || 'canvas.kagyv',
                path: indexRes.path || normalizedPath,
                nativePath: indexRes.path || normalizedPath,
                size: Number(indexRes.size || options.size || options.lastFileSize || 0),
                fileVersion: indexRes.fileVersion || '',
                metaJson: indexRes.metaJson,
                images: indexRes.images
            };
        }
    } catch (indexErr) {
        throwIfWorkspaceImportAborted(signal);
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

// 前台输入还可能在编辑器中，后台只读该标签自己的历史和任务版本。
function workspaceRevision(tab) {
    const source = !tab || tab === window.canvasTabs?.getActiveTab() ? window : tab;
    return { revision: source.historyStates?.[source.historyIndex], taskRevision: tab?.taskRevision };
}

function matchesWorkspaceRevision(tab, expected) {
    if (!expected || ((!tab || tab === window.canvasTabs?.getActiveTab()) && window.hasPendingCanvasTextEdit())) return false;
    const current = workspaceRevision(tab);
    return current.revision === expected.revision && current.taskRevision === expected.taskRevision;
}

function canApplyCloseDecision(tab, version, activeView) {
    const tabs = window.canvasTabs;
    if ((!tab || tabs?.isOpen(tab)) && tabs?.getActiveTab()?.viewToken === activeView &&
        !isWorkspaceFileBusy() && matchesWorkspaceRevision(tab, version)) return true;
    showToast('画布状态已变化，已停止关闭，请核对最新内容');
    return false;
}

async function saveWorkspaceWithDialog(options = {}) {
    if (workspaceSaveDialogActive) return false;
    window.flushCanvasTextEdit();
    const owner = window.canvasTabs?.getActiveTab();
    const viewToken = owner?.viewToken;
    const version = workspaceRevision(owner);
    const draftNotice = workspaceDraftNotice(state.nodes);
    const imageResources = window.canvasImageResources;
    const saveNumber = ++workspaceSaveNumber;
    const started = performance.now();
    const failures = [];
    const diagnostics = { saveNumber, onImageFailure: failure => failures.push(failure) };
    let outcome = '已取消', reason;
    // 归档前后都要检查。切走再切回、撤销后重新编辑都可能复用原来的下标。
    function checkBeforeWrite() {
        if (saveController?.signal.aborted) throw new DOMException('保存已中止', 'AbortError');
        if (window.canvasTabs && (!viewToken || owner !== window.canvasTabs.getActiveTab() || owner.viewToken !== viewToken)) {
            throw new Error('画布已切换或未能恢复，请核对原画布后重新保存');
        }
        if (!matchesWorkspaceRevision(owner, version)) {
            throw new Error('准备保存时画布有新改动，请重新保存');
        }
    }
    async function confirmDownloadedCopy(download) {
        hideSaveProgress();
        const confirmed = await window.showCustomConfirm(
            '浏览器无法核实下载结果。请查看下载记录，确认已保留“' + download.name + '”后再关闭。' + draftNotice,
            '确认已保留画布文件', '已保留，关闭画布'
        );
        if (confirmed !== true) return false;
        checkBeforeWrite();
        pendingWorkspaceDownloads.delete(owner);
        outcome = '完成';
        markCanvasClean();
        return true;
    }
    function finishWrite(fileInfo, message) {
        pendingWorkspaceDownloads.delete(owner);
        if (owner) owner.fileVersion = fileInfo.fileVersion || '';
        const active = !owner || owner === window.canvasTabs.getActiveTab();
        const changed = !active || owner?.viewToken !== viewToken || !matchesWorkspaceRevision(owner, version);
        if (active) {
            updateCurrentWorkspaceFileInfo({ ...fileInfo, dirty: changed });
            if (!changed) markCanvasClean();
        } else {
            window.canvasTabs.updateActiveFileInfo({ ...fileInfo, dirty: true }, owner);
        }
        outcome = changed ? '写入时有新修改' : '完成';
        const result = (changed ? '已写入保存时的版本，请回到原画布确认最新改动并重新保存' : message) + draftNotice;
        CanvasBus.emit(CanvasEvents.WORKSPACE_COMMITTED, { saved: true, message: result, delay: 180 });
        // 关闭操作只有在当前版本也已保存时才能继续。
        return !changed;
    }
    async function chooseIncompleteCopy(skippedCount, suggestedName, native) {
        checkBeforeWrite();
        window.canvasDirty = true;
        window.canvasTabs?.syncActiveFromGlobals();
        hideSaveProgress();
        outcome = '未覆盖原文件';
        reason = '原图未全部入库';
        window.operationLog?.record('准备保存', '未完成', { save: saveNumber, total: skippedCount, reason });
        window.operationLog?.flush();
        const staging = failures.filter(item => item.stage).length;
        const details = failures.sort((a, b) => a.position - b.position).slice(0, 4).map(({ position, node, reason }) => {
            const title = String(node?.title || '图片').replace(/[\r\n]+/g, ' ').slice(0, 32);
            const slot = node?.slot ? '，第 ' + node.slot + ' 张' : '';
            return '第 ' + position + ' 项「' + title + '」' + slot + ' · ' + reason;
        });
        if (skippedCount > details.length && details.length) details.push('另有 ' + (skippedCount - details.length) + ' 项');
        const issue = [
            skippedCount > staging && (skippedCount - staging) + ' 项原图无法读取，请检查或重新导入原图。',
            staging && staging + ' 项原图已读到，但无法暂存。请检查临时目录权限和剩余空间后重试。'
        ].filter(Boolean).join('');
        const proceed = await window.showCustomConfirm(
            [issue, ...details, '原文件不会被覆盖。另存的副本将缺少这些原图，当前画布仍未保存。' + draftNotice].join('\n'),
            '无法完整保存画布', '另存不完整副本'
        );
        if (!proceed) return null;
        checkBeforeWrite();
        const name = suggestedName.replace(/\.kagyv$/i, '') + '-不完整副本.kagyv';
        if (native) {
            const choice = await window.nativeBridge.request('chooseSavePath', {
                filename: name, title: '另存不完整副本，请选择新文件名'
            }, { timeoutMs: 0 });
            if (!choice?.path) return null;
            if (choice.path.toLowerCase() === window.currentCanvasFilePath?.toLowerCase()) {
                throw new Error('不完整副本不能覆盖原文件，请使用新文件名');
            }
            return { name, path: choice.path };
        }
        if (!window.showSaveFilePicker) return { name };
        const handle = await requestWorkspaceSaveHandle(name);
        if (!handle) return null;
        const original = window.currentCanvasFileHandle;
        if (handle === original || (original && await handle.isSameEntry?.(original)) || (await handle.getFile()).size > 0) {
            throw new Error('不完整副本需要使用新文件名，未覆盖已有文件');
        }
        return { name, handle };
    }
    function finishIncompleteCopy(download = false) {
        outcome = download ? '已提交' : '已另存不完整副本';
        hideSaveProgress();
        showToast((download ? '已发起不完整副本下载，原画布仍未保存' : '已另存不完整副本，原画布仍未保存') + draftNotice);
        return false;
    }
    workspaceSaveDialogActive = true;
    const forceSaveAs = !!options.forceSaveAs;
    const method = forceSaveAs ? '另存副本' : window.currentCanvasFilePath || window.currentCanvasFileHandle ? '覆盖保存' : '新建文件';
    window.operationLog?.record('保存画布', '开始', { save: saveNumber, method });
    let saveController = null;
    let removeProgressListener = null;
    try {
        checkBeforeWrite();
        const download = pendingWorkspaceDownloads.get(owner);
        if (options.closing && matchesWorkspaceRevision(owner, download)) {
            return await confirmDownloadedCopy(download);
        }
        const generatingCount = getGeneratingNodesCount();
        if (generatingCount > 0) {
            const continueSave = await openSaveGeneratingConfirmModal(generatingCount);
            if (!continueSave) return false;
            checkBeforeWrite();
        }

        console.time('[SavePerformance] Total Save Session');
        setWorkspaceImportCancelVisible(false);
        const suggestedName = getSuggestedWorkspaceName();
        saveController = beginWorkspaceSaveSession();

        // 1. 优先使用 C# 原生流式直写引擎 (Native Streaming Pipeline)
        if (isNativeWorkspaceAvailable()) {
            let targetPath = forceSaveAs ? '' : String(window.currentCanvasFilePath || '').trim();
            let expectedVersion = owner?.fileVersion || '';
            let sourceMissing = false;

            // 若当前绑定的原文件已被删除或移动，自动引导用户另存为新文件
            if (!forceSaveAs && targetPath && typeof window.checkLocalFilesExist === 'function') {
                const existsMap = await window.checkLocalFilesExist([targetPath]);
                checkBeforeWrite();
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
                if (targetPath.toLowerCase() !== window.currentCanvasFilePath?.toLowerCase()) {
                    expectedVersion = pickRes.fileVersion || '';
                }
            }
            // 旧文件升级只允许新建同名 .kagyv，不使用旧文件的授权覆盖已有新工程。
            const upgrade = /\.kagy$/i.test(targetPath);
            if (upgrade) targetPath += 'v';

            showSaveProgress('正在保存画布...', '正在整理画布资源清单...', 12);
            await waitSaveProgressFrame();
            checkBeforeWrite();

            // 先整理资源位置，宿主写入阶段再读取归档切片。
            console.time('[SavePerformance] Build Save Manifest');
            const manifest = await window.buildWorkspaceSaveManifest({
                ...diagnostics, checkBeforeWrite,
                filename: suggestedName,
                signal: saveController.signal,
                onProgress: progress => {
                    const rawPct = progress.pct || 0;
                    const mappedPct = 12 + Math.floor(Math.min(50, rawPct) * 23 / 50);
                    let detail = progress.detail || '正在整理资源清单...';
                    showSaveProgress('正在保存画布...', detail, mappedPct);
                }
            });
            console.timeEnd('[SavePerformance] Build Save Manifest');
            checkBeforeWrite();

            const skipped = manifest.skippedImages?.length || 0;
            const copy = skipped ? await chooseIncompleteCopy(skipped, suggestedName, true) : null;
            if (skipped && !copy) return false;
            if (!copy && !upgrade) await protectOtherWorkspaceImages(targetPath, imageResources, checkBeforeWrite);
            if (!copy && targetPath.toLowerCase() === window.currentCanvasFilePath?.toLowerCase()) {
                await retainHistoryImages(manifest.fileEntries, imageResources, checkBeforeWrite);
            }
            checkBeforeWrite();
            if (typeof window.nativeBridge.on === 'function') {
                removeProgressListener = window.nativeBridge.on('saveProgress', prog => {
                    const total = prog.total || 1;
                    const idx = prog.index || 0;
                    const bytes = prog.bytesWritten || 0;
                    const pct = 38 + Math.floor((idx / Math.max(total, 1)) * 57);
                    const bytesText = bytes > 0 ? ` (已写入 ${formatKagyvBytes(bytes)})` : '';
                    const detail = idx === total ? '正在完成写入并核对文件' : `正在流式写入画布数据 ${idx}/${total}`;
                    showSaveProgress('正在保存画布...', detail + bytesText, pct);
                });
            }

            showSaveProgress('正在保存画布...', '正在启动原生流式直写引擎...', 38);

            console.time('[SavePerformance] saveWorkspaceNative');
            const metaJsonPayload = typeof manifest.metaJson === 'string'
                ? manifest.metaJson
                : JSON.stringify(manifest.metaJson, typeof createWorkspaceJsonReplacer === 'function' ? createWorkspaceJsonReplacer() : undefined);

            startWorkspaceCommit(saveController, 38);
            const request = {
                path: copy?.path || targetPath,
                filename: copy?.name || suggestedName,
                copyOnly: !!copy || upgrade,
                expectedVersion: copy || upgrade ? '' : expectedVersion,
                metaJson: metaJsonPayload,
                resources: manifest.resources
            };
            const saved = await window.nativeBridge.request('saveWorkspaceNative', request, { timeoutMs: 600000 });
            console.timeEnd('[SavePerformance] saveWorkspaceNative');

            if (removeProgressListener) {
                removeProgressListener();
                removeProgressListener = null;
            }

            if (saved?.ok === false) throw new Error('未能写入画布文件');
            outcome = '已写入待核对';
            verifyNativeWorkspaceReceipt(saved, request);
            if (copy) return finishIncompleteCopy();

            // 保存成功后，将所有已入库资源的索引信息升级为 .kagyv 归档切片引用，并释放 tempPath
            let needRehydrateUrls = false;
            if (imageResources) {
                saved.resourceIndices.forEach(item => {
                    const entry = manifest.fileEntries.get(item.id);
                    if (entry) {
                        entry.archiveSourcePath = item.archivePath;
                        entry.archiveVersion = saved.fileVersion;
                        entry.archiveOffset = item.offset;
                        entry.size = item.length;
                        entry.tempPath = ''; // 改从归档读取，未引用的缓存由存储清理统一处理
                        entry.sliceSource = null;
                        if (entry.url && typeof entry.url === 'string' && (entry.url.includes('/local-file/read') || entry.url.includes('/local-image'))) {
                            entry.url = '';
                            needRehydrateUrls = true;
                        }
                    }
                });
            }
            if (needRehydrateUrls && imageResources === window.canvasImageResources && typeof window.hydrateWorkspaceNodeResourceUrls === 'function' && window.state?.nodes) {
                window.hydrateWorkspaceNodeResourceUrls(window.state.nodes);
            }

            const fileInfo = {
                name: saved.name || saved.filename || suggestedName,
                path: saved.path,
                fileVersion: saved.fileVersion,
                handle: null,
                size: saved.size
            };

            return finishWrite(fileInfo, '画布已保存');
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

        let expectedVersion = '';
        if (saveHandle) {
            checkBeforeWrite();
            const original = window.currentCanvasFileHandle;
            const sameFile = original && (original === saveHandle || await saveHandle.isSameEntry?.(original));
            expectedVersion = sameFile && owner?.fileVersion
                ? owner.fileVersion : await window.workspaceFileVersion(await saveHandle.getFile(), checkBeforeWrite);
            const refreshed = await assertWorkspaceVersion(saveHandle, expectedVersion);
            if (refreshed && sameFile) {
                // 文件被同步工具重新落盘时，旧 File 的切片可能失效。仅在全文一致时换用同一位置的新切片。
                checkBeforeWrite();
                expectedVersion = refreshed.version;
                for (const entry of imageResources.values()) {
                    if (entry?.archiveHandle !== original || !(entry.archiveOffset > 0) || !(entry.size > 0)) continue;
                    entry.blob = refreshed.file.slice(entry.archiveOffset, entry.archiveOffset + entry.size, entry.mime);
                }
            }
        }
        showSaveProgress('正在保存画布...', '准备归档...', 4);
        await waitSaveProgressFrame();
        checkBeforeWrite();
        const archive = await buildCurrentWorkspaceArchive({
            ...diagnostics, checkBeforeWrite,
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

        checkBeforeWrite();
        if (archive.skippedImages.length) {
            const copy = await chooseIncompleteCopy(archive.skippedImages.length, suggestedName, false);
            if (!copy) return false;
            checkBeforeWrite();
            if (copy.handle) {
                const planned = await writeBlobToFileHandle(copy.handle, archive.blob, checkBeforeWrite, 'empty', saveController);
                await verifySavedWorkspace(copy.handle, archive, planned);
            } else browserDownloadBlob(archive.blob, copy.name);
            return finishIncompleteCopy(!copy.handle);
        }
        let fileInfo = null;
        if (saveHandle) {
            checkBeforeWrite();
            await retainHistoryImages(archive.fileEntries, imageResources, checkBeforeWrite);
            await protectOtherWorkspaceImages('', imageResources, checkBeforeWrite, saveHandle);
            const planned = await writeBlobToFileHandle(saveHandle, archive.blob, checkBeforeWrite, expectedVersion, saveController);
            let fileVersion;
            try {
                fileVersion = await refreshSavedFileSlices(saveHandle, archive, imageResources, planned);
            } catch (err) {
                if (owner) owner.dirty = true;
                if (!owner || owner === window.canvasTabs.getActiveTab()) {
                    window.canvasDirty = true;
                    window.canvasTabs?.syncActiveFromGlobals();
                }
                hideSaveProgress();
                outcome = '已写入待核对';
                showToast('文件已写入，但无法核对最新文件或原图，请保留画布并检查文件' + draftNotice);
                return false;
            }
            fileInfo = { name: saveHandle.name || archive.filename, path: '', handle: saveHandle, fileVersion, size: archive.blob.size };
        } else {
            const downloadName = ensureKagyvExtension(archive.filename);
            if (typeof browserDownloadBlob !== 'function') throw new Error('当前环境无法发起画布下载');
            browserDownloadBlob(archive.blob, downloadName);
            outcome = '已提交';
            hideSaveProgress();
            checkBeforeWrite();
            const pending = { name: downloadName, ...version };
            if (owner && !window.currentCanvasFileHandle && !window.currentCanvasFilePath) {
                pendingWorkspaceDownloads.set(owner, pending);
            }
            if (options.closing) return await confirmDownloadedCopy(pending);
            showToast('已发起画布下载，请核对文件。' + draftNotice);
            return false;
        }

        return finishWrite(fileInfo, '画布已保存');
    } catch (err) {
        if (removeProgressListener) {
            removeProgressListener();
            removeProgressListener = null;
        }
        hideSaveProgress();
        if ((err && err.name === 'AbortError') || String(err?.message || err || '').toLowerCase() === 'cancelled') return false;
        console.error('[SaveWorkspace] 保存失败:', err);
        const detail = err?.message || err || '未知错误';
        const unknown = String(detail).includes('request timeout: saveWorkspaceNative');
        if (outcome !== '已写入待核对') outcome = unknown ? '未完成' : '失败';
        reason = unknown || outcome === '已写入待核对' ? '结果未确认'
            : /画布已切换|画布有新改动/.test(detail) ? '画布已变化'
            : /原图长度已变化/.test(detail) ? '写入长度不符'
            : /已变化|已被修改|已被更改/.test(detail) ? '文件已变化' : '写入失败';
        if (unknown) {
            showToast('未收到保存结果，文件可能仍在写入。请核对原文件或另存为新文件。', 6000);
        } else {
            showToast('保存画布失败：' + detail, 5000);
        }
        return false;
    } finally {
        window.operationLog?.record('保存画布', outcome, { save: saveNumber, reason, durationMs: performance.now() - started });
        window.operationLog?.flush();
        if (saveController) console.timeEnd('[SavePerformance] Total Save Session');
        workspaceSaveDialogActive = false;
        endWorkspaceSaveSession(saveController);
    }
}

async function saveWorkspaceAs() {
    return await saveWorkspaceWithDialog({ forceSaveAs: true });
}

async function saveWorkspaceForNativeClose() {
    return await saveWorkspaceWithDialog({ closing: true });
}



async function loadWorkspaceSource(source, options = {}) {
    if (!options.openInCurrentTab && window.canvasTabs && typeof window.canvasTabs.openWorkspaceSourceInNewTab === 'function') {
        return await window.canvasTabs.openWorkspaceSourceInNewTab(source, options);
    }
    const owner = CanvasDocument.active;
    const view = owner?.viewToken;
    window.flushCanvasTextEdit();
    const expected = workspaceRevision(owner);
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
        throwIfWorkspaceImportAborted(controller.signal);
        if (owner !== CanvasDocument.active || owner?.viewToken !== view || !matchesWorkspaceRevision(owner, expected)) {
            throw new DOMException('画布已切换或修改', 'AbortError');
        }
        showSaveProgress('正在导入画布...', '刷新画布...', 88);
        applyWorkspaceSnapshot(snapshot, { releaseCurrent: true, recordInitialHistory: true });
        updateCurrentWorkspaceFileInfo({
            name: snapshot.fileName,
            path: snapshot.filePath,
            handle: snapshot.fileHandle,
            size: snapshot.lastFileSize,
            dirty: false
        });
        CanvasBus.emit(CanvasEvents.WORKSPACE_COMMITTED, { message: '画布已导入', delay: 150 });
        window.operationLog?.record('打开画布', '完成');
        return snapshot;
    } catch (err) {
        window.operationLog?.record('打开画布', err?.name === 'AbortError' ? '已中止' : '失败');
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

async function openExternalWorkspaceFile(fileInfo = {}, options = {}) {
    const path = String(fileInfo.path || '').trim();
    if (!path || !isNativeWorkspaceAvailable()) return false;
    if (options.once) {
        return !!(await window.canvasTabs.openStartupWorkspace({ filePath: path, title: fileInfo.name, size: fileInfo.size }, true));
    }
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
let workspaceCloseInProgress = false;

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
        detailEl.textContent = `当前画布包含 ${nodeCount} 个节点、${edgeCount} 条连线。关闭前保存可保留这些修改。` + workspaceDraftNotice(state.nodes);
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

function postNativeCloseConfirmResult(action, attempt) {
    if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') {
        window.chrome.webview.postMessage({ type: 'nativeCloseConfirmResult', attempt, action: action || 'cancel' });
    }
}

function resolveNativeCloseConfirm(action) {
    if (!nativeCloseConfirmResolver) return;
    closeNativeCloseConfirmModal();
    const resolve = nativeCloseConfirmResolver;
    nativeCloseConfirmResolver = null;
    resolve(action || 'cancel');
}

function confirmNativeCloseWithUnsavedChanges() {
    if (!window.canvasDirty) return Promise.resolve('discard');
    if (nativeCloseConfirmResolver) return Promise.resolve('cancel');
    openNativeCloseConfirmModal();
    return new Promise(resolve => { nativeCloseConfirmResolver = resolve; });
}

function isWorkspaceFileBusy() {
    return workspaceSaveDialogActive || !!activeWorkspaceImportController || !!activeWorkspaceSaveController;
}

function hasUnsavedWorkspaces() {
    return !!window.canvasDirty || !!window.canvasTabs?.getUnsavedTabs().length;
}

// 关标签、快捷键和桌面退出共用一个关闭流程，保存期间也不能覆盖正在等待的确认。
function runWorkspaceClose(action) {
    if (workspaceCloseInProgress || nativeCloseConfirmResolver || isWorkspaceFileBusy()) return null;
    workspaceCloseInProgress = true;
    return action().finally(() => { workspaceCloseInProgress = false; });
}

// 放弃只对本次退出时确认过的编辑和任务版本有效。后台又有新内容时重新核对该页。
async function confirmAllWorkspacesBeforeClose() {
    const tabs = window.canvasTabs;
    const discarded = new Map();
    let saved = false;
    while (hasUnsavedWorkspaces()) {
        window.flushCanvasTextEdit();
        tabs?.syncActiveFromGlobals();
        const next = tabs?.getUnsavedTabs().find(tab => !matchesWorkspaceRevision(tab, discarded.get(tab)));
        if (tabs && !next) break;
        if (next) tabs.switchToTab(next.id);
        const version = workspaceRevision(next);
        const activeView = next?.viewToken;
        const action = await confirmNativeCloseWithUnsavedChanges();
        if (action === 'cancel' || !canApplyCloseDecision(next, version, activeView)) return 'cancel';
        if (action === 'save') {
            if (!await saveWorkspaceForNativeClose()) return 'cancel';
            if (!canApplyCloseDecision(next, version, activeView) || window.canvasDirty) return 'cancel';
            saved = true;
        } else if (action === 'discard') {
            if (!next) return 'discard';
            discarded.set(next, version);
        } else return 'cancel';
    }
    await window.operationLog?.flushBeforeExit();
    // 退出等待中仍可能有文本编辑或任务回填。旧确认只适用于当时放弃的版本。
    window.flushCanvasTextEdit();
    if (tabs?.getUnsavedTabs().some(tab => !matchesWorkspaceRevision(tab, discarded.get(tab)))) {
        showToast('等待退出时画布有新改动，已停止关闭');
        return 'cancel';
    }
    return saved ? 'save' : 'discard';
}

function canCloseCanvas(updating) {
    if (isWorkspaceFileBusy() || window.isCanvasClipboardPending?.() || window.photoshopImportCancelHandler) {
        showToast('正在读写文件，请稍后退出');
        return false;
    }
    if (updating && (generationRuntime.hasActiveTasks() || driveBackupsPending > 0)) {
        showToast('还有生成或备份任务，请稍后更新，或取消安排后退出');
        return false;
    }
    if ((window._settingsSaveTimeout || window._settingsSaveFailed) && !flushPendingSettings()) {
        showToast('设置未保存，请先检查设置');
        return false;
    }
    return true;
}

function beginNativeCloseConfirm(attempt, updating = false) {
    const pending = runWorkspaceClose(async () => {
        window.flushCanvasTextEdit();
        if (!canCloseCanvas(updating)) return 'cancel';
        const result = await confirmAllWorkspacesBeforeClose();
        return result !== 'cancel' && canCloseCanvas(updating) ? result : 'cancel';
    });
    if (!pending) return false;
    pending.catch(err => {
        showToast('无法完成关闭检查：' + (err.message || err));
        return 'cancel';
    }).then(result => postNativeCloseConfirmResult(result, attempt));
    return true;
}

window.addEventListener('beforeunload', event => {
    if (!hasUnsavedWorkspaces()) return;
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
