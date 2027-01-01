// 每个任务的控制器、聊天回写权和计时状态。显示更新由活动画布观察。

function createAbortError(message = '生成已中止') {
    const error = new Error(message);
    error.name = 'AbortError';
    error.code = 'generation_aborted';
    return error;
}

function throwIfSignalAborted(signal) {
    if (signal?.aborted) throw createAbortError();
}

function setNodeGenerationRetryStatus(previewNode, aiNode, slotIndex, statusInfo, owner = CanvasDocument.active) {
    if (!statusInfo) return;
    const type = statusInfo.type;

    if (type === 'success' || type === 'failed' || type === 'reset') {
        if (previewNode) {
            if (slotIndex != null && previewNode.retryStatuses) {
                delete previewNode.retryStatuses[slotIndex];
                if (Object.keys(previewNode.retryStatuses).length === 0) {
                    delete previewNode.retryStatuses;
                    delete previewNode.retryStatusText;
                } else {
                    previewNode.retryStatusText = Object.values(previewNode.retryStatuses)[0] || '';
                }
            } else {
                delete previewNode.retryStatuses;
                delete previewNode.retryStatusText;
            }
        }

        if (aiNode) {
            delete aiNode.retryStatusText;
        }
        CanvasBus.emit(CanvasEvents.GENERATION_PROGRESS, { owner, nodes: [previewNode, aiNode] });
        return;
    }

    let previewText = '';
    let cellText = '';
    let aiText = '';
    const attempt = statusInfo.attempt || 1;

    if (type === 'local-wait') {
        previewText = cellText = aiText = '本地排队中';
    } else if (type === 'countdown') {
        const sec = statusInfo.remainingSec || 3;
        previewText = `网络连接中断，${sec}s后重试 (第 ${attempt} 次)...`;
        cellText = `重试中(${sec}s)`;
        aiText = `重试中(${sec}s)`;
    } else if (type === 'retrying') {
        previewText = `网络重连中 (第 ${attempt} 次)...`;
        cellText = `重连中(${attempt})`;
        aiText = `重连中(${attempt})`;
    }

    if (previewNode) {
        previewNode.retryStatusText = previewText;
        if (slotIndex != null) {
            if (!previewNode.retryStatuses) previewNode.retryStatuses = {};
            previewNode.retryStatuses[slotIndex] = cellText;
        }
    }

    if (aiNode) {
        aiNode.retryStatusText = aiText;
    }
    CanvasBus.emit(CanvasEvents.GENERATION_PROGRESS, { owner, nodes: [previewNode, aiNode] });
}

