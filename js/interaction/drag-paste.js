const IMAGE_IMPORT_BATCH_SIZE = 8;
const IMAGE_IMPORT_LARGE_FILE_BYTES = 48 * 1024 * 1024;
const IMAGE_IMPORT_MANY_FILE_COUNT = 24;
const IMAGE_IMPORT_SPACING_X = 40;
const IMAGE_IMPORT_SPACING_Y = 40;
const IMAGE_IMPORT_MIN_VERTICAL_ROWS = 4;
let activeImageImportSession = null;
let hideImageImportTimer = null;

window.getImageImportResources = function getImageImportResources(signal) {
    const session = activeImageImportSession;
    return session && session.controller.signal === signal ? session.resources : window.canvasImageResources;
};

window.hasWorkspaceImageImport = tab => activeImageImportSession?.tab === tab;

window.stopWorkspaceImageImport = function stopWorkspaceImageImport(tab) {
    const session = activeImageImportSession;
    if (session && session.tab === tab) {
        session.cancelled = true;
        session.controller.abort();
    }
};

function waitImageImportFrame() {
    return new Promise(resolve => setTimeout(resolve, 80));
}

function showImageImportProgress(done, total, batchIndex, batchCount, options = {}) {
    const banner = document.getElementById('import-progress-banner');
    if (!banner) return;
    banner.classList.add('show');
    const titleEl = document.getElementById('import-progress-title');
    const detailEl = document.getElementById('import-progress-detail');
    const fillEl = document.getElementById('import-progress-fill');
    const lowMemoryText = options.lowMemory ? ' · 低内存模式' : '';
    const actionText = options.action === 'replace' ? '替换' : '导入';
    if (titleEl) titleEl.textContent = `正在${actionText}图片`;
    if (detailEl) detailEl.textContent = `批次 ${batchIndex}/${batchCount}，已${actionText} ${done}/${total} 张${lowMemoryText}`;
    if (fillEl) fillEl.style.width = `${Math.round((done / Math.max(total, 1)) * 100)}%`;
}

function shouldUseLowMemoryImageImport(jobs) {
    const list = (jobs || []).filter(Boolean);
    const fileLike = list.map(job => job.file || job.blob).filter(Boolean);
    const totalBytes = fileLike.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
    return list.length >= IMAGE_IMPORT_MANY_FILE_COUNT || fileLike.some(file => Number(file.size) > IMAGE_IMPORT_LARGE_FILE_BYTES) || totalBytes > IMAGE_IMPORT_LARGE_FILE_BYTES * 2;
}

function getSelectedImageNodesForImportReplace(count) {
    const selectedIds = Array.from(window.state?.selectedNodes || []);
    if (selectedIds.length === 0) return [];
    if (!count || selectedIds.length !== count) return [];
    const nodesById = new Map((window.state?.nodes || []).map(node => [node.id, node]));
    const nodes = selectedIds.map(id => nodesById.get(id));
    return nodes.every(node => node && node.type === 'image') ? nodes : [];
}

function buildImageNodeSourceOptions(source, job, fallbackTitle) {
    const src = source.src || source.url;
    const displaySrc = source.displaySrc || job.displaySrc || '';
    return {
        title: source.title || job.title || fallbackTitle || '图片',
        src,
        displaySrc: displaySrc && displaySrc !== src ? displaySrc : '',
        origW: source.origW,
        origH: source.origH,
        width: source.width,
        height: source.height,
        imageRef: source.imageRef || '',
        workspaceId: source.workspaceId || '',
        sourceKind: source.sourceKind || job.sourceKind || '',
        sourceQuality: source.sourceQuality || '',
        sourceMime: source.sourceMime || source.mimeType || job.sourceMime || job.mimeType || '',
        sourceBytes: Number(source.sourceBytes || source.bytes || source.blob?.size || job.sourceBytes || job.bytes || 0) || 0,
        cost: source.cost != null ? source.cost : (job.cost != null ? job.cost : null),
        filename: source.filename || job.filename || source.title || job.title || '',
        originalFilename: source.originalFilename || job.originalFilename || source.filename || job.filename || ''
    };
}

