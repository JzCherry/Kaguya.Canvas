// === Canvas navigator ===
(function () {
    const NAVIGATOR_MIN_PADDING = 160;
    const NAVIGATOR_MAX_PADDING = 2400;
    const NAVIGATOR_VIEWPORT_EPSILON = 0.15;
    let viewportUpdateRaf = null;
    let pendingViewportUpdateOptions = null;
    let cachedContentEl = null;
    let cachedViewportEl = null;
    let lastViewportOnlyUpdateTs = 0;

    function getCachedNavigatorEls() {
        if (!navigatorMap) return { contentEl: null, viewportEl: null };
        if (!cachedContentEl || !cachedContentEl.isConnected) {
            cachedContentEl = navigatorMap.querySelector('.navigator-content');
        }
        if (!cachedViewportEl || !cachedViewportEl.isConnected) {
            cachedViewportEl = navigatorMap.querySelector('.navigator-viewport');
        }
        return { contentEl: cachedContentEl, viewportEl: cachedViewportEl };
    }

    function buildRect(x, y, w, h) {
        if (typeof buildBoundsRect === 'function') return buildBoundsRect(x, y, w, h);
        return { x, y, w, h, right: x + w, bottom: y + h, cx: x + w / 2, cy: y + h / 2 };
    }

    function getNodeRect(node) {
        if (!node) return buildRect(0, 0, 200, 150);
        const size = typeof getNodeRenderSize === 'function' ? getNodeRenderSize(node) : null;
        const w = Number(node.width) || Number(size?.w) || 200;
        const h = Number(node.height) || Number(size?.h) || 150;
        return buildRect(Number(node.x) || 0, Number(node.y) || 0, w, h);
    }

    function getViewportWorldRect() {
        const topLeft = screenToWorld(0, 0);
        const bottomRight = screenToWorld(window.innerWidth, window.innerHeight);
        return buildRect(topLeft.x, topLeft.y, bottomRight.x - topLeft.x, bottomRight.y - topLeft.y);
    }

    function toggleNavigator() {
        if (!canvasNavigator) return;
        state.navigator.visible = !state.navigator.visible;
        canvasNavigator.classList.toggle('show', state.navigator.visible);
        if (state.navigator.visible) {
            invalidateNavigatorMapSize();
            updateNavigator({ forceMeasure: true });
        }
    }

    function isDockCustomizing() {
        return document.body.classList.contains('dock-customizing');
    }

    function calculateNodesBounds() {
        if (!state.nodes || state.nodes.length === 0) {
            return { x: 0, y: 0, right: 0, bottom: 0 };
        }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let i = 0; i < state.nodes.length; i++) {
            const node = state.nodes[i];
            const r = getNodeRect(node);
            if (r.x < minX) minX = r.x;
            if (r.y < minY) minY = r.y;
            if (r.right > maxX) maxX = r.right;
            if (r.bottom > maxY) maxY = r.bottom;
        }
        return { x: minX, y: minY, right: maxX, bottom: maxY };
    }

    function getCanvasWorldBounds() {
        const viewportRect = getViewportWorldRect();
        let nodesBounds = state.navigator.cachedNodesBounds;
        if (!nodesBounds) {
            nodesBounds = calculateNodesBounds();
            state.navigator.cachedNodesBounds = nodesBounds;
        }
        const stablePadding = Math.max(
            NAVIGATOR_MIN_PADDING,
            Math.min(NAVIGATOR_MAX_PADDING, Math.max(viewportRect.w, viewportRect.h) * 0.35)
        );
        const minX = Math.min(viewportRect.x, nodesBounds.x) - stablePadding;
        const minY = Math.min(viewportRect.y, nodesBounds.y) - stablePadding;
        const maxX = Math.max(viewportRect.right, nodesBounds.right) + stablePadding;
        const maxY = Math.max(viewportRect.bottom, nodesBounds.bottom) + stablePadding;
        return buildRect(minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY));
    }

    function scheduleNavigatorUpdate() {
        state.navigator.cachedNodesBounds = null;
        if (!navigatorMap || !state.navigator.visible) return;
        if (state.navigator.updateRaf) return;
        state.navigator.updateRaf = requestAnimationFrame(() => {
            state.navigator.updateRaf = null;
            updateNavigator();
        });
    }

    let cachedMapSize = { w: 0, h: 0 };

    function invalidateNavigatorMapSize() {
        cachedMapSize = { w: 0, h: 0 };
    }

    function buildNavigatorLayout(preferCachedSize = false) {
        let mapW = cachedMapSize.w;
        let mapH = cachedMapSize.h;
        if (!preferCachedSize || !(mapW > 0 && mapH > 0)) {
            mapW = navigatorMap.clientWidth || 208;
            mapH = navigatorMap.clientHeight || 130;
            cachedMapSize = { w: mapW, h: mapH };
        }
        const bounds = getCanvasWorldBounds();
        const scale = Math.min(mapW / bounds.w, mapH / bounds.h);
        const offsetX = (mapW - bounds.w * scale) / 2;
        const offsetY = (mapH - bounds.h * scale) / 2;
        return { bounds, scale, offsetX, offsetY, mapW, mapH };
    }

    function toNavigatorMapRect(rect, meta) {
        return {
            x: meta.offsetX + (rect.x - meta.bounds.x) * meta.scale,
            y: meta.offsetY + (rect.y - meta.bounds.y) * meta.scale,
            w: Math.max(3, rect.w * meta.scale),
            h: Math.max(3, rect.h * meta.scale)
        };
    }

    function getNavigatorViewportMapRect(meta = state.navigator.mapMeta) {
        if (!meta) return null;
        return toNavigatorMapRect(getViewportWorldRect(), meta);
    }

    function isViewportInsideNavigatorBounds(meta = state.navigator.mapMeta) {
        if (!meta?.bounds) return false;
        const rect = getViewportWorldRect();
        const tolerance = Math.max(1, 1 / Math.max(meta.scale || 1, 0.0001));
        return rect.x >= meta.bounds.x - tolerance &&
            rect.y >= meta.bounds.y - tolerance &&
            rect.right <= meta.bounds.right + tolerance &&
            rect.bottom <= meta.bounds.bottom + tolerance;
    }

    function roundNavigatorValue(value) {
        return Math.round((Number(value) || 0) * 100) / 100;
    }

    function applyNavigatorViewportRect(viewportEl, rect) {
        if (!viewportEl || !rect) return;
        const next = {
            x: roundNavigatorValue(rect.x),
            y: roundNavigatorValue(rect.y),
            w: roundNavigatorValue(rect.w),
            h: roundNavigatorValue(rect.h)
        };
        const prev = state.navigator.viewportStyle || {};
        const moved = !Number.isFinite(prev.x) || !Number.isFinite(prev.y) ||
            Math.abs(prev.x - next.x) > NAVIGATOR_VIEWPORT_EPSILON ||
            Math.abs(prev.y - next.y) > NAVIGATOR_VIEWPORT_EPSILON;
        const resized = !Number.isFinite(prev.w) || !Number.isFinite(prev.h) ||
            Math.abs(prev.w - next.w) > NAVIGATOR_VIEWPORT_EPSILON ||
            Math.abs(prev.h - next.h) > NAVIGATOR_VIEWPORT_EPSILON;

        if (viewportEl.style.left !== '0px') viewportEl.style.left = '0px';
        if (viewportEl.style.top !== '0px') viewportEl.style.top = '0px';
        if (moved) viewportEl.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
        if (resized) {
            viewportEl.style.width = `${next.w}px`;
            viewportEl.style.height = `${next.h}px`;
        }
        if (moved || resized) state.navigator.viewportStyle = next;
    }

    function applyNavigatorContentTransform(nextMeta) {
        const baseMeta = state.navigator.mapMeta;
        const { contentEl } = getCachedNavigatorEls();
        if (!baseMeta || !nextMeta || !contentEl) return;
        const ratio = nextMeta.scale / Math.max(baseMeta.scale || 1, 0.0001);
        const x = nextMeta.offsetX - baseMeta.offsetX * ratio + (baseMeta.bounds.x - nextMeta.bounds.x) * nextMeta.scale;
        const y = nextMeta.offsetY - baseMeta.offsetY * ratio + (baseMeta.bounds.y - nextMeta.bounds.y) * nextMeta.scale;
        const next = {
            x: roundNavigatorValue(x),
            y: roundNavigatorValue(y),
            scale: Math.round(ratio * 10000) / 10000
        };
        const prev = state.navigator.contentStyle || {};
        const changed = !Number.isFinite(prev.x) || !Number.isFinite(prev.y) || !Number.isFinite(prev.scale) ||
            Math.abs(prev.x - next.x) > NAVIGATOR_VIEWPORT_EPSILON ||
            Math.abs(prev.y - next.y) > NAVIGATOR_VIEWPORT_EPSILON ||
            Math.abs(prev.scale - next.scale) > 0.0001;
        if (!changed) return;
        contentEl.style.transform = `translate3d(${next.x}px, ${next.y}px, 0) scale(${next.scale})`;
        state.navigator.contentStyle = next;
    }

    function updateNavigatorViewportOnly(options = {}) {
        if (!navigatorMap || !state.navigator.visible) return;
        const minIntervalMs = Number(options.minIntervalMs) || 0;
        if (minIntervalMs > 0) {
            const now = performance.now();
            if (now - lastViewportOnlyUpdateTs < minIntervalMs) return;
            lastViewportOnlyUpdateTs = now;
        }
        const { viewportEl } = getCachedNavigatorEls();
        if (!viewportEl || !state.navigator.mapMeta) {
            updateNavigator();
            return;
        }
        const useCachedLayout = options.useCachedLayout === true;
        const baseMeta = state.navigator.previewMeta || state.navigator.mapMeta;
        const nextMeta = useCachedLayout ? baseMeta : buildNavigatorLayout(true);
        if (!useCachedLayout && !options.allowOutOfBounds && !isViewportInsideNavigatorBounds()) {
            updateNavigator();
            return;
        }
        if (!useCachedLayout) {
            applyNavigatorContentTransform(nextMeta);
            state.navigator.previewMeta = nextMeta;
        }
        applyNavigatorViewportRect(viewportEl, getNavigatorViewportMapRect(nextMeta));
    }

    function scheduleNavigatorViewportUpdate(options = {}) {
        if (!navigatorMap || !state.navigator.visible) return;
        pendingViewportUpdateOptions = {
            allowOutOfBounds: !!(pendingViewportUpdateOptions?.allowOutOfBounds || options.allowOutOfBounds),
            useCachedLayout: !!(pendingViewportUpdateOptions?.useCachedLayout || options.useCachedLayout)
        };
        if (viewportUpdateRaf) return;
        viewportUpdateRaf = requestAnimationFrame(() => {
            viewportUpdateRaf = null;
            const nextOptions = pendingViewportUpdateOptions || {};
            pendingViewportUpdateOptions = null;
            updateNavigatorViewportOnly(nextOptions);
        });
    }

    let lastNavigatorNodesSig = '';

    function getNodesGeometricSignature() {
        if (!state.nodes || state.nodes.length === 0) return '0';
        let sig = String(state.nodes.length);
        for (let i = 0; i < state.nodes.length; i++) {
            const n = state.nodes[i];
            sig += `|${n.id}:${Math.round(n.x || 0)},${Math.round(n.y || 0)},${Math.round(n.width || 0)},${Math.round(n.height || 0)}`;
        }
        return sig;
    }

    function updateNavigator(options = {}) {
        if (!navigatorMap || !state.navigator.visible) return;
        if (window.elLightbox && window.elLightbox.classList.contains('show')) return;
        state.navigator.cachedNodesBounds = calculateNodesBounds();
        const meta = buildNavigatorLayout(options?.forceMeasure !== true);
        const metaSig = `${Math.round(meta.bounds.x)},${Math.round(meta.bounds.y)},${Math.round(meta.bounds.w)},${Math.round(meta.bounds.h)},${meta.scale.toFixed(5)},${Math.round(meta.offsetX)},${Math.round(meta.offsetY)},${Math.round(meta.mapW)},${Math.round(meta.mapH)}`;
        const nodesSig = `${getNodesGeometricSignature()}@@${metaSig}`;

        // 智能比对：若节点几何与小地图投影矩阵均未变动，直接复用 DOM 树，仅更新视口指示器
        let { contentEl, viewportEl } = getCachedNavigatorEls();
        const canReuseDom = contentEl && viewportEl && lastNavigatorNodesSig === nodesSig;

        if (!canReuseDom) {
            const nodeHtml = state.nodes.map(node => {
                const b = toNavigatorMapRect(getNodeRect(node), meta);
                const typeClass = `nav-${node.type || 'default'}`;
                return `<div class="navigator-node ${typeClass}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;"></div>`;
            }).join('');
            navigatorMap.innerHTML = `<div class="navigator-content">${nodeHtml}</div><div class="navigator-viewport"></div>`;
            lastNavigatorNodesSig = nodesSig;
            cachedContentEl = navigatorMap.querySelector('.navigator-content');
            cachedViewportEl = navigatorMap.querySelector('.navigator-viewport');
            viewportEl = cachedViewportEl;
        }

        state.navigator.mapMeta = meta;
        state.navigator.previewMeta = null;
        state.navigator.viewportStyle = null;
        state.navigator.contentStyle = null;
        applyNavigatorContentTransform(meta);
        applyNavigatorViewportRect(viewportEl, toNavigatorMapRect(getViewportWorldRect(), meta));
    }

    function jumpNavigatorToPoint(clientX, clientY) {
        if (!navigatorMap) return;
        if (!state.navigator.mapMeta) updateNavigator();
        const meta = state.navigator.previewMeta || state.navigator.mapMeta;
        if (!meta) return;
        const rect = navigatorMap.getBoundingClientRect();
        const mapX = Math.max(0, Math.min(clientX - rect.left, meta.mapW));
        const mapY = Math.max(0, Math.min(clientY - rect.top, meta.mapH));
        const worldX = meta.bounds.x + (mapX - meta.offsetX) / meta.scale;
        const worldY = meta.bounds.y + (mapY - meta.offsetY) / meta.scale;
        state.panX = window.innerWidth / 2 - worldX * state.zoom;
        state.panY = window.innerHeight / 2 - worldY * state.zoom;
        renderViewport({ skipNavigatorUpdate: true });
        updateAlignPanelVisibility();
        scheduleNavigatorViewportUpdate({ allowOutOfBounds: true });
        if (window.debugLog) {
            debugLog('导航图', '通过导航跳转画布', '用户点击或拖拽导航小地图，画布视口已移动到对应位置。', 'info', {
                worldX: Math.round(worldX),
                worldY: Math.round(worldY)
            });
        }
    }

    function bindNavigatorEvents() {
        // 导航图拖拽期间才挂载全局 mousemove / mouseup，拖拽结束立即卸载，
        // 避免常态下每次鼠标移动都进入一次无用的函数调用
        const onNavigatorDragMove = (e) => {
            if (!state.navigator.isDragging) return;
            e.preventDefault();
            jumpNavigatorToPoint(e.clientX, e.clientY);
        };
        const onNavigatorDragEnd = () => {
            const wasDragging = state.navigator.isDragging;
            state.navigator.isDragging = false;
            window.removeEventListener('mousemove', onNavigatorDragMove);
            window.removeEventListener('mouseup', onNavigatorDragEnd);
            window.removeEventListener('blur', onNavigatorDragEnd);
            if (wasDragging) updateNavigator();
        };

        if (navigatorMap) {
            navigatorMap.addEventListener('mousedown', e => {
                if (isDockCustomizing()) return;
                e.preventDefault();
                e.stopPropagation();
                state.navigator.isDragging = true;
                window.addEventListener('mousemove', onNavigatorDragMove);
                window.addEventListener('mouseup', onNavigatorDragEnd);
                window.addEventListener('blur', onNavigatorDragEnd);
                jumpNavigatorToPoint(e.clientX, e.clientY);
            });
        }
        window.addEventListener('resize', () => {
            invalidateNavigatorMapSize();
            updateNavigator({ forceMeasure: true });
        });
    }

    function initNavigator() {
        bindNavigatorEvents();
        if (!canvasNavigator) return;
        state.navigator.visible = true;
        canvasNavigator.classList.add('show');
        requestAnimationFrame(() => updateNavigator({ forceMeasure: true }));
    }

    window.toggleNavigator = toggleNavigator;
    window.updateNavigator = updateNavigator;
    window.scheduleNavigatorUpdate = scheduleNavigatorUpdate;
    window.scheduleNavigatorViewportUpdate = scheduleNavigatorViewportUpdate;
    window.updateNavigatorViewportOnly = updateNavigatorViewportOnly;
    window.getCanvasWorldBounds = getCanvasWorldBounds;
    window.jumpNavigatorToPoint = jumpNavigatorToPoint;

    initNavigator();
})();
