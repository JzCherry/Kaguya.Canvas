// 画布挂载必须成功才可切换文档。历史恢复已经提交后的补画不应再次推进历史。
const workspaceView = (() => {
    function mountWorkspaceView(data) {
        window.markAllNodesDirty?.();
        window.renderViewport?.({ skipNavigatorViewport: true });
        try {
            window.renderNodes?.({ forceAll: true });
        } catch (renderErr) {
            console.error('[applyWorkspaceSnapshot] 节点渲染异常，执行自愈降级:', renderErr);
            window.renderNodes?.({ forceAll: true });
        }
        window.renderEdges?.();
        window.updateAlignPanelVisibility?.();
        window.updateCanvasStatus?.();

        // 视口节点自愈看门狗：防止极端情况下 DOM 挂载脱节导致只剩线条
        if (window.state.nodes.length > 0) {
            requestAnimationFrame(() => {
                if (data.nodes !== window.state.nodes) return;
                const mounted = (window.viewport ? window.viewport.querySelectorAll('.node').length : 0);
                if (mounted === 0 && window.state.nodes.length > 0) {
                    console.warn('[applyWorkspaceSnapshot] 检测到导入后节点挂载缺失，自动触发自愈重绘');
                    window.markAllNodesDirty?.();
                    window.renderNodes?.({ forceAll: true });
                    window.renderEdges?.();
                }
            });
        }
    }

    function unmount(node) {
        unmountCanvasNode(document.getElementById(node.id), node);
    }

    function prepareHistory() {
        const elements = getMountedNodeElements();
        const mounted = new Map(elements.map(el => [el.id, el]));
        const lookup = id => mounted.get(id) || document.getElementById(id);
        return {
            has: id => !!lookup(id),
            paint(previous, nodes, retained) {
                try {
                    const ids = new Set(nodes.map(node => node.id));
                    for (const el of elements) {
                        if (!ids.has(el.id)) unmountCanvasNode(el, previous.get(el.id));
                    }
                    for (const node of nodes) {
                        if (retained.has(node)) window.applyNodeElementLayout?.(lookup(node.id), node);
                    }
                    renderNodes();
                    renderEdges();
                } catch (error) {
                    console.warn('操作记录局部重绘失败，按当前文档补画', error?.name);
                    window.markAllNodesDirty();
                    renderNodes({ forceAll: true });
                    renderEdges();
                }
                window.updateAlignPanelVisibility?.();
            }
        };
    }

    CanvasBus.on(CanvasEvents.WORKSPACE_IMAGES_READY, owner => {
        if (owner !== CanvasDocument.active) return;
        window.markAllNodesDirty();
        renderNodes({ forceAll: true });
    });
    // 文件和标签已提交。提示、进度收尾分开更新，显示失败不能改写保存或导入的返回值。
    CanvasBus.on(CanvasEvents.WORKSPACE_COMMITTED, ({ saved, message, delay }) => {
        try {
            if (saved) showSaveProgress('正在保存画布...', message, 100);
            else showSaveProgress('正在导入画布...', '导入完成', 100);
        } finally {
            scheduleHideWorkspaceProgress(delay);
        }
    });
    CanvasBus.on(CanvasEvents.WORKSPACE_COMMITTED, ({ message }) => {
        if (message) window.showToast?.(message);
    });
    CanvasBus.on(CanvasEvents.CANVAS_DIRTY, () => window.updateCanvasStatus?.());
    function refreshEdit(owner, { edges = false, align = false, nodes = true }) {
        function refresh(action) {
            if (owner !== CanvasDocument.active) return;
            try { action?.(); }
            catch (error) { console.warn('[canvas] 编辑已提交，界面刷新失败', error?.name); }
        }
        if (nodes) refresh(window.renderNodes);
        if (edges) refresh(window.renderEdges);
        if (align) refresh(window.updateAlignPanelVisibility);
    }

    return { mount: mountWorkspaceView, unmount, prepareHistory, refreshEdit };
})();
window.mountWorkspaceView = workspaceView.mount;