function askImageReplaceConfirmation(count) {
    if (!count || window.appSettings?.confirmImageReplaceOnImport === false) {
        return Promise.resolve({ replace: true, skipFuture: false });
    }
    const modal = document.getElementById('image-replace-confirm-modal');
    if (!modal) {
        return showCustomConfirm(`将用 ${count} 张新图片替换当前选中的图片节点，是否继续？`)
            .then(replace => ({ replace, skipFuture: false }));
    }
    const countEl = document.getElementById('image-replace-confirm-count');
    const skipEl = document.getElementById('image-replace-confirm-skip');
    if (countEl) countEl.textContent = String(count);
    if (skipEl) skipEl.checked = false;

    return new Promise(resolve => {
        let settled = false;
        const finish = (replace) => {
            if (settled) return;
            settled = true;
            modal.classList.remove('show');
            setTimeout(() => modal.style.display = 'none', 200);
            modal.querySelectorAll('[data-image-replace-action]').forEach(btn => btn.removeEventListener('click', onAction));
            modal.removeEventListener('mousedown', onBackdrop);
            document.removeEventListener('keydown', onKeydown);
            resolve({ replace, skipFuture: !!(skipEl && skipEl.checked) });
        };
        const onAction = (event) => {
            event.preventDefault();
            event.stopPropagation();
            finish(event.currentTarget.dataset.imageReplaceAction === 'replace');
        };
        const onBackdrop = (event) => {
            if (event.target === modal) finish(false);
        };
        const onKeydown = (event) => {
            const active = document.activeElement;
            const isEditing = active && (
                active.tagName === 'INPUT' || 
                (active.tagName === 'TEXTAREA' && !active.readOnly) ||
                active.isContentEditable
            );
            if (isEditing) return;

            if (event.key === 'Escape') {
                event.preventDefault();
                finish(false);
            }
            if (event.key.toLowerCase() === 'y') {
                event.preventDefault();
                finish(true);
            }
            if (event.key.toLowerCase() === 'n') {
                event.preventDefault();
                finish(false);
            }
        };

        modal.querySelectorAll('[data-image-replace-action]').forEach(btn => btn.addEventListener('click', onAction));
        modal.addEventListener('mousedown', onBackdrop);
        document.addEventListener('keydown', onKeydown);
        modal.style.display = 'flex';
        requestAnimationFrame(() => modal.classList.add('show'));
        const primaryBtn = modal.querySelector('[data-image-replace-action="replace"]');
        if (primaryBtn) setTimeout(() => primaryBtn.focus(), 0);
    });
}

function hideImageImportProgress() {
    const banner = document.getElementById('import-progress-banner');
    if (banner) banner.classList.remove('show');
}

function cancelImageImport() {
    if (typeof window.photoshopImportCancelHandler === 'function') {
        window.photoshopImportCancelHandler();
        return;
    }
    if (!activeImageImportSession) return;
    window.stopWorkspaceImageImport(activeImageImportSession.tab);
    showToast('正在中止图片导入...');
}

function assertImageImportActive(session) {
    if (session.cancelled || activeImageImportSession !== session || !canvasTabs.isOpen(session.tab)) {
        throw new DOMException('导入已中止', 'AbortError');
    }
}

function getImageImportLayoutPosition(index, total, baseX, baseY, keepPosition, zoom) {
    if (keepPosition) return { x: baseX, y: baseY };

    const visibleWorldHeight = Math.max(0, window.innerHeight || 0) / Math.max(zoom || 1, 0.01);
    const verticalRows = Math.max(
        IMAGE_IMPORT_MIN_VERTICAL_ROWS,
        Math.floor(visibleWorldHeight / IMAGE_IMPORT_SPACING_Y)
    );
    const rowsPerColumn = Math.min(Math.max(1, total), verticalRows);
    const col = Math.floor(index / rowsPerColumn);
    const row = index % rowsPerColumn;

    return {
        x: baseX + col * IMAGE_IMPORT_SPACING_X,
        y: baseY + row * IMAGE_IMPORT_SPACING_Y
    };
}