const generationRuntime = (() => {
    const aiGenerationControllers = new Map();

    function registerAIImageGenerationController(nodeId, token, tab) {
        const controller = new AbortController();
        const control = { nodeId, token, controller, canceled: false, signal: controller.signal,
            tab, resources: tab.imageResources };
        aiGenerationControllers.set(token, control);
        return control;
    }

    // 本机停止等待不能保证服务端撤销已经发出的请求。
    const activeChatNodes = new WeakMap();

    function clearCanvasChatMessages(node) {
        const owner = CanvasDocument.active;
        if (!owner?.owns(node) || !node.messages?.length) return false;
        const attempt = activeChatNodes.get(node);
        attempt?.controller.abort();
        node.messages = [];
        window.canvasTabs.recordChange(owner);
        CanvasBus.emit(CanvasEvents.NODE_UPDATED, { owner, node });
        return true;
    }

    function bindGenerationTargets(control, targets, slot) {
        control.targets = targets;
        control.targetPreviewIds = new Set(targets.map(p => p.id));
        control.replaceResultIndex = slot;
        if (slot == null) return;
        for (const previous of aiGenerationControllers.values()) {
            if (previous === control || previous.tab !== control.tab || previous.replaceResultIndex !== slot) continue;
            if (targets.some(node => previous.targets?.includes(node))) {
                previous.canceled = true;
                previous.controller.abort();
            }
        }
    }

    function canDeliverGeneration(control) {
        return !control.signal.aborted && window.canvasTabs.isOpen(control.tab);
    }

    function getPreviewRecoveryTask(node, index) {
        const item = node.results?.[index];
        if (item?.pendingTaskInfo?.taskId) return item.pendingTaskInfo;
        if (index != null && node.results?.length > 1) return null;
        return node.pendingTaskInfo || null;
    }

    function isRunning(control) {
        return aiGenerationControllers.get(control.token) === control && canDeliverGeneration(control);
    }

    function startImageRun(node, tab) {
        const token = beginAINodeGeneration(node);
        const control = registerAIImageGenerationController(node.id, token, tab);
        control.source = node;
        return control;
    }

    function closeImageRun(control) {
        if (aiGenerationControllers.get(control.token) !== control) return;
        unregisterAIImageGenerationController(control.token);
        finishAINodeGeneration(control.source, control.token);
    }

    function getLiveGenerationNodes() {
        const live = new Map();
        const owner = CanvasDocument.active;
        if (!owner) return live;
        for (const control of aiGenerationControllers.values()) {
            if (control.tab !== owner || control.canceled) continue;
            if (control.source) live.set(control.source.id, control.source);
            for (const node of control.targets || []) live.set(node.id, node);
        }
        for (const node of owner.nodes) if (activeChatNodes.has(node)) live.set(node.id, node);
        return live;
    }

    function stopTabGenerations(tab) {
        for (const control of aiGenerationControllers.values()) {
            if (control.tab !== tab) continue;
            control.canceled = true;
            control.controller.abort();
        }
    }

    function unregisterAIImageGenerationController(token) {
        aiGenerationControllers.delete(token);
    }


    function isCanvasGeneratingActive() {
        const owner = CanvasDocument.active;
        if (!owner) return false;
        if (Array.from(aiGenerationControllers.values()).some(c => c.tab === owner && !c.canceled)) return true;
        return owner.nodes.some(node => {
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

    function getActiveGenerationControlsForNode(nodeId, tab) {
        return Array.from(aiGenerationControllers.values()).filter(control =>
            control.tab === tab && control.nodeId === nodeId && !control.canceled);
    }

    function reconcileAINodeGenerationState(node, owner) {
        if (!node || node.type !== 'ai') return false;
        const controls = getActiveGenerationControlsForNode(node.id, owner);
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

    function buildCanceledGenerationResult(item) {
        if (item?.pendingTaskInfo?.lovart) {
            const message = '已停止等待。Lovart 可能仍在生成，可稍后取回原图。';
            return { type: 'error', localAgent: true, pendingTaskInfo: item.pendingTaskInfo,
                content: message, detail: message, friendlyErrorMsg: message };
        }
        if (item?.localAgent) {
            const message = '已中止本地生成。如已提交，请在相应服务中核对结果。';
            return { type: 'error', localAgent: true, content: message, detail: message, friendlyErrorMsg: message };
        }
        return { type: 'error', content: '已中止生成', detail: '用户手动中止了本次绘图生成。' };
    }

    function cancelAIImageGeneration(nodeId) {
        const owner = CanvasDocument.active;
        const affected = [], sources = [];
        const controls = getActiveGenerationControlsForNode(nodeId, owner);
        if (controls.length === 0) {
            CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '当前绘图节点没有可中止的生成任务');
            return false;
        }
        const tokens = new Set(controls.map(control => control.token));
        controls.forEach(control => {
            control.canceled = true;
            control.controller.abort();
        });

        const node = owner.nodes.find(item => item.id === nodeId && item.type === 'ai');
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
            affected.push(node);
        }

        // 连线可在生成中增删。只中止受理时绑定的预览，不能按现在的邻居猜归属。
        const owned = new Set(controls.flatMap(control => control.targets || []));
        owner.nodes
            .filter(item => item.type === 'preview' && owned.has(item) &&
                item.activeGenerationTokens?.some(token => tokens.has(token)))
            .forEach(previewNode => {
                if (Array.isArray(previewNode.activeGenerationTokens)) {
                    previewNode.activeGenerationTokens = previewNode.activeGenerationTokens.filter(token => !tokens.has(token));
                    if (previewNode.activeGenerationTokens.length === 0) delete previewNode.activeGenerationTokens;
                }
                if (previewNode.activeGenerationTokens?.length) {
                    for (const control of controls) {
                        if (control.targets?.includes(previewNode) && control.replaceResultIndex != null) {
                            clearPreviewRegeneratingSlot(previewNode, control.replaceResultIndex, control.token);
                        }
                    }
                    affected.push(previewNode);
                    return;
                }
                if (previewNode.regeneratingSlots) previewNode.regeneratingSlots = null;
                previewNode.retryStatusText = '';
                previewNode.retryStatuses = null;
                const results = Array.isArray(previewNode.results) ? previewNode.results.slice() : [];
                if (results.length === 0 || results.every(item => item && item.type === 'pending' && !item.pendingTaskInfo?.lovart)) {
                    previewNode.results = [buildCanceledGenerationResult(results[0])];
                } else {
                    previewNode.results = results.map(item => item && item.type === 'pending' ? buildCanceledGenerationResult(item) : item);
                }
                previewNode.errorMessages = ['生成已中止'];
                stopPreviewNodeTimerIfDone(previewNode);
                affected.push(previewNode);
                sources.push(previewNode);
            });
        if (node) {
            node.retryStatusText = '';
            node.retryStatuses = null;
        }

        window.canvasTabs.recordChange(owner);
        CanvasBus.emit(CanvasEvents.GENERATION_CANCELED, { owner, nodes: affected, sources });
        return true;
    }

    function cancelPreviewImageGeneration(previewNodeId, resultIndex = null) {
        const owner = CanvasDocument.active;
        const previewNode = owner.nodes.find(item => item.id === previewNodeId && item.type === 'preview');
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
            return control.tab === owner && !control.canceled &&
                control.targets?.includes(previewNode) && (previewTokens.has(control.token) || control.targetPreviewIds.has(previewNodeId));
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
                nextResults[normalizedIndex] = buildCanceledGenerationResult(nextResults[normalizedIndex]);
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
            const results = Array.isArray(previewNode.results) ? previewNode.results.slice() : [];
            if (results.length === 0 || results.every(item => item && item.type === 'pending' && !item.pendingTaskInfo?.lovart)) {
                previewNode.results = [buildCanceledGenerationResult(results[0])];
            } else {
                previewNode.results = results.map(item => item && item.type === 'pending' ? buildCanceledGenerationResult(item) : item);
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
        const affected = [previewNode], sources = [previewNode];

        affectedAINodeIds.forEach(aiNodeId => {
            const aiNode = owner.nodes.find(item => item.id === aiNodeId && item.type === 'ai');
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
            affected.push(aiNode);
        });

        window.canvasTabs.recordChange(owner);
        CanvasBus.emit(CanvasEvents.GENERATION_CANCELED, { owner, nodes: affected, sources });
        return true;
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
        const owner = aiGenerationControllers.get(excludeToken)?.tab;
        if (!owner || !previewNodeId || slotIndex == null) return false;
        for (const control of aiGenerationControllers.values()) {
            if (control.canceled || control.tab !== owner) continue;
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

    // 无匹配任务时清理残留的生成状态。显示层只读取开始时间。
    function timerStart(node, owner) {
        if (reconcileAINodeGenerationState(node, owner) && !node.isGenerating) return null;
        const start = getLatestAINodeGenerationStartTime(node);
        if (!start) {
            node.isGenerating = false;
            node.activeGenerationCount = 0;
            node.activeGenerationStartTime = null;
            node.activeGenerationStarts = [];
            node.aiGenerationPhase = null;
        }
        return start;
    }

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
        CanvasBus.emit(CanvasEvents.GENERATION_SETTLED);
    }

    function beginPreviewNodeGeneration(pn, token) {
        if (!pn || !token) return;
        const tokens = Array.isArray(pn.activeGenerationTokens)
            ? pn.activeGenerationTokens.filter(Boolean)
            : [];
        if (!tokens.includes(token)) tokens.push(token);
        pn.activeGenerationTokens = tokens;
    }

    // 只在控制器存活动编号。不能把最后一笔回执当成整个预览的编号。
    function getRunningPreviewTask(node, index) {
        for (const control of aiGenerationControllers.values()) {
            if (control.canceled || control.signal.aborted) continue;
            const task = control.recoveryTasks?.get(node)?.[index];
            if (task) return task;
        }
        return null;
    }

    function finishPreviewNodeGeneration(pn, token) {
        if (!pn || !Array.isArray(pn.activeGenerationTokens)) return;
        pn.activeGenerationTokens = token
            ? pn.activeGenerationTokens.filter(item => item !== token)
            : [];
        if (pn.activeGenerationTokens.length === 0) delete pn.activeGenerationTokens;
    }

    // 保留页面、快捷键、自动化和工程保存已使用的入口，控制器表只在内部修改。
    Object.assign(window, {
        clearCanvasChatMessages, getLiveGenerationNodes, stopTabGenerations,
        cancelAIImageGeneration, cancelPreviewImageGeneration, getRunningPreviewTask,
        formatGenerationElapsedSeconds, getLatestAINodeGenerationStartTime,
        isCanvasGeneratingActive
    });

    return {
        registerAIImageGenerationController, unregisterAIImageGenerationController,
        bindGenerationTargets, canDeliverGeneration, getActiveGenerationControlsForNode,
        startImageRun, closeImageRun, isRunning, recoveryTask: getPreviewRecoveryTask, beginPreviewNodeGeneration, finishPreviewNodeGeneration,
        hasOtherActiveSlotController, clearPreviewRegeneratingSlot, stopPreviewNodeTimerIfDone,
        timerStart, formatFinalGenerationElapsedSeconds,
        hasActiveTasks() {
            if ([...aiGenerationControllers.values()].some(c => !c.canceled)) return true;
            let busy = false;
            window.canvasTabs?.forEachWorkspaceSnapshot(tab => {
                if (tab.nodes?.some(node => activeChatNodes.has(node))) busy = true;
            });
            return busy;
        },
        isRegistered: token => aiGenerationControllers.has(token),
        discardChats(tab) {
            for (const node of tab.nodes || []) activeChatNodes.get(node)?.controller.abort();
        },
        hasChat: node => activeChatNodes.has(node),
        trackChat: (node, attempt) => { activeChatNodes.set(node, attempt); },
        releaseChat: node => activeChatNodes.delete(node)
    };
})();
