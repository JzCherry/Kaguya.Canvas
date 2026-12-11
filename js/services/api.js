// 辉夜姬.Canvas - AI 绘图与对话核心任务编排调度引擎 (api.js)

        const aiGenerationControllers = new Map();

        function createAbortError(message = '生成已中止') {
            const error = new Error(message);
            error.name = 'AbortError';
            error.code = 'generation_aborted';
            return error;
        }

        function throwIfSignalAborted(signal) {
            if (signal?.aborted) throw createAbortError();
        }

        function registerAIImageGenerationController(nodeId, token) {
            const controller = new AbortController();
            const control = { nodeId, token, controller, canceled: false, signal: controller.signal };
            aiGenerationControllers.set(token, control);
            return control;
        }

        function unregisterAIImageGenerationController(token) {
            aiGenerationControllers.delete(token);
        }

        function isGenerationTokenCancelled(token) {
            return !!aiGenerationControllers.get(token)?.canceled;
        }

        function isCanvasGeneratingActive() {
            if (aiGenerationControllers.size > 0) return true;
            if (!window.state || !Array.isArray(window.state.nodes)) return false;
            return window.state.nodes.some(node => {
                if (!node) return false;
                if (node.isGenerating || Number(node.activeGenerationCount || 0) > 0) return true;
                if (node.type === 'preview') {
                    if (Array.isArray(node.activeGenerationTokens) && node.activeGenerationTokens.length > 0) return true;
                    if (node.regeneratingSlots && Object.keys(node.regeneratingSlots).length > 0) return true;
                    if (Array.isArray(node.results) && node.results.some(r => r && r.type === 'pending')) return true;
                }
                return false;
            });
        }
        window.isCanvasGeneratingActive = isCanvasGeneratingActive;

        function getActiveGenerationControlsForNode(nodeId) {
            return Array.from(aiGenerationControllers.values()).filter(control => control.nodeId === nodeId);
        }

        function reconcileAINodeGenerationState(node) {
            if (!node || node.type !== 'ai') return false;
            const controls = getActiveGenerationControlsForNode(node.id);
            if (controls.length === 0) {
                const hadActiveState = !!(node.isGenerating || Number(node.activeGenerationCount || 0) > 0 || node.activeGenerationStartTime || (Array.isArray(node.activeGenerationStarts) && node.activeGenerationStarts.length > 0));
                node.isGenerating = false;
                node.activeGenerationCount = 0;
                node.activeGenerationStartTime = null;
                node.activeGenerationStarts = [];
                node.aiGenerationPhase = null;
                return hadActiveState;
            }

            const activeTokens = new Set(controls.map(control => control.token).filter(Boolean));
            if (!Array.isArray(node.activeGenerationStarts)) return false;
            const beforeCount = node.activeGenerationStarts.length;
            node.activeGenerationStarts = node.activeGenerationStarts.filter(item => item && activeTokens.has(item.token));
            if (node.activeGenerationStarts.length === beforeCount) return false;
            node.activeGenerationCount = node.activeGenerationStarts.length;
            node.activeGenerationStartTime = getLatestAINodeGenerationStartTime(node);
            node.isGenerating = node.activeGenerationCount > 0;
            if (!node.isGenerating) node.aiGenerationPhase = null;
            return true;
        }

        function buildCanceledGenerationResult() {
            return { type: 'error', content: '已中止生成', detail: '用户手动中止了本次绘图生成。' };
        }

        function cancelAIImageGeneration(nodeId) {
            const controls = getActiveGenerationControlsForNode(nodeId);
            if (controls.length === 0) {
                showToast('当前绘图节点没有可中止的生成任务');
                return false;
            }
            const tokens = new Set(controls.map(control => control.token));
            controls.forEach(control => {
                control.canceled = true;
                control.controller.abort();
            });

            const node = state.nodes.find(item => item.id === nodeId && item.type === 'ai');
            if (node) {
                node.activeGenerationStarts = Array.isArray(node.activeGenerationStarts)
                    ? node.activeGenerationStarts.filter(item => !tokens.has(item?.token))
                    : [];
                node.activeGenerationCount = Math.max(0, node.activeGenerationStarts.length);
                node.activeGenerationStartTime = getLatestAINodeGenerationStartTime(node);
                node.isGenerating = node.activeGenerationCount > 0;
                if (!node.isGenerating) {
                    node.activeGenerationTargets = null;
                }
                markNodeDirty(node.id);
            }

            const targetPreviewIds = new Set();
            controls.forEach(control => {
                if (control && control.targetPreviewId) targetPreviewIds.add(control.targetPreviewId);
            });
            state.edges
                .filter(edge => edge.source === nodeId)
                .forEach(edge => {
                    const pNode = state.nodes.find(item => item.id === edge.target && item.type === 'preview');
                    if (pNode) {
                        const hasMatchingToken = Array.isArray(pNode.activeGenerationTokens) && pNode.activeGenerationTokens.some(t => tokens.has(t));
                        const hasPending = Array.isArray(pNode.results) && pNode.results.some(item => item && item.type === 'pending');
                        if (hasMatchingToken || hasPending) targetPreviewIds.add(pNode.id);
                    }
                });

            state.nodes
                .filter(item => item && item.type === 'preview' && (targetPreviewIds.has(item.id) || (Array.isArray(item.activeGenerationTokens) && item.activeGenerationTokens.some(t => tokens.has(t)))))
                .forEach(previewNode => {
                    if (Array.isArray(previewNode.activeGenerationTokens)) {
                        previewNode.activeGenerationTokens = previewNode.activeGenerationTokens.filter(token => !tokens.has(token));
                        if (previewNode.activeGenerationTokens.length === 0) delete previewNode.activeGenerationTokens;
                    }
                    if (previewNode.regeneratingSlots) previewNode.regeneratingSlots = null;
                    previewNode.retryStatusText = '';
                    previewNode.retryStatuses = null;
                    const canceledResult = buildCanceledGenerationResult();
                    const results = Array.isArray(previewNode.results) ? previewNode.results.slice() : [];
                    if (results.length === 0 || results.every(item => item && item.type === 'pending')) {
                        previewNode.results = [canceledResult];
                    } else {
                        previewNode.results = results.map(item => item && item.type === 'pending' ? canceledResult : item);
                    }
                    previewNode.errorMessages = ['生成已中止'];
                    stopPreviewNodeTimerIfDone(previewNode);
                    markNodeDirty(previewNode.id);
                    if (typeof refreshConnectedStitchNodesForSource === 'function') refreshConnectedStitchNodesForSource(previewNode.id);
                });
            if (node) {
                node.retryStatusText = '';
                node.retryStatuses = null;
            }

            renderNodes();
            renderEdges();
            recordHistory();
            if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                window.updateCanvasGlobalGenerationStatus();
            }
            showToast('已中止当前绘图生成');
            return true;
        }

        function cancelPreviewImageGeneration(previewNodeId, resultIndex = null) {
            const previewNode = state.nodes.find(item => item.id === previewNodeId && item.type === 'preview');
            if (!previewNode) return false;

            const normalizedIndex = Number.isInteger(resultIndex)
                ? resultIndex
                : (resultIndex != null && resultIndex !== '' && Number.isInteger(parseInt(resultIndex, 10))
                    ? parseInt(resultIndex, 10)
                    : null);

            const previewTokens = new Set(
                Array.isArray(previewNode.activeGenerationTokens)
                    ? previewNode.activeGenerationTokens.filter(Boolean)
                    : []
            );

            const matchingControls = Array.from(aiGenerationControllers.values()).filter(control => {
                if (!control) return false;
                if (previewTokens.has(control.token)) return true;
                return !!(control.targetPreviewIds && control.targetPreviewIds.has(previewNodeId));
            });

            let controlsToCancel = matchingControls;
            let isSlotOnlyCancel = false;
            if (normalizedIndex !== null) {
                const slotControls = matchingControls.filter(control => control.replaceResultIndex === normalizedIndex);
                if (slotControls.length > 0) {
                    controlsToCancel = slotControls;
                    isSlotOnlyCancel = true;
                }
            }

            const canceledTokens = new Set(controlsToCancel.map(control => control.token).filter(Boolean));
            const affectedAINodeIds = new Set();

            controlsToCancel.forEach(control => {
                control.canceled = true;
                control.controller.abort();
                if (control.nodeId) affectedAINodeIds.add(control.nodeId);
            });

            if (isSlotOnlyCancel && normalizedIndex !== null) {
                if (Array.isArray(previewNode.activeGenerationTokens)) {
                    previewNode.activeGenerationTokens = previewNode.activeGenerationTokens.filter(token => !canceledTokens.has(token));
                    if (previewNode.activeGenerationTokens.length === 0) delete previewNode.activeGenerationTokens;
                }
                if (previewNode.regeneratingSlots) {
                    delete previewNode.regeneratingSlots[normalizedIndex];
                    if (Object.keys(previewNode.regeneratingSlots).length === 0) {
                        previewNode.regeneratingSlots = null;
                    }
                }
                if (Array.isArray(previewNode.results) && previewNode.results[normalizedIndex]?.type === 'pending') {
                    const nextResults = previewNode.results.slice();
                    nextResults[normalizedIndex] = buildCanceledGenerationResult();
                    previewNode.results = nextResults;
                }
            } else {
                if (Array.isArray(previewNode.activeGenerationTokens)) {
                    previewNode.activeGenerationTokens = previewNode.activeGenerationTokens.filter(token => !canceledTokens.has(token));
                    if (previewNode.activeGenerationTokens.length === 0) delete previewNode.activeGenerationTokens;
                }
                if (previewNode.regeneratingSlots) {
                    if (normalizedIndex !== null && previewNode.regeneratingSlots[normalizedIndex] != null) {
                        delete previewNode.regeneratingSlots[normalizedIndex];
                        if (Object.keys(previewNode.regeneratingSlots).length === 0) {
                            previewNode.regeneratingSlots = null;
                        }
                    } else {
                        previewNode.regeneratingSlots = null;
                    }
                }
                const canceledResult = buildCanceledGenerationResult();
                const results = Array.isArray(previewNode.results) ? previewNode.results.slice() : [];
                if (results.length === 0 || results.every(item => item && item.type === 'pending')) {
                    previewNode.results = [canceledResult];
                } else {
                    previewNode.results = results.map(item => item && item.type === 'pending' ? canceledResult : item);
                }
                previewNode.errorMessages = ['生成已中止'];
            }

            const hasRemainingTokens = Array.isArray(previewNode.activeGenerationTokens) && previewNode.activeGenerationTokens.length > 0;
            const hasRemainingSlots = !!(previewNode.regeneratingSlots && Object.keys(previewNode.regeneratingSlots).length > 0);
            if (!hasRemainingTokens && !hasRemainingSlots) {
                previewNode.isGenerating = false;
                delete previewNode.activeGenerationTokens;
                previewNode.retryStatusText = '';
                previewNode.retryStatuses = null;
            }
            stopPreviewNodeTimerIfDone(previewNode);
            markNodeDirty(previewNode.id);
            if (typeof refreshConnectedStitchNodesForSource === 'function') refreshConnectedStitchNodesForSource(previewNode.id);

            affectedAINodeIds.forEach(aiNodeId => {
                const aiNode = state.nodes.find(item => item.id === aiNodeId && item.type === 'ai');
                if (!aiNode) return;
                aiNode.activeGenerationStarts = Array.isArray(aiNode.activeGenerationStarts)
                    ? aiNode.activeGenerationStarts.filter(item => !canceledTokens.has(item?.token))
                    : [];
                aiNode.activeGenerationCount = Math.max(0, aiNode.activeGenerationStarts.length);
                aiNode.activeGenerationStartTime = getLatestAINodeGenerationStartTime(aiNode);
                aiNode.isGenerating = aiNode.activeGenerationCount > 0;
                if (!aiNode.isGenerating) {
                    aiNode.activeGenerationTargets = null;
                }
                markNodeDirty(aiNode.id);
            });

            renderNodes();
            renderEdges();
            recordHistory();
            if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                window.updateCanvasGlobalGenerationStatus();
            }
            showToast('已中止当前绘图生成');
            return true;
        }

        function collectImageResultItems(value, output = []) {
            if (!value) return output;
            if (typeof value === 'string') {
                const trimmed = value.trim();
                if (trimmed.startsWith('data:image/') || trimmed.startsWith('http') || trimmed.startsWith('/')) {
                    output.push({ url: trimmed });
                }
                return output;
            }
            if (Array.isArray(value)) {
                value.forEach(item => collectImageResultItems(item, output));
                return output;
            }
            if (typeof value !== 'object') return output;

            if (value.url || value.b64_json) output.push(value);
            if (typeof value.image_url === 'string') output.push({ url: value.image_url });
            else if (value.image_url?.url) output.push({ url: value.image_url.url });
            const inlineData = value.inlineData || value.inline_data;
            if (inlineData?.data) {
                const mimeType = inlineData.mimeType || inlineData.mime_type || 'image/png';
                output.push({ url: `data:${mimeType};base64,${inlineData.data}` });
            }
            ['data', 'output', 'result', 'results', 'images', 'choices', 'message', 'content', 'parts'].forEach(key => {
                if (value[key] !== undefined && value[key] !== value) {
                    collectImageResultItems(value[key], output);
                }
            });
            return output;
        }

        function createImageResultItem(data, fallbackPrompt = '') {
            const item = collectImageResultItems(data)[0] || {};
            const imageUrl = item.b64_json ? `data:image/png;base64,${item.b64_json}` : normalizeMookoImageUrl(item.url || '');
            if (imageUrl) {
                const result = { type: 'image', url: imageUrl };
                if (item.width || item.size) {
                    const w = item.width || (item.size || '').split('x')[0];
                    const h = item.height || (item.size || '').split('x')[1];
                    if (w && h) { result.origW = parseInt(w); result.origH = parseInt(h); }
                }
                const cost = data?.cost ?? item?.cost ?? data?.usage?.cost ?? data?.task?.cost ?? data?.task?.usage?.cost ?? data?.task?.data?.cost;
                if (cost != null) {
                    result.cost = cost;
                }
                return result;
            }
            const textContent = data?.choices?.[0]?.message?.content || data?.output_text || data?.text || fallbackPrompt;
            if (typeof textContent === 'string' && textContent.trim()) {
                const match = textContent.match(/!\[.*?\]\((.*?)\)/);
                if (match && match[1]) return { type: 'image', url: normalizeMookoImageUrl(match[1].trim()) };
                const trimmed = textContent.trim();
                if (trimmed.startsWith('data:image/') || trimmed.startsWith('http') || trimmed.startsWith('/')) return { type: 'image', url: normalizeMookoImageUrl(trimmed) };
            }
            return null;
        }

        function createImageResultItems(data, fallbackPrompt = '') {
            const items = collectImageResultItems(data);
            if (items.length > 0) {
                return items.map(item => {
                    const result = createImageResultItem({ data: [item] }, fallbackPrompt);
                    if (result) {
                        const cost = data?.cost ?? item?.cost ?? data?.usage?.cost ?? data?.task?.cost ?? data?.task?.usage?.cost ?? data?.task?.data?.cost;
                        if (cost != null) {
                            result.cost = cost;
                        }
                    }
                    return result;
                }).filter(Boolean);
            }
            const single = createImageResultItem(data, fallbackPrompt);
            return single ? [single] : [];
        }

        function parseGenerationCostValue(raw) {
            if (raw === null || raw === undefined || raw === '') return null;
            if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? raw : null;
            const cleaned = String(raw).replace(/[^\d.-]/g, '').trim();
            if (!cleaned) return null;
            const num = Number(cleaned);
            return Number.isFinite(num) && num >= 0 ? num : null;
        }

        function collectSuccessfulResponseCostMetrics(data, items) {
            const images = (Array.isArray(items) ? items : []).filter(item => item && item.type === 'image' && item.url);
            if (!images.length) return { count: 0, cost: 0, pricedCount: 0 };

            const topCost = parseGenerationCostValue(
                data?.cost ?? data?.usage?.cost ?? data?.task?.cost ?? data?.task?.usage?.cost ?? data?.task?.data?.cost
            );
            const itemCosts = images.map(img => parseGenerationCostValue(img.cost));
            const hasTopCostOnly = topCost !== null && images.length > 1 && itemCosts.every(c => c === null || Math.abs(c - topCost) < 1e-9);

            if (hasTopCostOnly) {
                return {
                    count: images.length,
                    cost: topCost,
                    pricedCount: images.length
                };
            }

            let totalCost = 0;
            let pricedCount = 0;
            itemCosts.forEach(c => {
                if (c !== null) {
                    totalCost += c;
                    pricedCount += 1;
                }
            });
            if (totalCost === 0 && topCost !== null && pricedCount === 0) {
                totalCost = topCost;
                pricedCount = images.length;
            }
            return {
                count: images.length,
                cost: Math.round(totalCost * 1e6) / 1e6,
                pricedCount
            };
        }

        async function cacheImageResultForWorkspace(result, options = {}) {
            if (!result || result.type !== 'image' || !result.url || typeof registerWorkspaceImageBlobFromUrl !== 'function') return result;
            try {
                const imageRef = await registerWorkspaceImageBlobFromUrl(result.url, {
                    imageRef: result.imageRef || '',
                    prefix: options.prefix || 'gen',
                    filename: result.filename || '',
                    onProgress: options.onProgress
                });
                if (imageRef) {
                    result.imageRef = imageRef;
                    result.sourceKind = result.sourceKind || 'generated';
                    result.sourceQuality = result.sourceQuality || 'cached';
                    delete result.downloadError;
                    delete result.downloadErrorMsg;
                    if (!result.bytes && typeof window.getWorkspaceImageResource === 'function') {
                        const resObj = window.getWorkspaceImageResource(imageRef);
                        if (resObj && resObj.size) {
                            result.bytes = Number(resObj.size) || 0;
                        }
                    }
                } else {
                    result.downloadError = true;
                    result.downloadErrorMsg = '未生成有效的资源引用';
                }
            } catch (err) {
                result.downloadError = true;
                result.downloadErrorMsg = err?.message || '下载原图失败';
                console.warn('生成图片缓存到画布资源失败：', err);
            }
            return result;
        }

        async function ensureCanvasPreviewThumbForResult(result) {
            if (!result || result.type !== 'image' || !result.url || typeof buildCanvasPreviewImage !== 'function') return result;
            try {
                const meta = {};
                // 优先从已缓存的本地 Workspace 资源生成缩略图，避免二次请求外网造成超时
                const sourceForThumb = (result.imageRef && typeof getWorkspaceImageFullUrl === 'function' ? getWorkspaceImageFullUrl(result.imageRef) : '') || result.url;
                const thumb = await buildCanvasPreviewImage(sourceForThumb, null, meta);
                result.thumb = thumb && thumb !== sourceForThumb && thumb !== result.url ? thumb : '';
                result.canvasThumbMaxSize = result.thumb ? (Number(window.CANVAS_PREVIEW_IMAGE_SIZE) || 420) : 0;
                if (meta.width && meta.height) {
                    result.origW = result.origW || meta.width;
                    result.origH = result.origH || meta.height;
                }
            } catch (e) {
                result.thumb = '';
                result.canvasThumbMaxSize = 0;
            }
            return result;
        }

        async function retryDownloadPreviewImage(nodeId, resultIndex = 0) {
            const node = state.nodes.find(n => n.id === nodeId);
            if (!node || !Array.isArray(node.results)) return;
            const res = node.results[resultIndex];
            if (!res || !res.url) return;

            node.downloadStatuses = node.downloadStatuses || {};
            node.downloadStatuses[resultIndex] = '0%';
            delete res.downloadError;
            delete res.downloadErrorMsg;
            markNodeDirty(node.id);
            renderNodes();

            try {
                await cacheImageResultForWorkspace(res, {
                    prefix: 'gen',
                    onProgress: (loaded, total) => {
                        let pct = '0%';
                        if (total > 0) {
                            pct = `${Math.round(loaded / total * 100)}%`;
                        } else {
                            pct = `${(loaded / 1024).toFixed(1)}KB`;
                        }
                        if (typeof window.updateNodeDownloadProgressDOM === 'function') {
                            window.updateNodeDownloadProgressDOM(node.id, resultIndex, pct, node);
                        } else if (node.downloadStatuses) {
                            node.downloadStatuses[resultIndex] = pct;
                            markNodeDirty(node.id);
                            renderNodes();
                        }
                    }
                });

                if (typeof window.updateNodeDownloadProgressDOM === 'function') {
                    window.updateNodeDownloadProgressDOM(node.id, resultIndex, '准备预览', node);
                } else if (node.downloadStatuses) {
                    node.downloadStatuses[resultIndex] = '准备预览';
                    markNodeDirty(node.id);
                    renderNodes();
                }

                await ensureCanvasPreviewThumbForResult(res);
                if (!res.imageRef && !res.thumb) {
                    res.downloadError = true;
                }
            } catch (e) {
                res.downloadError = true;
                res.downloadErrorMsg = e?.message || '下载失败';
            } finally {
                if (node.downloadStatuses) {
                    delete node.downloadStatuses[resultIndex];
                    if (Object.keys(node.downloadStatuses).length === 0) {
                        node.downloadStatuses = null;
                    }
                }
                markNodeDirty(node.id);
                renderNodes();
            }
        }

        function getHistoryLimit() {
            if (window.appSettings && typeof window.appSettings.maxHistoryImages === 'number') {
                return window.appSettings.maxHistoryImages;
            }
            return 100;
        }

        function pushGenerationHistoryItem(item) {
            globalHistory.unshift(item);
            const limit = getHistoryLimit();
            if (globalHistory.length > limit) globalHistory = globalHistory.slice(0, limit);
        }

        function replaceGenerationHistoryItem(id, replacementItems = []) {
            const index = globalHistory.findIndex(item => String(item.id || '') === String(id || ''));
            if (index >= 0) globalHistory.splice(index, 1, ...replacementItems);
            else globalHistory.unshift(...replacementItems);
            const limit = getHistoryLimit();
            if (globalHistory.length > limit) globalHistory = globalHistory.slice(0, limit);
        }

        let _deferredHistoryRefreshId = null;
        function scheduleHistorySidebarRefreshIdle() {
            if (!document.getElementById('history-sidebar')?.classList.contains('show')) return;
            if (_deferredHistoryRefreshId !== null) return;
            const run = () => {
                _deferredHistoryRefreshId = null;
                refreshHistorySidebarIfOpen();
            };
            if (typeof requestIdleCallback === 'function') {
                _deferredHistoryRefreshId = requestIdleCallback(run, { timeout: 600 });
            } else {
                _deferredHistoryRefreshId = setTimeout(run, 120);
            }
        }

        function refreshHistorySidebarIfOpen() {
            if (document.getElementById('history-sidebar')?.classList.contains('show')) renderHistoryList();
        }

        function formatGenerationElapsedSeconds(startTime, fallback = '0', endTime = Date.now(), roundMode = 'floor') {
            const startedAt = Number(startTime);
            const endedAt = Number(endTime);
            if (!startedAt || !Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return String(fallback);
            const elapsedMs = Math.max(0, endedAt - startedAt);
            const elapsedSeconds = roundMode === 'ceil'
                ? Math.ceil(elapsedMs / 1000)
                : Math.floor(elapsedMs / 1000);
            return String(elapsedSeconds);
        }

        function formatFinalGenerationElapsedSeconds(startTime, endTime = Date.now(), fallback = '0') {
            return formatGenerationElapsedSeconds(startTime, fallback, endTime, 'ceil');
        }

        function hasOtherActiveSlotController(previewNodeId, slotIndex, excludeToken = null) {
            if (!previewNodeId || slotIndex == null) return false;
            for (const control of aiGenerationControllers.values()) {
                if (!control || control.canceled) continue;
                if (excludeToken && control.token === excludeToken) continue;
                if (control.targetPreviewIds?.has(previewNodeId) && control.replaceResultIndex === slotIndex) {
                    return true;
                }
            }
            return false;
        }

        function clearPreviewRegeneratingSlot(pn, slotIndex, excludeToken = null) {
            if (!pn || !pn.regeneratingSlots || slotIndex == null) return;
            if (hasOtherActiveSlotController(pn.id, slotIndex, excludeToken)) return;
            delete pn.regeneratingSlots[slotIndex];
            if (Object.keys(pn.regeneratingSlots).length === 0) {
                pn.regeneratingSlots = null;
            }
        }

        function hasPreviewNodeActiveWork(node) {
            if (!node || node.type !== 'preview') return false;
            if (Array.isArray(node.activeGenerationTokens) && node.activeGenerationTokens.length > 0) return true;
            if (node.regeneratingSlots && Object.keys(node.regeneratingSlots).length > 0) return true;
            return Array.isArray(node.results) && node.results.some(item => item && item.type === 'pending');
        }

        function stopPreviewNodeTimerIfDone(node, endTime = Date.now(), forceClean = false) {
            if (!node || node.type !== 'preview') return false;
            if (forceClean) {
                if (node.regeneratingSlots) {
                    node.regeneratingSlots = null;
                }
                if (Array.isArray(node.activeGenerationTokens)) {
                    node.activeGenerationTokens = [];
                }
                if (Array.isArray(node.results)) {
                    node.results = node.results.filter(item => item && item.type !== 'pending');
                }
            }
            if (hasPreviewNodeActiveWork(node)) return false;
            if (node.isGenerating && node.startTime) {
                node.timeTaken = formatFinalGenerationElapsedSeconds(node.startTime, endTime, node.timeTaken || '0');
            }
            node.isGenerating = false;
            node.pendingStartTime = null;
            node.generationPhase = null;
            return true;
        }

        // 生成计时器：仅在画布上确有节点处于生成态时才逐秒轮转。
        // 原实现是常驻 setInterval，即使画布空闲也会每秒遍历全部节点并做多次 DOM 查询。
        let generationTickTimer = null;
        let generationTickDeferredDuringInteraction = false;

        function isCanvasViewportInteracting() {
            const mode = window.state?.interaction?.mode;
            if (mode === 'panning' || mode === 'dragging_node' || mode === 'resizing' || mode === 'pinching') {
                return true;
            }
            const vp = window.viewport || document.getElementById('canvas-viewport');
            if (!vp) return false;
            return vp.classList.contains('is-panning')
                || vp.classList.contains('is-zooming')
                || vp.classList.contains('is-dragging-node');
        }

        function hasActiveGeneratingNode() {
            return Array.isArray(state.nodes) && state.nodes.some(node =>
                node && node.isGenerating && (node.type === 'preview' || node.type === 'ai'));
        }

        function runGenerationTick() {
            if (isCanvasViewportInteracting()) {
                generationTickDeferredDuringInteraction = true;
                return;
            }
            generationTickDeferredDuringInteraction = false;

            let previewNeedsRender = false;

            state.nodes.forEach(node => {
                if (node.isGenerating && node.type === 'preview') {
                    if (stopPreviewNodeTimerIfDone(node)) {
                        markNodeDirty(node.id);
                        previewNeedsRender = true;
                        return;
                    }
                    if (node.startTime) {
                        const elapsed = formatGenerationElapsedSeconds(node.startTime);
                        const timerEl = document.getElementById(`timer-${node.id}`);
                        if (timerEl && timerEl.textContent !== elapsed) {
                            timerEl.textContent = elapsed;
                        }
                    }
                    const nodeEl = document.getElementById(node.id);
                    if (nodeEl) {
                        const previewTimerEls = nodeEl.querySelectorAll('[data-preview-timer]');
                        previewTimerEls.forEach(item => {
                            const startedAt = Number(item.dataset.startTime);
                            if (!startedAt) return;
                            const itemElapsed = formatGenerationElapsedSeconds(startedAt);
                            if (item.textContent !== itemElapsed) item.textContent = itemElapsed;
                        });
                    }
                }
                if (node.isGenerating && node.type === 'ai') {
                    if (reconcileAINodeGenerationState(node)) {
                        if (!(typeof updateAINodeGenerationUIInPlace === 'function' && updateAINodeGenerationUIInPlace(node))) {
                            markNodeDirty(node.id);
                            renderNodes();
                        }
                        if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                            window.updateCanvasGlobalGenerationStatus();
                        }
                        return;
                    }
                    const activeStartTime = getLatestAINodeGenerationStartTime(node);
                    if (!activeStartTime) {
                        node.isGenerating = false;
                        node.activeGenerationCount = 0;
                        node.activeGenerationStartTime = null;
                        node.activeGenerationStarts = [];
                        node.aiGenerationPhase = null;
                        if (!(typeof updateAINodeGenerationUIInPlace === 'function' && updateAINodeGenerationUIInPlace(node))) {
                            markNodeDirty(node.id);
                            renderNodes();
                        }
                        if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                            window.updateCanvasGlobalGenerationStatus();
                        }
                        return;
                    }
                    const elapsed = formatGenerationElapsedSeconds(activeStartTime);
                    const timerEl = document.getElementById(`ai-timer-${node.id}`);
                    if (timerEl && timerEl.textContent !== elapsed) {
                        timerEl.textContent = elapsed;
                    }
                    if (typeof window.updateAINodeBadgesInPlace === 'function') {
                        window.updateAINodeBadgesInPlace(node);
                    }
                }
            });

            if (previewNeedsRender) {
                renderNodes();
                return;
            }

            if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                window.updateCanvasGlobalGenerationStatus();
            }
            if (!hasActiveGeneratingNode()) {
                clearInterval(generationTickTimer);
                generationTickTimer = null;
                generationTickDeferredDuringInteraction = false;
            }
        }

        function flushGenerationTickIfNeeded() {
            if (!generationTickDeferredDuringInteraction) return;
            if (!hasActiveGeneratingNode()) {
                generationTickDeferredDuringInteraction = false;
                return;
            }
            generationTickDeferredDuringInteraction = false;
            runGenerationTick();
        }
        window.flushGenerationTickIfNeeded = flushGenerationTickIfNeeded;

        function ensureGenerationTicker() {
            if (generationTickTimer !== null) return;
            if (!hasActiveGeneratingNode()) return;
            generationTickTimer = setInterval(runGenerationTick, 500);
        }
        window.ensureGenerationTicker = ensureGenerationTicker;

        function beginAINodeGeneration(node) {
            const activeCount = Math.max(0, Number(node.activeGenerationCount || 0));
            const startedAt = Date.now();
            const token = `${startedAt}_${Math.random().toString(36).slice(2, 8)}`;
            const legacyStartTime = Number(node.activeGenerationStartTime || 0);
            const activeStarts = Array.isArray(node.activeGenerationStarts)
                ? node.activeGenerationStarts
                : (activeCount > 0 && legacyStartTime && Number.isFinite(legacyStartTime)
                    ? [{ token: `legacy_${legacyStartTime}`, startTime: legacyStartTime }]
                    : []);
            node.activeGenerationStarts = activeStarts
                .filter(item => item && Number.isFinite(Number(item.startTime)))
                .concat([{ token, startTime: startedAt }]);
            node.activeGenerationCount = activeCount + 1;
            node.activeGenerationStartTime = startedAt;
            node.aiGenerationPhase = 'submitting';
            node.isGenerating = true;
            ensureGenerationTicker();
            if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                window.updateCanvasGlobalGenerationStatus();
            }
            return token;
        }

        function getLatestAINodeGenerationStartTime(node) {
            if (!node) return null;
            const activeStarts = Array.isArray(node.activeGenerationStarts)
                ? node.activeGenerationStarts
                    .map(item => Number(item?.startTime))
                    .filter(startTime => startTime && Number.isFinite(startTime))
                : [];
            if (activeStarts.length > 0) return Math.max(...activeStarts);
            return node.activeGenerationStartTime || null;
        }

        function finishAINodeGeneration(node, token = null) {
            let remainingStartCount = null;
            if (Array.isArray(node.activeGenerationStarts)) {
                node.activeGenerationStarts = token
                    ? node.activeGenerationStarts.filter(item => item?.token !== token)
                    : node.activeGenerationStarts.slice(0, -1);
                remainingStartCount = node.activeGenerationStarts.length;
            }
            const activeCount = remainingStartCount == null
                ? Math.max(0, Number(node.activeGenerationCount || 1) - 1)
                : Math.max(0, remainingStartCount);
            node.activeGenerationCount = activeCount;
            if (activeCount === 0) {
                node.isGenerating = false;
                node.activeGenerationStartTime = null;
                node.activeGenerationStarts = [];
                node.aiGenerationPhase = null;
                node.activeGenerationTargets = null;
            } else {
                node.activeGenerationStartTime = getLatestAINodeGenerationStartTime(node);
            }
            if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                window.updateCanvasGlobalGenerationStatus();
            }
        }

        function beginPreviewNodeGeneration(pn, token) {
            if (!pn || !token) return;
            const tokens = Array.isArray(pn.activeGenerationTokens)
                ? pn.activeGenerationTokens.filter(Boolean)
                : [];
            if (!tokens.includes(token)) tokens.push(token);
            pn.activeGenerationTokens = tokens;
            ensureGenerationTicker();
        }

        function parseFriendlyErrorMessage(error) {
            if (!error) return '发生未知错误';
            let message = typeof error === 'string' ? error : (error.message || error.error || JSON.stringify(error));
            if (typeof message !== 'string') message = String(message);

            if (/SslStream|HttpRequestException.*SSL|EOF or 0 bytes|unexpected EOF|SSL connection could not be established|CERT_/i.test(message)) {
                return '网络连接中断 (SSL/TLS 握手终止)';
            }
            if (/ETIMEDOUT|timeout|Timed out|request_timeout/i.test(message)) {
                return '网络请求超时 (目标服务器未响应)';
            }
            if (/ECONNREFUSED|Failed to fetch|NetworkError|ENOTFOUND|getaddrinfo/i.test(message)) {
                return '无法连接到服务器 (网络中断或连接被拒绝)';
            }
            if (/ECONNRESET|socket hang up|Connection reset|ResponseEnded|ended prematurely/i.test(message)) {
                return '网络连接被重置 (服务器或代理断开)';
            }
            if (/401|403|Unauthorized|Forbidden|Invalid Key|invalid_api_key/i.test(message)) {
                return '鉴权失败 (API Key 无效或超限)';
            }
            if (/429|rate_limit|rate limit/i.test(message)) {
                return '请求过于频繁 (触发速率限制)';
            }
            if (/500|502|503|504|Bad Gateway|Internal Server Error|Service Unavailable/i.test(message)) {
                return '服务器内部或网关异常 (50x Error)';
            }

            const cleanMsg = message.split('\n')[0].split('\r')[0].trim();
            return cleanMsg.length > 70 ? cleanMsg.substring(0, 67) + '...' : cleanMsg || '生成请求失败';
        }

        function markImageTaskIdReceived(sourceNode, previewNode = null, taskId = null, taskParams = {}) {
            let shouldRender = false;
            if (sourceNode && sourceNode.isGenerating && sourceNode.aiGenerationPhase !== 'generating') {
                sourceNode.aiGenerationPhase = 'generating';
                if (!(typeof window.updateAINodeGenerationPhaseInPlace === 'function' && window.updateAINodeGenerationPhaseInPlace(sourceNode))) {
                    markNodeDirty(sourceNode.id);
                    shouldRender = true;
                }
            }
            if (previewNode) {
                if (previewNode.isGenerating && previewNode.generationPhase !== 'generating') {
                    previewNode.generationPhase = 'generating';
                    if (!(typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function' && window.updatePreviewNodeGenerationPhaseInPlace(previewNode, 'generating'))) {
                        markNodeDirty(previewNode.id);
                        shouldRender = true;
                    }
                }
                if (taskId) {
                    const strTaskId = String(taskId);
                    previewNode.lastTaskId = strTaskId;
                    previewNode.pendingTaskInfo = {
                        taskId: strTaskId,
                        baseUrl: taskParams.pollBaseUrl || taskParams.endpoint,
                        headers: taskParams.headers || {},
                        createdAt: Date.now()
                    };
                }
            }
            if (shouldRender) renderNodes();
        }

        async function fetchImageByTaskId(nodeId, explicitTaskId = null, targetIndex = null) {
            const node = (state.nodes || []).find(n => n && n.id === nodeId);
            if (!node) return false;

            const effectiveConfig = typeof getEffectiveApiConfig === 'function' ? getEffectiveApiConfig() : null;
            let taskId = explicitTaskId || node.pendingTaskInfo?.taskId || node.lastTaskId;
            let baseUrl = node.pendingTaskInfo?.baseUrl || effectiveConfig?.baseUrl || window.aiConfig?.baseUrl;
            let headers = { ...(node.pendingTaskInfo?.headers || {}) };
            if (!headers['Authorization'] && !headers['authorization']) {
                const key = effectiveConfig?.apiKey || window.aiConfig?.apiKey;
                if (key) headers['Authorization'] = `Bearer ${key.trim()}`;
            }

            if (!taskId) {
                const inputId = prompt("请输入要重新拉取图片的 Task ID (任务 ID)：", "");
                if (!inputId || !inputId.trim()) return false;
                taskId = inputId.trim();
            }

            node.lastTaskId = taskId;
            node.isGenerating = true;
            node.generationPhase = 'generating';
            node.errorMessages = [];
            delete node.friendlyErrorMsg;
            ensureGenerationTicker();
            markNodeDirty(node.id);
            renderNodes();

            if (typeof showToast === 'function') showToast(`正在根据 Task ID [${taskId}] 重新拉取图片...`, 'info');

            try {
                const result = await pollOpenAIImageTask(String(taskId), baseUrl, headers, {
                    timeoutMs: 1000000,
                    maxPollAttempts: 300,
                    pollInterval: 2500,
                    onRetryStatus: (statusInfo) => {
                        setNodeGenerationRetryStatus(node, null, null, statusInfo);
                    }
                });

                let imageItems = [];
                if (typeof createImageResultItems === 'function') {
                    imageItems = createImageResultItems(result);
                }
                if ((!imageItems || imageItems.length === 0) && typeof extractGeminiResultItems === 'function') {
                    imageItems = extractGeminiResultItems(result);
                }
                if (!imageItems || imageItems.length === 0) {
                    const directItems = collectImageResultItems(result);
                    imageItems = (directItems || []).map(item => {
                        if (item && item.type === 'image') return item;
                        const imageUrl = item.b64_json ? `data:image/png;base64,${item.b64_json}` : (typeof normalizeMookoImageUrl === 'function' ? normalizeMookoImageUrl(item.url || '') : (item.url || ''));
                        return imageUrl ? { type: 'image', url: imageUrl } : null;
                    }).filter(Boolean);
                }

                if (!imageItems || imageItems.length === 0) {
                    throw new Error('已获取到任务响应，但未解析到有效的图片结果数据');
                }

                node.generationPhase = 'downloading';
                node.downloadStatuses = node.downloadStatuses || {};
                markNodeDirty(node.id);
                renderNodes();

                for (let i = 0; i < imageItems.length; i++) {
                    const item = imageItems[i];
                    if (item && item.type === 'image') {
                        const slotIdx = (targetIndex != null && Number.isInteger(targetIndex)) ? targetIndex : i;
                        const ext = typeof getImageExtensionFromUrl === 'function'
                            ? getImageExtensionFromUrl(item.url, 'png')
                            : 'png';
                        if (!item.filename) {
                            item.filename = `AI_Gen_Task_${taskId}_${slotIdx}.${ext}`;
                        }
                        node.downloadStatuses[slotIdx] = '0%';
                        if (typeof cacheImageResultForWorkspace === 'function') {
                            await cacheImageResultForWorkspace(item, {
                                prefix: 'gen',
                                onProgress: (loaded, total) => {
                                    let pct = '0%';
                                    if (total > 0) {
                                        pct = `${Math.round(loaded / total * 100)}%`;
                                    } else {
                                        pct = `${(loaded / 1024).toFixed(1)}KB`;
                                    }
                                    if (typeof window.updateNodeDownloadProgressDOM === 'function') {
                                        window.updateNodeDownloadProgressDOM(node.id, slotIdx, pct, node);
                                    } else if (node.downloadStatuses) {
                                        node.downloadStatuses[slotIdx] = pct;
                                        markNodeDirty(node.id);
                                        renderNodes();
                                    }
                                }
                            });
                        }
                        if (typeof ensureCanvasPreviewThumbForResult === 'function') {
                            await ensureCanvasPreviewThumbForResult(item);
                        }
                    }
                }

                setNodeGenerationRetryStatus(node, null, null, { type: 'reset' });
                delete node.pendingTaskInfo;
                node.isGenerating = false;
                delete node.generationPhase;
                delete node.downloadStatuses;
                if (node.regeneratingSlots) delete node.regeneratingSlots;

                if (!Array.isArray(node.results)) node.results = [];
                if (targetIndex != null && Number.isInteger(targetIndex) && imageItems.length === 1) {
                    const prevCustomFilename = node.results[targetIndex]?.customFilename || '';
                    if (prevCustomFilename) imageItems[0].customFilename = prevCustomFilename;
                    node.results[targetIndex] = imageItems[0];
                } else {
                    const hasOnlyErrorOrPending = node.results.length === 0 || node.results.every(r => !r || r.type === 'pending' || r.type === 'error');
                    if (hasOnlyErrorOrPending) {
                        node.results = imageItems;
                    } else {
                        let nextResults = node.results.filter(r => r && r.type !== 'pending' && r.type !== 'error');
                        imageItems.forEach(item => {
                            nextResults.push(item);
                        });
                        node.results = nextResults;
                    }
                }

                markNodeDirty(node.id);
                renderNodes();
                if (typeof window.recordSuccessfulImageGeneration === 'function') {
                    window.recordSuccessfulImageGeneration(collectSuccessfulResponseCostMetrics(result, imageItems));
                }
                if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                    window.updateCanvasGlobalGenerationStatus();
                }
                if (typeof showToast === 'function') showToast(`获取成功！已提取 Task ID [${taskId}] 的生成结果`, 'success');
                return true;
            } catch (err) {
                if (node.downloadStatuses) delete node.downloadStatuses;
                if (node.regeneratingSlots) delete node.regeneratingSlots;
                setNodeGenerationRetryStatus(node, null, null, { type: 'reset' });
                node.isGenerating = false;
                delete node.generationPhase;
                const rawMsg = err?.message || String(err);
                const friendlyMsg = typeof parseFriendlyErrorMessage === 'function' ? parseFriendlyErrorMessage(err) : rawMsg;
                node.errorMessages = [rawMsg];
                node.friendlyErrorMsg = friendlyMsg;
                node.pendingTaskInfo = { taskId: String(taskId), baseUrl, headers, createdAt: Date.now() };
                markNodeDirty(node.id);
                renderNodes();
                if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                    window.updateCanvasGlobalGenerationStatus();
                }
                if (typeof showToast === 'function') showToast(`根据 Task ID 获取失败: ${friendlyMsg}`, 'danger');
                return false;
            }
        }

        async function reconnectPreviewPendingTask(nodeId) {
            return await fetchImageByTaskId(nodeId);
        }

        function finishPreviewNodeGeneration(pn, token) {
            if (!pn || !Array.isArray(pn.activeGenerationTokens)) return;
            pn.activeGenerationTokens = token
                ? pn.activeGenerationTokens.filter(item => item !== token)
                : [];
            if (pn.activeGenerationTokens.length === 0) delete pn.activeGenerationTokens;
        }

        window.formatGenerationElapsedSeconds = formatGenerationElapsedSeconds;
        window.getLatestAINodeGenerationStartTime = getLatestAINodeGenerationStartTime;

        // === 处理对话发送逻辑 (含上游上下文与多模态参考图支持) ===
        async function sendChatMessage(nodeId) {
            const node = state.nodes.find(n => n.id === nodeId);
            if (!node || node.isGenerating) return;
            delete node.userManualSize;
            if (!Array.isArray(node.messages)) node.messages = [];
            
            const inputEl = document.getElementById(`chat-input-${nodeId}`);
            if (!inputEl) return;
            const rawText = normalizeLegacyPromptRefs(serializePromptRichText(inputEl)).trim();
            const displayText = getPromptDisplayText(rawText).trim();
            if (!displayText) { showToast("不能发送空消息"); return; }
            
            const currentModelRef = node.model || localStorage.getItem('chat_model') || getDefaultReverseModel() || aiConfig.defaultModel;
            const apiConfig = getEffectiveApiConfig(currentModelRef);
            const currentModel = apiConfig.modelId || resolveModelIdForApi(currentModelRef);
            const effectiveKey = apiConfig.apiKey;
            if (!effectiveKey) { showToast("请先配置 API KEY"); openModal('api-modal'); return; }

            // 1. 同步上游直连参考图
            const syncedRefs = typeof syncNodeOrderedReferenceImages === 'function'
                ? syncNodeOrderedReferenceImages(node, { includeParallelInputs: false })
                : (node.orderedRefImages || []);

            // 2. 收集上游直连节点中的文本（如物品设定、角色背景、提示词等）
            const inEdges = state.edges.filter(e => e.target === nodeId && (!e.targetPort || e.targetPort === 'input'));
            const directSources = inEdges.map(e => state.nodes.find(n => n.id === e.source)).filter(Boolean);
            
            // 若上游包含文件夹节点，静默刷新
            const inputFolderNodes = directSources.filter(s => s.type === 'folder');
            if (inputFolderNodes.length > 0 && typeof refreshFolderNodeImages === 'function') {
                await Promise.all(inputFolderNodes.map(fn => refreshFolderNodeImages(fn, { silent: true })));
            }

            const upstreamTexts = [];
            directSources.forEach(src => {
                if (src.type === 'group') {
                    const groupChildren = state.nodes.filter(n => n.groupId === src.id);
                    groupChildren.forEach(c => {
                        const txt = typeof getNodeOutputText === 'function' ? getNodeOutputText(c) : (c.content || '');
                        if (txt && txt.trim()) upstreamTexts.push(txt.trim());
                    });
                } else {
                    const txt = typeof getNodeOutputText === 'function' ? getNodeOutputText(src) : (src.content || '');
                    if (txt && txt.trim()) upstreamTexts.push(txt.trim());
                }
            });

            // 3. 追加用户消息并更新界面状态
            node.messages.push({ role: 'user', content: rawText, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
            node.chatDraft = '';
            node.isGenerating = true;
            markNodeDirty(node.id);
            renderNodes(); 
            recordHistory();

            try {
                // 4. 将所有参考图统一安全转换为 Data URL (Base64)
                const rawImageUrls = (syncedRefs || []).map(ref => {
                    if (!ref) return '';
                    if (typeof ref === 'string') return ref;
                    return typeof getReferenceImageUrl === 'function' ? getReferenceImageUrl(ref) : (ref.url || ref.thumb || '');
                }).filter(Boolean);

                const visionUrls = (await Promise.all(
                    rawImageUrls.map(url => prepareVisionImageUrl(url, node))
                )).filter(Boolean);

                let endpoint = apiConfig.baseUrl.trim();
                if (!endpoint.startsWith('http')) endpoint = 'https://' + endpoint;
                const headers = { 'Content-Type': 'application/json' };
                const urlLower = String(apiConfig.baseUrl || '').toLowerCase();
                const isOfficialGemini = apiConfig.apiType === 'gemini' && (urlLower.includes('googleapis.com') || urlLower.includes('google.dev') || !urlLower);
                if (isOfficialGemini) {
                    headers['x-goog-api-key'] = effectiveKey;
                } else if (apiConfig.apiType === 'gemini') {
                    headers['Authorization'] = `Bearer ${effectiveKey}`;
                    headers['x-goog-api-key'] = effectiveKey;
                } else {
                    headers['Authorization'] = `Bearer ${effectiveKey}`;
                }
                let baseFetchOptions = { method: 'POST', headers };
                
                const historyCount = parseInt(node.historyCount, 10) || 3;
                const recentMsgs = node.messages.slice(-(historyCount * 2 + 1));
                const systemPromptHeader = upstreamTexts.length > 0
                    ? `[画布关联上下文 / 上游物品与角色设定]\n${upstreamTexts.join('\n---\n')}`
                    : '';

                if (apiConfig.apiType === 'gemini') {
                    const gEnd = buildGeminiGenerateContentEndpoint(endpoint, currentModel);

                    const contents = [];
                    // 若有上游文本设定，作为前置对话或系统提示注入
                    if (systemPromptHeader) {
                        contents.push({
                            role: 'user',
                            parts: [{ text: `你是一个智能助手。请参考以下画布中连线上游传入的上下文设定（包括角色、物品与世界观背景）：\n\n${systemPromptHeader}` }]
                        });
                        contents.push({
                            role: 'model',
                            parts: [{ text: '好的，我已经理解画布上游关联的物品与角色设定。在接下来的对话中我将结合这些设定与参考图为你提供协助。' }]
                        });
                    }

                    recentMsgs.forEach((m, idx) => {
                        const msgText = getPromptDisplayText(normalizeLegacyPromptRefs(m.content || ''));
                        const isLatest = idx === recentMsgs.length - 1;
                        const parts = [{ text: msgText }];

                        // 仅在最新消息中附加视觉参考图
                        if (isLatest && visionUrls.length > 0) {
                            visionUrls.forEach(vUrl => {
                                if (vUrl && vUrl.startsWith('data:')) {
                                    const head = vUrl.split(',')[0] || '';
                                    const mimeType = head.split(';')[0].replace('data:', '') || 'image/png';
                                    const base64Data = vUrl.split(',')[1] || '';
                                    if (base64Data) {
                                        parts.push({ inlineData: { mimeType, data: base64Data } });
                                    }
                                } else if (vUrl) {
                                    parts.push({ text: `[参考图: ${vUrl}]` });
                                }
                            });
                        }

                        contents.push({
                            role: m.role === 'user' ? 'user' : 'model',
                            parts: parts
                        });
                    });
                    
                    const payload = { contents: contents };
                    const data = await fetchAIResult(gEnd, { ...baseFetchOptions, body: JSON.stringify(payload), timeoutMs: 1000000 });
                    const geminiItems = typeof extractGeminiResultItems === 'function' ? extractGeminiResultItems(data) : [];
                    if (geminiItems.length > 0 && typeof window.recordSuccessfulImageGeneration === 'function') {
                        window.recordSuccessfulImageGeneration(collectSuccessfulResponseCostMetrics(data, geminiItems));
                    }
                    const reply = geminiResultsToChatContent(data);
                    node.messages.push({ role: 'ai', content: reply, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
                    
                } else {
                    const isMookoEndpoint = isMookoBaseUrl(endpoint);
                    const isTangguoEndpoint = isTangguoBaseUrl(endpoint);
                    const useTangguoChatImage = isTangguoEndpoint && shouldUseTangguoChatImageEndpoint(currentModel, visionUrls);
                    const useGPTImageFormat = shouldUseGPTImageFormat(currentModel, apiConfig.apiType) && !useTangguoChatImage;
                    let oEnd = useGPTImageFormat
                        ? buildOpenAIImageEndpoint(endpoint, (visionUrls && visionUrls.length > 0) ? 'edit' : 'generate')
                        : buildOpenAIChatEndpoint(endpoint);

                    if (useTangguoChatImage) {
                        const payload = buildTangguoChatImagePayload(currentModel, displayText, visionUrls, node);
                        const data = await fetchAIResult(oEnd, { ...baseFetchOptions, body: JSON.stringify(payload), timeoutMs: 1000000 });
                        const resultItem = createImageResultItem(data, displayText);
                        if (resultItem?.type === 'image' && typeof window.recordSuccessfulImageGeneration === 'function') {
                            window.recordSuccessfulImageGeneration(collectSuccessfulResponseCostMetrics(data, [resultItem]));
                        }
                        const reply = resultItem?.type === 'image'
                            ? `![generated image](${resultItem.url})`
                            : (data.choices?.[0]?.message?.content || '无返回内容');
                        node.messages.push({ role: 'ai', content: reply, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
                    } else if (useGPTImageFormat) {
                        const mookoPayloadRefs = isMookoEndpoint
                            ? await getMookoPayloadRefs(currentModel, visionUrls)
                            : visionUrls;
                        const payload = isMookoEndpoint
                            ? buildMookoImagePayload(currentModel, displayText, mookoPayloadRefs, {
                                "n": 1,
                                size: '1K',
                                aspectRatio: 'Auto',
                                responseFormat: isMookoGPTImage2ProModel(currentModel) ? 'url' : '',
                                quality: isMookoGPTImage2ProModel(currentModel) ? getMookoProImageQuality(currentModel, '1K', node.imageQuality) : '',
                                background: node.imageBackground || 'auto',
                                moderation: isMookoGPTImage2ProModel(currentModel) ? 'auto' : ''
                            })
                            : (() => {
                                const p = buildOpenAIImagePayload(currentModel, displayText, {
                                    "n": 1,
                                    size: getUnifiedImageSizeValue(currentModel, '1k', 'Auto'),
                                    outputFormat: 'png',
                                    background: node.imageBackground || 'auto'
                                });
                                if (visionUrls && visionUrls.length > 0) {
                                    p.image = visionUrls;
                                }
                                return p;
                            })();
                        const data = isMookoEndpoint
                            ? await fetchAIResult(buildMookoImageEndpoint(endpoint, currentModel, visionUrls), { ...baseFetchOptions, body: JSON.stringify(payload), timeoutMs: 1000000 })
                            : (String(currentModel).toLowerCase().includes('gpt-image')
                                ? await submitAsyncImageTask(oEnd, payload, baseFetchOptions.headers, oEnd, { timeoutMs: 1000000 })
                                : await fetchAIResult(oEnd, { ...baseFetchOptions, body: JSON.stringify(payload), timeoutMs: 1000000 }));
                        const resultItem = createImageResultItem(data, displayText);
                        if (resultItem?.type === 'image' && typeof window.recordSuccessfulImageGeneration === 'function') {
                            window.recordSuccessfulImageGeneration(collectSuccessfulResponseCostMetrics(data, [resultItem]));
                        }
                        const reply = resultItem?.type === 'image' ? `![generated image](${resultItem.url})` : '无返回内容';
                        node.messages.push({ role: 'ai', content: reply, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
                    } else {
                        const messages = [];
                        if (systemPromptHeader) {
                            messages.push({
                                role: 'system',
                                content: `你是一个智能助手。请结合画布中连线上游传入的上下文设定（包括物品、角色与世界观描述）回答用户：\n\n${systemPromptHeader}`
                            });
                        }

                        recentMsgs.forEach((m, idx) => {
                            let textContent = getPromptDisplayText(normalizeLegacyPromptRefs(m.content || ''));
                            const isLatest = idx === recentMsgs.length - 1;
                            let contentObj;

                            if (isLatest && visionUrls.length > 0) {
                                contentObj = [{ type: "text", text: textContent }];
                                visionUrls.forEach(vUrl => {
                                    contentObj.push({ type: "image_url", image_url: { url: vUrl } });
                                });
                            } else {
                                contentObj = textContent;
                            }

                            messages.push({
                                role: m.role === 'user' ? 'user' : 'assistant',
                                content: contentObj
                            });
                        });
                        
                        const payload = { model: currentModel, messages: messages };
                        if (isMookoEndpoint && isMookoChatImageModel(currentModel)) payload.stream = true;
                        const data = await fetchAIResult(oEnd, { ...baseFetchOptions, body: JSON.stringify(payload), timeoutMs: 1000000 });
                        const reply = data.choices?.[0]?.message?.content || '无返回内容';
                        node.messages.push({ role: 'ai', content: reply, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
                    }
                }
            } catch (error) {
                let errorMsg = error.message;
                if (errorMsg === 'Failed to fetch' || error.name === 'TypeError') errorMsg = "请求被拦截(CORS)或网络无效。";
                node.messages.push({ role: 'system', content: `发送失败: ${errorMsg}\n\n详细信息: ${error.stack || error}`, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
                showToast("对话请求发生错误");
            } finally {
                node.isGenerating = false;
                markNodeDirty(node.id);
                renderNodes();
                recordHistory();
            }
        }

        function yieldToPaintFrame() {
            return new Promise(resolve => {
                let done = false;
                const finish = () => {
                    if (done) return;
                    done = true;
                    resolve();
                };
                const fallbackTimer = setTimeout(finish, 34);
                if (typeof requestAnimationFrame === 'function' && !document.hidden) {
                    requestAnimationFrame(() => {
                        clearTimeout(fallbackTimer);
                        setTimeout(finish, 0);
                    });
                } else {
                    clearTimeout(fallbackTimer);
                    setTimeout(finish, 0);
                }
            });
        }

        async function runGenerationWaitCountdown(aiNode, generationControl, waitTimeSec, targetPreviewNodes) {
            const durationMs = waitTimeSec * 1000;
            const startTime = Date.now();
            
            let needsInitialRender = false;
            if (aiNode) {
                aiNode.aiGenerationPhase = 'waiting';
                aiNode.waitingRemainingSec = waitTimeSec;
                if (!(typeof window.updateAINodeGenerationPhaseInPlace === 'function' && window.updateAINodeGenerationPhaseInPlace(aiNode))) {
                    markNodeDirty(aiNode.id);
                    needsInitialRender = true;
                }
            }
            targetPreviewNodes.forEach(pn => {
                pn.generationPhase = 'waiting';
                pn.waitingRemainingSec = waitTimeSec;
                if (!(typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function' && window.updatePreviewNodeGenerationPhaseInPlace(pn, 'waiting'))) {
                    markNodeDirty(pn.id);
                    needsInitialRender = true;
                }
            });
            if (needsInitialRender) {
                renderNodes(); renderEdges();
            }
            
            while (Date.now() - startTime < durationMs) {
                if (generationControl.canceled || generationControl.signal?.aborted) {
                    const aiHasOtherControls = aiNode && getActiveGenerationControlsForNode(aiNode.id)
                        .some(c => c && !c.canceled && c.token !== generationControl.token);
                    if (aiNode && !aiHasOtherControls) {
                        delete aiNode.waitingRemainingSec;
                        if (aiNode.aiGenerationPhase === 'waiting') aiNode.aiGenerationPhase = null;
                    }
                    targetPreviewNodes.forEach(pn => {
                        const pnHasOtherTokens = Array.isArray(pn.activeGenerationTokens)
                            && pn.activeGenerationTokens.some(t => t && t !== generationControl.token);
                        if (!pnHasOtherTokens) delete pn.waitingRemainingSec;
                    });
                    return true;
                }
                
                const elapsedMs = Date.now() - startTime;
                const remainingSec = Math.max(1, Math.ceil((durationMs - elapsedMs) / 1000));
                
                let changed = false;
                if (aiNode && aiNode.waitingRemainingSec !== remainingSec) {
                    aiNode.waitingRemainingSec = remainingSec;
                    if (!(typeof window.updateAINodeGenerationPhaseInPlace === 'function' && window.updateAINodeGenerationPhaseInPlace(aiNode))) {
                        changed = true;
                        markNodeDirty(aiNode.id);
                    }
                }
                targetPreviewNodes.forEach(pn => {
                    if (pn.waitingRemainingSec !== remainingSec) {
                        pn.waitingRemainingSec = remainingSec;
                        if (!(typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function' && window.updatePreviewNodeGenerationPhaseInPlace(pn, 'waiting'))) {
                            changed = true;
                            markNodeDirty(pn.id);
                        }
                    }
                });
                if (changed) {
                    renderNodes();
                }
                
                await new Promise(r => setTimeout(r, 100));
            }
            
            if (generationControl.canceled || generationControl.signal?.aborted) {
                const aiHasOtherControls = aiNode && getActiveGenerationControlsForNode(aiNode.id)
                    .some(c => c && !c.canceled && c.token !== generationControl.token);
                if (aiNode && !aiHasOtherControls) {
                    delete aiNode.waitingRemainingSec;
                    if (aiNode.aiGenerationPhase === 'waiting') aiNode.aiGenerationPhase = null;
                }
                targetPreviewNodes.forEach(pn => {
                    const pnHasOtherTokens = Array.isArray(pn.activeGenerationTokens)
                        && pn.activeGenerationTokens.some(t => t && t !== generationControl.token);
                    if (!pnHasOtherTokens) delete pn.waitingRemainingSec;
                });
                return true;
            }
            
            if (aiNode) {
                delete aiNode.waitingRemainingSec;
                if (aiNode.aiGenerationPhase === 'waiting') aiNode.aiGenerationPhase = 'submitting';
                if (!(typeof window.updateAINodeGenerationPhaseInPlace === 'function' && window.updateAINodeGenerationPhaseInPlace(aiNode))) {
                    markNodeDirty(aiNode.id);
                }
            }
            targetPreviewNodes.forEach(pn => {
                delete pn.waitingRemainingSec;
                if (pn.generationPhase === 'waiting') pn.generationPhase = 'submitting';
                if (!(typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function' && window.updatePreviewNodeGenerationPhaseInPlace(pn, 'submitting'))) {
                    markNodeDirty(pn.id);
                }
            });
            return false;
        }

        async function generateAIImage(nodeId, options = {}) {
            const node = state.nodes.find(n => n.id === nodeId);
            if (!node) return;
            debugConfirmAborted = false; // 重置调试中止状态
            const wasGenerating = !!node.isGenerating;
            if (typeof syncAIPromptEditorToNode === 'function') syncAIPromptEditorToNode(nodeId);
            saveLastAIParams(node);

            const directInEdges = state.edges.filter(e => e.target === nodeId);
            const directSources = directInEdges.map(e => state.nodes.find(n => n.id === e.source)).filter(Boolean);
            const generationNode = node;

            const collectInputFolderNodes = (srcNode, visited = new Set()) => {
                if (!srcNode || visited.has(srcNode.id)) return [];
                visited.add(srcNode.id);
                if (srcNode.type === 'folder') return [srcNode];
                if (srcNode.type === 'group') {
                    const children = state.nodes.filter(n => n.groupId === srcNode.id);
                    return children.flatMap(child => collectInputFolderNodes(child, visited));
                }
                if (srcNode.type === 'parallel') {
                    const pInNodes = state.edges
                        .filter(e => e.target === srcNode.id)
                        .map(e => state.nodes.find(n => n.id === e.source))
                        .filter(Boolean);
                    return pInNodes.flatMap(child => collectInputFolderNodes(child, visited));
                }
                return [];
            };
            const inputFolderNodes = directSources.flatMap(src => collectInputFolderNodes(src));
            const uniqueInputFolders = [...new Map(inputFolderNodes.map(folderNode => [folderNode.id, folderNode])).values()];
            if (uniqueInputFolders.length > 0) {
                await Promise.all(uniqueInputFolders.map(folderNode => refreshFolderNodeImages(folderNode, { silent: true })));
                const emptyFolder = uniqueInputFolders.find(folderNode => getFolderNodeImageRefs(folderNode).length === 0);
                if (emptyFolder) {
                    showToast(`文件夹节点「${emptyFolder.title || '文件夹'}」没有读取到图片`);
                    markNodeDirty(emptyFolder.id);
                    renderNodes();
                    renderEdges();
                    return;
                }
            }
            
            const baseNodePrompt = getPromptDisplayText(normalizeLegacyPromptRefs(node.prompt ? node.prompt.trim() : ""));

            // 提取单个上游节点作为分支项时的图文内容集合
            const extractBranchesFromSource = (srcNode) => {
                if (!srcNode) return [];
                if (srcNode.type === 'folder') {
                    const folderRefs = typeof getFolderNodeImageRefs === 'function' ? getFolderNodeImageRefs(srcNode) : [];
                    return folderRefs.map(ref => ({
                        text: '',
                        refs: [ref],
                        sourceNodeId: srcNode.id
                    }));
                }
                if (srcNode.type === 'group') {
                    const groupChildren = state.nodes.filter(n => n.groupId === srcNode.id);
                    const groupTexts = groupChildren.map(getNodeOutputText).filter(Boolean);
                    const groupRefs = [];
                    groupChildren.forEach(child => {
                        if (child.type === 'folder') {
                            groupRefs.push(...getFolderNodeImageRefs(child));
                        } else {
                            const ref = getNodeOutputImageReference(child);
                            if (ref) groupRefs.push(ref);
                        }
                    });
                    return [{
                        text: groupTexts.join('\n'),
                        refs: groupRefs,
                        sourceNodeId: srcNode.id
                    }];
                }
                const text = getNodeOutputText(srcNode) || '';
                const imgRef = getNodeOutputImageReference(srcNode);
                return [{
                    text: text,
                    refs: imgRef ? [imgRef] : [],
                    sourceNodeId: srcNode.id
                }];
            };

            // 几何空间位置排序器：优先自上而下 (Y坐标，容差5px)，其次自左而右 (X坐标)
            const sortNodesBySpatialPosition = (nodes) => {
                if (!Array.isArray(nodes) || nodes.length <= 1) return nodes ? [...nodes] : [];
                return [...nodes].sort((a, b) => {
                    const ay = Number(a?.y) || 0;
                    const by = Number(b?.y) || 0;
                    const diffY = ay - by;
                    if (Math.abs(diffY) > 5) return diffY;
                    const ax = Number(a?.x) || 0;
                    const bx = Number(b?.x) || 0;
                    return ax - bx;
                });
            };

            const parallelSources = sortNodesBySpatialPosition(directSources.filter(n => n.type === 'parallel'));
            const groupSources = sortNodesBySpatialPosition(directSources.filter(n => n.type === 'group'));
            const staticSources = directSources.filter(n => n.type !== 'parallel' && n.type !== 'group');

            const dimensions = [];

            // 1. 每个并行节点作为一个独立维度（包含其内部各个子节点展开的分支项，按画布空间几何确定性排序）
            parallelSources.forEach(pn => {
                const pInEdges = state.edges.filter(e => e.target === pn.id);
                const rawInNodes = pInEdges.map(e => state.nodes.find(n => n.id === e.source)).filter(Boolean);
                const pInNodes = sortNodesBySpatialPosition(rawInNodes);
                const branches = pInNodes.flatMap(extractBranchesFromSource);
                if (branches.length > 0) {
                    dimensions.push(branches);
                }
            });

            // 2. 直连编组节点：若有直连的组，将其作为一个分支维度 (按空间几何排序)
            if (groupSources.length > 0) {
                const groupBranches = groupSources.flatMap(extractBranchesFromSource);
                if (groupBranches.length > 0) {
                    dimensions.push(groupBranches);
                }
            }

            // 3. 直连的静态共享输入（静态文本与静态参考图）
            const staticTexts = staticSources.map(getNodeOutputText).filter(Boolean);
            const staticPrompt = [staticTexts.join('\n'), baseNodePrompt].filter(Boolean).join('\n');
            const basePrompt = staticPrompt;
            
            // 确保同步节点最新的有序参考图，保留用户拖动调整后的准确排序
            const currentOrderedRefs = typeof syncNodeOrderedReferenceImages === 'function'
                ? syncNodeOrderedReferenceImages(node, { includeParallelInputs: true })
                : (node.orderedRefImages || []);

            const rawStaticRefs = [];
            staticSources.forEach(src => {
                if (src.type === 'folder') {
                    rawStaticRefs.push(...getFolderNodeImageRefs(src));
                } else {
                    const ref = getNodeOutputImageReference(src);
                    if (ref) rawStaticRefs.push(ref);
                }
            });

            // 按照 node.orderedRefImages 中的用户拖动排序来组织静态参考图
            const staticRefs = [];
            if (Array.isArray(currentOrderedRefs) && currentOrderedRefs.length > 0) {
                const staticKeyMap = new Map();
                rawStaticRefs.forEach(ref => {
                    const key = typeof getReferenceImageSourceKey === 'function' ? getReferenceImageSourceKey(ref) : JSON.stringify(ref);
                    if (!staticKeyMap.has(key)) staticKeyMap.set(key, []);
                    staticKeyMap.get(key).push(ref);
                });

                currentOrderedRefs.forEach(orderedRef => {
                    if (orderedRef && orderedRef.type === 'parallel-ref') return;
                    const key = typeof getReferenceImageSourceKey === 'function' ? getReferenceImageSourceKey(orderedRef) : JSON.stringify(orderedRef);
                    const bucket = staticKeyMap.get(key);
                    if (bucket && bucket.length > 0) {
                        staticRefs.push(bucket.shift());
                    } else if (rawStaticRefs.some(r => (r.url && r.url === orderedRef.url) || (r.nodeId && r.nodeId === orderedRef.nodeId))) {
                        staticRefs.push(orderedRef);
                    }
                });

                // 若有遗漏（未在 orderedRefImages 中列出），按原样补全
                rawStaticRefs.forEach(ref => {
                    if (!staticRefs.includes(ref)) {
                        staticRefs.push(ref);
                    }
                });
            } else {
                staticRefs.push(...rawStaticRefs);
            }

            // 4. 计算多维笛卡尔积组合，生成并发任务列表
            let tasks = [];
            if (dimensions.length === 0) {
                tasks = [{ prompt: staticPrompt, refs: staticRefs, sourceNodeIds: [] }];
            } else {
                const cartesian = (arrs) => arrs.reduce((acc, curr) => {
                    const res = [];
                    acc.forEach(a => {
                        curr.forEach(b => {
                            res.push([...a, b]);
                        });
                    });
                    return res;
                }, [[]]);

                const combinations = cartesian(dimensions);
                // 笛卡尔积会随并行输入数量指数膨胀（3 个各连 10 张就是 1000 个并发任务），
                // 这里设置硬上限，避免一次操作打爆接口配额、内存与预览节点数量
                const MAX_CARTESIAN_TASKS = 60;
                if (combinations.length > MAX_CARTESIAN_TASKS) {
                    showToast(`并行组合数 ${combinations.length} 超过上限 ${MAX_CARTESIAN_TASKS}，请减少并行输入或图片数量`);
                    return;
                }
                tasks = combinations.map(combination => {
                    const branchTexts = combination.map(b => b.text).filter(Boolean);
                    const promptParts = [...branchTexts];
                    if (staticPrompt) promptParts.push(staticPrompt);
                    const fullPrompt = promptParts.filter(Boolean).join('\n');

                    const branchRefs = combination.flatMap(b => b.refs || []).filter(Boolean);
                    const fullRefs = [...branchRefs, ...staticRefs];
                    const branchSourceIds = combination.map(b => b.sourceNodeId).filter(Boolean);

                    return {
                        prompt: fullPrompt,
                        refs: fullRefs,
                        sourceNodeIds: branchSourceIds
                    };
                });
            }

            // 5. 反推参考图适配
            const baseRefImages = typeof syncNodeOrderedReferenceImages === 'function'
                ? syncNodeOrderedReferenceImages(node, { includeParallelInputs: true })
                : (node.orderedRefImages || []);
            if (node.reverseRefEnabled) {
                const reverseRefs = baseRefImages.map(getReferenceImageUrl).filter(Boolean);
                if (reverseRefs.length > 0) {
                    showToast('正在反推参考图提示词...');
                    try {
                        const reversedPrompt = await reverseReferencePromptForNode(node, reverseRefs, staticPrompt || baseNodePrompt);
                        if (!reversedPrompt) throw new Error('反推模型没有返回提示词');
                        node.prompt = reversedPrompt;
                        tasks = tasks.map(t => ({
                            ...t,
                            prompt: t.prompt ? `${reversedPrompt}\n${t.prompt}` : reversedPrompt
                        }));
                        markNodeDirty(node.id);
                        renderNodes();
                        renderEdges();
                        recordHistory();
                        showToast('已把反推提示词写入绘图输入框');
                    } catch (error) {
                        if (error?.code === 'missing_reverse_key') openModal('api-modal');
                        showToast(error?.message || '反推参考图失败');
                        markNodeDirty(node.id);
                        renderNodes();
                        renderEdges();
                        return;
                    }
                } else if (tasks.every(t => !t.prompt.trim())) {
                    showToast('反推参考图已开启，请先连接参考图或输入提示词');
                    return;
                }
            }

            const currentModelRef = node.model || localStorage.getItem('ai_model') || aiConfig.defaultModel;
            const apiConfig = getEffectiveApiConfig(currentModelRef);
            const currentModel = apiConfig.modelId || resolveModelIdForApi(currentModelRef);
            const effectiveKey = apiConfig.apiKey;

            if (tasks.length === 0 || tasks.every(t => !t.prompt)) { showToast("请先在节点输入提示词，或连接上游文本"); return; }
            if (!effectiveKey) { showToast("请先配置 API KEY"); openModal('api-modal'); return; }

            const requestedTargetPreview = options.targetPreviewId
                ? state.nodes.find(n => n.id === options.targetPreviewId && n.type === 'preview')
                : null;
            const outEdges = state.edges.filter(e => e.source === nodeId);
            const outputFolderNode = requestedTargetPreview ? null : outEdges
                .map(e => state.nodes.find(n => n.id === e.target && n.type === 'folder'))
                .filter(Boolean)[0] || null;
            if (outputFolderNode && !hasWritableFolderTarget(outputFolderNode)) {
                showToast('请先在绘图节点右侧连接的文件夹节点中选择保存目录');
                return;
            }

            const existingLinkedPreviews = outputFolderNode ? [] : outEdges.map(e => state.nodes.find(n => n.id === e.target && n.type === 'preview')).filter(Boolean);
            existingLinkedPreviews.sort((a, b) => {
                const diffY = (Number(a.y) || 0) - (Number(b.y) || 0);
                if (Math.abs(diffY) > 5) return diffY;
                return (Number(a.x) || 0) - (Number(b.x) || 0);
            });

            const generationToken = beginAINodeGeneration(node);
            const generationControl = registerAIImageGenerationController(node.id, generationToken);
            let pendingHistoryIds = [];
            let activeApiPlatform = getApiPlatformName(apiConfig.baseUrl, apiConfig.apiType);
            const hasTargetReplacement = !!requestedTargetPreview && options.replaceResultIndex != null;
            const forceNewPreviews = !hasTargetReplacement && (!!options.forceNewPreviews || wasGenerating);
            const targetPreviewNode = (!forceNewPreviews && requestedTargetPreview && !outputFolderNode)
                ? requestedTargetPreview
                : null;
            if (targetPreviewNode) {
                let matchedTaskIndex = -1;
                // 1. 优先：如果预览节点已记录绑定的上游源节点标识，从最新 tasks 中精准匹配
                if (Array.isArray(targetPreviewNode.sourceNodeIds) && targetPreviewNode.sourceNodeIds.length > 0) {
                    matchedTaskIndex = tasks.findIndex(t => {
                        if (!Array.isArray(t.sourceNodeIds) || t.sourceNodeIds.length !== targetPreviewNode.sourceNodeIds.length) return false;
                        return targetPreviewNode.sourceNodeIds.every((id, idx) => id === t.sourceNodeIds[idx]);
                    });
                }
                // 2. 兜底：如果未记录或未精确匹配到，按几何空间索引对齐
                let targetTaskIndex = matchedTaskIndex >= 0 ? matchedTaskIndex : Number(options.targetTaskIndex);
                if (!Number.isInteger(targetTaskIndex) || targetTaskIndex < 0) {
                    targetTaskIndex = existingLinkedPreviews.findIndex(pn => pn.id === targetPreviewNode.id);
                }
                if (targetTaskIndex < 0 || targetTaskIndex >= tasks.length) targetTaskIndex = 0;
                tasks = [tasks[targetTaskIndex]];
            }
            const nodeDrawingParams = typeof getModelDrawingParams === 'function' ? getModelDrawingParams(node.model) : (window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
            const isCountEnabled = nodeDrawingParams.includes('count');
            const requestedCount = options.imageCountOverride != null ? options.imageCountOverride : (isCountEnabled ? node.imageCount : 1);
            const countPerTask = Math.max(1, parseInt(requestedCount || 1, 10) || 1);

            let linkedPreviews = targetPreviewNode ? [targetPreviewNode] : (forceNewPreviews ? [] : existingLinkedPreviews);
            const useCompactAutoPreview = tasks.length > 1 && countPerTask === 1;
            const autoPreviewWidth = useCompactAutoPreview ? 220 : 380;
            const autoPreviewHeight = useCompactAutoPreview ? 220 : 400;
            const autoPreviewGap = 8;
            const autoPreviewStepY = autoPreviewHeight + autoPreviewGap;
            const countToCreate = Math.max(0, tasks.length - linkedPreviews.length);
            const totalAutoPreviewHeight = countToCreate > 0
                ? (countToCreate * autoPreviewHeight + (countToCreate - 1) * autoPreviewGap)
                : autoPreviewHeight;
            const sourceHeight = Number(node.height) || 570;
            const centeredAutoPreviewBaseY = (Number(node.y) || 0) + (sourceHeight - totalAutoPreviewHeight) / 2;
            const previewBaseY = forceNewPreviews && existingLinkedPreviews.length > 0
                ? Math.max(...existingLinkedPreviews.map(p => Number(p.y) || node.y)) + autoPreviewStepY
                : centeredAutoPreviewBaseY;

            const initialExistingCount = linkedPreviews.length;
            const newlyCreatedNodeIds = [];
            while (!outputFolderNode && linkedPreviews.length < tasks.length) {
                const idx = linkedPreviews.length;
                const newId = 'node_' + Math.random().toString(36).substr(2, 9);
                const createIdx = idx - initialExistingCount;
                const newNode = {
                    id: newId, x: node.x + (node.width || 280) + 60, y: previewBaseY + (createIdx * autoPreviewStepY),
                    title: '预览', type: 'preview', results: [], isGenerating: true,
                    previewMode: 'grid', activePreviewIndex: null,
                    width: autoPreviewWidth, height: autoPreviewHeight
                };
                state.nodes.push(newNode);
                state.edges.push({ source: nodeId, target: newId, sourcePort: 'output', targetPort: 'input' });
                linkedPreviews.push(newNode);
                newlyCreatedNodeIds.push(newId);
            }
            
            if (newlyCreatedNodeIds.length > 0 && window.state && window.state.selectedNodes) {
                window.state.selectedNodes.clear();
                newlyCreatedNodeIds.forEach(id => window.state.selectedNodes.add(id));
            }

            const targetPreviewNodes = outputFolderNode
                ? tasks.map((task, idx) => ({
                    id: `folder_target_${idx}`,
                    title: '文件夹输出',
                    type: 'folder-output',
                    results: [],
                    errorMessages: [],
                    isGenerating: true,
                    generationPhase: 'submitting',
                    startTime: Date.now(),
                    timeTaken: null
                }))
                : linkedPreviews.slice(0, tasks.length);

            // 为预览节点持久化绑定上游任务源节点标识 (确保后续单节点重试时精准对应)
            if (!outputFolderNode && Array.isArray(targetPreviewNodes)) {
                targetPreviewNodes.forEach((pn, tIdx) => {
                    if (pn && pn.type === 'preview' && tasks[tIdx]) {
                        if (Array.isArray(tasks[tIdx].sourceNodeIds) && tasks[tIdx].sourceNodeIds.length > 0) {
                            pn.sourceNodeIds = [...tasks[tIdx].sourceNodeIds];
                        }
                    }
                });
            }

            // 判断是否有参考图需要上传至 Comfly 或 ImgBB
            const hasLocalRefs = tasks.some(task => {
                const sourceRefs = task.refs || [];
                return sourceRefs.some(ref => {
                    const src = String(ref && typeof ref === 'object' && typeof getReferenceImageUrl === 'function' ? getReferenceImageUrl(ref) : (ref || '')).trim();
                    return src.startsWith('blob:') || src.startsWith('data:image/');
                });
            });
            const isComflyUpload = window.appSettings.refImageMode === 'comfly' && hasLocalRefs;
            const isImgBBUpload = window.appSettings.refImageMode === 'imgbb' && hasLocalRefs;
            const initialPhase = (isComflyUpload || isImgBBUpload) ? 'uploading' : 'submitting';

            const replaceResultIndex = targetPreviewNode && options.replaceResultIndex != null
                ? Math.max(0, parseInt(options.replaceResultIndex, 10) || 0)
                : null;
            const previewReplacementState = new Map();

            // 初始化画布级生图会话汇总（若已有正在进行的生成会话则直接累加，实现跨节点/重试连贯聚合）
            if (!window.canvasGenerationSession) {
                window.canvasGenerationSession = {
                    totalTasks: 0,
                    completedTasks: 0,
                    failedTasks: 0,
                    abortedTasks: 0,
                    imageCount: 0,
                    resultCount: 0,
                    savedToFolder: 0,
                    folderSaveFailed: 0,
                    nodeCount: 0,
                    hasFolderOutput: false,
                    noImageCount: 0,
                    errors: []
                };
            }
            const session = window.canvasGenerationSession;
            window.batchGenerationSummary = session; // 保持向前兼容
            session.totalTasks += tasks.length;
            session.nodeCount += 1;
            if (outputFolderNode) session.hasFolderOutput = true;

            node.activeGenerationTargets = targetPreviewNodes;
            generationControl.targetPreviewIds = new Set(targetPreviewNodes.map(pn => pn && pn.id).filter(Boolean));
            generationControl.replaceResultIndex = replaceResultIndex != null ? replaceResultIndex : null;
            targetPreviewNodes.forEach(pn => { 
                if (pn.type === 'preview') beginPreviewNodeGeneration(pn, generationToken);
                pn.generationPhase = initialPhase;
                if (replaceResultIndex != null && pn.id === targetPreviewNode.id) {
                    const regeneratingStartTime = Date.now();
                    previewReplacementState.set(pn.id, {
                        results: Array.isArray(pn.results) ? pn.results.map(item => ({ ...(item || {}) })) : [],
                        previewMode: pn.previewMode || 'grid',
                        activePreviewIndex: pn.activePreviewIndex ?? replaceResultIndex,
                        replaceResultIndex,
                        regeneratingStartTime
                    });
                    pn.regeneratingSlots = {
                        ...(pn.regeneratingSlots || {}),
                        [replaceResultIndex]: regeneratingStartTime
                    };
                } else {
                    const pendingStartTime = Date.now();
                    pn.results = Array.from({ length: countPerTask }, (_, index) => ({ type: 'pending', index, startTime: pendingStartTime }));
                    pn.errorMessages = [];
                    pn.previewMode = 'grid';
                    pn.activePreviewIndex = null;
                    pn.pendingStartTime = pendingStartTime;
                    if (typeof fitPreviewNodeToGrid === 'function') fitPreviewNodeToGrid(pn);
                }
                pn.isGenerating = true; 
                pn.startTime = Date.now();
                pn.timeTaken = null;
                ensureGenerationTicker();
                if (typeof refreshConnectedStitchNodesForSource === 'function' && !newlyCreatedNodeIds.includes(pn.id)) {
                    refreshConnectedStitchNodesForSource(pn.id);
                }
            });
            // 重新按实际高度排列新建预览节点Y坐标，消除 fitPreviewNodeToGrid 缩小高度后的多余间距并保持垂直居中
            if (newlyCreatedNodeIds.length > 1 && !outputFolderNode) {
                const sortedPreviews = newlyCreatedNodeIds
                    .map(id => state.nodes.find(n => n.id === id))
                    .filter(Boolean)
                    .sort((a, b) => (Number(a.y) || 0) - (Number(b.y) || 0));
                if (sortedPreviews.length > 1) {
                    const actualTotalHeight = sortedPreviews.reduce((sum, p, i) => sum + (Number(p.height) || autoPreviewHeight) + (i > 0 ? autoPreviewGap : 0), 0);
                    const sourceHeight = Number(node.height) || 570;
                    let currentY = (!forceNewPreviews || existingLinkedPreviews.length === 0)
                        ? (Number(node.y) || 0) + (sourceHeight - actualTotalHeight) / 2
                        : (Number(sortedPreviews[0].y) || previewBaseY);
                    for (let i = 0; i < sortedPreviews.length; i++) {
                        sortedPreviews[i].y = currentY;
                        currentY += (Number(sortedPreviews[i].height) || autoPreviewHeight) + autoPreviewGap;
                    }
                }
            }

            if (!(typeof updateAINodeGenerationUIInPlace === 'function' && updateAINodeGenerationUIInPlace(node))) {
                markNodeDirty(node.id);
            }
            targetPreviewNodes.forEach(pn => markNodeDirty(pn.id));
            renderNodes(); renderEdges();

            const waitEnabled = window.appSettings?.generationWaitEnabled !== false;
            const waitTimeSec = Math.max(1, parseInt(window.appSettings?.generationWaitTime ?? 3, 10) || 3);
            if (waitEnabled && waitTimeSec > 0) {
                const waitAborted = await runGenerationWaitCountdown(node, generationControl, waitTimeSec, targetPreviewNodes);
                if (waitAborted) {
                    unregisterAIImageGenerationController(generationToken);
                    if (node) {
                        finishAINodeGeneration(node, generationToken);
                        if (!(typeof updateAINodeGenerationUIInPlace === 'function' && updateAINodeGenerationUIInPlace(node))) {
                            markNodeDirty(node.id);
                        }
                    }
                    targetPreviewNodes.forEach(pn => {
                        if (pn.type !== 'preview') return;
                        finishPreviewNodeGeneration(pn, generationToken);
                        const replacementState = previewReplacementState.get(pn.id);
                        if (replacementState && replacementState.replaceResultIndex != null) {
                            clearPreviewRegeneratingSlot(pn, replacementState.replaceResultIndex, generationToken);
                        }
                        const hasRemainingTokens = Array.isArray(pn.activeGenerationTokens) && pn.activeGenerationTokens.length > 0;
                        stopPreviewNodeTimerIfDone(pn, Date.now(), !hasRemainingTokens);
                        markNodeDirty(pn.id);
                    });
                    renderNodes(); renderEdges();
                    return;
                }
                let shouldRenderAfterWait = false;
                targetPreviewNodes.forEach(pn => {
                    pn.generationPhase = initialPhase;
                    if (!(typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function' && window.updatePreviewNodeGenerationPhaseInPlace(pn, initialPhase))) {
                        markNodeDirty(pn.id);
                        shouldRenderAfterWait = true;
                    }
                });
                if (shouldRenderAfterWait) renderNodes();
            }

            // 先让渡 1 个渲染帧确保「提交中 / 上传中」状态与加载动画顺滑刷新，再执行参考图准备与批次去重缓存
            await yieldToPaintFrame();
            throwIfSignalAborted(generationControl.signal);

            // 在提前生成了预览节点后，再执行可能耗时的参考图读取与网络上传（批次内相同参考图去重复用，避免重复压缩/上传卡顿主线程）
            const batchRefCache = new Map();
            try {
                tasks = await Promise.all(tasks.map(async task => {
                    const sourceRefs = task.refs || [];
                    const namingRefs = sourceRefs.length > 0 ? sourceRefs : (baseRefImages || []);
                    const refs = await prepareGenerationReferenceImages(sourceRefs, node, generationControl.signal, batchRefCache);
                    return {
                        ...task,
                        sourceRefs,
                        namingRefs,
                        referenceFilename: typeof getReferenceImageFilename === 'function'
                            ? getReferenceImageFilename(namingRefs[0], '')
                            : '',
                        refs
                    };
                }));
            } catch (error) {
                unregisterAIImageGenerationController(generationToken);
                // 如果参考图读取或上传失败，仅清理当前 generationToken 对应的状态，避免影响同节点的其他并发重试
                if (node) {
                    finishAINodeGeneration(node, generationToken);
                    if (!(typeof updateAINodeGenerationUIInPlace === 'function' && updateAINodeGenerationUIInPlace(node))) {
                        markNodeDirty(node.id);
                    }
                }
                // 清理在此次生图中新创建的预览节点
                if (newlyCreatedNodeIds.length > 0) {
                    state.nodes = state.nodes.filter(n => !newlyCreatedNodeIds.includes(n.id));
                    state.edges = state.edges.filter(e => !newlyCreatedNodeIds.includes(e.target));
                    newlyCreatedNodeIds.forEach(id => {
                        state.dirtyNodes?.delete(id);
                        document.getElementById(id)?.remove();
                    });
                }
                // 恢复原有的预览节点状态
                targetPreviewNodes.forEach(pn => {
                    if (!newlyCreatedNodeIds.includes(pn.id)) {
                        if (pn.type === 'preview') {
                            finishPreviewNodeGeneration(pn, generationToken);
                            const replacementState = previewReplacementState.get(pn.id);
                            if (replacementState && replacementState.replaceResultIndex != null) {
                                clearPreviewRegeneratingSlot(pn, replacementState.replaceResultIndex, generationToken);
                            }
                            const hasRemainingTokens = Array.isArray(pn.activeGenerationTokens) && pn.activeGenerationTokens.length > 0;
                            stopPreviewNodeTimerIfDone(pn, Date.now(), !hasRemainingTokens);
                        } else {
                            pn.isGenerating = false;
                            pn.generationPhase = null;
                        }
                        markNodeDirty(pn.id);
                    }
                });
                renderNodes(); renderEdges();

                // 仅在非用户主动中止时弹窗提示错误
                if (error?.code !== 'generation_aborted' && error?.name !== 'AbortError') {
                    showToast(error?.message || '参考图读取失败，请重新导入图片后再生成');
                }
                return;
            }

            // 参考图上传准备完毕，将状态切为提交接口中
            let shouldRenderSubmitting = false;
            targetPreviewNodes.forEach(pn => {
                pn.generationPhase = 'submitting';
                if (!(typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function' && window.updatePreviewNodeGenerationPhaseInPlace(pn, 'submitting'))) {
                    markNodeDirty(pn.id);
                    shouldRenderSubmitting = true;
                }
            });
            if (shouldRenderSubmitting) renderNodes();
            await yieldToPaintFrame();
            throwIfSignalAborted(generationControl.signal);

            const generationDebug = createGenerationDebugSession({
                node: generationNode,
                currentModel,
                apiType: apiConfig.apiType,
                baseUrl: apiConfig.baseUrl,
                basePrompt,
                directSources,
                tasks
            });

            try {
                let endpoint = getNormalizedBaseUrl(currentModelRef);
                const isMookoEndpoint = isMookoBaseUrl(endpoint);
                const isTangguoEndpoint = isTangguoBaseUrl(endpoint);
                activeApiPlatform = getApiPlatformName(endpoint, apiConfig.apiType);
                const headers = { 'Content-Type': 'application/json' };
                const urlLower = String(apiConfig.baseUrl || '').toLowerCase();
                const isOfficialGemini = apiConfig.apiType === 'gemini' && (urlLower.includes('googleapis.com') || urlLower.includes('google.dev') || !urlLower);
                if (isOfficialGemini) {
                    headers['x-goog-api-key'] = effectiveKey;
                } else if (apiConfig.apiType === 'gemini') {
                    headers['Authorization'] = `Bearer ${effectiveKey}`;
                    headers['x-goog-api-key'] = effectiveKey;
                } else {
                    headers['Authorization'] = `Bearer ${effectiveKey}`;
                }
                let baseFetchOptions = { method: 'POST', headers, signal: generationControl.signal };
                const generationMode = getNodeGenerationMode(node);
                generationDebug.generationMode = generationMode;

                // --- 统一模型标识：所有模型均保持原模型名（与 Banana 系列一致，不拼接尺寸后缀，尺寸参数统一通过 Payload 传递） ---
                const actualModelId = currentModel;

                generationDebug.actualModel = actualModelId;
                generationDebug.countPerTask = countPerTask;
                generationDebug.apiPlatform = activeApiPlatform;

                pendingHistoryIds = tasks.map((task, tIdx) => {
                    const pendingId = 'hist_pending_' + Date.now() + '_' + tIdx + '_' + Math.random().toString(36).substr(2, 5);
                    const batchId = options.historyBatchId || pendingId;
                    const batchIndex = Number.isInteger(options.historyBatchIndex) ? options.historyBatchIndex : (tIdx + 1);
                    const batchCount = Number.isInteger(options.historyBatchCount) ? options.historyBatchCount : Math.max(1, countPerTask || 1);
                    pushGenerationHistoryItem({
                        id: pendingId,
                        batchId,
                        batchIndex,
                        batchCount,
                        status: 'generating',
                        date: new Date().toLocaleString('zh-CN', {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit'}),
                        timeTaken: '0',
                        model: actualModelId,
                        apiPlatform: activeApiPlatform,
                        apiType: apiConfig.apiType,
                        baseUrl: stripComflyApiPath(endpoint || ''),
                        prompt: task.prompt.substring(0, 60) + (task.prompt.length > 60 ? '...' : ''),
                        taskIndex: tIdx
                    });
                    return pendingId;
                });
                saveHistory();
                scheduleHistorySidebarRefreshIdle();

                const generationSummary = { completedTasks: 0, failedTasks: 0, imageCount: 0, resultCount: 0, savedToFolder: 0, folderSaveFailed: 0 };
                const taskPromises = tasks.map(async (task, tIdx) => {
                    let promises = [];
                    const taskDebug = generationDebug.tasks[tIdx] || {
                        taskIndex: tIdx,
                        prompt: summarizeDebugString(task.prompt || ''),
                        refs: summarizeDebugImageRefs(task.refs || []),
                        requests: [],
                        settled: [],
                        results: [],
                        errors: [],
                        warnings: []
                    };
                    taskDebug.actualModel = actualModelId;
                    taskDebug.countPerTask = countPerTask;
                    const asyncTaskOptions = {
                        timeoutMs: 1000000,
                        signal: generationControl.signal,
                        onTaskIdReceived: (receivedTaskId) => markImageTaskIdReceived(node, targetPreviewNodes[tIdx], receivedTaskId, { pollBaseUrl: endpoint, headers })
                    };

                    const targetPn = targetPreviewNodes[tIdx];
                    const getSlotIndex = (i) => (replaceResultIndex != null && targetPn?.id === targetPreviewNode?.id)
                        ? replaceResultIndex
                        : i;
                    const makeRetryStatusHandler = (slotIdx) => (statusInfo) => {
                        setNodeGenerationRetryStatus(targetPn, node, slotIdx, statusInfo);
                    };

                    if (targetPn) {
                        setTimeout(() => {
                            if (targetPn.isGenerating && (targetPn.generationPhase === 'submitting' || targetPn.generationPhase === 'uploading')) {
                                targetPn.generationPhase = 'generating';
                                if (node && node.isGenerating && node.aiGenerationPhase !== 'generating') {
                                    node.aiGenerationPhase = 'generating';
                                    if (typeof window.updateAINodeGenerationPhaseInPlace === 'function') {
                                        window.updateAINodeGenerationPhaseInPlace(node);
                                    }
                                }
                                if (typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function') {
                                    window.updatePreviewNodeGenerationPhaseInPlace(targetPn, 'generating');
                                }
                            }
                        }, 600);
                    }
                    
                    if (apiConfig.apiType === 'gemini') {
                        const useInteractions = shouldUseGeminiInteractionsApi(actualModelId, endpoint);
                        const gEnd = useInteractions
                            ? buildGeminiInteractionsEndpoint(endpoint)
                            : buildGeminiGenerateContentEndpoint(endpoint, actualModelId);

                        let payload;
                        if (useInteractions) {
                            payload = buildGeminiInteractionsPayload(actualModelId, task.prompt, task.refs, generationNode);
                        } else {
                            payload = isMookoEndpoint
                                ? buildMookoGeminiPayload(task.prompt, task.refs, generationNode)
                                : buildGeminiGenerateContentImagePayload(actualModelId, task.prompt, task.refs, generationNode);
                        }
                        // 单任务只执行一次 JSON.stringify，多张并发复用序列化结果并在大负载间让渡绘制帧，防止主线程假死
                        const serializedBody = JSON.stringify(payload);
                        const shouldYieldBetweenDispatches = countPerTask > 1 && serializedBody.length > 131072;

                        for (let i = 0; i < countPerTask; i++) {
                            if (i > 0 && shouldYieldBetweenDispatches) {
                                await yieldToPaintFrame();
                                throwIfSignalAborted(generationControl.signal);
                            }
                            promises.push(trackDebugRequest(
                                taskDebug,
                                useInteractions ? 'gemini.interactions' : 'gemini.generateContent',
                                gEnd,
                                payload,
                                fetchAIResult(gEnd, {
                                    ...baseFetchOptions,
                                    body: serializedBody,
                                    timeoutMs: 1000000,
                                    debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${tasks.length}] (Gemini)`,
                                    debugPayload: payload,
                                    onRetryStatus: makeRetryStatusHandler(getSlotIndex(i))
                                })
                            ));
                        }
                    } else {
                        const isChatModel = (actualModelId.startsWith('gpt-') && !actualModelId.startsWith('gpt-image'))
                            || actualModelId.startsWith('qwen-vl')
                            || (isMookoEndpoint && isMookoChatImageModel(actualModelId))
                            || (isTangguoEndpoint && isTangguoChatImageModel(actualModelId));
                        const useTangguoChatImage = isTangguoEndpoint && shouldUseTangguoChatImageEndpoint(actualModelId, task.refs);
                        const useGPTImageFormat = shouldUseGPTImageFormat(actualModelId, apiConfig.apiType) && !useTangguoChatImage;
                        let oEnd = (isChatModel || useTangguoChatImage) ? buildOpenAIChatEndpoint(endpoint) : buildOpenAIImageEndpoint(endpoint, 'generate');

                        if (useGPTImageFormat) {
                            const hasRefs = task.refs && task.refs.length > 0;
                            oEnd = buildOpenAIImageEndpoint(endpoint, hasRefs ? 'edit' : 'generate');

                            const taskDrawingParams = (Array.isArray(nodeDrawingParams) && nodeDrawingParams.length > 0)
                                ? nodeDrawingParams
                                : (typeof getModelDrawingParams === 'function' ? (getModelDrawingParams(node.model) || getModelDrawingParams(currentModelRef) || getModelDrawingParams(actualModelId)) : null)
                                || (window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
                            const hasRatio = taskDrawingParams.includes('ratio');
                            const hasSize = taskDrawingParams.includes('size') || taskDrawingParams.includes('resolution');
                            const hasQuality = taskDrawingParams.includes('quality');
                            const hasFormat = taskDrawingParams.includes('format');
                            const hasBackground = taskDrawingParams.includes('background');
                            const hasThinking = taskDrawingParams.includes('thinking') || (generationNode.thinking !== undefined && generationNode.thinking !== null);
                            const hasGrounding = taskDrawingParams.includes('grounding') || (generationNode.grounding !== undefined && generationNode.grounding !== null);

                            const currentThinking = generationNode.thinking || 'medium';
                            const shouldInjectThinking = hasThinking && currentThinking && currentThinking !== 'off' && currentThinking !== 'none' && currentThinking !== '关闭';
                            const isGroundingOn = generationNode.grounding === true || generationNode.grounding === 'on' || generationNode.grounding === 'true' || generationNode.grounding === 1 || generationNode.grounding === '1' || generationNode.grounding === '开启';
                            const shouldInjectGrounding = hasGrounding && isGroundingOn;

                            const mookoPayloadRefs = isMookoEndpoint
                                ? await getMookoPayloadRefs(actualModelId, task.refs)
                                : task.refs;

                            const payload = isMookoEndpoint
                                ? buildMookoImagePayload(actualModelId, task.prompt, mookoPayloadRefs, {
                                    "n": 1,
                                    size: hasSize ? generationNode.imageSize : undefined,
                                    aspectRatio: hasRatio ? generationNode.aspectRatio : undefined,
                                    responseFormat: isMookoGPTImage2ProModel(actualModelId) ? 'url' : '',
                                    quality: hasQuality ? (isMookoGPTImage2ProModel(actualModelId) ? getMookoProImageQuality(actualModelId, generationNode.imageSize, generationNode.imageQuality) : (generationNode.imageQuality || 'auto')) : undefined,
                                    background: hasBackground ? (generationNode.imageBackground || 'auto') : undefined,
                                    moderation: generationNode.imageModeration || 'auto'
                                })
                                : (() => {
                                    const p = buildOpenAIImagePayload(actualModelId, task.prompt, {
                                        "n": 1,
                                        size: hasSize ? getCompatibleImageSizeValue(actualModelId, generationNode.imageSize, generationNode.aspectRatio) : undefined,
                                        outputFormat: hasFormat ? (generationNode.imageFormat === 'jpg' ? 'jpeg' : (generationNode.imageFormat || 'png')) : undefined,
                                        background: hasBackground ? (generationNode.imageBackground || 'auto') : undefined,
                                        quality: hasQuality ? normalizeGPTImageQuality(generationNode.imageQuality, 'auto') : undefined,
                                        moderation: generationNode.imageModeration || 'auto',
                                        user: aiConfig.userId || undefined
                                    });
                                    const rawSize = String(generationNode.imageSize || '').trim();
                                    const rawSizeLower = rawSize.toLowerCase();
                                    if (['1k', '2k', '4k', '8k'].includes(rawSizeLower)) {
                                        p.image_size = rawSize.toUpperCase();
                                    }
                                    if (task.refs && task.refs.length > 0) {
                                        p.image = task.refs;
                                    }
                                    return p;
                                })();

                            if (shouldInjectThinking) {
                                payload.thinking = currentThinking;
                            }
                            if (shouldInjectGrounding) {
                                payload.grounding = true;
                            }

                            const serializedBody = JSON.stringify(payload);
                            const shouldYieldBetweenDispatches = countPerTask > 1 && serializedBody.length > 131072;
                            const requestEndpoint = isMookoEndpoint ? buildMookoImageEndpoint(endpoint, actualModelId, task.refs) : oEnd;
                            const requestHeaders = isMookoEndpoint ? baseFetchOptions.headers : buildImageRequestHeaders(baseFetchOptions.headers, oEnd);
                            const useAsyncGenerate = !isMookoEndpoint && (generationMode === 'async'
                                || (generationMode !== 'sync' && (actualModelId.toLowerCase().includes('gpt-image') || isComflyBaseUrl(oEnd))));

                            for (let i = 0; i < countPerTask; i++) {
                                if (i > 0 && shouldYieldBetweenDispatches) {
                                    await yieldToPaintFrame();
                                    throwIfSignalAborted(generationControl.signal);
                                }
                                const currentRetryHandler = makeRetryStatusHandler(getSlotIndex(i));
                                if (isMookoEndpoint) {
                                    const opt = {
                                        ...baseFetchOptions,
                                        body: serializedBody,
                                        debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${tasks.length}] (Mooko)`,
                                        debugPayload: payload,
                                        onRetryStatus: currentRetryHandler
                                    };
                                    promises.push(fetchMookoImageWithFallback(
                                        taskDebug,
                                        'mooko.image',
                                        requestEndpoint,
                                        payload,
                                        opt,
                                        { modelId: actualModelId, node: generationNode }
                                    ));
                                } else {
                                    promises.push(trackDebugRequest(
                                        taskDebug,
                                        useAsyncGenerate ? 'openai.image.generate.async' : 'openai.image.generate',
                                        oEnd,
                                        payload,
                                        useAsyncGenerate
                                            ? submitAsyncImageTask(oEnd, payload, requestHeaders, oEnd, {
                                                ...asyncTaskOptions,
                                                serializedBody,
                                                debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${tasks.length}] (Async)`,
                                                debugPayload: payload,
                                                onRetryStatus: currentRetryHandler
                                            })
                                            : fetchAIResult(oEnd, {
                                                ...baseFetchOptions,
                                                headers: requestHeaders,
                                                body: serializedBody,
                                                timeoutMs: 1000000,
                                                debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${tasks.length}] (Sync)`,
                                                debugPayload: payload,
                                                onRetryStatus: currentRetryHandler
                                            })
                                    ));
                                }
                            }
                        } else if (isChatModel) {
                            let messages = [];
                            if (task.refs.length > 0) {
                                let contentArr = [{ type: "text", text: task.prompt }];
                                task.refs.forEach(img => { contentArr.push({ type: "image_url", image_url: { url: img } }); });
                                messages.push({ role: "user", content: contentArr });
                            } else {
                                messages.push({ role: "user", content: task.prompt });
                            }

                            const isTangguoChat = useTangguoChatImage || (isTangguoEndpoint && isTangguoChatImageModel(actualModelId));
                            const payload = isTangguoChat
                                ? buildTangguoChatImagePayload(actualModelId, task.prompt, task.refs, generationNode)
                                : { model: actualModelId, messages: messages, "n": 1 };
                            if (isMookoEndpoint) payload.stream = true;
                            const serializedBody = JSON.stringify(payload);
                            const shouldYieldBetweenDispatches = countPerTask > 1 && serializedBody.length > 131072;

                            for (let i = 0; i < countPerTask; i++) {
                                if (i > 0 && shouldYieldBetweenDispatches) {
                                    await yieldToPaintFrame();
                                    throwIfSignalAborted(generationControl.signal);
                                }
                                promises.push(trackDebugRequest(
                                    taskDebug,
                                    isTangguoChat ? 'tangguo.chat.image' : 'chat.image-compatible',
                                    oEnd,
                                    payload,
                                    fetchAIResult(oEnd, {
                                        ...baseFetchOptions,
                                        body: serializedBody,
                                        timeoutMs: 1000000,
                                        debugStep: `提交绘图对话 [任务 ${tIdx + 1}/${tasks.length}]`,
                                        debugPayload: payload,
                                        onRetryStatus: makeRetryStatusHandler(getSlotIndex(i))
                                    })
                                ));
                            }
                        } else {
                            const taskDrawingParams = (Array.isArray(nodeDrawingParams) && nodeDrawingParams.length > 0)
                                ? nodeDrawingParams
                                : (typeof getModelDrawingParams === 'function' ? (getModelDrawingParams(node.model) || getModelDrawingParams(currentModelRef) || getModelDrawingParams(actualModelId)) : null)
                                || (window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
                            const hasRatio = taskDrawingParams.includes('ratio');
                            const hasSize = taskDrawingParams.includes('size');
                            const hasResolution = taskDrawingParams.includes('resolution');
                            const hasQuality = taskDrawingParams.includes('quality');
                            const hasFormat = taskDrawingParams.includes('format');
                            const hasBackground = taskDrawingParams.includes('background');
                            const hasThinking = taskDrawingParams.includes('thinking') || (generationNode.thinking !== undefined && generationNode.thinking !== null);
                            const hasGrounding = taskDrawingParams.includes('grounding') || (generationNode.grounding !== undefined && generationNode.grounding !== null);

                            const currentThinking = generationNode.thinking || 'medium';
                            const shouldInjectThinking = hasThinking && currentThinking && currentThinking !== 'off' && currentThinking !== 'none' && currentThinking !== '关闭';
                            const isGroundingOn = generationNode.grounding === true || generationNode.grounding === 'on' || generationNode.grounding === 'true' || generationNode.grounding === 1 || generationNode.grounding === '1' || generationNode.grounding === '开启';
                            const shouldInjectGrounding = hasGrounding && isGroundingOn;

                            const payload = {
                                model: actualModelId,
                                prompt: task.prompt,
                                "n": 1,
                                response_format: 'url'
                            };
                            if (hasResolution || isGPTImage2Model(actualModelId)) {
                                if (hasResolution || hasSize) {
                                    payload.size = normalizeGPTImage2Resolution(generationNode.imageSize);
                                }
                                if (hasQuality && generationNode.imageQuality) {
                                    payload.quality = normalizeGPTImageQuality(generationNode.imageQuality, 'auto');
                                }
                                if (hasBackground && generationNode.imageBackground) {
                                    payload.background = generationNode.imageBackground || 'auto';
                                }
                            } else {
                                if (hasRatio && generationNode.aspectRatio && generationNode.aspectRatio !== 'Auto') {
                                    payload.aspect_ratio = generationNode.aspectRatio;
                                }
                                const rawSize = String(generationNode.imageSize || '').trim();
                                const rawSizeLower = rawSize.toLowerCase();
                                const isTierSize = ['1k', '2k', '4k', '8k', '512px', 'auto'].includes(rawSizeLower);

                                // 统一尺寸参数传递规范：1K/2K/4K/8K 等档位参数统一传为大写的 image_size（与 Banana 系列保持一致，不污染模型名称）
                                if (['1k', '2k', '4k', '8k'].includes(rawSizeLower)) {
                                    payload.image_size = rawSize.toUpperCase();
                                } else if (!isTierSize && hasSize && rawSize && rawSizeLower !== 'auto') {
                                    payload.size = rawSize;
                                }

                                if (hasQuality && generationNode.imageQuality) {
                                    payload.quality = generationNode.imageQuality;
                                }
                                if (hasBackground && generationNode.imageBackground) {
                                    payload.background = generationNode.imageBackground;
                                }
                            }
                            if (hasFormat && generationNode.imageFormat) {
                                payload.output_format = generationNode.imageFormat === 'jpg' ? 'jpeg' : generationNode.imageFormat;
                            }
                            if (task.refs && task.refs.length > 0) {
                                payload.image = task.refs;
                            }
                            if (shouldInjectThinking) {
                                payload.thinking = currentThinking;
                            }
                            if (shouldInjectGrounding) {
                                payload.grounding = true;
                            }

                            const serializedBody = JSON.stringify(payload);
                            const shouldYieldBetweenDispatches = countPerTask > 1 && serializedBody.length > 131072;
                            const requestHeaders = buildImageRequestHeaders(baseFetchOptions.headers, oEnd);
                            const useAsyncGenerate = generationMode === 'async'
                                || (generationMode !== 'sync' && (actualModelId.toLowerCase().includes('gpt-image') || isComflyBaseUrl(oEnd)));

                            for (let i = 0; i < countPerTask; i++) {
                                if (i > 0 && shouldYieldBetweenDispatches) {
                                    await yieldToPaintFrame();
                                    throwIfSignalAborted(generationControl.signal);
                                }
                                const currentRetryHandler = makeRetryStatusHandler(getSlotIndex(i));
                                promises.push(trackDebugRequest(
                                    taskDebug,
                                    useAsyncGenerate ? 'openai.compat.image.async' : 'openai.compat.image',
                                    oEnd,
                                    payload,
                                    useAsyncGenerate
                                        ? submitAsyncImageTask(oEnd, payload, requestHeaders, oEnd, {
                                            ...asyncTaskOptions,
                                            serializedBody,
                                            debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${tasks.length}] (Async)`,
                                            debugPayload: payload,
                                            onRetryStatus: currentRetryHandler
                                        })
                                        : fetchAIResult(oEnd, {
                                            ...baseFetchOptions,
                                            headers: requestHeaders,
                                            body: serializedBody,
                                            timeoutMs: 1000000,
                                            debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${tasks.length}] (Sync)`,
                                            debugPayload: payload,
                                            onRetryStatus: currentRetryHandler
                                        })
                                ));
                            }
                        }
                    }

                    if (!outputFolderNode) {
                        const previewNode = targetPreviewNodes[tIdx];
                        promises = promises.map((promise, requestIndex) => {
                            return promise.then(async data => {
                                try {
                                    const earlyItems = apiConfig.apiType === 'gemini'
                                        ? extractGeminiResultItems(data)
                                        : createImageResultItems(data, task.prompt);
                                    const earlyItem = earlyItems.find(item => item && item.type === 'image') || earlyItems[0];
                                    if (!earlyItem || !previewNode || !previewNode.isGenerating) return data;

                                    const slotIndex = replaceResultIndex != null && previewNode.id === targetPreviewNode?.id
                                        ? replaceResultIndex
                                        : requestIndex;

                                    if (earlyItem.type === 'image') {
                                        const ext = typeof getImageExtensionFromUrl === 'function'
                                            ? getImageExtensionFromUrl(earlyItem.url, node.imageFormat || 'png')
                                            : (node.imageFormat || 'png');
                                        const referenceForName = (task.namingRefs || task.sourceRefs || [])[0] || task.referenceFilename || '';
                                        earlyItem.referenceFilename = earlyItem.referenceFilename || task.referenceFilename || (typeof getReferenceImageFilename === 'function' ? getReferenceImageFilename(referenceForName, '') : '');
                                        if (!earlyItem.filename) {
                                            earlyItem.filename = typeof buildGeneratedImageFilenameFromReference === 'function'
                                                ? buildGeneratedImageFilenameFromReference(referenceForName, slotIndex, {
                                                    fallbackBase: `AI_Gen_T${tIdx}_${Date.now()}`,
                                                    fallbackExt: ext,
                                                    extension: ext
                                                })
                                                : `AI_Gen_T${tIdx}_${Date.now()}_${slotIndex}.${ext}`;
                                        }
                                    }

                                    if (earlyItem.type === 'image' && previewNode && previewNode.type === 'preview') {
                                        previewNode.downloadStatuses = previewNode.downloadStatuses || {};
                                        previewNode.downloadStatuses[slotIndex] = '0%';
                                        previewNode.generationPhase = 'downloading';
                                        if (!(typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function' && window.updatePreviewNodeGenerationPhaseInPlace(previewNode, 'downloading'))) {
                                            markNodeDirty(previewNode.id);
                                            renderNodes();
                                        }

                                        try {
                                            await cacheImageResultForWorkspace(earlyItem, {
                                                prefix: 'gen',
                                                onProgress: (loaded, total) => {
                                                    let pct = '0%';
                                                    if (total > 0) {
                                                        pct = `${Math.round(loaded / total * 100)}%`;
                                                    } else {
                                                        pct = `${(loaded / 1024).toFixed(1)}KB`;
                                                    }
                                                    if (typeof window.updateNodeDownloadProgressDOM === 'function') {
                                                        window.updateNodeDownloadProgressDOM(previewNode.id, slotIndex, pct, previewNode);
                                                    } else if (previewNode.downloadStatuses) {
                                                        previewNode.downloadStatuses[slotIndex] = pct;
                                                        markNodeDirty(previewNode.id);
                                                        renderNodes();
                                                    }
                                                }
                                            });

                                            if (typeof window.updateNodeDownloadProgressDOM === 'function') {
                                                window.updateNodeDownloadProgressDOM(previewNode.id, slotIndex, '准备预览', previewNode);
                                            } else if (previewNode.downloadStatuses) {
                                                previewNode.downloadStatuses[slotIndex] = '准备预览';
                                                markNodeDirty(previewNode.id);
                                                renderNodes();
                                            }

                                            await ensureCanvasPreviewThumbForResult(earlyItem);
                                        } finally {
                                            if (previewNode.downloadStatuses) {
                                                delete previewNode.downloadStatuses[slotIndex];
                                                if (Object.keys(previewNode.downloadStatuses).length === 0) {
                                                    previewNode.downloadStatuses = null;
                                                    previewNode.generationPhase = null;
                                                }
                                            }
                                        }
                                    } else {
                                        if (earlyItem.type === 'image') {
                                            await cacheImageResultForWorkspace(earlyItem, { prefix: 'gen' });
                                            await ensureCanvasPreviewThumbForResult(earlyItem);
                                        }
                                    }
                                    const nextResults = Array.isArray(previewNode.results) ? previewNode.results.slice() : [];
                                    const previousCustomFilename = nextResults[slotIndex]?.customFilename || '';
                                    if (earlyItem.type === 'image' && previousCustomFilename) {
                                        earlyItem.customFilename = previousCustomFilename;
                                    }
                                    nextResults[slotIndex] = earlyItem;
                                    previewNode.results = nextResults;
                                    clearPreviewRegeneratingSlot(previewNode, slotIndex, generationToken);
                                    const updatedSlotInPlace = typeof window.updatePreviewNodeSlotInPlace === 'function'
                                        && window.updatePreviewNodeSlotInPlace(previewNode, slotIndex, earlyItem);
                                    if (!updatedSlotInPlace) {
                                        markNodeDirty(previewNode.id);
                                    }
                                    if (!(typeof updateAINodeGenerationUIInPlace === 'function' && updateAINodeGenerationUIInPlace(node))) {
                                        markNodeDirty(node.id);
                                    }
                                    if (typeof window.updateAINodeBadgesInPlace === 'function') {
                                        window.updateAINodeBadgesInPlace(node);
                                    }
                                    if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                                        window.updateCanvasGlobalGenerationStatus();
                                    }
                                    renderNodes();
                                } catch (innerErr) {
                                    console.error("缓存生成图片失败: ", innerErr);
                                }
                                return data;
                            });
                        });
                    }

                    const settledResults = await Promise.allSettled(promises);
                    const resetSlotIndex = (replaceResultIndex != null && targetPn?.id === targetPreviewNode?.id) ? replaceResultIndex : null;
                    const shouldResetAINodeRetry = (node?.activeGenerationCount || 0) <= 1;
                    setNodeGenerationRetryStatus(targetPn, shouldResetAINodeRetry ? node : null, resetSlotIndex, { type: 'reset' });
                    const validResults = [];
                    const errorMsgs = [];
                    const taskSuccessStats = { count: 0, cost: 0, pricedCount: 0 };
                    
                    settledResults.forEach(res => {
                        if (res.status === 'fulfilled') {
                            const data = res.value;
                            if (apiConfig.apiType === 'gemini') {
                                const respItems = extractGeminiResultItems(data);
                                validResults.push(...respItems);
                                const metrics = collectSuccessfulResponseCostMetrics(data, respItems);
                                taskSuccessStats.count += metrics.count;
                                taskSuccessStats.cost += metrics.cost;
                                taskSuccessStats.pricedCount += metrics.pricedCount;
                            } else {
                                const respItems = createImageResultItems(data, task.prompt);
                                if (respItems.length > 0) {
                                    validResults.push(...respItems);
                                    const metrics = collectSuccessfulResponseCostMetrics(data, respItems);
                                    taskSuccessStats.count += metrics.count;
                                    taskSuccessStats.cost += metrics.cost;
                                    taskSuccessStats.pricedCount += metrics.pricedCount;
                                } else if (data.choices && data.choices[0] && data.choices[0].message) {
                                    const content = data.choices[0].message.content;
                                    if (content) validResults.push({ type: 'text', content });
                                }
                            }
                        } else { 
                            const errObj = res.reason;
                            let errMsg = errObj?.message || errObj || '未知错误';
                            if (errMsg === 'Failed to fetch' || errObj?.name === 'TypeError') errMsg = "请求被拦截(CORS)或网络无效。";
                            errorMsgs.push(`${errMsg}\n\n详细信息: ${errObj?.stack || errObj}`); 
                        }
                    });
                    if (taskSuccessStats.count > 0 && !isGenerationTokenCancelled(generationToken) && typeof window.recordSuccessfulImageGeneration === 'function') {
                        window.recordSuccessfulImageGeneration(taskSuccessStats);
                    }
                    const imageResults = validResults.filter(res => res.type === 'image');
                    imageResults.forEach((res, resIdx) => {
                        const ext = typeof getImageExtensionFromUrl === 'function'
                            ? getImageExtensionFromUrl(res.url, node.imageFormat || 'png')
                            : (node.imageFormat || 'png');
                        const referenceForName = (task.namingRefs || task.sourceRefs || [])[0] || task.referenceFilename || '';
                        res.referenceFilename = res.referenceFilename || task.referenceFilename || (typeof getReferenceImageFilename === 'function' ? getReferenceImageFilename(referenceForName, '') : '');
                        if (!res.filename) {
                            res.filename = typeof buildGeneratedImageFilenameFromReference === 'function'
                                ? buildGeneratedImageFilenameFromReference(referenceForName, resIdx, {
                                    fallbackBase: `AI_Gen_T${tIdx}_${Date.now()}`,
                                    fallbackExt: ext,
                                    extension: ext
                                })
                                : `AI_Gen_T${tIdx}_${Date.now()}_${resIdx}.${ext}`;
                        }
                    });
                    taskDebug.settled = settledResults.map((res, idx) => res.status === 'fulfilled'
                        ? { index: idx, status: 'fulfilled', response: summarizeDebugValue(res.value) }
                        : { index: idx, status: 'rejected', error: summarizeDebugError(res.reason) });
                    taskDebug.results = validResults.map(summarizeDebugResult);
                    taskDebug.errors = errorMsgs.map(summarizeDebugString);

                    const pn = targetPreviewNodes[tIdx];
                    const taskFinishedAt = Date.now();
                    pn.timeTaken = formatFinalGenerationElapsedSeconds(pn.startTime, taskFinishedAt);
                    if (outputFolderNode) {
                        for (const resultItem of validResults) {
                            if (!resultItem || resultItem.type !== 'image' || !resultItem.url) continue;
                            await cacheImageResultForWorkspace(resultItem, { prefix: 'gen' });

                            await ensureCanvasPreviewThumbForResult(resultItem);
                            if (!resultItem.historyThumb && typeof getThumbnail === 'function') {
                                try {
                                    const thumbSource = resultItem.thumb || resultItem.url;
                                    resultItem.historyThumb = await getThumbnail(thumbSource, 320);
                                } catch (e) {}
                            }
                            if ((!resultItem.origW || !resultItem.origH) && typeof loadImageInfo === 'function') {
                                try {
                                    const info = await loadImageInfo(resultItem.url);
                                    resultItem.origW = resultItem.origW || info.width;
                                    resultItem.origH = resultItem.origH || info.height;
                                } catch (e) {}
                            }
                        }
                    } else {
                        const pendingHistoryId = pendingHistoryIds[tIdx];
                        let hasUpdatedMetadata = false;
                        const replacementStateForDownload = previewReplacementState.get(pn.id);
                        for (let resIdx = 0; resIdx < validResults.length; resIdx++) {
                            const resultItem = validResults[resIdx];
                            if (!resultItem || resultItem.type !== 'image' || !resultItem.url) continue;

                            const targetSlotIndex = (replacementStateForDownload && replacementStateForDownload.replaceResultIndex != null)
                                ? Math.min(Math.max(0, parseInt(replacementStateForDownload.replaceResultIndex, 10) || 0), Math.max(0, (pn.results?.length || 1) - 1))
                                : resIdx;

                            pn.downloadStatuses = pn.downloadStatuses || {};
                            pn.downloadStatuses[targetSlotIndex] = '0%';
                            pn.generationPhase = 'downloading';
                            if (!(typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function' && window.updatePreviewNodeGenerationPhaseInPlace(pn, 'downloading'))) {
                                markNodeDirty(pn.id);
                                renderNodes();
                            }

                            try {
                                await cacheImageResultForWorkspace(resultItem, {
                                    prefix: 'gen',
                                    onProgress: (loaded, total) => {
                                        let pct = '0%';
                                        if (total > 0) {
                                            pct = `${Math.round(loaded / total * 100)}%`;
                                        } else {
                                            pct = `${(loaded / 1024).toFixed(1)}KB`;
                                        }
                                        if (typeof window.updateNodeDownloadProgressDOM === 'function') {
                                            window.updateNodeDownloadProgressDOM(pn.id, targetSlotIndex, pct, pn);
                                        } else if (pn.downloadStatuses) {
                                            pn.downloadStatuses[targetSlotIndex] = pct;
                                            markNodeDirty(pn.id);
                                            renderNodes();
                                        }
                                    }
                                });

                                if (typeof window.updateNodeDownloadProgressDOM === 'function') {
                                    window.updateNodeDownloadProgressDOM(pn.id, targetSlotIndex, '准备预览', pn);
                                } else if (pn.downloadStatuses) {
                                    pn.downloadStatuses[targetSlotIndex] = '准备预览';
                                    markNodeDirty(pn.id);
                                    renderNodes();
                                }

                                await ensureCanvasPreviewThumbForResult(resultItem);
                            } finally {
                                if (pn.downloadStatuses) {
                                    delete pn.downloadStatuses[targetSlotIndex];
                                    if (Object.keys(pn.downloadStatuses).length === 0) {
                                        pn.downloadStatuses = null;
                                        pn.generationPhase = null;
                                    }
                                }
                            }

                            if (Array.isArray(pn.results) && targetSlotIndex < pn.results.length) {
                                const nextResults = pn.results.slice();
                                const previousCustomFilename = nextResults[targetSlotIndex]?.customFilename || '';
                                if (resultItem.type === 'image' && previousCustomFilename) {
                                    resultItem.customFilename = previousCustomFilename;
                                }
                                nextResults[targetSlotIndex] = resultItem;
                                pn.results = nextResults;
                                if (typeof window.updatePreviewNodeSlotInPlace === 'function') {
                                    window.updatePreviewNodeSlotInPlace(pn, targetSlotIndex, resultItem);
                                }
                            }

                            if (!resultItem.historyThumb && typeof getThumbnail === 'function') {
                                try {
                                    const thumbSource = resultItem.thumb || resultItem.url;
                                    resultItem.historyThumb = await getThumbnail(thumbSource, 320);
                                } catch (e) {}
                            }
                            if ((!resultItem.origW || !resultItem.origH) && typeof loadImageInfo === 'function') {
                                try {
                                    const info = await loadImageInfo(resultItem.url);
                                    resultItem.origW = resultItem.origW || info.width;
                                    resultItem.origH = resultItem.origH || info.height;
                                    hasUpdatedMetadata = true;
                                } catch (e) {}
                            }
                        }
                    }
                    const previewErrorResults = errorMsgs.map(errorText => {
                        const cleanError = String(errorText || '生成失败').split('\n')[0].trim() || '生成失败';
                        return {
                            type: 'error',
                            content: cleanError.length > 120 ? cleanError.slice(0, 120) + '...' : cleanError,
                            detail: errorText
                        };
                    });
                    const replacementState = previewReplacementState.get(pn.id);
                    if (replacementState) {
                        const nextResults = Array.isArray(pn.results) ? pn.results.map(item => ({ ...(item || {}) })) : [];
                        const replacementItem = validResults.find(item => item && item.type === 'image')
                            || validResults[0]
                            || previewErrorResults[0]
                            || null;
                        if (replacementItem) {
                            const targetIndex = Math.min(replacementState.replaceResultIndex, Math.max(0, nextResults.length - 1));
                            const previousCustomFilename = nextResults[targetIndex]?.customFilename || '';
                            const nextReplacementItem = replacementItem.type === 'image' && previousCustomFilename
                                ? { ...replacementItem, customFilename: previousCustomFilename }
                                : replacementItem;
                            if (nextResults.length === 0) nextResults.push(nextReplacementItem);
                            else nextResults[targetIndex] = nextReplacementItem;
                        }
                        pn.results = nextResults;
                        if (pn.activePreviewIndex == null) {
                            pn.activePreviewIndex = replacementState.replaceResultIndex;
                        }
                        clearPreviewRegeneratingSlot(pn, replacementState.replaceResultIndex, generationToken);
                    } else {
                        const pendingResults = Array.isArray(pn.results) && pn.results.length > 0
                            ? pn.results.slice()
                            : Array.from({ length: countPerTask }, (_, index) => ({ type: 'pending', index, startTime: pn.startTime || Date.now() }));
                        const nextItems = validResults.concat(previewErrorResults);
                        nextItems.forEach((item, index) => {
                            if (index < pendingResults.length) pendingResults[index] = item;
                            else pendingResults.push(item);
                        });
                        pn.results = pendingResults.filter(item => item && item.type !== 'pending');
                    }
                    pn.errorMessages = errorMsgs;
                    if (pn.regeneratingSlots && Object.keys(pn.regeneratingSlots).length === 0) pn.regeneratingSlots = null;
                    finishPreviewNodeGeneration(pn, generationToken);
                    stopPreviewNodeTimerIfDone(pn, taskFinishedAt);
                    markNodeDirty(pn.id);
                    if (!(typeof updateAINodeGenerationUIInPlace === 'function' && updateAINodeGenerationUIInPlace(node))) {
                        markNodeDirty(node.id);
                    }
                    if (typeof window.updateAINodeBadgesInPlace === 'function') {
                        window.updateAINodeBadgesInPlace(node);
                    }
                    if (typeof window.updateCanvasGlobalGenerationStatus === 'function') {
                        window.updateCanvasGlobalGenerationStatus();
                    }
                    if (typeof refreshConnectedStitchNodesForSource === 'function') refreshConnectedStitchNodesForSource(pn.id);
                    renderNodes(); 

                    // 历史记录
                    const historyDate = new Date().toLocaleString('zh-CN', {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit'});
                    const promptPreview = task.prompt.substring(0, 60) + (task.prompt.length > 60 ? '...' : '');
                    if (outputFolderNode && imageResults.length > 0) {
                        const saveStats = await saveImageResultsToFolderNode(imageResults, outputFolderNode, {
                            taskIndex: tIdx,
                            fallbackFormat: node.imageFormat || 'png'
                        });
                        generationSummary.savedToFolder += saveStats.saved;
                        generationSummary.folderSaveFailed += saveStats.failed;
                        outputFolderNode.folderStatus = saveStats.failed > 0
                            ? `已保存 ${generationSummary.savedToFolder} 张，失败 ${generationSummary.folderSaveFailed} 张`
                            : `已保存 ${generationSummary.savedToFolder} 张原图`;
                        outputFolderNode.folderError = saveStats.errors[0] || '';
                        if (saveStats.failed > 0) {
                            errorMsgs.push(`文件夹输出失败 ${saveStats.failed} 张：${saveStats.errors[0] || '未知错误'}`);
                        }
                        markNodeDirty(outputFolderNode.id);
                        renderNodes();
                        renderEdges();
                    }
                    if (validResults.length > 0) {
                        generationSummary.completedTasks++;
                        generationSummary.resultCount += validResults.length;
                        generationSummary.imageCount += imageResults.length;
                    }
                    if (errorMsgs.length > 0) {
                        generationSummary.failedTasks++;
                    }
                    const finalHistoryItems = [];
                    if (imageResults.length > 0) {
                        const batchId = options.historyBatchId || pendingHistoryIds[tIdx] || ('hist_batch_' + Date.now() + '_' + tIdx);
                        const batchCount = Number.isInteger(options.historyBatchCount) ? options.historyBatchCount : imageResults.length;
                        const batchDebugText = buildGenerationDebugReport(generationDebug, taskDebug, errorMsgs.length > 0 ? 'partial-success' : 'success', {
                            model: actualModelId,
                            apiPlatform: activeApiPlatform,
                            timeTaken: pn.timeTaken || '0',
                            resultCount: imageResults.length
                        });
                        imageResults.forEach((res, resIdx) => {
                            const batchIndex = Number.isInteger(options.historyBatchIndex) ? options.historyBatchIndex : (resIdx + 1);
                            finalHistoryItems.push({
                                id: 'hist_' + Date.now() + Math.random().toString(36).substr(2, 5),
                                batchId,
                                batchIndex,
                                batchCount,
                                status: errorMsgs.length > 0 ? 'partial' : 'success',
                                date: historyDate,
                                timeTaken: pn.timeTaken || '0',
                                model: actualModelId,
                                apiPlatform: activeApiPlatform,
                                apiType: apiConfig.apiType,
                                baseUrl: stripComflyApiPath(endpoint || ''),
                                prompt: promptPreview,
                                url: res.url,
                                thumb: res.historyThumb && res.historyThumb !== res.url ? res.historyThumb : (res.thumb && res.thumb !== res.url ? res.thumb : ''),
                                filename: res.filename || '',
                                referenceFilename: res.referenceFilename || '',
                                origW: res.origW || res.width || null,
                                origH: res.origH || res.height || null,
                                error: resIdx === 0 && errorMsgs.length > 0 ? errorMsgs[0] : '',
                                debugText: resIdx === 0 ? batchDebugText : '',
                                debugRefId: batchId,
                                selectedResultIndex: resIdx,
                                cost: res.cost != null ? res.cost : null
                            });
                        });
                    } else if (validResults.length > 0) {
                        const batchId = options.historyBatchId || pendingHistoryIds[tIdx];
                        const batchIndex = Number.isInteger(options.historyBatchIndex) ? options.historyBatchIndex : 1;
                        const batchCount = Number.isInteger(options.historyBatchCount) ? options.historyBatchCount : 1;
                        finalHistoryItems.push({
                            id: 'hist_' + Date.now() + Math.random().toString(36).substr(2, 5),
                            batchId,
                            batchIndex,
                            batchCount,
                            status: errorMsgs.length > 0 ? 'partial' : 'success',
                            date: historyDate,
                            timeTaken: pn.timeTaken || '0',
                            model: actualModelId,
                            apiPlatform: activeApiPlatform,
                            apiType: apiConfig.apiType,
                            baseUrl: stripComflyApiPath(endpoint || ''),
                            prompt: promptPreview,
                            textResult: validResults.map(summarizeDebugResult),
                            debugText: buildGenerationDebugReport(generationDebug, taskDebug, errorMsgs.length > 0 ? 'partial-success' : 'success', {
                                model: actualModelId,
                                apiPlatform: activeApiPlatform,
                                timeTaken: pn.timeTaken || '0',
                                textResults: validResults.map(summarizeDebugResult)
                            })
                        });
                    } else if (errorMsgs.length > 0) {
                        const batchId = options.historyBatchId || pendingHistoryIds[tIdx];
                        const batchIndex = Number.isInteger(options.historyBatchIndex) ? options.historyBatchIndex : 1;
                        const batchCount = Number.isInteger(options.historyBatchCount) ? options.historyBatchCount : 1;
                        finalHistoryItems.push({
                            id: 'hist_' + Date.now() + Math.random().toString(36).substr(2, 5),
                            batchId,
                            batchIndex,
                            batchCount,
                            status: 'failed',
                            date: historyDate,
                            timeTaken: pn.timeTaken || '0',
                            model: actualModelId,
                            apiPlatform: activeApiPlatform,
                            apiType: apiConfig.apiType,
                            baseUrl: stripComflyApiPath(endpoint || ''),
                            prompt: promptPreview,
                            error: errorMsgs[0],
                            debugText: buildGenerationDebugReport(generationDebug, taskDebug, 'failed', {
                                model: actualModelId,
                                apiPlatform: activeApiPlatform,
                                timeTaken: pn.timeTaken || '0',
                                errors: errorMsgs.map(summarizeDebugString)
                            })
                        });
                    }
                    if (finalHistoryItems.length > 0) {
                        replaceGenerationHistoryItem(pendingHistoryIds[tIdx], finalHistoryItems);
                        saveHistory();
                        refreshHistorySidebarIfOpen();
                    }

                    // 行内静默下载
                    if (validResults.length > 0 && storageConfig.autoDownload && !outputFolderNode) {
                        const folderPrefix = getDownloadFilenamePrefix();
                        const targetDirectory = storageConfig.autoDownloadPath || '';
                        let dlCount = 0, dlFail = 0;
                        const dlTasks = validResults.map((res, idx) => {
                            if (res.type !== 'image') return Promise.resolve();
                            return fetchImageBlob(res.url).then(blob => {
                                const ext = typeof getImageExtensionFromBlob === 'function'
                                    ? getImageExtensionFromBlob(blob, node.imageFormat || 'png')
                                    : (node.imageFormat || 'png');
                                const filename = res.filename || (typeof buildGeneratedImageFilenameFromReference === 'function'
                                    ? buildGeneratedImageFilenameFromReference(res.referenceFilename || (task.namingRefs || task.sourceRefs || [])[0] || '', idx, {
                                        fallbackBase: `${folderPrefix}AI_Gen_T${tIdx}_${Date.now()}`,
                                        fallbackExt: ext,
                                        extension: ext,
                                        usePrefix: false
                                    })
                                    : `${folderPrefix}AI_Gen_T${tIdx}_${Date.now()}_${idx}.${ext}`);
                                return saveBlobWithConfiguredPath(blob, filename, targetDirectory);
                            }).then(() => {
                                dlCount++;
                            }).catch(() => { dlFail++; });
                        });
                        Promise.all(dlTasks).then(() => {
                            if (dlCount > 0) {
                                const usedNativePath = !!(targetDirectory && window.nativeBridge && window.nativeBridge.isAvailable());
                                const fallbackHint = targetDirectory && !usedNativePath ? '，已使用浏览器默认目录' : '';
                                showToast(dlFail > 0
                                    ? `✅ 已自动下载 ${dlCount} 张图片，${dlFail} 张失败${fallbackHint}`
                                    : `✅ 已自动下载 ${dlCount} 张图片${fallbackHint}`);
                            }
                        });
                    }
                });

                await Promise.all(taskPromises);
                linkedPreviews.forEach((pn, idx) => {
                    if (!pn || !pn.isGenerating) return;
                    const finishedAt = Date.now();
                    finishPreviewNodeGeneration(pn, generationToken);
                    pn.timeTaken = pn.startTime ? formatFinalGenerationElapsedSeconds(pn.startTime, finishedAt, pn.timeTaken || '0') : (pn.timeTaken || '0');
                    stopPreviewNodeTimerIfDone(pn, finishedAt);
                    if (idx >= targetPreviewNodes.length && (!pn.results || pn.results.length === 0)) {
                        pn.errorMessages = [];
                    }
                    if (typeof refreshConnectedStitchNodesForSource === 'function') refreshConnectedStitchNodesForSource(pn.id);
                });
                if (window.canvasGenerationSession) {
                    const sess = window.canvasGenerationSession;
                    sess.completedTasks += generationSummary.completedTasks;
                    sess.failedTasks += generationSummary.failedTasks;
                    sess.imageCount += generationSummary.imageCount;
                    sess.resultCount += generationSummary.resultCount;
                    sess.savedToFolder += generationSummary.savedToFolder;
                    sess.folderSaveFailed += generationSummary.folderSaveFailed;
                    if (outputFolderNode) {
                        sess.hasFolderOutput = true;
                        if (generationSummary.savedToFolder === 0 && generationSummary.folderSaveFailed === 0) {
                            sess.noImageCount += 1;
                        }
                    }
                }
                // 注意：不再在此处单个任务完成时立即发送 notifyGenerationResult，而是等画布内全部生图完成统一通知
                recordHistory();

            } catch (error) {
                if (isGenerationTokenCancelled(generationToken) || error?.code === 'generation_aborted' || error?.isAbortedByDebug) {
                    if (window.canvasGenerationSession) {
                        window.canvasGenerationSession.abortedTasks += tasks.length;
                        window.canvasGenerationSession.failedTasks += tasks.length;
                    }
                    if (error?.isAbortedByDebug) {
                        showToast('调试生图已手动中止');
                        
                        if (Array.isArray(pendingHistoryIds)) {
                            pendingHistoryIds.forEach(histId => {
                                replaceGenerationHistoryItem(histId, [{
                                    id: histId,
                                    batchId: histId,
                                    batchIndex: 1,
                                    batchCount: 1,
                                    status: 'failed',
                                    date: new Date().toLocaleString('zh-CN', {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit'}),
                                    timeTaken: '0',
                                    model: actualModelId,
                                    apiPlatform: activeApiPlatform,
                                    apiType: apiConfig.apiType,
                                    baseUrl: stripComflyApiPath(endpoint || ''),
                                    prompt: basePrompt.substring(0, 60) + (basePrompt.length > 60 ? '...' : ''),
                                    error: '调试已手动中止',
                                    debugText: '用户在调试原文确认弹窗中点击了中止'
                                }]);
                            });
                            saveHistory();
                            refreshHistorySidebarIfOpen();
                        }

                        linkedPreviews.forEach(pn => {
                            const failedAt = Date.now();
                            finishPreviewNodeGeneration(pn, generationToken);
                            pn.timeTaken = pn.startTime ? formatFinalGenerationElapsedSeconds(pn.startTime, failedAt, pn.timeTaken || '0') : (pn.timeTaken || '0');
                            stopPreviewNodeTimerIfDone(pn, failedAt);
                            
                            if (Array.isArray(pn.results)) {
                                pn.results = pn.results.map(r => {
                                    if (r && r.type === 'pending') {
                                        return {
                                            type: 'error',
                                            content: '调试已中止',
                                            detail: '用户在调试弹窗中点击了中止'
                                        };
                                    }
                                    return r;
                                });
                            }
                            markNodeDirty(pn.id);
                        });
                        if (!(typeof updateAINodeGenerationUIInPlace === 'function' && updateAINodeGenerationUIInPlace(node))) {
                            markNodeDirty(node.id);
                        }
                        renderNodes();
                    }
                    return;
                }
                let errorMsg = error.message;
                if (errorMsg === 'Failed to fetch' || error.name === 'TypeError') errorMsg = "请求被拦截(CORS)或地址无效。";
                showToast(`系统分配错误: ${errorMsg}`);
                linkedPreviews.forEach(pn => {
                    const failedAt = Date.now();
                    finishPreviewNodeGeneration(pn, generationToken);
                    pn.timeTaken = pn.startTime ? formatFinalGenerationElapsedSeconds(pn.startTime, failedAt, pn.timeTaken || '0') : (pn.timeTaken || '0');
                    stopPreviewNodeTimerIfDone(pn, failedAt);
                    if (targetPreviewNodes.includes(pn)) {
                        const systemErrorResult = {
                            type: 'error',
                            content: '查看历史记录中的报错信息',
                            detail: errorMsg
                        };
                        const replacementState = previewReplacementState.get(pn.id);
                        if (replacementState) {
                            const nextResults = Array.isArray(pn.results) ? pn.results.map(item => ({ ...(item || {}) })) : [systemErrorResult];
                            const targetIndex = Math.min(replacementState.replaceResultIndex, Math.max(0, nextResults.length - 1));
                            nextResults[targetIndex] = systemErrorResult;
                            pn.results = nextResults;
                            if (pn.activePreviewIndex == null) {
                                pn.activePreviewIndex = replacementState.replaceResultIndex;
                            }
                            clearPreviewRegeneratingSlot(pn, replacementState.replaceResultIndex, generationToken);
                        } else {
                            pn.results = [systemErrorResult];
                        }
                        if (pn.regeneratingSlots && Object.keys(pn.regeneratingSlots).length === 0) pn.regeneratingSlots = null;
                        pn.errorMessages = [errorMsg];
                        const catchResetSlotIndex = replacementState ? replacementState.replaceResultIndex : null;
                        const catchResetAINode = (node?.activeGenerationCount || 0) <= 1 ? node : null;
                        setNodeGenerationRetryStatus(pn, catchResetAINode, catchResetSlotIndex, { type: 'reset' });
                        markNodeDirty(pn.id);
                        if (typeof refreshConnectedStitchNodesForSource === 'function') refreshConnectedStitchNodesForSource(pn.id);
                    }
                });
                tasks.forEach((task, tIdx) => {
                    const taskDebug = generationDebug.tasks[tIdx] || {
                        taskIndex: tIdx,
                        prompt: summarizeDebugString(task.prompt || ''),
                        refs: summarizeDebugImageRefs(task.refs || []),
                        requests: [],
                        settled: [],
                        results: [],
                        errors: []
                    };
                    taskDebug.errors = [...(taskDebug.errors || []), summarizeDebugString(errorMsg)];
                    replaceGenerationHistoryItem(pendingHistoryIds[tIdx], [{
                        id: 'hist_' + Date.now() + Math.random().toString(36).substr(2, 5),
                        batchId: pendingHistoryIds[tIdx],
                        batchIndex: 1,
                        batchCount: 1,
                        status: 'failed',
                        date: new Date().toLocaleString('zh-CN', {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit'}),
                        timeTaken: targetPreviewNodes[tIdx]?.timeTaken || '0',
                        model: generationDebug.actualModel || currentModel,
                        apiPlatform: activeApiPlatform,
                        apiType: apiConfig.apiType,
                        baseUrl: stripComflyApiPath(apiConfig.baseUrl || ''),
                        prompt: task.prompt.substring(0, 60) + (task.prompt.length > 60 ? '...' : ''),
                        error: errorMsg,
                        debugText: buildGenerationDebugReport(generationDebug, taskDebug, 'system-failed', {
                            model: generationDebug.actualModel || currentModel,
                            apiPlatform: activeApiPlatform,
                            timeTaken: targetPreviewNodes[tIdx]?.timeTaken || '0',
                            systemError: summarizeDebugError(error)
                        })
                    }]);
                });
                saveHistory();
                scheduleHistorySidebarRefreshIdle();
                if (window.canvasGenerationSession) {
                    window.canvasGenerationSession.failedTasks += tasks.length;
                    window.canvasGenerationSession.errors.push(errorMsg);
                }
                recordHistory();
            } finally {
                unregisterAIImageGenerationController(generationToken);
                targetPreviewNodes.forEach(pn => {
                    finishPreviewNodeGeneration(pn, generationToken);
                    if (pn.type === 'preview') {
                        const replacementState = previewReplacementState.get(pn.id);
                        if (replacementState && replacementState.replaceResultIndex != null) {
                            clearPreviewRegeneratingSlot(pn, replacementState.replaceResultIndex, generationToken);
                        }
                        const hasRemainingTokens = Array.isArray(pn.activeGenerationTokens) && pn.activeGenerationTokens.length > 0;
                        stopPreviewNodeTimerIfDone(pn, Date.now(), !hasRemainingTokens);
                        markNodeDirty(pn.id);
                    }
                });
                finishAINodeGeneration(node, generationToken);
                if (node && node.id && !(typeof updateAINodeGenerationUIInPlace === 'function' && updateAINodeGenerationUIInPlace(node))) {
                    markNodeDirty(node.id);
                }
                renderNodes();
                renderEdges();
                updateAlignPanelVisibility();

                // 检查画布中是否还有其他正在进行的绘图生成（不论中间穿插了几次生图，必须等画布内全部完成才发出最终通知）
                const isStillGenerating = isCanvasGeneratingActive();
                if (!isStillGenerating) {
                    const sess = window.canvasGenerationSession || window.batchGenerationSummary;
                    if (sess && (sess.nodeCount > 0 || sess.totalTasks > 0 || sess.completedTasks > 0 || sess.failedTasks > 0)) {
                        const hasCompleted = sess.completedTasks > 0;
                        const hasFailed = sess.failedTasks > 0;
                        const notifyStatus = hasCompleted ? (hasFailed ? 'partial' : 'success') : 'failed';

                        // 构造系统/桌面通知文案
                        let notifyMessage = '';
                        if (sess.hasFolderOutput) {
                            if (sess.folderSaveFailed > 0) {
                                notifyMessage = `绘图已结束，已保存 ${sess.savedToFolder} 张原图，${sess.folderSaveFailed} 张保存失败。`;
                            } else if (sess.savedToFolder > 0) {
                                notifyMessage = `绘图已完成，已保存 ${sess.savedToFolder} 张原图到文件夹。`;
                            } else {
                                notifyMessage = '绘图已结束，未返回可保存的图片。';
                            }
                        } else if (notifyStatus === 'failed') {
                            if (sess.abortedTasks > 0 && sess.completedTasks === 0) {
                                notifyMessage = '绘图任务已中止。';
                            } else {
                                const totalCount = sess.totalTasks || sess.failedTasks || 1;
                                notifyMessage = `绘图任务失败，共 ${totalCount} 个任务未返回有效结果。`;
                            }
                        } else if (notifyStatus === 'partial') {
                            const totalCount = sess.totalTasks || (sess.completedTasks + sess.failedTasks);
                            notifyMessage = `绘图任务部分完成：${sess.completedTasks}/${totalCount} 个任务返回结果，共 ${sess.imageCount} 张图片（失败 ${sess.failedTasks} 个）。`;
                        } else {
                            if (sess.totalTasks > 1 || sess.imageCount > 1) {
                                notifyMessage = `全部绘图任务已完成：${sess.completedTasks}/${sess.totalTasks || sess.completedTasks} 个任务返回结果，共 ${sess.imageCount} 张图片。`;
                            } else {
                                notifyMessage = `绘图任务已完成，已生成图片。`;
                            }
                        }

                        if (typeof notifyGenerationResult === 'function') {
                            notifyGenerationResult(notifyStatus, { message: notifyMessage });
                        }

                        // 构造画内 Toast 提示文案
                        let toastMessage = '';
                        if (sess.hasFolderOutput) {
                            if (sess.folderSaveFailed > 0) {
                                toastMessage = `🎉 绘图全部完成，已保存 ${sess.savedToFolder} 张原图，${sess.folderSaveFailed} 张保存失败`;
                            } else if (sess.savedToFolder > 0) {
                                toastMessage = `🎉 绘图全部完成，已保存 ${sess.savedToFolder} 张原图到文件夹`;
                            } else {
                                toastMessage = '绘图完成，但没有返回可保存的图片';
                            }
                        } else if (notifyStatus === 'failed') {
                            if (sess.abortedTasks === 0) {
                                toastMessage = `绘图任务失败：${sess.errors[0] || '未返回有效结果'}`;
                            }
                        } else if (notifyStatus === 'partial') {
                            toastMessage = `绘图部分完成：已生成 ${sess.imageCount} 张图片，${sess.failedTasks} 个任务失败`;
                        } else {
                            if (sess.imageCount > 1) {
                                toastMessage = `🎉 全部绘图任务已完成，共生成 ${sess.imageCount} 张图片！`;
                            } else {
                                toastMessage = `🎉 全部绘图任务已完成！`;
                            }
                        }

                        if (toastMessage) {
                            showToast(toastMessage, notifyStatus === 'failed' ? 'danger' : (notifyStatus === 'partial' ? 'warning' : 'success'));
                        }
                    }
                    window.canvasGenerationSession = null;
                    window.batchGenerationSummary = null;
                }
            }
        }

window.isGPTImageModel = isGPTImageModel;
window.isOpenAIChatImageModel = isOpenAIChatImageModel;
window.shouldUseGPTImageFormat = shouldUseGPTImageFormat;
window.buildOpenAIImageEndpoint = buildOpenAIImageEndpoint;
window.stripComflyApiPath = stripComflyApiPath;
window.normalizeOpenAICompatBaseUrl = normalizeOpenAICompatBaseUrl;
window.buildOpenAIChatEndpoint = buildOpenAIChatEndpoint;
window.buildGeminiGenerateContentEndpoint = buildGeminiGenerateContentEndpoint;
window.shouldUseGeminiInteractionsApi = shouldUseGeminiInteractionsApi;
window.buildGeminiInteractionsEndpoint = buildGeminiInteractionsEndpoint;
window.buildGeminiInteractionsPayload = buildGeminiInteractionsPayload;
window.buildGeminiGenerateContentImagePayload = buildGeminiGenerateContentImagePayload;
window.buildOpenAIImagePayload = buildOpenAIImagePayload;
window.isMookoBaseUrl = isMookoBaseUrl;
window.getMookoKnownHost = getMookoKnownHost;
window.normalizeMookoVersionedBaseUrl = normalizeMookoVersionedBaseUrl;
window.normalizeMookoOpenAIBaseUrl = normalizeMookoOpenAIBaseUrl;
window.normalizeMookoGeminiBaseUrl = normalizeMookoGeminiBaseUrl;
window.normalizeMookoImageAssetBaseUrl = normalizeMookoImageAssetBaseUrl;
window.isMookoRelativeImageUrl = isMookoRelativeImageUrl;
window.isMookoGPTImage2ProModel = isMookoGPTImage2ProModel;
window.isMookoGPTImage2Model = isMookoGPTImage2Model;
window.isMookoChatImageModel = isMookoChatImageModel;
window.isTangguoBaseUrl = isTangguoBaseUrl;
window.getTangguoKnownHost = getTangguoKnownHost;
window.isTangguoChatImageModel = isTangguoChatImageModel;
window.getTangguoAspectRatio = getTangguoAspectRatio;
window.shouldUseTangguoImageConfig = shouldUseTangguoImageConfig;
window.isTangguoGPTImage2Model = isTangguoGPTImage2Model;
window.shouldUseTangguoChatImageEndpoint = shouldUseTangguoChatImageEndpoint;
window.buildTangguoChatImagePayload = buildTangguoChatImagePayload;
window.stripDataUrlPrefix = stripDataUrlPrefix;
window.getMookoPayloadRefs = getMookoPayloadRefs;
window.getMookoImageSizeValue = getMookoImageSizeValue;
window.buildMookoImageEndpoint = buildMookoImageEndpoint;
window.buildMookoImagePayload = buildMookoImagePayload;
window.normalizeMookoImageUrl = normalizeMookoImageUrl;
window.buildMookoGeminiPayload = buildMookoGeminiPayload;
window.appendAsyncQuery = appendAsyncQuery;
window.submitAsyncImageTask = submitAsyncImageTask;
window.cancelAIImageGeneration = cancelAIImageGeneration;
window.cancelPreviewImageGeneration = cancelPreviewImageGeneration;
window.shouldUseAsyncEditEndpoint = shouldUseAsyncEditEndpoint;
window.pollOpenAIImageTask = pollOpenAIImageTask;
window.getGPTImageSizeOptions = getGPTImageSizeOptions;
window.getUnifiedImageSizeOptions = getUnifiedImageSizeOptions;
window.getUnifiedImageSizeValue = getUnifiedImageSizeValue;
window.GPT_IMAGE_SIZE_RATIO_MAP = GPT_IMAGE_SIZE_RATIO_MAP;
window.getGPTImageMappedSizeValue = getGPTImageMappedSizeValue;
window.normalizeGPTImageQuality = normalizeGPTImageQuality;
window.collectImageResultItems = collectImageResultItems;
window.createImageResultItem = createImageResultItem;
window.createImageResultItems = createImageResultItems;
window.extractGeminiResultItems = extractGeminiResultItems;
window.geminiResultsToChatContent = geminiResultsToChatContent;
window.getApiPlatformName = getApiPlatformName;
window.replaceGenerationHistoryItem = replaceGenerationHistoryItem;
window.refreshHistorySidebarIfOpen = refreshHistorySidebarIfOpen;
window.getEffectiveApiConfig = getEffectiveApiConfig;
window.getEffectiveKey = getEffectiveKey;
window.getNormalizedBaseUrl = getNormalizedBaseUrl;
window.fetchAIResult = fetchAIResult;
window.sendChatMessage = sendChatMessage;
window.generateAIImage = generateAIImage;
window.parseFriendlyErrorMessage = parseFriendlyErrorMessage;
window.isSslHandshakeError = isSslHandshakeError;
window.setNodeGenerationRetryStatus = setNodeGenerationRetryStatus;
window.reconnectPreviewPendingTask = reconnectPreviewPendingTask;
window.fetchImageByTaskId = fetchImageByTaskId;
window.isGPTImage2Model = isGPTImage2Model;
window.GPT_IMAGE_2_POPULAR_SIZES = GPT_IMAGE_2_POPULAR_SIZES;
window.isGPTImage2ResolutionAllowed = isGPTImage2ResolutionAllowed;
window.clampToClosestGPTImage2Resolution = clampToClosestGPTImage2Resolution;
window.normalizeGPTImage2Resolution = normalizeGPTImage2Resolution;
window.parseGPTImageResolution = parseGPTImageResolution;
window.retryDownloadPreviewImage = retryDownloadPreviewImage;