async function importImageJobsInBatches(jobs, options = {}) {
    const imageJobs = (jobs || []).filter(Boolean);
    if (imageJobs.length === 0) return [];
    if (activeImageImportSession) {
        showToast('已有图片导入任务正在进行');
        return [];
    }
    const lightboxEl = document.getElementById('lightbox');
    if (lightboxEl && lightboxEl.classList.contains('show') && typeof window.closeLightbox === 'function') {
        window.closeLightbox();
    }
    const tab = canvasTabs.getActiveTab();
    const resources = tab.imageResources;
    const zoom = state.zoom;
    const total = imageJobs.length;
    const replaceTargets = (options.replaceSelected !== false && options.isPaste === true) ? getSelectedImageNodesForImportReplace(total) : [];
    let isReplaceMode = replaceTargets.length === total;
    if (isReplaceMode) {
        const decision = await askImageReplaceConfirmation(total);
        if (activeImageImportSession || !canvasTabs.isOpen(tab)) return [];
        if (decision.skipFuture && decision.replace && window.appSettings) {
            commitAppPreference('confirmImageReplaceOnImport', false);
        }
        isReplaceMode = !!decision.replace;
    }
    const lowMemory = options.lowMemory || shouldUseLowMemoryImageImport(imageJobs);
    const batchSize = lowMemory ? Math.min(options.batchSize || IMAGE_IMPORT_BATCH_SIZE, 4) : (options.batchSize || IMAGE_IMPORT_BATCH_SIZE);
    const batchCount = Math.ceil(total / batchSize);
    const session = { tab, resources, cancelled: false, controller: new AbortController() };
    activeImageImportSession = session;
    clearTimeout(hideImageImportTimer);
    const changed = [];
    const historyGroup = {};
    let failed = 0;
    const foreground = () => tab === canvasTabs.getActiveTab();
    const assertTarget = target => {
        assertImageImportActive(session);
        if (target && !tab.owns(target)) throw new DOMException('替换目标已改变', 'AbortError');
    };
    const commit = node => {
        changed.push(node);
        canvasTabs.recordChange(tab, { historyGroup, changedNodeIds: [node.id], label: isReplaceMode ? '替换图片' : '导入图片' });
        if (foreground()) markNodeDirty(node.id);
    };
    const insert = data => {
        assertTarget();
        const node = buildCanvasNode(data);
        insertCanvasGraph([node], [], { graph: tab });
        commit(node);
        return node.id;
    };
    const finish = () => {
        const present = new Set(tab.nodes);
        const ids = changed.filter(node => present.has(node)).map(node => node.id);
        if (!ids.length || !canvasTabs.isOpen(tab)) return ids;
        if (foreground()) {
            restoreNodeSelection(ids);
                        notifyNodeSelectionChange();
            renderNodes();
            renderEdges();
            updateAlignPanelVisibility();
        } else {
            tab.selectedNodes = ids.slice();
        }
        return ids;
    };

    try {
        if (lowMemory) showToast('图片较大或数量较多，已启用低内存导入模式');
        showImageImportProgress(0, total, 1, batchCount, { lowMemory, action: isReplaceMode ? 'replace' : 'import' });
        for (let start = 0; start < total; start += batchSize) {
            assertImageImportActive(session);
            const batchIndex = Math.floor(start / batchSize) + 1;
            const batch = imageJobs.slice(start, start + batchSize);
            const batchNodeIds = [];

            // 并行预备同一批次内所有任务的数据 payload，充分利用浏览器异步 I/O 与图像解码并发
            const preparedPayloads = await Promise.all(batch.map(async (job) => {
                if (job.prepared || job.src) return { ok: true, payload: job.prepared || job.src };
                try {
                    const payload = await job.getSrc(session.controller.signal);
                    return { ok: true, payload };
                } catch (err) {
                    return { ok: false, err };
                }
            }));

            for (let i = 0; i < batch.length; i++) {
                assertImageImportActive(session);
                const job = batch[i];
                const prep = preparedPayloads[i];
                const index = start + i;
                const baseX = job.x ?? options.x ?? 0;
                const baseY = job.y ?? options.y ?? 0;
                const { x, y } = getImageImportLayoutPosition(index, total, baseX, baseY, job.keepPosition, zoom);
                try {
                    if (!prep.ok) throw prep.err;
                    const payload = prep.payload;
                    assertImageImportActive(session);
                    let source = (payload && typeof payload === 'object')
                        ? { ...payload }
                        : {
                            src: payload,
                            displaySrc: job.displaySrc || '',
                            origW: job.origW || 0,
                            origH: job.origH || 0,
                            width: job.width,
                            height: job.height,
                            imageRef: job.imageRef || '',
                            workspaceId: job.workspaceId || '',
                            sourceKind: job.sourceKind || '',
                            cost: job.cost,
                            sourceQuality: job.sourceQuality || '',
                            sourceMime: job.sourceMime || job.mimeType || '',
                            sourceBytes: Number(job.sourceBytes || job.bytes || 0) || 0,
                            title: job.title || '',
                            filename: job.filename || '',
                            originalFilename: job.originalFilename || job.filename || ''
                        };

                    if (!source.imageRef && source.src && typeof window.registerWorkspaceImageBlobFromUrl === 'function') {
                        try {
                            const ref = await window.registerWorkspaceImageBlobFromUrl(source.src, {
                                filename: source.filename || job.filename || source.title || job.title || '图片',
                                resources, signal: session.controller.signal, prefix: 'img_import'
                            });
                            if (ref) {
                                source.imageRef = ref;
                            }
                        } catch (e) {
                            console.warn('自动注册导入图片工作区资源失败', e);
                        }
                    }

                    assertTarget();
                    const sourceOptions = buildImageNodeSourceOptions(source, job, `图片 ${index + 1}`);
                    if (isReplaceMode) {
                        const targetNode = replaceTargets[index];
                        assertTarget(targetNode);
                        await setupImageNodeFromSource(targetNode, sourceOptions.src, sourceOptions.displaySrc, {
                            ...sourceOptions,
                            assertActive: () => assertTarget(targetNode),
                            fromAutoChain: true,
                            deferRender: true
                        });
                        commit(targetNode);
                        batchNodeIds.push(targetNode.id);
                    } else {
                        const size = (typeof computeImageNodeFastSize === 'function' && source.origW && source.origH)
                            ? computeImageNodeFastSize(source.origW, source.origH)
                            : null;
                        const nodeId = insert(await prepareImageNodeOptions({
                            x,
                            y,
                            ...sourceOptions,
                            width: sourceOptions.width || size?.width,
                            height: sourceOptions.height || size?.height,
                            fromAutoChain: true,
                            deferRender: true
                        }));
                        batchNodeIds.push(nodeId);
                    }
                } catch (err) {
                    if (err.name === 'AbortError') throw err;
                    assertTarget();
                    if (!isReplaceMode && job.fallback) {
                        try {
                            const nodeId = job.fallback({ x, y, index, deferRender: true, insert });
                            if (nodeId) batchNodeIds.push(nodeId);
                            else failed++;
                        } catch (fallbackErr) {
                            if (fallbackErr.name === 'AbortError') throw fallbackErr;
                            failed++;
                            console.warn('图片导入失败:', fallbackErr);
                        }
                    } else {
                        failed++;
                        console.warn(isReplaceMode ? '图片替换失败:' : '图片导入失败:', err);
                    }
                }
                showImageImportProgress(changed.length + failed, total, batchIndex, batchCount, { lowMemory, action: isReplaceMode ? 'replace' : 'import' });
                if (lowMemory) await waitImageImportFrame();
            }
            if (batchNodeIds.length > 0 && foreground()) {
                markNodesDirtyByIds(batchNodeIds);
                renderNodes();
                renderEdges();
            }
            await waitImageImportFrame();
        }

        assertTarget();
        const changedNodeIds = finish();
        window.operationLog?.record('批量导入', failed ? (changedNodeIds.length ? '部分完成' : '失败') : '完成',
            { total, count: changedNodeIds.length });
        const actionText = isReplaceMode ? '替换' : '导入';
        const message = failed > 0
            ? `${actionText}完成：${changedNodeIds.length} 张成功，${failed} 张失败`
            : `${actionText}完成：${changedNodeIds.length} 张图片`;
        showToast(message);
        return changedNodeIds;
    } catch (err) {
        if (err.name === 'AbortError') {
            const changedNodeIds = finish();
            window.operationLog?.record('批量导入', '已中止', { total, count: changedNodeIds.length });
            showToast(`已中止${isReplaceMode ? '替换' : '导入'}，保留 ${changedNodeIds.length} 张已${isReplaceMode ? '替换' : '导入'}图片`);
            return changedNodeIds;
        }
        throw err;
    } finally {
        activeImageImportSession = null;
        hideImageImportTimer = setTimeout(() => {
            if (!activeImageImportSession && !window.photoshopImportCancelHandler) hideImageImportProgress();
        }, 700);
    }
}

