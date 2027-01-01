// 每轮只持有自己创建的预览和原有预览的回退信息。先规划，再显示占位。
const generationPreviews = (() => {
    function captureOutput(tab, node, options) {
        const nodeId = node.id;
        const requestedTargetPreview = options.targetPreviewId
            ? tab.nodes.find(n => n.id === options.targetPreviewId && n.type === 'preview')
            : null;
        const outEdges = tab.edges.filter(e => e.source === nodeId);
        const outputFolderNode = requestedTargetPreview ? null : outEdges
            .map(e => tab.nodes.find(n => n.id === e.target && n.type === 'folder'))
            .filter(Boolean)[0] || null;
        if (outputFolderNode && !hasWritableFolderTarget(outputFolderNode)) {
            CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '请先在绘图节点右侧连接的文件夹节点中选择保存目录');
            return;
        }

        return { outputFolderNode, outputTarget: outputFolderNode && { ...outputFolderNode }, requestedTargetPreview };
    }

    function linkedPreviews(tab, nodeId) {
        const outEdges = tab.edges.filter(e => e.source === nodeId);
        if (!outEdges.length) return [];
        const byId = indexCanvasNodes(tab.nodes);
        return outEdges.map(e => byId.get(e.target)).filter(node => node?.type === 'preview').sort((a, b) => {
            const diffY = (Number(a.y) || 0) - (Number(b.y) || 0);
            if (Math.abs(diffY) > 5) return diffY;
            return (Number(a.x) || 0) - (Number(b.x) || 0);
        });
    }

    function plan(tab, node, options, tasks, wasGenerating, target) {
        const { outputFolderNode, outputTarget, requestedTargetPreview } = target;
        const nodeId = node.id;
        const existingLinkedPreviews = outputFolderNode ? [] : linkedPreviews(tab, nodeId);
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
        const replaceResultIndex = targetPreviewNode && options.replaceResultIndex != null
            ? Math.max(0, parseInt(options.replaceResultIndex, 10) || 0)
            : null;
        return { tasks, outputFolderNode, outputTarget, existingLinkedPreviews, targetPreviewNode,
            forceNewPreviews, replaceResultIndex, countPerTask, nodeDrawingParams,
            priorPreviews: new Map(), previewReplacementState: new Map(), created: new Set() };
    }

    function mount(run) {
        const { node, tasks, outputFolderNode, existingLinkedPreviews, targetPreviewNode, forceNewPreviews,
            countPerTask, replaceResultIndex, previewReplacementState, priorPreviews, generationControl,
            generationToken, created } = run;
        const nodeId = node.id;
        const linkedPreviews = targetPreviewNode ? [targetPreviewNode] : (forceNewPreviews ? [] : existingLinkedPreviews);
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

            linkedPreviews.push(newNode);
            created.add(newNode);
        }
        if (created.size) {
            const nodes = [...created];
            const edges = nodes.map(pn => ({ source: nodeId, target: pn.id, sourcePort: 'output', targetPort: 'input' }));
            insertCanvasGraph(nodes, edges, { graph: run.tab, selection: nodes.map(pn => pn.id) });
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
        run.targetPreviewNodes = targetPreviewNodes;
        for (const pn of targetPreviewNodes) {
            if (pn.type !== 'preview' || created.has(pn)) continue;
            priorPreviews.set(pn, {
                results: pn.results, previewMode: pn.previewMode, activePreviewIndex: pn.activePreviewIndex,
                errorMessages: pn.errorMessages, pendingTaskInfo: pn.pendingTaskInfo,
                sourceNodeIds: pn.sourceNodeIds, sourceFolderKeys: pn.sourceFolderKeys,
                startTime: pn.startTime, timeTaken: pn.timeTaken
            });
        }
        // 为预览节点持久化绑定上游任务源节点标识 (确保后续单节点重试时精准对应)
        if (!outputFolderNode && Array.isArray(targetPreviewNodes)) {
            targetPreviewNodes.forEach((pn, tIdx) => {
                if (pn && pn.type === 'preview' && tasks[tIdx]) {
                    const { sourceNodeIds, sourceFolderKeys } = tasks[tIdx];
                    if (sourceNodeIds?.length) pn.sourceNodeIds = [...sourceNodeIds];
                    else delete pn.sourceNodeIds;
                    if (sourceFolderKeys) pn.sourceFolderKeys = [...sourceFolderKeys];
                    else delete pn.sourceFolderKeys;
                }
            });
        }

        // 判断是否有参考图需要上传至 Comfly 或 ImgBB
        const local = run.apiConfig.apiType === 'local-agent';
        const hasLocalRefs = !local && tasks.some(task => {
            const sourceRefs = task.refs || [];
            return sourceRefs.some(ref => {
                const src = String(ref && typeof ref === 'object' && typeof getReferenceImageUrl === 'function' ? getReferenceImageUrl(ref) : (ref || '')).trim();
                return src.startsWith('blob:') || src.startsWith('data:image/');
            });
        });
        const isComflyUpload = window.appSettings.refImageMode === 'comfly' && hasLocalRefs;
        const isImgBBUpload = window.appSettings.refImageMode === 'imgbb' && hasLocalRefs;
        const initialPhase = (isComflyUpload || isImgBBUpload) ? 'uploading' : 'submitting';
        run.initialPhase = initialPhase;
        node.activeGenerationTargets = targetPreviewNodes;
        generationRuntime.bindGenerationTargets(generationControl, targetPreviewNodes, replaceResultIndex);
        targetPreviewNodes.forEach(pn => {
            if (pn.type === 'preview') {
                delete pn.lastTaskId;
                delete pn.pendingTaskInfo;
                generationRuntime.beginPreviewNodeGeneration(pn, generationToken);
            }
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
                pn.results = Array.from({ length: countPerTask }, (_, index) => ({ type: 'pending', index, startTime: pendingStartTime, ...(local ? { localAgent: true } : {}) }));
                pn.errorMessages = [];
                pn.previewMode = 'grid';
                pn.activePreviewIndex = null;
                pn.pendingStartTime = pendingStartTime;
                if (typeof fitPreviewNodeToGrid === 'function') fitPreviewNodeToGrid(pn);
            }
            pn.isGenerating = true;
            pn.startTime = Date.now();
            pn.timeTaken = null;
            if (!created.has(pn)) generationView.stitch(run.tab, pn);
        });
        // 重新按实际高度排列新建预览节点Y坐标，消除 fitPreviewNodeToGrid 缩小高度后的多余间距并保持垂直居中
        if (created.size > 1 && !outputFolderNode) {
            const sortedPreviews = [...created]
                .sort((a, b) => (Number(a.y) || 0) - (Number(b.y) || 0));
            if (sortedPreviews.length > 1) {
                const actualTotalHeight = sortedPreviews.reduce((sum, p, i) => sum + (Number(p.height) || autoPreviewHeight) + (i > 0 ? autoPreviewGap : 0), 0);
                let currentY = (!forceNewPreviews || existingLinkedPreviews.length === 0)
                    ? (Number(node.y) || 0) + (sourceHeight - actualTotalHeight) / 2
                    : (Number(sortedPreviews[0].y) || previewBaseY);
                for (let i = 0; i < sortedPreviews.length; i++) {
                    sortedPreviews[i].y = currentY;
                    currentY += (Number(sortedPreviews[i].height) || autoPreviewHeight) + autoPreviewGap;
                }
            }
        }

        generationView.redraw(run.tab, [node, ...targetPreviewNodes.filter(pn => pn.type === 'preview')], { ai: node, edges: true });
    }

    function markImageTaskIdReceived(owner, sourceNode, previewNode, taskId, taskParams) {
        const changed = [];
        if (sourceNode?.isGenerating && sourceNode.aiGenerationPhase !== 'generating') {
            sourceNode.aiGenerationPhase = 'generating';
            changed.push(sourceNode);
        }
        if (previewNode?.isGenerating && previewNode.generationPhase !== 'generating') {
            previewNode.generationPhase = 'generating';
            changed.push(previewNode);
        }
        generationView.phase(owner, changed);
        if (!taskId) return null;
        return {
            taskId: String(taskId),
            baseUrl: taskParams.pollBaseUrl || taskParams.endpoint,
            modelRef: taskParams.modelRef || '',
            apiType: taskParams.apiType || 'openai',
            createdAt: Date.now()
        };
    }

    function scheduleProgress(run, targetPn) {
        if (!targetPn) return;
        const { node, generationControl } = run;
        return setTimeout(() => {
            if (!generationRuntime.isRunning(generationControl) || !targetPn.isGenerating) return;
            if (targetPn.generationPhase !== 'submitting' && targetPn.generationPhase !== 'uploading') return;
            targetPn.generationPhase = 'generating';
            if (node.isGenerating) node.aiGenerationPhase = 'generating';
            generationView.phase(run.tab, [node, targetPn]);
        }, 600);
    }

    function setPhase(run, phase) {
        for (const pn of run.targetPreviewNodes) pn.generationPhase = phase;
        generationView.phase(run.tab, run.targetPreviewNodes.filter(pn => pn.type === 'preview'));
    }

    function rollback(run) {
        const { created, targetPreviewNodes, generationToken, previewReplacementState, priorPreviews } = run;
        const graph = run.tab;
        const ids = new Set();
        for (const pn of created) {
            if (graph.nodes.includes(pn) && !pn.activeGenerationTokens?.some(t => t !== generationToken)) ids.add(pn.id);
        }
        removeCanvasGraphNodes(graph, ids);

        for (const pn of targetPreviewNodes) {
            if (!priorPreviews.has(pn) || pn.activeGenerationTokens?.some(t => t !== generationToken)) continue;
            const previous = priorPreviews.get(pn);
            if (!previewReplacementState.has(pn.id)) Object.assign(pn, previous);
            else {
                pn.pendingTaskInfo = previous.pendingTaskInfo;
                pn.sourceNodeIds = previous.sourceNodeIds;
                pn.sourceFolderKeys = previous.sourceFolderKeys;
            }
        }
    }

    function fail(run, index, message, debugAbort) {
        const pn = run.targetPreviewNodes[index];
        if (pn?.type !== 'preview') return;
        const { generationToken, node } = run;
        const replacement = run.previewReplacementState.get(pn.id);
        const result = debugAbort
            ? { type: 'error', content: '调试已中止', detail: '用户在调试弹窗中点击了中止' }
            : { type: 'error', content: '查看历史记录中的报错信息', detail: message };
        if (run.apiConfig.apiType === 'local-agent') result.localAgent = true;
        if (replacement) {
            const slot = replacement.replaceResultIndex;
            if (generationRuntime.hasOtherActiveSlotController(pn.id, slot, generationToken)) return;
            if (!debugAbort) {
                const next = (pn.results || []).slice();
                next[Math.min(slot, Math.max(0, next.length - 1))] = result;
                pn.results = next;
                pn.activePreviewIndex ??= slot;
            }
        } else {
            // 一条分支可能已显示较早返回的图片。只替换尚在等待的格子。
            pn.results = pn.results?.length
                ? pn.results.map(item => item?.type === 'pending' ? result : item)
                : [result];
        }
        pn.errorMessages = [message];
        setNodeGenerationRetryStatus(pn, node.activeGenerationCount <= 1 ? node : null,
            replacement?.replaceResultIndex ?? null, { type: 'reset' }, run.tab);
        generationView.stitch(run.tab, pn);
    }

    function release(run) {
        for (const pn of run.targetPreviewNodes) {
            generationRuntime.finishPreviewNodeGeneration(pn, run.generationToken);
            if (pn.type !== 'preview') continue;
            const slot = run.previewReplacementState.get(pn.id)?.replaceResultIndex;
            if (slot != null) generationRuntime.clearPreviewRegeneratingSlot(pn, slot, run.generationToken);
            generationRuntime.stopPreviewNodeTimerIfDone(pn, Date.now(), !pn.activeGenerationTokens?.length);
        }
    }

    // 预览只接收本次任务的目标对象，后台完成时不借用当前画布的同号控件。
    function nameGenerationImage(res, resIdx, task, tIdx, node) {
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
    }

    // 首个结果和整批结果都先更新所属节点，再由视图决定是否刷新。
    async function prepareImage(control, node, slot, item, cacheOptions) {
        function publish(text) {
            if (!generationRuntime.canDeliverGeneration(control) || !node.downloadStatuses) return;
            node.downloadStatuses[slot] = text;
            generationView.progress(control.tab, node, slot, text);
        }
        generationView.phase(control.tab, [node]);
        await generationResults.cacheImage(item, {
            ...cacheOptions,
            onProgress: (loaded, total) => publish(total > 0
                ? Math.round(loaded / total * 100) + '%' : (loaded / 1024).toFixed(1) + 'KB')
        });
        publish('准备预览');
        await generationResults.ensureThumb(item);
    }

    async function showEarlyGenerationResult(data, slotIndex, { generationControl, tIdx, apiType, task, cacheOptions, earlyPrepared }) {
        const { source: node, token: generationToken, targets } = generationControl;
        const previewNode = targets[tIdx];
        if (!generationRuntime.canDeliverGeneration(generationControl)) return data;
        try {
            const earlyItems = apiType === 'gemini'
                ? extractGeminiResultItems(data)
                : createImageResultItems(data, task.prompt);
            const earlyItem = earlyItems.find(item => item && item.type === 'image') || earlyItems[0];
            if (!earlyItem || !previewNode || !previewNode.isGenerating) return data;
            if (apiType === 'local-agent' && data.lovartProject) earlyItem.lovartProject = data.lovartProject;

            if (earlyItem.type === 'image') nameGenerationImage(earlyItem, slotIndex, task, tIdx, node);
            if (earlyItem.type === 'image' && previewNode && previewNode.type === 'preview') {
                previewNode.downloadStatuses = previewNode.downloadStatuses || {};
                previewNode.downloadStatuses[slotIndex] = '0%';
                previewNode.generationPhase = 'downloading';
                try {
                    await prepareImage(generationControl, previewNode, slotIndex, earlyItem, cacheOptions);
                } finally {
                    if (previewNode.downloadStatuses && !generationRuntime.hasOtherActiveSlotController(previewNode.id, slotIndex, generationToken)) {
                        delete previewNode.downloadStatuses[slotIndex];
                        if (Object.keys(previewNode.downloadStatuses).length === 0) {
                            previewNode.downloadStatuses = null;
                            previewNode.generationPhase = null;
                        }
                    }
                }
            } else {
                if (earlyItem.type === 'image') {
                    await generationResults.cacheImage(earlyItem, cacheOptions);
                    await generationResults.ensureThumb(earlyItem);
                }
            }
            if (!generationRuntime.canDeliverGeneration(generationControl)) return data;
            if (earlyItem.type === 'image' && !earlyItem.downloadError && earlyItem.imageRef && earlyPrepared instanceof Map) {
                earlyPrepared.set(slotIndex, earlyItem);
            }
            const nextResults = Array.isArray(previewNode.results) ? previewNode.results.slice() : [];
            const previousCustomFilename = nextResults[slotIndex]?.customFilename || '';
            if (earlyItem.type === 'image' && previousCustomFilename) {
                earlyItem.customFilename = previousCustomFilename;
            }
            nextResults[slotIndex] = earlyItem;
            previewNode.results = nextResults;
            generationRuntime.clearPreviewRegeneratingSlot(previewNode, slotIndex, generationToken);
            generationView.previewReady(generationControl.tab, node, previewNode, slotIndex, earlyItem);
        } catch (innerErr) {
            console.error("缓存生成图片失败: ", innerErr);
        }
        return data;
    }

    async function commitGenerationPreview({ generationControl, tIdx, cacheOptions, outputFolderNode,
        previewReplacementState, validResults, resultSlots, errorMsgs, failedRequests, earlyPrepared }) {
        const { source: node, token: generationToken, targets } = generationControl;
        const pn = targets[tIdx];
        const taskFinishedAt = Date.now();
        pn.timeTaken = generationRuntime.formatFinalGenerationElapsedSeconds(pn.startTime, taskFinishedAt);
        if (outputFolderNode) {
            for (const resultItem of validResults) {
                if (!resultItem || resultItem.type !== 'image' || !resultItem.url) continue;
                await generationResults.cacheImage(resultItem, cacheOptions);

                await generationResults.ensureThumb(resultItem);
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
            const replacementStateForDownload = previewReplacementState.get(pn.id);
            for (let resIdx = 0; resIdx < validResults.length; resIdx++) {
                const resultItem = validResults[resIdx];
                if (!resultItem || resultItem.type !== 'image' || !resultItem.url) continue;

                const targetSlotIndex = (replacementStateForDownload && replacementStateForDownload.replaceResultIndex != null)
                    ? Math.min(Math.max(0, parseInt(replacementStateForDownload.replaceResultIndex, 10) || 0), Math.max(0, (pn.results?.length || 1) - 1))
                    : resultSlots.get(resultItem);

                const reused = earlyPrepared instanceof Map ? earlyPrepared.get(targetSlotIndex) : null;
                const canReuseEarly = !!(
                    reused &&
                    reused.type === 'image' &&
                    !reused.downloadError &&
                    reused.imageRef &&
                    reused.url === resultItem.url &&
                    (!cacheOptions?.resources || cacheOptions.resources.has(reused.imageRef))
                );
                if (canReuseEarly) {
                    earlyPrepared.delete(targetSlotIndex);
                    for (const key of ['imageRef', 'sourceKind', 'sourceQuality', 'bytes', 'thumb', 'canvasThumbMaxSize', 'origW', 'origH', 'historyThumb', 'filename', 'referenceFilename']) {
                        if (reused[key] !== undefined) resultItem[key] = reused[key];
                    }
                    delete resultItem.downloadError;
                    delete resultItem.downloadErrorMsg;
                } else {
                    pn.downloadStatuses = pn.downloadStatuses || {};
                    pn.downloadStatuses[targetSlotIndex] = '0%';
                    pn.generationPhase = 'downloading';
                    try {
                        await prepareImage(generationControl, pn, targetSlotIndex, resultItem, cacheOptions);
                    } finally {
                        if (pn.downloadStatuses && !generationRuntime.hasOtherActiveSlotController(pn.id, targetSlotIndex, generationToken)) {
                            delete pn.downloadStatuses[targetSlotIndex];
                            if (Object.keys(pn.downloadStatuses).length === 0) {
                                pn.downloadStatuses = null;
                                pn.generationPhase = null;
                            }
                        }
                    }
                }

                if (!generationRuntime.canDeliverGeneration(generationControl)) return;
                if (Array.isArray(pn.results) && targetSlotIndex < pn.results.length) {
                    const nextResults = pn.results.slice();
                    const previousCustomFilename = nextResults[targetSlotIndex]?.customFilename || '';
                    if (resultItem.type === 'image' && previousCustomFilename) {
                        resultItem.customFilename = previousCustomFilename;
                    }
                    nextResults[targetSlotIndex] = resultItem;
                    pn.results = nextResults;
                    generationView.slot(generationControl.tab, pn, targetSlotIndex, resultItem);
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
                    } catch (e) {}
                }
            }
        }
        if (!generationRuntime.canDeliverGeneration(generationControl)) return;
        const previewErrorResults = errorMsgs.map((errorText, index) => {
            const cleanError = String(errorText || '生成失败').split('\n')[0].trim() || '生成失败';
            return {
                type: 'error',
                ...(failedRequests[index]?.local ? { localAgent: true, error: cleanError } : {}),
                ...(failedRequests[index]?.task ? { pendingTaskInfo: failedRequests[index].task } : {}),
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
            generationRuntime.clearPreviewRegeneratingSlot(pn, replacementState.replaceResultIndex, generationToken);
        } else {
            const ordered = [];
            validResults.forEach(item => { ordered[resultSlots.get(item)] = item; });
            previewErrorResults.forEach((item, index) => { ordered[failedRequests[index].index] = item; });
            pn.results = ordered;
        }
        generationControl.recoveryTasks?.delete(pn);
        pn.errorMessages = errorMsgs;
        if (pn.regeneratingSlots && Object.keys(pn.regeneratingSlots).length === 0) pn.regeneratingSlots = null;
        generationRuntime.finishPreviewNodeGeneration(pn, generationToken);
        generationRuntime.stopPreviewNodeTimerIfDone(pn, taskFinishedAt);
        generationView.previewReady(generationControl.tab, node, pn);
        return pn;
    }

    // 历史关闭时，失败图片留在发起文档。独立预览不会成为下次生图的覆盖目标。
    function retainUnsaved(run, images) {
        if (!images.length || !generationRuntime.canDeliverGeneration(run.generationControl)) return false;
        const { tab, node, outputTarget } = run;
        const x = outputTarget.x ?? node.x + node.width + 60;
        let y = (outputTarget.y ?? node.y) + (outputTarget.height || 200) + 40;
        for (const n of tab.nodes) {
            if (n.x < x + 380 && n.x + n.width > x && n.y + n.height > y) y = n.y + n.height + 40;
        }
        const preview = {
            type: 'preview', title: '未保存到文件夹', id: 'node_' + Math.random().toString(36).slice(2, 12),
            x, y, width: 380, height: 300, previewMode: 'grid', activePreviewIndex: 0,
            results: images, isGenerating: false
        };
        insertCanvasGraph([preview], [], { graph: tab });
        canvasTabs.recordChange(tab);
        generationView.redraw(tab, [preview]);
        return true;
    }

    return { captureOutput, linkedPreviews, plan, mount, acceptTask: markImageTaskIdReceived, scheduleProgress, setPhase, rollback, fail, release, retainUnsaved,
        nameImage: nameGenerationImage, showEarly: showEarlyGenerationResult, commit: commitGenerationPreview };
})();
