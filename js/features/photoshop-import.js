// 普通和按文档名导入共享同一个进行中批次。仅公开现有的取图准备与导入入口。
(() => {
    function parsePhotoshopDataUrl(url) {
        const match = String(url || '').match(/^data:([^;,]+)[;,]base64,(.*)$/);
        if (!match) return null;
        return { mimeType: match[1] || 'image/png', dataBase64: match[2] || '' };
    }

    let photoshopImportProgressToken = 0;

    function showPhotoshopImportProgress(title, detail, pct, options = {}) {
        const banner = document.getElementById('import-progress-banner');
        if (!banner) return;
        banner.classList.add('show');
        const titleEl = document.getElementById('import-progress-title');
        const detailEl = document.getElementById('import-progress-detail');
        const fillEl = document.getElementById('import-progress-fill');
        const cancelBtn = document.getElementById('import-progress-cancel');
        if (titleEl) titleEl.textContent = title || '正在导入 Photoshop';
        if (detailEl) detailEl.textContent = detail || '';
        if (fillEl && pct != null) fillEl.style.width = `${Math.max(0, Math.min(100, Math.round(pct || 0)))}%`;
        if (cancelBtn) {
            const canCancel = options.canCancel !== false;
            cancelBtn.style.display = canCancel ? '' : 'none';
            cancelBtn.disabled = !canCancel || !!options.cancelling;
            cancelBtn.textContent = options.cancelling ? '中止中...' : (options.cancelText || '中止');
            cancelBtn.onclick = canCancel && typeof options.onCancel === 'function' && !options.cancelling
                ? () => options.onCancel()
                : null;
        }
    }

    function hidePhotoshopImportProgress() {
        const banner = document.getElementById('import-progress-banner');
        const cancelBtn = document.getElementById('import-progress-cancel');
        if (banner) banner.classList.remove('show');
        if (cancelBtn) {
            cancelBtn.style.display = '';
            cancelBtn.disabled = false;
            cancelBtn.textContent = '中止';
            cancelBtn.onclick = null;
        }
        window.photoshopImportCancelHandler = null;
    }

    function dedupePhotoshopImportItems(items) {
        return dedupeImageActionItems(items);
    }

    async function mapWithConcurrency(items, limit, mapper) {
        const result = new Array(items.length);
        let cursor = 0;
        async function worker() {
            while (cursor < items.length) {
                const index = cursor++;
                result[index] = await mapper(items[index], index);
            }
        }
        const workers = Array.from({ length: Math.min(Math.max(1, limit || 1), items.length) }, () => worker());
        await Promise.all(workers);
        return result;
    }

    function extractLocalFilePathFromUrl(url) {
        if (!url || typeof url !== 'string') return '';
        const match = url.match(/[?&]path=([^&#]+)/);
        if (match && match[1]) {
            try {
                return decodeURIComponent(match[1]);
            } catch (e) {
                return match[1];
            }
        }
        return '';
    }

    function tryParseJsonString(str) {
        if (!str || typeof str !== 'string') return null;
        try {
            return JSON.parse(str);
        } catch (e) {
            return null;
        }
    }

    function bindPhotoshopSource(item, owner) {
        // 0. 提前补全节点与结果关联元数据（确保后续路径与资源反查能精准命中）
        if (!item[actionOriginal] && item.nodeId && owner) {
            const node = owner.findNode(item.nodeId);
            if (node) {
                if (node.type === 'preview' && Array.isArray(node.results)) {
                    const res = item.resultIndex != null ? node.results[item.resultIndex] : (item.res || node.results[0]);
                    if (res) {
                        if (!item.res) item.res = res;
                        if (!item.imageRef && res.imageRef) item.imageRef = res.imageRef;
                        if (!item.url && !item.blob) {
                            item.url = (typeof getPreviewResultFullUrl === 'function' ? getPreviewResultFullUrl(res) : '') || res.url || res.thumb || '';
                        }
                    }
                } else {
                    if (!item.imageRef && node.imageRef) item.imageRef = node.imageRef;
                    if (!item.url && !item.blob) {
                        item.url = node.fullImage || node.content || node.thumb || '';
                    }
                }
            }
        }

        item = bindImageAction(item, owner);
        const sourceEntry = item[actionOriginal]?.entry;
        const embedded = sourceEntry?.sliceSource || sourceEntry?.archiveOffset > 0 ||
            (/\/local-file\/read\?/i.test(item.url || '') && /[?&](?:offset|length)=\d+/i.test(item.url));
        if (embedded) return { item, sourceEntry, embedded, localPath: '' };
        const path = item.localSourcePath || resolveImageItemLocalSourcePath(item) || extractLocalFilePathFromUrl(item.url);
        const localPath = typeof path === 'string' && /^[a-zA-Z]:[\\/]/.test(path.trim()) ? path.trim() : '';
        return { item, sourceEntry, embedded, localPath };
    }

    async function preparePhotoshopImportFile(item, index, owner = CanvasDocument.active) {
        const source = bindPhotoshopSource(item, owner);
        const exists = source.localPath ? await window.checkLocalFilesExist([source.localPath]) : null;
        return prepareBoundPhotoshopFile(source, index, exists);
    }

    async function prepareBoundPhotoshopFile({ item, localPath, sourceEntry, embedded }, index, exists) {
        // 提取纯净的目标图层名称（优先取 item.filename 去掉扩展名，或节点标题）
        const rawFilename = String(item.filename || '').trim();
        const cleanLayerName = rawFilename
            ? rawFilename.replace(/\.[a-zA-Z0-9]+$/, '')
            : `AI_Gen_${index + 1}`;

        // 工程中的内嵌图片只允许按切片或已缓存的原图读出，不能把工程路径交给 Photoshop。
        if (embedded) {
            const blob = sourceEntry ? await readImageActionBlob(item)
                : await window.verifiedImageBlob(await fetchImageBlob(item.url));
            if (!blob || (sourceEntry?.size && blob.size !== sourceEntry.size)) throw new Error('无法读取工程内原图');
            const ext = getImageExtensionFromBlob(blob);
            return { blob, filename: ensureImageFilenameExtension(item.filename || cleanLayerName, ext),
                layerName: cleanLayerName, mimeType: blob.type || 'image/png' };
        }
        const missing = localPath && exists?.get(localPath) === false;
        if (localPath && !missing) {
            if (/\.kagyv$/i.test(localPath)) throw new Error('工程文件不能作为原图导入');
            const ext = getImageExtensionFromUrl(localPath, getImageExtensionFromUrl(item.url, 'png'));
            const filename = ensureImageFilenameExtension(item.filename || `AI_Gen_${Date.now()}_${index}.${ext}`, ext);
            return {
                path: localPath,
                filename,
                layerName: cleanLayerName,
                mimeType: item.mimeType || 'image/png'
            };
        }

        // 2. 内存直取有效 Blob（优先从内存中的 item.blob 或 Workspace 资源池纯内存项取，绝不触发耗时网络拉取）
        if (item.blob instanceof Blob && item.blob.size > 0 && item.blob.size !== 15) {
            const ext = getImageExtensionFromBlob(item.blob);
            return {
                filename: ensureImageFilenameExtension(item.filename || `AI_Gen_${Date.now()}_${index}.${ext}`, ext),
                layerName: cleanLayerName,
                blob: item.blob,
                mimeType: item.blob.type || item.mimeType || 'image/png'
            };
        }

        if (sourceEntry) {
            const blob = await readImageActionBlob(item);
            const ext = getImageExtensionFromBlob(blob);
            return { blob, filename: ensureImageFilenameExtension(item.filename || cleanLayerName, ext),
                layerName: cleanLayerName, mimeType: blob.type || 'image/png' };
        }

        if (missing) throw new Error('本地原图不存在');
        if (!item.url && !item.blob) {
            throw new Error(`未找到图片来源 (${item.filename || '未知图片'})`);
        }

        // 3. 处理 Data URL
        const dataUrlPayload = parsePhotoshopDataUrl(item.url);
        if (dataUrlPayload) {
            const ext = getImageExtensionFromUrl(item.url, 'png');
            const binary = atob(dataUrlPayload.dataBase64 || '');
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            return {
                filename: ensureImageFilenameExtension(item.filename || `AI_Gen_${Date.now()}_${index}.${ext}`, ext),
                layerName: cleanLayerName,
                blob: new Blob([bytes], { type: dataUrlPayload.mimeType || 'image/png' }),
                mimeType: dataUrlPayload.mimeType || 'image/png'
            };
        }

        // 4. 远程网络 URL 降级获取
        const blob = await fetchImageBlob(item.url);
        const ext = getImageExtensionFromBlob(blob);
        return {
            filename: ensureImageFilenameExtension(item.filename || `AI_Gen_${Date.now()}_${index}.${ext}`, ext),
            layerName: cleanLayerName,
            blob,
            mimeType: blob.type || 'image/png'
        };
    }

    async function createPhotoshopImportDirectory() {
        if (!window.nativeBridge || !window.nativeBridge.isAvailable()) throw new Error('当前环境不支持本地文件接口');
        try {
            return await window.nativeBridge.request('createPhotoshopImportDirectory', {
                cacheDirectory: storageConfig.tempDirectory || ''
            }, { timeoutMs: 120000 });
        } catch (e) {
            console.warn('低内存 Photoshop 导入目录创建失败，回退旧导入协议:', e);
            return null;
        }
    }

    async function writePhotoshopImportFile(file, importDirectory) {
        if (!file) throw new Error('Photoshop 导入文件为空');
        const cleanLayerName = file.layerName || String(file.filename || '').replace(/\.[a-zA-Z0-9]+$/, '');
        if (file.path) {
            return {
                path: file.path,
                filename: file.filename,
                layerName: cleanLayerName,
                mimeType: file.mimeType || 'image/png'
            };
        }
        if (!file.blob) throw new Error('Photoshop 导入文件数据为空');
        if (!importDirectory || typeof window.writeBlobToNativePath !== 'function') {
            const dataBase64 = (await blobToDataUrl(file.blob)).split(',')[1] || '';
            return {
                filename: file.filename,
                layerName: cleanLayerName,
                dataBase64,
                mimeType: file.mimeType
            };
        }
        const result = await window.writeBlobToNativePath(file.blob, file.filename, importDirectory, {
            cacheKind: 'photoshop',
            chunkSize: 1024 * 1024,
            timeoutMs: 120000
        });
        return {
            path: result.path,
            filename: file.filename,
            layerName: cleanLayerName,
            mimeType: file.mimeType
        };
    }

    function getPhotoshopImportItemsAndSkippedNodes(nodeIdsToProcess = null) {
        const imageItems = [];
        const skippedNodeIds = new Set();
        const owner = CanvasDocument.active;
        const targetNodeIds = Array.isArray(nodeIdsToProcess)
            ? nodeIdsToProcess
            : Array.from(owner?.selectedNodes || []);

        targetNodeIds.forEach(id => {
            const node = owner?.findNode(id);
            if (!node) return;

            let nodeHasSkipped = false;

            if (node.type === 'preview') {
                const results = Array.isArray(node.results) ? node.results : [];
                const isNodeGenerating = (node.isGenerating || Number(node.activeGenerationCount || 0) > 0) && results.length === 0;

                if (isNodeGenerating || results.length === 0) {
                    skippedNodeIds.add(id);
                    return;
                }

                results.forEach((r, i) => {
                    const isRegeneratingSlot = node.regeneratingSlots && node.regeneratingSlots[i] != null;
                    const isResultPending = r && (r.status === 'generating' || r.status === 'pending' || r.type === 'pending' || r.loading);
                    const url = (r && r.type === 'image') ? getPreviewResultBestUrl(r) : '';

                    if (isRegeneratingSlot || isResultPending || !url) {
                        nodeHasSkipped = true;
                    } else {
                        const pItem = {
                            url,
                            filename: getPreviewResultFilename(r, i, node.title || '预览'),
                            nodeId: id,
                            kind: 'preview',
                            resultIndex: i,
                            imageRef: r.imageRef || '',
                            res: r
                        };
                        pItem.localSourcePath = typeof resolveImageItemLocalSourcePath === 'function' ? resolveImageItemLocalSourcePath(pItem) : '';
                        imageItems.push(pItem);
                    }
                });

                if (nodeHasSkipped) {
                    skippedNodeIds.add(id);
                }
            } else {
                const isGenerating = !!(node.isGenerating || Number(node.activeGenerationCount || 0) > 0);
                const url = getNodeOutputImageUrl(node);

                if (isGenerating || !url) {
                    skippedNodeIds.add(id);
                } else {
                    let kind = node.type;
                    if (kind === 'sketch') kind = 'sketch';
                    const nItem = {
                        url,
                        filename: getImageTargetFilename({ nodeId: id, kind }),
                        nodeId: id,
                        kind,
                        imageRef: node.imageRef || ''
                    };
                    nItem.localSourcePath = typeof resolveImageItemLocalSourcePath === 'function' ? resolveImageItemLocalSourcePath(nItem) : '';
                    imageItems.push(nItem);
                }
            }
        });

        return { imageItems: imageItems.map(item => bindImageAction(item)), skippedNodeIds };
    }

    function readPhotoshopImportReceipt(result, files) {
        const raw = typeof result?.result === 'string' ? result.result : '';
        const isAbortedResult = !!result?.cancelled || raw.startsWith('aborted:');
        const details = raw ? (/^(success|aborted):/.test(raw) ? tryParseJsonString(raw.slice(8)) : null) : result?.details;
        const imported = raw ? details?.imported : (details?.imported ?? result?.imported);
        const statuses = new Map();
        let ambiguousCount = 0;
        for (const item of Array.isArray(details?.items) ? details.items : []) {
            const i = item?.index;
            if (!Number.isInteger(i) || i < 0 || i >= files.length || statuses.has(i) || typeof item.success !== 'boolean' ||
                (item.ambiguousDocument && (item.success || item.retryDocumentId))) {
                throw new Error('未确认逐张导入结果，请先在 Photoshop 核对');
            }
            if (item.ambiguousDocument === true) ambiguousCount++;
            statuses.set(i, item.success);
        }
        const successes = [...statuses.values()].filter(Boolean).length;
        if (!Number.isInteger(imported) || imported < 0 || imported > files.length ||
            (result?.imported != null && result.imported !== imported) ||
            (result?.requested != null && result.requested !== files.length) ||
            (details?.requested != null && details.requested !== files.length) ||
            (details?.skipped != null && details.skipped !== files.length - imported) ||
            (statuses.size && successes !== imported) || (!statuses.size && imported > 0 && imported < files.length)) {
            throw new Error('未确认逐张导入结果，请先在 Photoshop 核对，避免重复置入');
        }
        const pending = files.filter((file, i) => statuses.size ? statuses.get(i) !== true : imported !== files.length);
        const retry = [];
        if (!isAbortedResult && statuses.size === files.length && result.sourceDigests?.length === files.length) {
            for (const { index, success, retryDocumentId } of details.items) {
                const retryDigest = result.sourceDigests[index];
                if (!success && Number.isSafeInteger(retryDocumentId) && retryDocumentId > 0 &&
                    typeof retryDigest === 'string' && /^[A-F0-9]{64}$/.test(retryDigest)) {
                    retry.push({ original: files[index], file: { ...files[index], retryDocumentId, retryDigest } });
                }
            }
        }
        return { importedTotal: imported, isAbortedResult, pending, retry, ambiguousCount };
    }

    async function finishPhotoshopImport(result, files, skipped, method, sourceTab, token, openPhotoshopAfterImport, cancelled, total) {
        let { importedTotal, isAbortedResult, pending, retry, ambiguousCount } = readPhotoshopImportReceipt(result, files);
        const duplicateNotice = ambiguousCount
            ? `PS 文档重名，已跳过 ${ambiguousCount} 张。请改名或关闭多余文档后再导入。` : '';
        const current = () => token === photoshopImportProgressToken && CanvasDocument.active === sourceTab;
        if (!cancelled && retry.length && current() && !document.getElementById('global-confirm-modal')?.classList.contains('show')) {
            hidePhotoshopImportProgress();
            const accepted = await window.showCustomConfirm(
                `已导入 ${importedTotal} 张，${pending.length} 张未完成。${duplicateNotice}可确认有 ${retry.length} 张尚未置入。请保持原文档打开，结果不明的图片请到 Photoshop 核对。`,
                '有图片未导入', '只重试失败项');
            if (accepted === true && current()) {
                // 只用首次发送的文件和目标，不从当前画布或选区重新取图。
                const retryFiles = retry.map(entry => entry.file);
                showPhotoshopImportProgress('正在补导 Photoshop', `仅重试 ${retry.length} 张失败图片`, 75, { canCancel: false });
                try {
                    const reply = await window.nativeBridge.request(method, {
                        sessionId: `ps_retry_${Date.now()}_${token}`,
                        files: retryFiles, cacheDirectory: storageConfig.tempDirectory || '', openPhotoshopAfterImport
                    }, { timeoutMs: 300000 });
                    const second = readPhotoshopImportReceipt(reply, retryFiles);
                    importedTotal += second.importedTotal;
                    isAbortedResult = second.isAbortedResult;
                    const completed = new Set(retry.filter(entry => !second.pending.includes(entry.file)).map(entry => entry.original));
                    pending = pending.filter(file => !completed.has(file));
                } catch (error) {
                    pending.forEach(file => { if (file.nodeId) skipped.add(file.nodeId); });
                    throw new Error('补导未确认，请先在 Photoshop 核对。' + (error?.message || error));
                }
            }
        }
        pending.forEach(file => { if (file.nodeId) skipped.add(file.nodeId); });
        window.debugMonitor?.addLog?.('image', '导入 Photoshop', {
            total, count: importedTotal, ambiguousCount, cancelled: !!(cancelled || isAbortedResult)
        });
        return { importedTotal, isAbortedResult, incomplete: total - importedTotal, duplicateNotice };
    }

    // 同一批有多张图并行落盘。中止、切页或开始下一批后，旧回执不能恢复进度或送进 PS。
    async function preparePhotoshopImportBatch(imageItems, skippedNodeIds, isCurrent, onCancel, byDocument, owner) {
        function checkCurrent() {
            if (!isCurrent()) throw new DOMException('导入已中止', 'AbortError');
        }

        // 只查一次本地文件清单。可用文件仍由宿主直读，缺缓存才取发起画布的原件。
        const sources = imageItems.map(item => bindPhotoshopSource(item, owner));
        const paths = sources.map(source => source.localPath).filter(Boolean);
        const [directory, exists] = await Promise.all([
            createPhotoshopImportDirectory(),
            paths.length ? window.checkLocalFilesExist(paths) : null
        ]);
        const importDirectory = directory?.importDirectory || directory?.path || '';
        let prepared = 0;
        const files = await mapWithConcurrency(imageItems, 4, async (item, index) => {
            checkCurrent();
            let saved;
            try {
                const file = await prepareBoundPhotoshopFile(sources[index], index, exists);
                checkCurrent();
                saved = await writePhotoshopImportFile(file, importDirectory);
            } catch (err) {
                checkCurrent();
                console.warn(`准备导入图片数据失败 (${item.filename || '未知'}):`, err);
                if (item.nodeId) skippedNodeIds.add(item.nodeId);
            }
            checkCurrent();
            prepared++;
            const label = item.filename || item.title || `图片 ${prepared}`;
            showPhotoshopImportProgress(
                `正在准备图片数据 (${prepared}/${imageItems.length})`,
                saved ? `正在处理：${label}` : `处理跳过：${label}`,
                2 + Math.floor((prepared / imageItems.length) * 38),
                { canCancel: true, onCancel }
            );
            if (!saved) return null;
            if (byDocument) saved.documentName = extractDocumentNameFromFilename(item.filename);
            return { ...saved, nodeId: item.nodeId };
        });
        return files.filter(Boolean);
    }

    function importSelectedNodesImagesToPhotoshop() {
        const { imageItems, skippedNodeIds } = getPhotoshopImportItemsAndSkippedNodes();
        importImagesToPhotoshop(imageItems, { initialSkippedNodeIds: skippedNodeIds });
    }

    function extractDocumentNameFromFilename(filename) {
        if (!filename || typeof filename !== 'string') return '';
        const name = filename.replace(/\.(png|jpg|jpeg|webp|gif|bmp)$/i, '');
        return name.replace(/_\d+$/, '');
    }

    // 宿主可能在回执到达前后把 Photoshop 切到前台，短提示会被遮住。
    function showDocumentImportResult(message, duplicateNotice, token, owner) {
        showToast(message);
        if (!duplicateNotice) return;
        const onReturn = () => {
            if (token === photoshopImportProgressToken && CanvasDocument.active === owner) {
                showToast(message);
            }
        };
        const waitForReturn = () => window.addEventListener('focus', onReturn, { once: true });
        if (!document.hasFocus()) {
            waitForReturn();
        } else {
            // 覆盖宿主异步激活及其短暂重试，普通的后续切窗不重放。
            window.addEventListener('blur', waitForReturn, { once: true });
            setTimeout(() => window.removeEventListener('blur', waitForReturn), 500);
        }
    }

    // 两个按钮只决定目标、宿主命令和提示，批次状态、中止、回执及补导共用一条流程。
    async function runPhotoshopImport(items, options, byDocument) {
        const skippedNodeIds = new Set(options.initialSkippedNodeIds ? Array.from(options.initialSkippedNodeIds) : []);
        const sourceTab = CanvasDocument.active;
        const method = byDocument ? 'importToPhotoshopDocument' : 'importToPhotoshop';
        const taskName = byDocument ? '导入对应文档' : '导入 Photoshop';
        const failed = byDocument ? '导入到对应文档失败' : '导入 Photoshop 失败';
        const imageItems = dedupePhotoshopImportItems(items);

        const applySkippedNodesSelection = () => {
            if (!sourceTab || CanvasDocument.active !== sourceTab) return [];
            const finalSkippedNodeIds = Array.from(skippedNodeIds).filter(id => sourceTab.findNode(id));
            if (finalSkippedNodeIds.length > 0) {
                sourceTab.selectedNodes.clear();
                finalSkippedNodeIds.forEach(id => sourceTab.selectedNodes.add(id));
                workspaceView.refreshEdit(sourceTab, { edges: true, align: true });
            }
            return finalSkippedNodeIds;
        };

        if (imageItems.length === 0) {
            const finalSkipped = applySkippedNodesSelection();
            if (finalSkipped.length > 0) {
                showToast(`已跳过生成中或未就绪的 ${finalSkipped.length} 个节点并选中`);
            } else {
                showToast('没有可导入 Photoshop 的图片');
            }
            return;
        }
        if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
            showToast('导入 Photoshop 需要在打包后的 exe 中使用');
            return;
        }
        const progressToken = ++photoshopImportProgressToken;
        try {
            const sessionId = `${byDocument ? 'ps_doc_import' : 'ps_import'}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            let cancelled = false;
            let isCancelling = false;

            const handleCancel = async () => {
                if (cancelled || isCancelling) return;
                isCancelling = true;
                cancelled = true;
                showPhotoshopImportProgress(
                    '正在中止导入...',
                    byDocument ? '正在通知后台停止后续分发并整理已完成文档...' : '正在通知后台停止后续置入并整理已完成图层...',
                    null,
                    { canCancel: true, cancelling: true }
                );
                if (window.nativeBridge && window.nativeBridge.isAvailable()) {
                    try {
                        await window.nativeBridge.request('cancelPhotoshopImport', { sessionId }, { timeoutMs: 5000 });
                    } catch (err) {
                        console.warn('发送 cancelPhotoshopImport 失败:', err);
                    }
                }
            };

            window.photoshopImportCancelHandler = handleCancel;
            showPhotoshopImportProgress('正在准备导入', `正在检查并整理 ${imageItems.length} 张图片...`, 2, { canCancel: true, onCancel: handleCancel });
            const isPreparing = () => !cancelled && progressToken === photoshopImportProgressToken
                && CanvasDocument.active === sourceTab;
            const filesToImport = await preparePhotoshopImportBatch(
                imageItems, skippedNodeIds, isPreparing, handleCancel, byDocument, sourceTab);
            if (!isPreparing()) throw new DOMException('导入已中止', 'AbortError');

            if (filesToImport.length === 0) {
                const finalSkipped = applySkippedNodesSelection();
                showToast(finalSkipped.length > 0 ? `图片获取未完成，已选中被跳过的 ${finalSkipped.length} 个节点` : '没有成功获取到可导入的图片数据');
                hidePhotoshopImportProgress();
                return;
            }

            const shouldOpenPhotoshop = !!(window.appSettings && window.appSettings.openPhotoshopAfterImport);

            showPhotoshopImportProgress(
                '正在' + taskName,
                byDocument ? `正在后台批量分发置入对应文档，共 ${filesToImport.length} 张图片...`
                    : `正在后台置入智能对象，共 ${filesToImport.length} 张图片...`,
                75,
                { canCancel: true, onCancel: handleCancel }
            );

            const unbindProgress = window.nativeBridge.on('photoshopImportProgress', (payload) => {
                if (cancelled || progressToken !== photoshopImportProgressToken) return;
                if (!payload || (payload.sessionId && payload.sessionId !== sessionId)) return;
                const current = Number(payload.current || 0);
                const total = Number(payload.total || filesToImport.length);
                const layerName = payload.layerName || (!byDocument && payload.filename) || '';
                const docTarget = payload.filename || '';
                const pct = 40 + Math.floor((Math.min(current, total) / Math.max(1, total)) * 56);
                showPhotoshopImportProgress(
                    `正在${taskName} (${current}/${total})`,
                    byDocument ? (layerName ? `正在置入：${layerName}${docTarget ? ` → 文档 [${docTarget}]` : ''}` : `正在后台依次置入对应文档...`)
                        : (layerName ? `正在置入智能对象：${layerName}` : `正在后台依次置入智能对象...`),
                    pct,
                    { canCancel: true, onCancel: handleCancel }
                );
            });

            let result = null;
            try {
                result = await window.nativeBridge.request(method, {
                    sessionId,
                    files: filesToImport,
                    cacheDirectory: storageConfig.tempDirectory || '',
                    openPhotoshopAfterImport: shouldOpenPhotoshop
                }, { timeoutMs: 300000 });
            } catch (importErr) {
                if (progressToken !== photoshopImportProgressToken) return;
                console.warn(failed, importErr);
                photoshopImportProgressToken++;
                hidePhotoshopImportProgress();
                showToast(failed + '：' + (importErr?.message || importErr));
                return;
            } finally {
                unbindProgress();
            }

            if (progressToken !== photoshopImportProgressToken) return;
            const { importedTotal, isAbortedResult, incomplete, duplicateNotice } = await finishPhotoshopImport(
                result, filesToImport, skippedNodeIds, method, sourceTab, progressToken, shouldOpenPhotoshop, cancelled, imageItems.length);
            if (progressToken !== photoshopImportProgressToken) return;
            const finalSkippedNodeIds = applySkippedNodesSelection();
            const report = message => showDocumentImportResult(message, duplicateNotice, progressToken, sourceTab);
            if (isAbortedResult) {
                const skippedCount = imageItems.length - importedTotal;
                const skippedSuffix = finalSkippedNodeIds.length > 0 ? ` (已选中未完成的 ${finalSkippedNodeIds.length} 个节点)` : '';
                showPhotoshopImportProgress(byDocument ? '导入对应文档已中止' : 'Photoshop 导入已中止', `已导入 ${importedTotal} 张，中止跳过 ${skippedCount} 张${skippedSuffix}`, Math.max(40, Math.floor((importedTotal / Math.max(1, filesToImport.length)) * 100)), { canCancel: false });
                report(`已中止导入：成功导入 ${importedTotal} 张，跳过 ${skippedCount} 张${skippedSuffix}${duplicateNotice ? '。' + duplicateNotice : ''}`);
                setTimeout(() => {
                    if (progressToken === photoshopImportProgressToken) hidePhotoshopImportProgress();
                }, 1500);
                return;
            }

            if (!importedTotal) {
                hidePhotoshopImportProgress();
                report(duplicateNotice ? `共 ${incomplete} 张未导入。${duplicateNotice}` : '没有图片确认导入，请先在 Photoshop 核对');
                return;
            }
            const importSuffix = (incomplete ? `，${incomplete} 张未完成` : '') +
                (finalSkippedNodeIds.length ? `（已选中未完成的 ${finalSkippedNodeIds.length} 个节点）` : '');
            if (!byDocument) {
                showPhotoshopImportProgress('Photoshop 导入完成', `成功导入 ${importedTotal} 张智能对象${importSuffix}`, 100, { canCancel: false });
                showToast(`Photoshop 导入完成：${importedTotal} 张${importSuffix}`);
            } else {
                showPhotoshopImportProgress('导入对应文档完成', `成功导入 ${importedTotal} 张到对应文档${importSuffix}`, 100, { canCancel: false });
                report(duplicateNotice
                    ? `已导入 ${importedTotal} 张，${incomplete} 张未完成。${duplicateNotice}`
                    : `已导入 ${importedTotal} 张到对应文档${importSuffix}`);
            }
            setTimeout(() => {
                if (progressToken === photoshopImportProgressToken) hidePhotoshopImportProgress();
            }, 800);
        } catch (e) {
            console.warn(failed, e);
            if (progressToken !== photoshopImportProgressToken) return;
            photoshopImportProgressToken++;
            hidePhotoshopImportProgress();
            applySkippedNodesSelection();
            if (e && e.name === 'AbortError') {
                showToast(byDocument ? '已中止导入对应文档' : '已中止 Photoshop 导入');
                return;
            }
            showToast(failed + '：' + (e.message || e));
        }
    }
    function importImagesToPhotoshop(items, options = {}) {
        return runPhotoshopImport(items, options, false);
    }

    function importImagesToPhotoshopDocument(items, options = {}) {
        return runPhotoshopImport(items, options, true);
    }

    window.preparePhotoshopImportFile = preparePhotoshopImportFile;
    window.dedupePhotoshopImportItems = dedupePhotoshopImportItems;
    window.importImagesToPhotoshop = importImagesToPhotoshop;
    window.importImagesToPhotoshopDocument = importImagesToPhotoshopDocument;
    window.importSelectedNodesImagesToPhotoshop = importSelectedNodesImagesToPhotoshop;
    window.getPhotoshopImportItemsAndSkippedNodes = getPhotoshopImportItemsAndSkippedNodes;
})();