let nativePasteFallbackTimer = null;
let pendingKeyPaste = null;

function isPasteEditableElement(el) {
    if (!el || typeof el !== 'object') return false;
    return !!(
        (typeof el.closest === 'function' && el.closest('.node-content-text, .node-ai-prompt, .rich-ref-editor')) ||
        el.isContentEditable ||
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT'
    );
}

function getPasteWorldCoords() {
    const mouseX = (typeof window.currentMouseX === 'number' && Number.isFinite(window.currentMouseX)) ? window.currentMouseX : window.innerWidth / 2;
    const mouseY = (typeof window.currentMouseY === 'number' && Number.isFinite(window.currentMouseY)) ? window.currentMouseY : window.innerHeight / 2;
    const worldCoords = typeof screenToWorld === 'function' ? screenToWorld(mouseX, mouseY) : { x: 0, y: 0 };
    return { mouseX, mouseY, worldCoords };
}

function cancelNativeClipboardPasteFallback() {
    if (nativePasteFallbackTimer !== null) {
        clearTimeout(nativePasteFallbackTimer);
        nativePasteFallbackTimer = null;
    }
}

async function tryImportNativeClipboardImages({ worldCoords, pasteTab, attempt, allowFailureToast = true, sawEmptyWebImage = false, replaceSelected = true } = {}) {
    if (!(window.nativeBridge && typeof window.nativeBridge.isAvailable === 'function' && window.nativeBridge.isAvailable() && typeof window.readNativeImageAsFile === 'function')) {
        return { handled: false, imported: false };
    }
    const targetTab = pasteTab || window.canvasTabs.getActiveTab();
    const canPaste = () => {
        if (attempt?.claimed) return false;
        if (targetTab === window.canvasTabs.getActiveTab()) return true;
        if (attempt) attempt.claimed = true;
        showToast('画布已切换，请回到原画布重新粘贴');
        return false;
    };
    if (!canPaste()) return { handled: true, imported: false };
    try {
        const clipFileRes = await window.nativeBridge.request('getClipboardImageFiles', {}, { timeoutMs: 6000 });
        if (!canPaste()) return { handled: true, imported: false };
        const clipFiles = (clipFileRes && Array.isArray(clipFileRes.files)) ? clipFileRes.files.filter(f => f && f.path) : [];
        if (clipFiles.length > 0) {
            if (attempt) attempt.claimed = true;
            if (state.clipboard) {
                state.clipboard.nodes = [];
            }
            const fileJobs = clipFiles.map(entry => {
                const titleHint = entry.name || '粘贴图片';
                return {
                    x: worldCoords.x,
                    y: worldCoords.y,
                    title: titleHint,
                    file: { size: Number(entry.size || 0) || 0 },
                    getSrc: (signal) => window.readNativeImageAsFile(entry.path, entry.name).then(file => {
                        if (signal && signal.aborted) {
                            throw new DOMException('导入已中止', 'AbortError');
                        }
                        return prepareImageFileForCanvas(file, signal, {
                            title: file.name || titleHint,
                            sourceKind: 'paste'
                        });
                    })
                };
            });
            await importImageJobsInBatches(fileJobs, { x: worldCoords.x, y: worldCoords.y, isPaste: true, replaceSelected });
            return { handled: true, imported: true };
        }
        if (clipFileRes?.hasImageHint || sawEmptyWebImage) {
            const reason = clipFileRes?.errorReason || 'empty-image';
            window.operationLog?.record('粘贴图片', '失败', { reason, formats: clipFileRes?.formats || '' });
            if (allowFailureToast) {
                showToast(reason === 'locked'
                    ? '剪贴板正被其他程序占用，请稍候再按 Ctrl+V 重试'
                    : '未能从剪贴板读取到完整图片，请在原软件重新复制后再粘贴');
            }
            return { handled: true, imported: false };
        }
        return { handled: false, imported: false };
    } catch (clipErr) {
        if (!canPaste()) return { handled: true, imported: false };
        if (sawEmptyWebImage) {
            window.operationLog?.record('粘贴图片', '失败', { reason: 'native-error' });
            if (allowFailureToast) {
                showToast('未能从剪贴板读取到完整图片，请在原软件重新复制后再粘贴');
            }
            return { handled: true, imported: false };
        }
        return { handled: false, imported: false };
    }
}

