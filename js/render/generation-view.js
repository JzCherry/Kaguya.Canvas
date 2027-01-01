// 生图只提交状态和结果。计时、增量刷新与页面提示只影响当前视图。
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

const generationView = (() => {
    function visible(owner, node) {
        return owner && owner === CanvasDocument.active && node && owner.owns(node);
    }

    // 先提交业务结果，再更新视图。显示失败不能让已经发出的请求进入失败重试。
    function display(action) {
        try { return action(); }
        catch (error) { console.warn('生图视图更新失败', error?.name); }
    }

    function redraw(owner, nodes, { edges = false, align = false, ai = null } = {}) {
        if (!owner || owner !== CanvasDocument.active) return;
        display(() => {
            let changed = false;
            for (const node of nodes) {
                if (!visible(owner, node)) continue;
                if (node !== ai || !window.updateAINodeGenerationUIInPlace?.(node)) markNodeDirty(node.id);
                changed = true;
            }
            if (!changed) return;
            renderNodes();
            if (edges) renderEdges();
            if (align) updateAlignPanelVisibility();
        });
    }

    function phase(owner, nodes) {
        if (!owner || owner !== CanvasDocument.active) return;
        display(() => {
            let redrawNeeded = false;
            for (const node of nodes) {
                if (!visible(owner, node)) continue;
                const updated = node.type === 'ai'
                    ? window.updateAINodeGenerationPhaseInPlace?.(node)
                    : window.updatePreviewNodeGenerationPhaseInPlace?.(node);
                if (updated) continue;
                markNodeDirty(node.id);
                redrawNeeded = true;
            }
            if (redrawNeeded) renderNodes();
        });
    }

    function progress(owner, node, index, text) {
        if (!visible(owner, node)) return;
        if (!window.updateNodeDownloadProgressDOM) return redraw(owner, [node]);
        display(() => window.updateNodeDownloadProgressDOM(node.id, index, text, node));
    }

    function slot(owner, preview, index, result) {
        if (!visible(owner, preview)) return false;
        return display(() => window.updatePreviewNodeSlotInPlace?.(preview, index, result));
    }

    function stitch(owner, preview) {
        if (visible(owner, preview)) display(() => window.refreshConnectedStitchNodesForSource?.(preview.id));
    }

    function previewReady(owner, ai, preview, index, result) {
        if (!visible(owner, preview)) return;
        display(() => {
            if (index == null || !slot(owner, preview, index, result)) markNodeDirty(preview.id);
            if (visible(owner, ai)) {
                if (!window.updateAINodeGenerationUIInPlace?.(ai)) markNodeDirty(ai.id);
                window.updateAINodeBadgesInPlace?.(ai);
            }
            window.updateCanvasGlobalGenerationStatus?.();
            renderNodes();
        });
        if (index == null) stitch(owner, preview);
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
        return !!CanvasDocument.active?.nodes.some(node =>
            node && node.isGenerating && (node.type === 'preview' || node.type === 'ai'));
    }

    function runGenerationTick() {
        if (isCanvasViewportInteracting()) {
            generationTickDeferredDuringInteraction = true;
            return;
        }
        generationTickDeferredDuringInteraction = false;
        const owner = CanvasDocument.active;
        const changed = [];
        for (const node of owner?.nodes || []) {
            if (!node?.isGenerating) continue;
            if (node.type === 'preview') {
                if (generationRuntime.stopPreviewNodeTimerIfDone(node)) {
                    changed.push(node);
                    continue;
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
            } else if (node.type === 'ai') {
                const activeStartTime = generationRuntime.timerStart(node, owner);
                if (!activeStartTime) {
                    if (!window.updateAINodeGenerationUIInPlace?.(node)) changed.push(node);
                    continue;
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
        }
        if (changed.length) redraw(owner, changed);
        window.updateCanvasGlobalGenerationStatus?.();
        syncTicker();
    }

    function syncTicker() {
        if (hasActiveGeneratingNode()) {
            if (generationTickTimer === null) generationTickTimer = setInterval(runGenerationTick, 500);
        } else {
            if (generationTickTimer !== null) clearInterval(generationTickTimer);
            generationTickTimer = null;
            generationTickDeferredDuringInteraction = false;
        }
    }

    window.ensureGenerationTicker = () => {
        if (generationTickTimer === null) syncTicker();
    };
    window.flushGenerationTickIfNeeded = () => {
        if (generationTickDeferredDuringInteraction) runGenerationTick();
    };
    CanvasBus.on(CanvasEvents.CANVAS_TAB_SWITCHED, syncTicker);
    CanvasBus.on(CanvasEvents.GENERATION_STARTED, () => {
        window.ensureGenerationTicker();
        window.updateCanvasGlobalGenerationStatus?.();
    });
    CanvasBus.on(CanvasEvents.GENERATION_SETTLED, () => {
        syncTicker();
        window.updateCanvasGlobalGenerationStatus?.();
    });
    CanvasBus.on(CanvasEvents.GENERATION_PROGRESS, ({ owner, nodes }) => phase(owner, nodes));
    CanvasBus.on(CanvasEvents.GENERATION_CANCELED, ({ owner, nodes, sources }) => {
        if (owner !== CanvasDocument.active) return;
        for (const node of sources) stitch(owner, node);
        redraw(owner, nodes, { edges: true });
        syncTicker();
        window.updateCanvasGlobalGenerationStatus?.();
        showToast('已中止当前绘图生成');
    });
    CanvasBus.on(CanvasEvents.GENERATION_COMPLETED, ({ status, message, silent }) => {
        if (!silent) showToast(message, status === 'failed' ? 'danger' : status === 'partial' ? 'warning' : 'success');
    });
    CanvasBus.on(CanvasEvents.GENERATION_OUTPUT, ({owner, folder}) => redraw(owner, [folder], { edges: true }));
    CanvasBus.on(CanvasEvents.GENERATION_HISTORY, () => refreshHistorySidebarIfOpen());
    CanvasBus.on(CanvasEvents.GENERATION_NOTICE, notice => {
        if (typeof notice === 'string') display(() => showToast(notice));
        else if (notice) {
            if (notice.message) display(() => showToast(notice.message, notice.level));
            if (notice.needsApiSettings) display(() => openModal('api-modal'));
            if (notice.needsAgentSettings) display(() => openModal('settings-modal', 'agent'));
        }
    });
    CanvasBus.on(CanvasEvents.NODE_UPDATED, ({ owner, node }) => redraw(owner, [node]));

    function requestTaskId() {
        return display(() => prompt("请输入要重新拉取图片的 Task ID (任务 ID)：", ""));
    }

    function confirmLovartUpload() {
        return display(() => window.confirm('本次绘图会把参考图上传到 Lovart 项目，并使用 Lovart 积分。继续吗？'));
    }

    function confirmMixedChannels(reverse, draw, upload = false) {
        const steps = reverse + ' 反推，' + draw + ' 绘图';
        if (upload) return display(() => window.confirm(steps + '。参考图会发给反推服务并上传到 Lovart，两个服务可能分别消耗额度。继续吗？'));
        return display(() => window.confirm(steps + '。这会向两个服务发送内容并可能分别消耗额度，继续吗？'));
    }
    return { redraw, phase, progress, slot, stitch, previewReady, requestTaskId, confirmMixedChannels, confirmLovartUpload };
})();