window.scheduleNativeClipboardPasteFallback = function scheduleNativeClipboardPasteFallback() {
    if (!(window.nativeBridge && typeof window.nativeBridge.isAvailable === 'function' && window.nativeBridge.isAvailable())) return;
    cancelNativeClipboardPasteFallback();
    const attempt = { tab: window.canvasTabs.getActiveTab(), ...getPasteWorldCoords(), claimed: false, pending: null };
    pendingKeyPaste = attempt;
    nativePasteFallbackTimer = setTimeout(async () => {
        nativePasteFallbackTimer = null;
        try {
            if (!document.hasFocus()) return;
            if (window.__sketchPadOpen || window.SketchPad?.isOpen?.()) return;
            if (isPasteEditableElement(document.activeElement) || activeImageImportSession) return;
            if (typeof canvasCopySession !== 'undefined' && canvasCopySession.prefersNodes()) return;
            attempt.pending = tryImportNativeClipboardImages({
                worldCoords: attempt.worldCoords, pasteTab: attempt.tab, attempt
            });
            await attempt.pending;
        } finally {
            // Pair only a late event for this keypress. The next Ctrl+V gets its own attempt.
            if (pendingKeyPaste === attempt) setTimeout(() => {
                if (pendingKeyPaste === attempt) pendingKeyPaste = null;
            }, 500);
        }
    }, 90);
};

function extractClipboardImageBlobs(clipboardData) {
    // 必须在任何异步操作（await）前立即同步提取剪贴板图片 Blob：
    // Chromium / WebView2 会在事件循环交出控制权后销毁 DataTransferItem，导致后续 getAsFile() 返回 null
    // 注意：clipboardData.items.getAsFile() 与 clipboardData.files[i] 会返回不同的 File 包装实例（引用不相等），不能同时收集后再用 Set 去重
    const syncImageBlobs = [];
    let sawEmptyWebImage = false;
    if (!clipboardData) return { syncImageBlobs, sawEmptyWebImage };
    const imageExtPattern = /\.(png|jpe?g|webp|gif|bmp|avif|jfif|svg)$/i;
    const rawItems = clipboardData.items || [];
    for (let i = 0; i < rawItems.length; i++) {
        const item = rawItems[i];
        if (!item) continue;
        if (item.kind === 'file' || (item.type && item.type.indexOf('image') !== -1)) {
            try {
                const blob = item.getAsFile();
                if (blob && ((blob.type && blob.type.startsWith('image/')) || imageExtPattern.test(blob.name || ''))) {
                    if (blob.size > 0) syncImageBlobs.push(blob);
                    else sawEmptyWebImage = true;
                } else if (item.type && item.type.indexOf('image') !== -1) {
                    sawEmptyWebImage = true;
                }
            } catch (blobErr) {
                sawEmptyWebImage = true;
                console.warn('提取剪贴板图片Blob失败:', blobErr);
            }
        }
    }
    if (syncImageBlobs.length === 0) {
        const rawFiles = clipboardData.files || [];
        for (let i = 0; i < rawFiles.length; i++) {
            const file = rawFiles[i];
            if (!file) continue;
            if ((file.type && file.type.startsWith('image/')) || imageExtPattern.test(file.name || '')) {
                if (file.size > 0) syncImageBlobs.push(file);
                else sawEmptyWebImage = true;
            }
        }
    }
    return { syncImageBlobs, sawEmptyWebImage };
}

function prepareClipboardImagePaste(event, { replaceSelected = false } = {}) {
    const clipboardData = event?.clipboardData || window.clipboardData;
    const { syncImageBlobs, sawEmptyWebImage } = extractClipboardImageBlobs(clipboardData);
    const pasteTab = window.canvasTabs?.getActiveTab?.();
    const { worldCoords } = getPasteWorldCoords();

    return {
        hasSyncImages: syncImageBlobs.length > 0,
        sawEmptyWebImage,
        async importImages() {
            if (pasteTab && pasteTab !== window.canvasTabs?.getActiveTab?.()) {
                showToast('画布已切换，请回到原画布重新粘贴');
                return { handled: true, imported: false };
            }
            if (syncImageBlobs.length > 0) {
                if (state.clipboard) {
                    state.clipboard.nodes = [];
                }
                const imageJobs = syncImageBlobs.map(blob => ({
                    x: worldCoords.x,
                    y: worldCoords.y,
                    title: blob.name || '粘贴图片',
                    file: blob,
                    getSrc: (signal) => prepareImageFileForCanvas(blob, signal, { title: blob.name || '粘贴图片', sourceKind: 'paste' })
                }));
                await importImageJobsInBatches(imageJobs, { x: worldCoords.x, y: worldCoords.y, isPaste: true, replaceSelected });
                return { handled: true, imported: true };
            }
            return tryImportNativeClipboardImages({
                worldCoords,
                pasteTab,
                allowFailureToast: true,
                sawEmptyWebImage,
                replaceSelected
            });
        }
    };
}
window.prepareClipboardImagePaste = prepareClipboardImagePaste;

window.addEventListener('paste', async (e) => {
    const clipboardData = e.clipboardData || window.clipboardData;
    const editable = isPasteEditableElement(e.target);
    if (!clipboardData && !editable) return;
    cancelNativeClipboardPasteFallback();
    const attempt = pendingKeyPaste;
    pendingKeyPaste = null;
    if (editable) {
        if (attempt) attempt.claimed = true;
        return;
    }
    const pasteTab = window.canvasTabs.getActiveTab();
    if (attempt && attempt.tab !== pasteTab) {
        if (!attempt.claimed) showToast('画布已切换，请回到原画布重新粘贴');
        attempt.claimed = true;
        e.preventDefault();
        return;
    }

    // === 关键修复：必须在任何异步操作（await）前立即同步提取剪贴板图片 Blob ===
    const { syncImageBlobs, sawEmptyWebImage } = extractClipboardImageBlobs(clipboardData);

    const { mouseX, mouseY, worldCoords } = attempt || getPasteWorldCoords();

    // 同窗 Ctrl+C 的节点快照不依赖目标画布里的节点编号。刚复制完就粘贴时等待本次快照。
    const rawText = clipboardData.getData('text') || '';
    if (canvasCopySession.prefersNodes() && (!rawText.trim() || window.isCanvasClipboardPending())) {
        e.preventDefault();
        if (attempt) attempt.claimed = true;
        await window.pasteNodesPackage({ internal: true, targetX: worldCoords.x, targetY: worldCoords.y });
        return;
    }
    if (rawText.trim()) canvasCopySession.release();

    // 从另一窗口明确复制的节点包优先于普通文字。
    const isNodePackage = rawText.trim().startsWith('<!-- KAGUYA_CANVAS_NODES -->') ||
        (typeof window.parseCanvasNodesPayload === 'function' && !!window.parseCanvasNodesPayload(rawText));

    if (isNodePackage) {
        e.preventDefault();
        if (attempt) attempt.claimed = true;
        const payload = window.parseCanvasNodesPayload?.(rawText);
        if (!payload) { showToast('复制的节点包无法读取'); return; }
        if (typeof window.pasteNodesPackage === 'function') {
            await window.pasteNodesPackage({ targetX: worldCoords.x, targetY: worldCoords.y, payload });
            return;
        }
    }

    // 优先导入粘贴事件实际提供的图片。
    if (syncImageBlobs.length > 0) {
        // 外部图片粘贴（如微信截图、Snipaste、浏览器复制图片等）：优先直接导入为新图片节点！
        e.preventDefault();
        if (attempt?.claimed) return;
        if (attempt) attempt.claimed = true;
        if (state.clipboard) {
            // 清理内部旧的节点缓存，避免后续按键发生混淆
            state.clipboard.nodes = [];
        }
        const imageJobs = syncImageBlobs.map(blob => ({
            x: worldCoords.x,
            y: worldCoords.y,
            title: blob.name || '粘贴图片',
            file: blob,
            getSrc: (signal) => prepareImageFileForCanvas(blob, signal, { title: blob.name || '粘贴图片', sourceKind: 'paste' })
        }));
        await importImageJobsInBatches(imageJobs, { x: worldCoords.x, y: worldCoords.y, isPaste: true });
        return;
    }

    // WebView 没收到完整图片时，尝试读取宿主剪贴板中的文件列表或原生位图（支持重试与透明通道）。
    const nativePasteResult = await (attempt?.pending || tryImportNativeClipboardImages({
        worldCoords, pasteTab, attempt,
        allowFailureToast: true,
        sawEmptyWebImage
    }));
    if (nativePasteResult.handled || pasteTab !== window.canvasTabs.getActiveTab()) {
        e.preventDefault();
        return;
    }

    // 外部纯文本。
    if (rawText && rawText.trim().length > 0) {
        e.preventDefault();
        createNode({ x: worldCoords.x, y: worldCoords.y, title: '文本便签', type: 'text', content: rawText, _autoSize: true });
        showToast('文本粘贴成功');
        return;
    }

    // 保留旧操作直接指定节点编号的入口。
    if (state.clipboard?.nodes && state.clipboard.nodes.length > 0 && typeof window.pasteDirectNodesAtCursor === 'function') {
        e.preventDefault();
        window.pasteDirectNodesAtCursor({ mouseX, mouseY });
    }
});

container.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });

container.addEventListener('dragstart', (e) => {
    e.preventDefault();
    state.interaction.mode = 'idle';
    container.style.cursor = 'default';
});
document.addEventListener('dragend', () => {
    state.interaction.mode = 'idle';
    container.style.cursor = 'default';
});

container.addEventListener('drop', async (e) => {
    e.preventDefault();
    const worldCoords = screenToWorld(e.clientX, e.clientY);

    try {
        const dragData = e.dataTransfer.getData('text/plain');
        if (dragData) {
            const jsonData = JSON.parse(dragData);
            if (jsonData.action === 'import_history') {
                await importImageJobsInBatches([{
                    x: worldCoords.x,
                    y: worldCoords.y,
                    keepPosition: true,
                    title: jsonData.title || '历史图片',
                    filename: jsonData.filename || jsonData.title || '',
                    originalFilename: jsonData.originalFilename || jsonData.filename || jsonData.title || '',
                    src: jsonData.url || jsonData.thumb,
                    displaySrc: jsonData.thumb && jsonData.thumb !== jsonData.url ? jsonData.thumb : '',
                    origW: jsonData.origW || 0,
                    origH: jsonData.origH || 0,
                    cost: jsonData.cost,
                    sourceKind: 'history',
                    fallback: ({ x, y, deferRender, insert }) => insert({ x, y, title: jsonData.title || '图片', type: 'image', content: jsonData.thumb && jsonData.thumb !== jsonData.url ? jsonData.thumb : '', thumb: jsonData.thumb && jsonData.thumb !== jsonData.url ? jsonData.thumb : '', fullImage: jsonData.url || jsonData.thumb, filename: jsonData.filename || jsonData.title || '', originalFilename: jsonData.originalFilename || jsonData.filename || jsonData.title || '', cost: jsonData.cost, fromAutoChain: true, deferRender })
                }], { replaceSelected: false });
                return;
            }
            if (jsonData.action === 'import_processor_output' && (jsonData.url || jsonData.thumb)) {
                await importImageJobsInBatches([{
                    x: worldCoords.x,
                    y: worldCoords.y,
                    keepPosition: true,
                    title: jsonData.title || '图片处理输出',
                    filename: jsonData.filename || jsonData.title || '',
                    originalFilename: jsonData.originalFilename || jsonData.filename || jsonData.title || '',
                    src: jsonData.url || jsonData.thumb,
                    displaySrc: jsonData.thumb && jsonData.thumb !== jsonData.url ? jsonData.thumb : '',
                    origW: jsonData.origW || 0,
                    origH: jsonData.origH || 0,
                    sourceKind: 'processor',
                    fallback: ({ x, y, deferRender, insert }) => insert({ x, y, title: jsonData.title || '图片处理输出', type: 'image', content: jsonData.thumb && jsonData.thumb !== jsonData.url ? jsonData.thumb : '', thumb: jsonData.thumb && jsonData.thumb !== jsonData.url ? jsonData.thumb : '', fullImage: jsonData.url || jsonData.thumb, filename: jsonData.filename || jsonData.title || '', originalFilename: jsonData.originalFilename || jsonData.filename || jsonData.title || '', fromAutoChain: true, deferRender })
                }], { replaceSelected: false });
                return;
            }
            if (jsonData.action === 'import_history_batch' && Array.isArray(jsonData.images)) {
                await importImageJobsInBatches(jsonData.images.map((image, index) => ({
                    title: image.title || `历史图片 ${index + 1}`,
                    filename: image.filename || image.title || '',
                    originalFilename: image.originalFilename || image.filename || image.title || '',
                    src: image.url || image.thumb,
                    displaySrc: image.thumb && image.thumb !== image.url ? image.thumb : '',
                    origW: image.origW || 0,
                    origH: image.origH || 0,
                    cost: image.cost,
                    sourceKind: 'history',
                    fallback: ({ x, y, deferRender, insert }) => insert({ x, y, title: image.title || '历史图片', type: 'image', content: image.thumb && image.thumb !== image.url ? image.thumb : '', thumb: image.thumb && image.thumb !== image.url ? image.thumb : '', fullImage: image.url || image.thumb, filename: image.filename || image.title || '', originalFilename: image.originalFilename || image.filename || image.title || '', cost: image.cost, fromAutoChain: true, deferRender })
                })), { x: worldCoords.x, y: worldCoords.y, replaceSelected: false });
                return;
            }
            if (jsonData.action === 'import_history_debug' && jsonData.historyId) {
                const historyItem = typeof findHistoryItemById === 'function' ? findHistoryItemById(jsonData.historyId) : null;
                if (!historyItem || typeof createHistoryDebugNode !== 'function') {
                    showToast('未找到报错记录');
                    return;
                }
                const debugNodeId = createHistoryDebugNode(historyItem, {
                    x: worldCoords.x,
                    y: worldCoords.y,
                    debugFilename: jsonData.debugFilename || ''
                });
                if (debugNodeId) {
                    state.selectedNodes.clear();
                    state.selectedNodes.add(debugNodeId);
                    commitCanvasEdit({}, { edges: true, align: true });
                    showToast('报错记录已放到画布');
                }
                return;
            }
        }
    } catch(err) {
        // 拖入普通文本时 JSON.parse 必然失败，属预期；但后续导入流程抛错也会落到这里，
        // 静默会让问题完全不可见，至少留一条告警便于诊断
        console.warn('[drag-paste] 处理拖放数据失败:', err);
    }

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const files = Array.from(e.dataTransfer.files);
        const kagyvFiles = files.filter(file => /\.(kagyv|kagy)$/i.test(file.name || ''));
        if (kagyvFiles.length > 0) {
            for (const file of kagyvFiles) {
                showOpenWorkspacePending?.('正在导入拖入的画布...');
                await loadWorkspaceFile(file);
            }
            return;
        }

        const presetFiles = files.filter(file => window.isPresetPackageFile?.(file) || /\.kagycfg$/i.test(file.name || ''));
        if (presetFiles.length > 0) {
            if (presetFiles.length > 1) {
                showToast?.('一次仅支持导入一个预设包，已打开第一个', 3000);
            }
            await window.importPresetPackageFile?.(presetFiles[0]);
            return;
        }

        const imageFiles = files.filter(file => (file.type && file.type.startsWith('image/')) || /\.(png|jpe?g|webp|gif|bmp|avif|jfif|svg)$/i.test(file.name || ''));
        if (imageFiles.length > 0) {
            await importImageJobsInBatches(imageFiles.map(file => ({
                title: file.name || '图片',
                file,
                getSrc: (signal) => prepareImageFileForCanvas(file, signal, { title: file.name || '图片', sourceKind: 'file' })
            })), { x: worldCoords.x, y: worldCoords.y, replaceSelected: false });
            return;
        }
    }

    const text = e.dataTransfer.getData('text');
    if (text && text.trim().length > 0) createNode({ x: worldCoords.x, y: worldCoords.y, title: '文本便签', type: 'text', content: text, _autoSize: true });
});

window.importImageJobsInBatches = importImageJobsInBatches;
window.cancelImageImport = cancelImageImport;
