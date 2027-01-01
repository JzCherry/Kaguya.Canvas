const CANVAS_MIN_ZOOM = 0.03;
const CANVAS_MAX_ZOOM = 3;
const WHEEL_ZOOM_MAINTENANCE_DELAY = 160;
const WHEEL_ZOOM_IDLE_TIMEOUT = 120;
const ZOOM_LOD_UP_RATIO = 2.2;
const ZOOM_LOD_MIN_INTERVAL_MS = 280;
let statusZoomEl = null;
let statusZoomLastText = '';
let wheelZoomMaintenanceTimer = null;
let wheelZoomMaintenanceIdleId = null;
let wheelZoomMaintenanceIdleIsFallback = false;
let lastRasterizedZoom = 1;
let lodReRasterizePending = false;
let lodReRasterizeRaf = null;
let lastLodStepAt = 0;
let cachedCanvasGridBgEl = null;
let renderCanvasGrid = null;

function scheduleRenderEdges(tempEdgeEnd = null) {
    if (typeof scheduleRenderEdgesThrottled === 'function') scheduleRenderEdgesThrottled(tempEdgeEnd);
    else renderEdges(tempEdgeEnd);
}

// 两层都以画布原点为基准。平移只移动已有图案，缩放才改变间距，线宽不随视口放大。
function createCanvasGridLayer(svg, id) {
    function append(parent, tag, attrs) {
        const el = document.createElementNS(svg.namespaceURI, tag);
        for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
        parent.appendChild(el);
        return el;
    }
    const pattern = append(svg, 'pattern', { id, patternUnits: 'userSpaceOnUse' });
    const dots = append(pattern, 'circle', { r: 1.15, fill: 'var(--canvas-grid-dot)' });
    const minor = append(pattern, 'path', { stroke: 'var(--grid-minor)' });
    const major = append(pattern, 'path', { stroke: 'var(--grid-major)', 'stroke-width': 'var(--grid-major-width, 1)' });
    const rect = append(svg, 'rect', { width: '100%', height: '100%', fill: `url(#${id})` });
    return (step, lines, opacity) => {
        rect.setAttribute('opacity', opacity);
        if (!opacity) return;
        const period = lines ? step * 5 : step;
        // 让图块边界经过格子中间，避免重复时裁掉半条线。
        const half = step / 2;
        pattern.setAttribute('width', period);
        pattern.setAttribute('height', period);
        pattern.setAttribute('x', -half);
        pattern.setAttribute('y', -half);
        dots.style.display = lines ? 'none' : '';
        if (lines) {
            const cross = p => `M${p} 0V${period}M0 ${p}H${period}`;
            minor.setAttribute('d', [1, 2, 3, 4].map(i => cross(half + i * step)).join(''));
            major.setAttribute('d', cross(half));
        } else {
            minor.removeAttribute('d');
            major.removeAttribute('d');
            dots.setAttribute('cx', half);
            dots.setAttribute('cy', half);
        }
    };
}

function createCanvasGrid(bg) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const fine = createCanvasGridLayer(svg, 'canvas-grid-fine');
    const coarse = createCanvasGridLayer(svg, 'canvas-grid-coarse');
    bg.appendChild(svg);
    let lastTheme, lastZoom, base, period, transform;
    return (x, y, zoom) => {
        const fixed = window.appSettings?.fixedCanvasBackground !== false;
        const theme = document.documentElement.dataset.canvasTheme || 'kaguya';
        if (fixed) {
            if (lastZoom !== 0) {
                bg.classList.remove('is-adaptive');
                bg.style.transform = '';
                transform = '';
                lastZoom = 0;
            }
            return;
        }
        if (zoom !== lastZoom || theme !== lastTheme) {
            const lines = theme === 'coldgrid' || theme === 'comic';
            if (theme !== lastTheme) {
                // 和固定背景共用主题格距，滚轮和平移时不读样式。
                base = parseFloat(getComputedStyle(bg).getPropertyValue('--canvas-grid-size'));
                lastTheme = theme;
            }
            // 最细为标准间距的 1/4。缩小时只隔行取样，保持同一组画布坐标。
            let scale = zoom / 4;
            while (scale < 0.5) scale *= 2;
            const step = base * scale;
            // 常规放大先拉开原格线。以 16 为例，新增细格从 10px 到 12px 逐渐显现。
            const ratio = Math.min(1, Math.max(0, (scale - 0.625) / 0.125));
            const weight = ratio * ratio * (3 - 2 * ratio);
            fine(step, lines, weight);
            coarse(step * 2, lines, 1 - weight);
            period = step * (lines ? 5 : 1) * 2;
            if (!lastZoom) bg.classList.add('is-adaptive');
            lastZoom = zoom;
        }
        // 只在完整的粗格周期内移动，负坐标和跨零平移保持同相。
        const offset = value => (value % period - period) % period;
        const next = `translate3d(${offset(x)}px, ${offset(y)}px, 0px)`;
        if (transform !== next) {
            bg.style.transform = next;
            transform = next;
        }
    };
}

function updateCanvasBackgroundPosition(view) {
    if (!viewport) return;
    if (!cachedCanvasGridBgEl?.isConnected) {
        cachedCanvasGridBgEl = document.getElementById('canvas-grid-bg');
        if (!cachedCanvasGridBgEl) return;
        renderCanvasGrid = createCanvasGrid(cachedCanvasGridBgEl);
    }
    const { tx, ty, zoom } = view?.zoom > 0 ? view : canvasViewTransform(viewport.classList.contains('is-zooming'));
    renderCanvasGrid(tx, ty, zoom);
}

window.addEventListener('canvas-theme-change', () => updateCanvasBackgroundPosition());

let activeZoomScaleNodeElements = new Set();

function syncSelectedNodesZoomScale(zoom) {
    if (!state.selectedNodes || state.selectedNodes.size === 0) {
        clearSelectedNodesZoomScale();
        return;
    }
    const currentElements = new Set();
    state.selectedNodes.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.style.setProperty('--zoom-scale', zoom);
            currentElements.add(el);
        }
    });
    activeZoomScaleNodeElements.forEach(el => {
        if (!currentElements.has(el) && el && el.style) {
            el.style.removeProperty('--zoom-scale');
        }
    });
    activeZoomScaleNodeElements = currentElements;
}

function clearSelectedNodesZoomScale() {
    if (activeZoomScaleNodeElements.size === 0) return;
    activeZoomScaleNodeElements.forEach(el => {
        if (el && el.style) {
            el.style.removeProperty('--zoom-scale');
        }
    });
    activeZoomScaleNodeElements.clear();
}

function canvasViewTransform(isZooming) {
    const zoom = Math.max(Number(state.zoom) || 1, 0.0001);
    const dpr = Math.max(Number(window.devicePixelRatio) || 1, 1);
    const tx = isZooming ? state.panX : Math.round(state.panX * dpr) / dpr;
    const ty = isZooming ? state.panY : Math.round(state.panY * dpr) / dpr;
    return { zoom, tx, ty };
}

function applyViewportTransform(options = {}) {
    if (viewport.style.zoom) viewport.style.zoom = '';
    const view = canvasViewTransform(options.isZooming);
    const { zoom, tx, ty } = view;
    updateCanvasBackgroundPosition(view);
    viewport.style.transform = `translate3d(${tx}px, ${ty}px, 0px) scale(${zoom})`;
    if (!options.isZooming) {
        syncSelectedNodesZoomScale(zoom);
    }
    const isZoomLow = zoom <= 0.4;
    if (viewport.classList.contains('zoom-low') !== isZoomLow) {
        viewport.classList.toggle('zoom-low', isZoomLow);
    }
}

function renderViewport(options = {}) {
    const skipMaintenance = options && options.skipMaintenance === true;
    const skipNavigatorUpdate = options && (options.skipNavigatorUpdate === true || options.skipNavigatorViewport === true);
    if (!options.isZooming && !(viewport && viewport.classList.contains('is-zooming')) && viewport && viewport.style.willChange === 'transform') {
        viewport.style.willChange = 'auto';
    }
    applyViewportTransform(options);
    viewport.classList.remove('zoom-blocks');
    if (!statusZoomEl || !statusZoomEl.isConnected) {
        statusZoomEl = document.getElementById('status-zoom');
        statusZoomLastText = '';
    }
    if (statusZoomEl) {
        const nextText = Math.round(state.zoom * 100) + '%';
        if (statusZoomLastText !== nextText) {
            statusZoomEl.textContent = nextText;
            statusZoomLastText = nextText;
        }
    }
    if (!options.isZooming && !(viewport && viewport.classList.contains('is-panning'))) {
        if (typeof window.updateNodesViewportVisibility === 'function') window.updateNodesViewportVisibility();
    }
    if (skipMaintenance) return;
    if (!skipNavigatorUpdate) window.scheduleNavigatorUpdate?.();
    if (state.edges.length) scheduleRenderEdges();
    else if (typeof clearCanvasEdgePreviewTransform === 'function') clearCanvasEdgePreviewTransform();
}

function isScrollableWheelTarget(target) {
    if (target === container || target === viewport || target === edgesLayer) return false;
    let el = target && target.nodeType === Node.ELEMENT_NODE ? target : target?.parentElement;
    while (el && el !== container) {
        // 先用便宜的尺寸判断筛掉绝大多数不可能滚动的层级，
        // 只对确实存在溢出内容的元素调用 getComputedStyle，避免滚轮事件里逐层做样式计算
        const mayScrollY = el.scrollHeight > el.clientHeight + 1;
        const mayScrollX = el.scrollWidth > el.clientWidth + 1;
        if (mayScrollY || mayScrollX) {
            const style = window.getComputedStyle(el);
            if (mayScrollY && /(auto|scroll|overlay)/.test(style.overflowY)) return true;
            if (mayScrollX && /(auto|scroll|overlay)/.test(style.overflowX)) return true;
        }
        el = el.parentElement;
    }
    return false;
}

function cancelWheelZoomMaintenanceSchedule() {
    if (wheelZoomMaintenanceTimer) {
        clearTimeout(wheelZoomMaintenanceTimer);
        wheelZoomMaintenanceTimer = null;
    }
    if (wheelZoomMaintenanceIdleId !== null) {
        if (!wheelZoomMaintenanceIdleIsFallback && typeof window.cancelIdleCallback === 'function') {
            window.cancelIdleCallback(wheelZoomMaintenanceIdleId);
        } else {
            clearTimeout(wheelZoomMaintenanceIdleId);
        }
        wheelZoomMaintenanceIdleId = null;
        wheelZoomMaintenanceIdleIsFallback = false;
    }
}

function cancelPendingZoomLodStep() {
    if (lodReRasterizeRaf !== null) {
        cancelAnimationFrame(lodReRasterizeRaf);
        lodReRasterizeRaf = null;
    }
    lodReRasterizePending = false;
}

function enableViewportGpuComposite() {
    if (!viewport) return;
    cancelPendingZoomLodStep();
    if (viewport.style.willChange !== 'transform') {
        lastRasterizedZoom = Math.max(Number(state.zoom) || 1, 0.0001);
        lastLodStepAt = performance.now();
        viewport.style.willChange = 'transform';
    }
}

function stepZoomLodIfNeeded(nextZoom) {
    if (!viewport || lodReRasterizePending) return;
    const zoom = Math.max(Number(nextZoom) || 1, 0.0001);
    const now = performance.now();
    if (zoom <= lastRasterizedZoom * ZOOM_LOD_UP_RATIO || (now - lastLodStepAt) < ZOOM_LOD_MIN_INTERVAL_MS) return;
    lodReRasterizePending = true;
    lastLodStepAt = now;
    viewport.style.willChange = 'auto';
    lodReRasterizeRaf = requestAnimationFrame(() => {
        lodReRasterizeRaf = null;
        lodReRasterizePending = false;
        lastRasterizedZoom = Math.max(Number(state.zoom) || 1, 0.0001);
        if (viewport && viewport.classList.contains('is-zooming')) {
            viewport.style.willChange = 'transform';
        }
    });
}

function triggerViewportReRasterize() {
    if (!viewport) return;
    const currentZoom = Math.max(Number(state.zoom) || 1, 0.0001);
    cancelPendingZoomLodStep();
    if (viewport.style.willChange !== 'auto') {
        viewport.style.willChange = 'auto';
    }
    lastRasterizedZoom = currentZoom;
}

function flushWheelZoomMaintenance() {
    wheelZoomMaintenanceTimer = null;
    wheelZoomMaintenanceIdleId = null;
    wheelZoomMaintenanceIdleIsFallback = false;
    if (viewport) {
        viewport.classList.remove('is-zooming');
    }
    document.body.classList.remove('canvas-is-zooming');
    applyViewportTransform({ isZooming: false });
    if (typeof window.updateNodesViewportVisibility === 'function') window.updateNodesViewportVisibility();
    window.updateNavigator?.();
    updateAlignPanelVisibility();
    triggerViewportReRasterize();
    window.flushGenerationTickIfNeeded?.();
}

function scheduleWheelZoomMaintenanceFlush() {
    cancelWheelZoomMaintenanceSchedule();
    wheelZoomMaintenanceTimer = setTimeout(() => {
        wheelZoomMaintenanceTimer = null;
        if (typeof window.requestIdleCallback === 'function') {
            wheelZoomMaintenanceIdleIsFallback = false;
            wheelZoomMaintenanceIdleId = window.requestIdleCallback(flushWheelZoomMaintenance, {
                timeout: WHEEL_ZOOM_IDLE_TIMEOUT
            });
            return;
        }
        wheelZoomMaintenanceIdleIsFallback = true;
        wheelZoomMaintenanceIdleId = setTimeout(flushWheelZoomMaintenance, 0);
    }, WHEEL_ZOOM_MAINTENANCE_DELAY);
}
function updateSelectionStatus() {
    const el = document.getElementById('status-selected');
    if (el) el.textContent = state.selectedNodes.size;
}
function refreshNodeSelectionClasses(changedIds) {
    const zoom = Math.max(Number(state.zoom) || 1, 0.0001);
    const elements = changedIds
        ? changedIds.map(id => document.getElementById(id)).filter(el => el?.classList.contains('node'))
        : document.querySelectorAll('.node');
    elements.forEach(nodeEl => {
        const isSelected = state.selectedNodes.has(nodeEl.id);
        nodeEl.classList.toggle('selected', isSelected);
        if (isSelected) {
            nodeEl.style.setProperty('--zoom-scale', zoom);
            activeZoomScaleNodeElements.add(nodeEl);
        } else if (nodeEl.style.getPropertyValue('--zoom-scale')) {
            nodeEl.style.removeProperty('--zoom-scale');
            activeZoomScaleNodeElements.delete(nodeEl);
        }
        if (isSelected && typeof window.scanAndApplyTransparency === 'function') {
            window.scanAndApplyTransparency(nodeEl);
        }
    });
    updateSelectionStatus();
}
function sameSelectionSet(nextSelection) {
    if (!nextSelection || state.selectedNodes.size !== nextSelection.size) return false;
    for (const id of nextSelection) {
        if (!state.selectedNodes.has(id)) return false;
    }
    return true;
}
function replaceSelectedNodes(nextSelection) {
    if (sameSelectionSet(nextSelection)) return false;
    const previous = state.selectedNodes;
    const changed = [];
    for (const id of previous) if (!nextSelection.has(id)) changed.push(id);
    for (const id of nextSelection) if (!previous.has(id)) changed.push(id);
    // 一次框选只发布最终集合，避免临时清空触发裁剪退出。
    restoreNodeSelection(nextSelection);
    notifyNodeSelectionChange();
    refreshNodeSelectionClasses(changed);
    updateAlignPanelVisibility();
    return true;
}
function focusNodeSelection(nodeId) {
    if (!nodeId || state.selectedNodes.has(nodeId) || state.keys.ctrl) return;
    state.selectedNodes.clear();
    state.selectedNodes.add(nodeId);
    refreshNodeSelectionClasses();
    updateAlignPanelVisibility();
}
function isSelectedAINodeControlTarget(target) {
    const nodeEl = target && target.closest ? target.closest('.node') : null;
    if (!nodeEl) return false;
    const node = state.nodes.find(n => n.id === nodeEl.id);
    return !!node && node.type === 'ai' && state.selectedNodes.has(node.id);
}
function getBaseNodeResizeMinSize(node) {
    if (!node) return { w: 160, h: 80 };
    if (node.type === 'text') return { w: 220, h: 140 };
    if (node.type === 'ai') return { w: 400, h: 570 };
    if (node.type === 'chat') return { w: 300, h: 260 };
    if (node.type === 'preview') return { w: 220, h: 140 };
    if (node.type === 'compare') return { w: 220, h: 140 };
    if (node.type === 'image') return { w: 120, h: 80 };
    if (node.type === 'sketch') return { w: 220, h: 160 };
    if (node.type === 'parallel') return { w: 200, h: 180 };
    if (node.type === 'folder') return { w: 340, h: 210 };
    if (node.type === 'crop') return { w: 320, h: 300 };
    if (node.type === 'stitch') return { w: 300, h: 240 };
    if (node.type === 'imageProcessor') return { w: 560, h: 360 };
    if (node.type === 'camera') return { w: 360, h: 730 };
    return { w: 160, h: 80 };
}
function getNodeResizeMinSize(node) {
    const baseSize = getBaseNodeResizeMinSize(node);
    return {
        w: Math.max(baseSize.w, Number(node?.contentMinWidth) || 0),
        h: Math.max(baseSize.h, Number(node?.contentMinHeight) || 0)
    };
}
function getImageNodeAspectRatio(node, fallbackW, fallbackH) {
    const w = Number(node?.origW || 0);
    const h = Number(node?.origH || 0);
    if (w > 0 && h > 0) return w / h;
    if (fallbackW > 0 && fallbackH > 0) return fallbackW / fallbackH;
    return 1;
}
function getSketchNodeAspectRatio(node, fallbackW, fallbackH) {
    const w = Number(node?.canvasW || node?.origW || 0);
    const h = Number(node?.canvasH || node?.origH || 0);
    if (w > 0 && h > 0) return w / h;
    if (fallbackW > 0 && fallbackH > 0) return fallbackW / fallbackH;
    return 1.6;
}
function getPreviewGridAspectRatio(node) {
    const results = Array.isArray(node?.results) ? node.results : [];
    if (typeof window.getPreviewGridAspectRatioForCount === 'function') {
        return window.getPreviewGridAspectRatioForCount(results.length || 1);
    }
    const total = Math.max(1, results.length || 1);
    const cols = total === 1 ? 1 : (total <= 4 ? 2 : 3);
    const rows = Math.ceil(total / cols);
    const cellSize = 150;
    const gapX = 8;
    const gapY = 12;
    const paddingX = 16;
    const paddingY = 22;
    const contentW = cols * cellSize + Math.max(0, cols - 1) * gapX + paddingX;
    const contentH = rows * cellSize + Math.max(0, rows - 1) * gapY + paddingY;
    return contentW / Math.max(contentH, 1);
}
function getResizeLockedAspectRatio(node, fallbackW, fallbackH) {
    if (!node) return null;
    if (node.type === 'image') return getImageNodeAspectRatio(node, fallbackW, fallbackH);
    if (node.type === 'sketch') return getSketchNodeAspectRatio(node, fallbackW, fallbackH);
    if (node.type === 'preview') {
        if ((node.previewMode || 'grid') === 'grid') {
            return getPreviewGridAspectRatio(node);
        } else {
            const results = Array.isArray(node.results) ? node.results : [];
            const imageItems = results
                .map((res, index) => ({ res, index }))
                .filter(item => item.res && item.res.type === 'image');
            if (imageItems.length > 0) {
                const activeItem = imageItems.find(item => item.index === node.activePreviewIndex) || imageItems[0];
                const w = Number(activeItem?.res?.origW || 0);
                const h = Number(activeItem?.res?.origH || 0);
                if (w > 0 && h > 0) return w / h;
            }
            if (fallbackW > 0 && fallbackH > 0) return fallbackW / fallbackH;
        }
    }
    if (node.type === 'crop' && typeof getCropSourceImageInfo === 'function') {
        const sourceInfo = getCropSourceImageInfo(node);
        const ratio = Number(sourceInfo?.width || 0) / Math.max(Number(sourceInfo?.height || 0), 1);
        if (Number.isFinite(ratio) && ratio > 0) return ratio;
    }
    return null;
}
function buildResizeDraftFromDelta(dir, startX, startY, startW, startH, dx, dy, minSize) {
    let newX = startX;
    let newY = startY;
    let newW = startW;
    let newH = startH;

    if (dir.includes('e')) newW = startW + dx;
    if (dir.includes('s')) newH = startH + dy;
    if (dir.includes('w')) {
        newW = startW - dx;
        newX = startX + dx;
    }
    if (dir.includes('n')) {
        newH = startH - dy;
        newY = startY + dy;
    }
    if (newW < minSize.w) {
        if (dir.includes('w')) newX = startX + startW - minSize.w;
        newW = minSize.w;
    }
    if (newH < minSize.h) {
        if (dir.includes('n')) newY = startY + startH - minSize.h;
        newH = minSize.h;
    }

    return { startX, startY, startW, startH, newX, newY, newW, newH };
}
function applyAspectRatioToResizeDraft(dir, draft, minSize, ratio) {
    if (!ratio || !Number.isFinite(ratio) || ratio <= 0) return draft;
    const widthDriven = dir.includes('e') || dir.includes('w');
    const heightDriven = dir.includes('n') || dir.includes('s');
    let newW = draft.newW;
    let newH = draft.newH;

    if (widthDriven && heightDriven) {
        const widthDelta = Math.abs(newW - draft.startW) / Math.max(draft.startW, 1);
        const heightDelta = Math.abs(newH - draft.startH) / Math.max(draft.startH, 1);
        if (widthDelta >= heightDelta) newH = newW / ratio;
        else newW = newH * ratio;
    } else if (widthDriven) {
        newH = newW / ratio;
    } else if (heightDriven) {
        newW = newH * ratio;
    }

    if (newW < minSize.w) {
        newW = minSize.w;
        newH = newW / ratio;
    }
    if (newH < minSize.h) {
        newH = minSize.h;
        newW = newH * ratio;
    }

    let newX = draft.startX;
    let newY = draft.startY;
    if (dir.includes('w')) newX = draft.startX + draft.startW - newW;
    else if (heightDriven && !widthDriven) newX = draft.startX + (draft.startW - newW) / 2;
    if (dir.includes('n')) newY = draft.startY + draft.startH - newH;
    else if (widthDriven && !heightDriven) newY = draft.startY + (draft.startH - newH) / 2;

    return { ...draft, newX, newY, newW, newH };
}
function applyAspectLockedResize(node, dir, draft, minSize) {
    if (node && (node.type === 'image' || node.type === 'preview')) {
        const ratio = getResizeLockedAspectRatio(node, draft.startW, draft.startH);
        if (ratio && Number.isFinite(ratio) && ratio > 0) {
            return applyAspectRatioToResizeDraft(dir, draft, minSize, ratio);
        }
    }
    return draft;
}
function getResizeNodeStartSize(node, el) {
    const w = Number(node?.width || 0) || Number(el?.offsetWidth || 0) || 200;
    const h = Number(node?.height || 0) || Number(el?.offsetHeight || 0) || 150;
    return { w, h };
}
function getResizeGroupBoundsFromItems(items) {
    if (!items || items.length < 2) return null;
    const minX = Math.min(...items.map(item => item.startX));
    const minY = Math.min(...items.map(item => item.startY));
    const maxX = Math.max(...items.map(item => item.startX + item.startW));
    const maxY = Math.max(...items.map(item => item.startY + item.startH));
    const w = maxX - minX;
    const h = maxY - minY;
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
    return buildBoundsRect(minX, minY, w, h);
}
function getSelectedResizeGroupItems(activeNodeId) {
    if (!state.selectedNodes.has(activeNodeId) || state.selectedNodes.size < 2) return [];
    return Array.from(state.selectedNodes).map(id => {
        const node = state.nodes.find(n => n.id === id);
        if (!node) return null;
        const el = document.getElementById(id);
        const size = getResizeNodeStartSize(node, el);
        return {
            id,
            startX: Number(node.x) || 0,
            startY: Number(node.y) || 0,
            startW: size.w,
            startH: size.h,
            minSize: getNodeResizeMinSize(node)
        };
    }).filter(Boolean);
}
function prepareResizeInteraction(node, el, dir, clientX, clientY) {
    const size = getResizeNodeStartSize(node, el);
    state.interaction.mode = 'resizing';
    state.interaction.resizeNodeId = node.id;
    state.interaction.resizeDirection = dir || 'se';
    state.interaction.startX = clientX;
    state.interaction.startY = clientY;
    state.interaction.resizeStartW = size.w;
    state.interaction.resizeStartH = size.h;
    state.interaction.resizeStartNodeX = Number(node.x) || 0;
    state.interaction.resizeStartNodeY = Number(node.y) || 0;
    state.interaction.resizeGroupItems = [];
    state.interaction.resizeGroupBounds = null;
    state.interaction.moved = false;

    if (node.type === 'group') {
        const children = state.nodes.filter(n => n.groupId === node.id);
        state.interaction.resizeGroupItems = children.map(n => {
            const childEl = document.getElementById(n.id);
            const childSize = getResizeNodeStartSize(n, childEl);
            return {
                id: n.id,
                startX: Number(n.x) || 0,
                startY: Number(n.y) || 0,
                startW: childSize.w,
                startH: childSize.h,
                minSize: getNodeResizeMinSize(n)
            };
        });
        state.interaction.resizeGroupBounds = {
            x: Number(node.x) || 0,
            y: Number(node.y) || 0,
            w: size.w,
            h: size.h
        };
    } else {
        const items = getSelectedResizeGroupItems(node.id);
        const bounds = getResizeGroupBoundsFromItems(items);
        if (bounds) {
            state.interaction.resizeGroupItems = items;
            state.interaction.resizeGroupBounds = bounds;
        }
    }
}
function hasActiveResizeGroup() {
    const triggerNode = state.nodes.find(n => n.id === state.interaction.resizeNodeId);
    const isGroupResize = triggerNode && triggerNode.type === 'group';
    if (isGroupResize) {
        return !!(state.interaction.resizeGroupBounds && Array.isArray(state.interaction.resizeGroupItems));
    }
    return !!(state.interaction.resizeGroupBounds && Array.isArray(state.interaction.resizeGroupItems) && state.interaction.resizeGroupItems.length > 1);
}
function getResizeGroupMinSize(items, bounds) {
    let minScale = 0;
    items.forEach(item => {
        minScale = Math.max(
            minScale,
            item.minSize.w / Math.max(item.startW, 1),
            item.minSize.h / Math.max(item.startH, 1)
        );
    });
    return {
        w: bounds.w * Math.max(minScale, 0.01),
        h: bounds.h * Math.max(minScale, 0.01)
    };
}
function applyResizeDraftToNode(node, draft) {
    node.x = draft.newX;
    node.y = draft.newY;
    node.width = draft.newW;
    node.height = draft.newH;
    window.invalidateEdgePortSizeCache?.(node.id);
    node.userManualSize = true;
    if (node.type === 'image') node.imageManualSize = true;
    if (node.type === 'folder') node.folderManualSize = true;
    if (node.type === 'ai') saveLastAIParams(node);

    const el = document.getElementById(node.id);
    if (el) {
        el.style.left = node.x + 'px'; el.style.top = node.y + 'px';
        el.style.width = node.width + 'px'; el.style.height = node.height + 'px';
        const sizeBadge = el.querySelector('.node-size-badge');
        if (sizeBadge) sizeBadge.textContent = `${Math.round(node.width)} × ${Math.round(node.height)}`;
        if (node.type === 'compare' && typeof syncCompareImages === 'function') syncCompareImages(el.querySelector('.compare-wrapper'));
    }

    if (node.groupId) {
        const triggerNode = state.nodes.find(n => n.id === state.interaction.resizeNodeId);
        const isGroupResizing = triggerNode && triggerNode.type === 'group' && triggerNode.id === node.groupId;
        if (!isGroupResizing && typeof updateGroupBounds === 'function') {
            updateGroupBounds(node.groupId);
        }
    }
}
function applyUniformResizeGroup(dx, dy, dir) {
    const bounds = state.interaction.resizeGroupBounds;
    const items = state.interaction.resizeGroupItems || [];
    if (!bounds) return false;

    const triggerNode = state.nodes.find(n => n.id === state.interaction.resizeNodeId);
    const isGroupResize = triggerNode && triggerNode.type === 'group';

    // 1. 如果是单方向拉伸 (e 或 s)：不管是多选还是组，都是自由比例的统一加宽/统一加高！
    if (dir === 'e' || dir === 's') {
        if (isGroupResize) {
            const groupNode = triggerNode;
            const minW = 100;
            const minH = 100;
            let newW = bounds.w;
            let newH = bounds.h;
            if (dir === 'e') newW = Math.max(minW, bounds.w + dx);
            if (dir === 's') newH = Math.max(minH, bounds.h + dy);

            groupNode.width = newW;
            groupNode.height = newH;
            const groupEl = document.getElementById(groupNode.id);
            if (groupEl) {
                groupEl.style.width = newW + 'px';
                groupEl.style.height = newH + 'px';
            }

            const scaleX = newW / bounds.w;
            const scaleY = newH / bounds.h;

            items.forEach(item => {
                const node = state.nodes.find(n => n.id === item.id);
                if (!node) return;
                const newChildX = groupNode.x + (item.startX - bounds.x) * scaleX;
                const newChildY = groupNode.y + (item.startY - bounds.y) * scaleY;
                const newChildW = Math.max(item.minSize.w, item.startW * scaleX);
                const newChildH = Math.max(item.minSize.h, item.startH * scaleY);
                applyResizeDraftToNode(node, {
                    newX: newChildX,
                    newY: newChildY,
                    newW: newChildW,
                    newH: newChildH
                });
            });
            return true;
        }

        if (items.length >= 2) {
            items.forEach(item => {
                const node = state.nodes.find(n => n.id === item.id);
                if (!node) return;
                let newW = item.startW;
                let newH = item.startH;
                if (dir === 'e') {
                    newW = Math.max(item.minSize.w, item.startW + dx);
                }
                if (dir === 's') {
                    newH = Math.max(item.minSize.h, item.startH + dy);
                }
                applyResizeDraftToNode(node, {
                    newX: item.startX,
                    newY: item.startY,
                    newW,
                    newH
                });
            });
            return true;
        }
        return false;
    }

    // 2. 如果是 se 方向（拉右下角）：打组或者多选节点是要【锁死比例】！
    // 我们直接使用等比缩放计算：
    const minSize = getResizeGroupMinSize(items, bounds);
    const draft = buildResizeDraftFromDelta(dir, bounds.x, bounds.y, bounds.w, bounds.h, dx, dy, minSize);
    const ratio = bounds.w / Math.max(bounds.h, 1);
    const lockedDraft = applyAspectRatioToResizeDraft(dir, draft, minSize, ratio);
    const scaleX = lockedDraft.newW / Math.max(bounds.w, 1);
    const scaleY = lockedDraft.newH / Math.max(bounds.h, 1);

    if (isGroupResize) {
        const groupNode = triggerNode;
        groupNode.width = lockedDraft.newW;
        groupNode.height = lockedDraft.newH;
        groupNode.x = lockedDraft.newX;
        groupNode.y = lockedDraft.newY;
        const groupEl = document.getElementById(groupNode.id);
        if (groupEl) {
            groupEl.style.width = groupNode.width + 'px';
            groupEl.style.height = groupNode.height + 'px';
            groupEl.style.left = groupNode.x + 'px';
            groupEl.style.top = groupNode.y + 'px';
        }
    }

    items.forEach(item => {
        const node = state.nodes.find(n => n.id === item.id);
        if (!node) return;
        applyResizeDraftToNode(node, {
            newX: lockedDraft.newX + (item.startX - bounds.x) * scaleX,
            newY: lockedDraft.newY + (item.startY - bounds.y) * scaleY,
            newW: Math.max(item.minSize.w, item.startW * scaleX),
            newH: Math.max(item.minSize.h, item.startH * scaleY)
        });
    });
    return true;
}
function updateAlignPanelVisibility() {
    if (!alignPanel) return;
    alignPanel.style.display = state.selectedNodes.size > 1 ? 'flex' : 'none';
}
let _lastSnapGuidesHtml = '';
function clearSnapGuides() {
    state.interaction.snapGuides = [];
    if (snapGuides && _lastSnapGuidesHtml !== '') {
        snapGuides.innerHTML = '';
        _lastSnapGuidesHtml = '';
    }
}
function updateGroupBounds(groupId) {
    if (!groupId) return;
    const group = state.nodes.find(n => n.id === groupId && n.type === 'group');
    if (!group) return;
    const children = state.nodes.filter(n => n.groupId === groupId);
    if (children.length === 0) return;
    const minX = Math.min(...children.map(n => n.x));
    const minY = Math.min(...children.map(n => n.y));
    const maxX = Math.max(...children.map(n => n.x + (n.width || 200)));
    const maxY = Math.max(...children.map(n => n.y + (n.height || 150)));
    const PADDING = 20;

    group.x = minX - PADDING;
    group.y = minY - PADDING;
    group.width = maxX - minX + PADDING * 2;
    group.height = maxY - minY + PADDING * 2;

    const el = document.getElementById(group.id);
    if (el) {
        el.style.left = group.x + 'px';
        el.style.top = group.y + 'px';
        el.style.width = group.width + 'px';
        el.style.height = group.height + 'px';
    }
}
window.updateGroupBounds = updateGroupBounds;

function rebuildDraggedNodeItemsFromStartPositions() {
    const items = [];
    const movedIdSet = new Set();
    const nodesById = new Map(state.nodes.map(n => [n.id, n]));
    state.interaction.dragNodeStartPositions.forEach((startPos, id) => {
        const node = nodesById.get(id);
        if (!node || !startPos) return;
        const el = document.getElementById(id);
        movedIdSet.add(id);
        items.push({
            id,
            node,
            el,
            startX: startPos.x,
            startY: startPos.y,
            groupId: node.groupId || null
        });
    });
    state.interaction.dragNodeItems = items;
    state.interaction.dragMovedIdSet = movedIdSet;
    state.interaction.dragHasConnectedEdges = Array.isArray(state.edges)
        && state.edges.some(edge => edge && (movedIdSet.has(edge.source) || movedIdSet.has(edge.target)));
    state.interaction.dragVisualActive = false;
}

function activateDraggedNodeVisuals() {
    if (state.interaction.dragVisualActive) return;
    state.interaction.dragVisualActive = true;
    if (viewport) viewport.classList.add('is-dragging-node');
    document.body.classList.add('canvas-is-dragging-node');
    window.canvasPanShield?.classList.add('active', 'mode-drag');
    const items = state.interaction.dragNodeItems || [];
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!item.el || !item.el.isConnected) {
            item.el = document.getElementById(item.id);
        }
        if (item.el) {
            item.el.classList.add('is-dragging');
        }
    }
}

function commitDraggedNodeTransforms() {
    const items = state.interaction.dragNodeItems;
    if (Array.isArray(items) && items.length > 0) {
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const el = (item.el && item.el.isConnected) ? item.el : document.getElementById(item.id);
            if (!el) continue;
            if (item.node) {
                el.style.left = item.node.x + 'px';
                el.style.top = item.node.y + 'px';
            }
            if (el.style.transform) el.style.transform = '';
            el.classList.remove('is-dragging');
        }
    }
    if (viewport) viewport.classList.remove('is-dragging-node');
    document.body.classList.remove('canvas-is-dragging-node');
    window.canvasPanShield?.classList.remove('active', 'mode-drag');
    state.interaction.dragNodeItems = [];
    state.interaction.dragMovedIdSet = null;
    state.interaction.dragHasConnectedEdges = false;
    state.interaction.dragVisualActive = false;
}

function prepareDraggedNodeItems() {
    if (typeof window.stopActiveAlignAnimation === 'function') window.stopActiveAlignAnimation();
    commitDraggedNodeTransforms();
    state.interaction.dragNodeStartPositions.clear();
    // 新一轮拖拽开始，清空上一次的对齐吸附候选缓存
    state.interaction.dragSnapCandidates = null;
    
    // 收集所有要移动的节点（包含选中节点及其组内子节点）
    const targets = new Set(state.selectedNodes);
    const nodesById = new Map(state.nodes.map(x => [x.id, x]));
    state.selectedNodes.forEach(id => {
        const node = nodesById.get(id);
        if (node && node.type === 'group') {
            state.nodes.forEach(n => {
                if (n.groupId === node.id) {
                    targets.add(n.id);
                }
            });
        }
    });

    targets.forEach(id => {
        const node = nodesById.get(id);
        if (!node) return;
        state.interaction.dragNodeStartPositions.set(id, { x: node.x, y: node.y });
    });
    rebuildDraggedNodeItemsFromStartPositions();
}
function hidePromptRefTooltip() {
    if (promptRefTooltip) {
        promptRefTooltip.classList.remove('show');
        promptRefTooltip.innerHTML = '';
    }
    hideThumbnailLargePreview();
}
CanvasBus.on(CanvasEvents.CANVAS_TAB_SWITCHED, hidePromptRefTooltip);
function movePromptRefTooltip(clientX, clientY) {
    if (!promptRefTooltip || !promptRefTooltip.classList.contains('show')) return;
    const offset = 18;
    const width = promptRefTooltip.offsetWidth || 148;
    const height = promptRefTooltip.offsetHeight || 130;
    const maxLeft = window.innerWidth - width - 12;
    const maxTop = window.innerHeight - height - 12;
    const left = Math.max(12, Math.min(clientX + offset, maxLeft));
    const top = Math.max(12, Math.min(clientY - height - 10, maxTop));
    promptRefTooltip.style.left = `${left}px`;
    promptRefTooltip.style.top = `${top}px`;
}
function setReferencePreviewImage(container, url, thumb, alt) {
    const img = document.createElement('img');
    img.draggable = false;
    img.alt = alt;
    img.onerror = () => {
        // 鼠标已离开或切到了另一张图，旧请求不能再改动浮层。
        if (img.parentElement !== container) return;
        if (thumb && thumb !== url) {
            img.src = thumb;
            thumb = '';
            return;
        }
        container.classList.remove('show');
        img.remove();
    };
    container.replaceChildren(img);
    img.src = url;
    container.classList.add('show');
}
function showPromptRefTooltip(refUrl, clientX, clientY, thumb = '') {
    if (!promptRefTooltip || !refUrl) return;
    setReferencePreviewImage(promptRefTooltip, refUrl, thumb, '引用预览');
    movePromptRefTooltip(clientX, clientY);
}
function showThumbnailLargePreview(refUrl, clientX, clientY, thumb = '') {
    if (!thumbnailLargePreview || !refUrl) return;
    setReferencePreviewImage(thumbnailLargePreview, refUrl, thumb, '大图预览');
    moveThumbnailLargePreview(clientX, clientY);
}
function moveThumbnailLargePreview(clientX, clientY) {
    if (!thumbnailLargePreview || !thumbnailLargePreview.classList.contains('show')) return;
    const offset = 18;
    const width = thumbnailLargePreview.offsetWidth || 220;
    const height = thumbnailLargePreview.offsetHeight || 220;
    const maxLeft = window.innerWidth - width - 12;
    const maxTop = window.innerHeight - height - 12;
    const left = Math.max(12, Math.min(clientX + offset, maxLeft));
    const top = Math.max(12, Math.min(clientY + offset, maxTop));
    thumbnailLargePreview.style.left = `${left}px`;
    thumbnailLargePreview.style.top = `${top}px`;
}
function hideThumbnailLargePreview() {
    if (!thumbnailLargePreview) return;
    thumbnailLargePreview.classList.remove('show');
    thumbnailLargePreview.innerHTML = '';
}
function renderSnapGuides(guides = []) {
    if (!snapGuides) return;
    if (!guides.length) {
        if (_lastSnapGuidesHtml !== '') {
            snapGuides.innerHTML = '';
            _lastSnapGuidesHtml = '';
        }
        return;
    }
    const nextHtml = guides.map((guide) => {
        if (guide.type === 'vertical') {
            return `<div class="snap-guide vertical" style="left:${guide.x}px; top:${guide.start}px; height:${Math.max(0, guide.end - guide.start)}px;"></div>`;
        }
        return `<div class="snap-guide horizontal" style="top:${guide.y}px; left:${guide.start}px; width:${Math.max(0, guide.end - guide.start)}px;"></div>`;
    }).join('');
    if (_lastSnapGuidesHtml !== nextHtml) {
        snapGuides.innerHTML = nextHtml;
        _lastSnapGuidesHtml = nextHtml;
    }
}
function buildBoundsRect(x, y, w, h) {
    return { x, y, w, h, right: x + w, bottom: y + h, cx: x + w / 2, cy: y + h / 2 };
}
function getSelectedDragBounds(dx, dy) {
    const base = state.interaction.dragSelectionBounds;
    if (!base) return null;
    return buildBoundsRect(base.x + dx, base.y + dy, base.w, base.h);
}
function computeDragSnap(dx, dy) {
    const dragBounds = getSelectedDragBounds(dx, dy);
    if (!dragBounds) return { dx, dy, guides: [] };

    const SNAP_THRESHOLD = 14;
    const selectedIds = state.selectedNodes;
    let bestX = null;
    let bestY = null;
    const dragPointsX = [{ value: dragBounds.x }, { value: dragBounds.cx }, { value: dragBounds.right }];
    const dragPointsY = [{ value: dragBounds.y }, { value: dragBounds.cy }, { value: dragBounds.bottom }];

    // 未选中节点的包围盒在整段拖拽期间不变，仅在拖拽开始时测量一次并缓存。
    // 否则每帧 mousemove 都会对全部节点调用 getNodeBounds（内含 find 与可能的 offsetWidth 读取），
    // 在节点较多时造成持续的强制同步布局
    if (!Array.isArray(state.interaction.dragSnapCandidates)) {
        state.interaction.dragSnapCandidates = state.nodes
            .filter(otherNode => !selectedIds.has(otherNode.id))
            .map(otherNode => getNodeBounds(otherNode.id));
    }

    state.interaction.dragSnapCandidates.forEach(other => {
        dragPointsX.forEach(point => {
            [other.x, other.cx, other.right].forEach(targetValue => {
                const delta = targetValue - point.value;
                if (Math.abs(delta) > SNAP_THRESHOLD) return;
                if (!bestX || Math.abs(delta) < Math.abs(bestX.delta)) {
                    bestX = {
                        delta,
                        guide: {
                            type: 'vertical',
                            x: targetValue,
                            start: Math.min(dragBounds.y, other.y),
                            end: Math.max(dragBounds.bottom, other.bottom)
                        }
                    };
                }
            });
        });
        dragPointsY.forEach(point => {
            [other.y, other.cy, other.bottom].forEach(targetValue => {
                const delta = targetValue - point.value;
                if (Math.abs(delta) > SNAP_THRESHOLD) return;
                if (!bestY || Math.abs(delta) < Math.abs(bestY.delta)) {
                    bestY = {
                        delta,
                        guide: {
                            type: 'horizontal',
                            y: targetValue,
                            start: Math.min(dragBounds.x, other.x),
                            end: Math.max(dragBounds.right, other.right)
                        }
                    };
                }
            });
        });
    });

    const nextDx = bestX ? dx + bestX.delta : dx;
    const nextDy = bestY ? dy + bestY.delta : dy;
    const guides = [];
    if (bestX) guides.push(bestX.guide);
    if (bestY) guides.push(bestY.guide);
    return { dx: nextDx, dy: nextDy, guides };
}








// === 画布基础交互逻辑 ===
function showMenu(screenX, screenY, worldX, worldY, edgeStartId = null, edgeStartPort = null, wasShiftDown = false) {
    state.menu.visible = true; state.menu.worldX = worldX; state.menu.worldY = worldY;
    state.menu.pendingEdgeStartId = edgeStartId; state.menu.pendingEdgeStartPort = edgeStartPort; state.menu.wasShiftDown = wasShiftDown; 
    hideSelectionMenu?.();
    if (typeof window.renderCanvasContextMenu === 'function') {
        window.renderCanvasContextMenu(false);
    }
    contextMenu.style.display = 'block';
    const menuW = contextMenu.offsetWidth || 170;
    const menuH = contextMenu.offsetHeight || 240;
    const x = Math.max(8, Math.min(screenX, window.innerWidth - menuW - 8));
    const y = Math.max(8, Math.min(screenY, window.innerHeight - menuH - 8));
    contextMenu.style.left = x + 'px'; contextMenu.style.top = y + 'px';
}
function hideMenu() { state.menu.visible = false; contextMenu.style.display = 'none'; state.menu.pendingEdgeStartId = null; }

contextMenu.addEventListener('click', (e) => {
    const item = e.target.closest('.menu-item');
    if (!item) return;

    if (item.dataset.action === 'expand-canvas-menu') {
        e.stopPropagation();
        if (typeof window.renderCanvasContextMenu === 'function') {
            window.renderCanvasContextMenu(true);
            const menuH = contextMenu.offsetHeight || 320;
            const curTop = parseFloat(contextMenu.style.top) || 0;
            if (curTop + menuH > window.innerHeight - 8) {
                contextMenu.style.top = Math.max(8, window.innerHeight - menuH - 8) + 'px';
            }
        }
        return;
    }

    if (item.dataset.action === 'add-node') {
        const type = item.dataset.type || 'default';
        const historyGroup = type === 'parallel' ? {} : undefined;
        const newNodeId = createNode({ x: state.menu.worldX - 100, y: state.menu.worldY - 24, title: item.dataset.title, type: type, content: item.dataset.content || '', fromMenu: true, historyGroup });
        const pendingSourceId = state.menu.pendingEdgeStartId;
        const pendingSourcePort = state.menu.pendingEdgeStartPort || 'output';
        if (pendingSourceId && newNodeId && pendingSourceId !== newNodeId) {
            markNodeDirty(pendingSourceId);
            markNodeDirty(newNodeId);
            if (type === 'preview') {
                const sourceNode = state.nodes.find(node => node.id === pendingSourceId);
                if (sourceNode && sourceNode.type === 'imageProcessor' && typeof runImageProcessorNode === 'function') {
                    runImageProcessorNode(sourceNode, { force: !sourceNode.processorResultUrl, showErrors: false }).catch(() => {});
                }
            }
        }
        
        // 并行模块自动接续画图模块
        const isFromLeftDrag = pendingSourceId && pendingSourcePort === 'input';
        if (type === 'parallel' && window.appSettings.parallelNodeAutoChain !== false && !isFromLeftDrag) {
            const owner = window.canvasTabs.getActiveTab();
            const parallelNode = state.nodes.find(n => n.id === newNodeId);
            setTimeout(() => {
                if (parallelNode && window.canvasTabs.getActiveTab() === owner && state.nodes.includes(parallelNode)) {
                    const getAutoChainNodeRect = (node, fallbackW, fallbackH) => {
                        const el = node?.id ? document.getElementById(node.id) : null;
                        const w = (el && el.offsetWidth > 0) ? el.offsetWidth : (Number(node?.width) || fallbackW);
                        const h = (el && el.offsetHeight > 0) ? el.offsetHeight : (Number(node?.height) || fallbackH);
                        const x = Number(node?.x) || 0;
                        const y = Number(node?.y) || 0;
                        return {
                            left: x,
                            top: y,
                            right: x + w,
                            bottom: y + h,
                            w,
                            h,
                            centerX: x + w / 2,
                            centerY: y + h / 2
                        };
                    };

                    const pRect = getAutoChainNodeRect(parallelNode, 200, 180);
                    const lastParams = typeof getLastAIParams === 'function' ? getLastAIParams() : {};
                    const targetHeight = Number(lastParams?.height) || 570;
                    const targetX = pRect.right + 60;
                    const targetY = pRect.top + (pRect.h - targetHeight) / 2;

                    let bestCandidate = null;
                    let bestScore = Infinity;

                    // 寻找周围近距离范围内、且输入端为空闲的绘图节点
                    for (const n of state.nodes) {
                        if (n.type !== 'ai') continue;
                        if (pendingSourceId && n.id === pendingSourceId) continue;

                        // 排除已经有输入端连线的绘图节点（仅检查输入端，允许已有输出端如预览节点）
                        const hasInputEdge = state.edges.some(
                            e => e.target === n.id && (!e.targetPort || e.targetPort === 'input')
                        );
                        if (hasInputEdge) continue;
                        const alreadyLinked = state.edges.some(
                            e => (e.source === newNodeId && e.target === n.id) || (e.source === n.id && e.target === newNodeId)
                        );
                        if (alreadyLinked) continue;

                        const aiRect = getAutoChainNodeRect(n, 560, 570);
                        // 排除明显位于并行节点左侧上游的绘图节点（允许正上方/正下方居中对齐时的轻微偏左）
                        if (aiRect.right < pRect.left - 220) continue;

                        const gapX = Math.max(0, pRect.left - aiRect.right, aiRect.left - pRect.right);
                        const gapY = Math.max(0, pRect.top - aiRect.bottom, aiRect.top - pRect.bottom);
                        const edgeDist = Math.hypot(gapX, gapY);

                        if (gapX > 900 || gapY > 650 || edgeDist > 950) continue;

                        const dyPenalty = Math.abs(aiRect.centerY - pRect.centerY) * 0.25;
                        const leftSidePenalty = aiRect.centerX < pRect.centerX ? 150 : 0;
                        const score = edgeDist + dyPenalty + leftSidePenalty;

                        if (score < bestScore) {
                            bestScore = score;
                            bestCandidate = n;
                        }
                    }

                    let targetAiNodeId = null;
                    if (bestCandidate) {
                        targetAiNodeId = bestCandidate.id;
                        markNodeDirty(targetAiNodeId);
                        markNodeDirty(newNodeId);
                    } else {
                        targetAiNodeId = createNode({
                            x: targetX,
                            y: targetY,
                            title: '绘图',
                            type: 'ai',
                            fromAutoChain: true
                        });
                    }

                    if (!connectCanvasEdges([{ source: newNodeId, target: targetAiNodeId, sourcePort: 'output', targetPort: 'input' }])) return;
                    commitCanvasEdit({ historyGroup }, { edges: true });
                }
            }, 50);
        }
        hideMenu();
    }
});

function disconnectAndRecord(matches, options) {
    const { removed, referencesChanged } = detachCanvasEdges(matches);
    if (!removed.length) return false;
    for (const edge of removed) window.clearCanvasEdgeHoverIfMatches?.(edge);
    commitCanvasEdit({}, {
        record: options.recordHistory !== false,
        nodes: referencesChanged && !options.skipRender, edges: !options.skipRender
    });
    return true;
}

function removeEdgeAndRecord(edgeRef, options = {}) {
    if (!edgeRef) return false;
    return disconnectAndRecord(edge => edge.source === edgeRef.source && edge.target === edgeRef.target, options);
}

function clearNodePortEdgesAndRecord(nodeId, portType, options = {}) {
    if (!nodeId || !portType) return false;
    const normalizedPortType = portType === 'output' ? 'output' : 'input';
    const changed = disconnectAndRecord(edge => normalizedPortType === 'input'
        ? edge.target === nodeId && (edge.targetPort || 'input') === 'input'
        : edge.source === nodeId && (edge.sourcePort || 'output') === 'output', options);
    if (!changed) return false;
    if (typeof showToast === 'function') {
        showToast(normalizedPortType === 'input' ? '已清空该输入点的连接线' : '已清空该输出点的连接线');
    }
    return true;
}

function selectCanvasEdgeNodes(edgeRef, options = {}) {
    if (!edgeRef) return false;
    const existingIds = new Set(state.nodes.map(node => node.id));
    const edgeNodeIds = [edgeRef.source, edgeRef.target].filter(id => id && existingIds.has(id));
    if (edgeNodeIds.length === 0) return false;
    const nextSelection = options.merge ? new Set(state.selectedNodes) : new Set();
    edgeNodeIds.forEach(id => nextSelection.add(id));
    return replaceSelectedNodes(nextSelection);
}

if (edgesLayer) {
    edgesLayer.addEventListener('dblclick', (e) => {
        const group = e.target.closest('.edge-group');
        if (group) {
            removeEdgeAndRecord({
                source: group.getAttribute('data-source'),
                target: group.getAttribute('data-target')
            });
        }
    });
}

container.addEventListener('mousedown', (e) => {
    if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
    }
    if (e.button !== 0) return;
    if (!window.appSettings || !window.appSettings.photoshopControls || !state.keys.space) return;
    if (e.target.closest('#context-menu') || e.target.closest('#img-context-menu') || e.target.closest('#align-panel')) return;

    // 如果鼠标点击的目标就在可编辑文本输入框内，用户正在定位光标或编辑文本，绝不拦截为空格平移，绝不强行失焦
    const isTargetEditable = !!(
        e.target.isContentEditable ||
        e.target.tagName === 'INPUT' ||
        e.target.tagName === 'TEXTAREA' ||
        e.target.tagName === 'SELECT' ||
        e.target.closest?.('[contenteditable="true"], .rich-ref-editor, .node-ai-prompt, .node-content-text')
    );
    if (isTargetEditable) return;

    hidePromptRefTooltip();
    hideMenu();
    hideImgMenu();
    alignPanel.style.display = 'none';

    // 如果当前焦点在输入框（如提示词区域），进入空格平移时使其失焦以防连续输入空格，并安全撤销刚按下的空格
    const activeEl = document.activeElement;
    const isInputActive = activeEl && (
        activeEl.isContentEditable ||
        activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.closest?.('[contenteditable="true"], .rich-ref-editor, .node-ai-prompt, .node-content-text')
    );
    if (isInputActive) {
        try {
            document.execCommand('undo');
        } catch (_) {}
        try {
            activeEl.blur();
        } catch (_) {}
    }
    state.interaction.preserveSelectionOnPan = true;

    e.preventDefault();
    e.stopImmediatePropagation();
    state.interaction.mode = 'panning';
    state.interaction.panStartX = state.panX;
    state.interaction.panStartY = state.panY;
    state.interaction.startX = e.clientX;
    state.interaction.startY = e.clientY;
    state.interaction.moved = false;
    state.interaction.panningMoved = false;
}, true);

container.addEventListener('mousedown', (e) => {
    if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
        e.preventDefault();
        e.stopPropagation();
        return;
    }
    hidePromptRefTooltip();
    if (!e.target.closest('#context-menu') && !e.target.closest('#img-context-menu')) {
        hideMenu(); hideImgMenu();
    }
    if (!e.target.closest('#align-panel') && alignPanel.style.display !== 'none') alignPanel.style.display = 'none';
    if (e.button === 2) return; 

    if (e.button === 0 && e.target === edgesLayer) {
        const hitEdge = typeof getCanvasEdgeAtPoint === 'function'
            ? getCanvasEdgeAtPoint(e.clientX, e.clientY)
            : null;
        if (hitEdge) {
            selectCanvasEdgeNodes(hitEdge, { merge: !!state.keys.ctrl });
            e.preventDefault();
            e.stopPropagation();
            return;
        }
    }

    if (e.target.classList.contains('port')) {
        if (e.detail > 1) return;
        state.interaction.mode = 'drawing_edge'; state.interaction.tempEdgeStartId = e.target.dataset.nodeid; state.interaction.tempEdgeStartPort = e.target.dataset.type;
        if (typeof window.updateShortcutTips === 'function') window.updateShortcutTips();
        return;
    }

    const isBlankCanvasTarget = e.target === container || e.target === viewport || e.target === edgesLayer;
    const usePhotoshopControls = !!(window.appSettings && window.appSettings.photoshopControls);
    const shouldStartSelection = state.keys.ctrl || (usePhotoshopControls && isBlankCanvasTarget && e.button === 0 && !state.keys.space);
    const shouldStartPan = isBlankCanvasTarget && (e.button === 1 || (e.button === 0 && (!usePhotoshopControls || state.keys.space)));

    if (shouldStartSelection) {
        state.interaction.mode = 'selecting'; state.interaction.startX = e.clientX; state.interaction.startY = e.clientY;
        state.interaction.selectionBaseNodes = new Set();
        const wc = screenToWorld(e.clientX, e.clientY); state.interaction.worldStartX = wc.x; state.interaction.worldStartY = wc.y;
        selectionBox.style.display = 'block'; selectionBox.style.left = wc.x + 'px'; selectionBox.style.top = wc.y + 'px'; selectionBox.style.width = '0px'; selectionBox.style.height = '0px';
        replaceSelectedNodes(state.interaction.selectionBaseNodes);
        if (typeof window.updateShortcutTips === 'function') window.updateShortcutTips();
    } else {
        if (isBlankCanvasTarget) {
            if (shouldStartPan) {
                state.interaction.mode = 'panning'; state.interaction.panStartX = state.panX; state.interaction.panStartY = state.panY;
                state.interaction.startX = e.clientX; state.interaction.startY = e.clientY;
                state.interaction.panningMoved = false;
            } else {
                replaceSelectedNodes(new Set());
            }
        }
    }
});

function processCanvasPointerMove(e, options = {}) {
    const syncRender = options.syncRender === true;
    if (state.interaction.mode === 'resizing') {
        state.interaction.moved = true;
        const node = state.nodes.find(n => n.id === state.interaction.resizeNodeId);
        if (node) {
            const dx = (e.clientX - state.interaction.startX) / state.zoom;
            const dy = (e.clientY - state.interaction.startY) / state.zoom;
            const dir = state.interaction.resizeDirection || 'se';
            if (hasActiveResizeGroup()) {
                applyUniformResizeGroup(dx, dy, dir);
                scheduleRenderEdgesThrottled();
                window.scheduleNavigatorUpdate?.();
                return;
            }
            const minSize = getNodeResizeMinSize(node);
            const draft = buildResizeDraftFromDelta(
                dir,
                state.interaction.resizeStartNodeX,
                state.interaction.resizeStartNodeY,
                state.interaction.resizeStartW,
                state.interaction.resizeStartH,
                dx,
                dy,
                minSize
            );
            const lockedResize = applyAspectLockedResize(node, dir, draft, minSize);
            applyResizeDraftToNode(node, lockedResize);
            scheduleRenderEdgesThrottled();
            window.scheduleNavigatorUpdate?.();
        }
        return;
    }
    if (state.interaction.mode === 'panning') {
        if (viewport && !viewport.classList.contains('is-panning')) {
            viewport.classList.add('is-panning');
            document.body.classList.add('canvas-is-panning');
            window.canvasPanShield?.classList.add('active');
        }
        const dx = e.clientX - state.interaction.startX;
        const dy = e.clientY - state.interaction.startY;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
            state.interaction.panningMoved = true;
        }
        state.panX = state.interaction.panStartX + dx; state.panY = state.interaction.panStartY + dy;
        renderViewport({ skipMaintenance: true, skipNavigatorUpdate: true });
        if (syncRender) {
            window.updateNavigatorViewportOnly?.({ allowOutOfBounds: true, useCachedLayout: false, minIntervalMs: 32 });
            if (state.edges.length) {
                if (!(typeof window.applyCanvasEdgePanPreviewTransform === 'function' && window.applyCanvasEdgePanPreviewTransform())) {
                    if (typeof cancelScheduledRenderEdges === 'function') cancelScheduledRenderEdges();
                    renderEdges();
                }
            }
        } else {
            window.scheduleNavigatorViewportUpdate?.({ allowOutOfBounds: true, useCachedLayout: false });
            if (state.edges.length) {
                if (!(typeof window.applyCanvasEdgePanPreviewTransform === 'function' && window.applyCanvasEdgePanPreviewTransform())) {
                    scheduleRenderEdgesThrottled();
                }
            }
        }
        return;
    }
    if (state.interaction.mode === 'dragging_node') {
        let dx = (e.clientX - state.interaction.dragStartX) / state.zoom; let dy = (e.clientY - state.interaction.dragStartY) / state.zoom;
        if (!state.interaction.moved) {
            if (Math.abs(e.clientX - state.interaction.dragStartX) <= 2 && Math.abs(e.clientY - state.interaction.dragStartY) <= 2) {
                return;
            }
            state.interaction.moved = true;
            if (state.interaction.shouldCloneOnDrag) {
                state.interaction.shouldCloneOnDrag = false;
                commitDraggedNodeTransforms();
                const originalSelectedIds = Array.from(state.selectedNodes);
                // 收集包含选中节点以及所有组内子节点的克隆 ID 列表
                const idsToClone = new Set(originalSelectedIds);
                originalSelectedIds.forEach(id => {
                    const node = state.nodes.find(n => n.id === id);
                    if (node && node.type === 'group') {
                        state.nodes.forEach(n => {
                            if (n.groupId === node.id) {
                                idsToClone.add(n.id);
                            }
                        });
                    }
                });
                const idsToCloneArr = Array.from(idsToClone);

                if (typeof cloneNodesAndEdges === 'function') {
                    const { newNodes, newEdges, idMapping } = cloneNodesAndEdges(idsToCloneArr, 0, 0);
                    
                    newNodes.forEach(n => {
                        n.isTemporaryClone = true;
                    });
                    
                    // 1. 将原节点位置（包含组及子节点）重置到拖拽前起始位置并更新其 DOM
                    idsToCloneArr.forEach(id => {
                        const node = state.nodes.find(n => n.id === id);
                        const startPos = state.interaction.dragNodeStartPositions.get(id);
                        if (node && startPos) {
                            node.x = startPos.x;
                            node.y = startPos.y;
                            const el = document.getElementById(node.id);
                            if (el) {
                                el.style.left = node.x + 'px';
                                el.style.top = node.y + 'px';
                                if (el.style.transform) el.style.transform = '';
                                el.classList.remove('is-dragging');
                            }
                        }
                    });

                    // 拖动副本时保留原来选中的组，内部子节点仍跟随所属组。
                    const selection = Array.from(originalSelectedIds, id => idMapping?.[id]).filter(Boolean);
                    insertCanvasGraph(newNodes, newEdges, { selection });

                    // 4. 重建 dragNodeStartPositions 状态映射，更新为克隆后的新节点 ID
                    const newDragStartPositions = new Map();
                    idsToCloneArr.forEach(origId => {
                        const origNode = state.nodes.find(n => n.id === origId);
                        if (origNode && idMapping && idMapping[origId]) {
                            const newId = idMapping[origId];
                            const origStartPos = state.interaction.dragNodeStartPositions.get(origId);
                            if (origStartPos) {
                                newDragStartPositions.set(newId, { x: origStartPos.x, y: origStartPos.y });
                            }
                        }
                    });
                    state.interaction.dragNodeStartPositions = newDragStartPositions;

                    // 5. 标记新节点脏并重新进行节点与边渲染，随后重建拖拽节点缓存指向克隆体
                    if (typeof markNodesDirtyByIds === 'function') {
                        markNodesDirtyByIds(newNodes.map(n => n.id));
                    }
                    if (typeof renderNodes === 'function') renderNodes();
                    if (typeof renderEdges === 'function') renderEdges();
                    if (typeof updateAlignPanelVisibility === 'function') updateAlignPanelVisibility();
                    rebuildDraggedNodeItemsFromStartPositions();
                }
            }
            activateDraggedNodeVisuals();
        }
        if (state.keys.shift) {
            const snapResult = computeDragSnap(dx, dy);
            dx = snapResult.dx;
            dy = snapResult.dy;
            state.interaction.snapGuides = snapResult.guides;
            renderSnapGuides(snapResult.guides);
        } else if (state.interaction.snapGuides.length > 0) {
            clearSnapGuides();
        }

        if (!Array.isArray(state.interaction.dragNodeItems) || state.interaction.dragNodeItems.length === 0) {
            rebuildDraggedNodeItemsFromStartPositions();
        }
        const items = state.interaction.dragNodeItems || [];
        const movedIdSet = state.interaction.dragMovedIdSet || new Set();
        const useGpuTransform = !!state.interaction.dragVisualActive;
        const transformStr = useGpuTransform ? `translate3d(${dx}px, ${dy}px, 0)` : '';
        let affectedGroupIds = null;

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const node = item.node;
            node.x = item.startX + dx;
            node.y = item.startY + dy;
            if (!item.el || !item.el.isConnected) {
                item.el = document.getElementById(item.id);
                if (item.el && useGpuTransform) item.el.classList.add('is-dragging');
            }
            if (item.el) {
                if (useGpuTransform) {
                    // 拖拽期纯 GPU Compositor 位移：零 Layout 变更、零兄弟超椭圆重绘
                    item.el.style.transform = transformStr;
                } else {
                    item.el.style.left = node.x + 'px';
                    item.el.style.top = node.y + 'px';
                }
            }
            if (item.groupId && !movedIdSet.has(item.groupId)) {
                if (!affectedGroupIds) affectedGroupIds = new Set();
                affectedGroupIds.add(item.groupId);
            }
        }

        if (affectedGroupIds) {
            affectedGroupIds.forEach(groupId => updateGroupBounds(groupId));
        }
        if (state.edges.length > 0 && state.interaction.dragHasConnectedEdges) {
            if (syncRender) {
                if (typeof cancelScheduledRenderEdges === 'function') cancelScheduledRenderEdges();
                renderEdges();
            } else {
                scheduleRenderEdgesThrottled();
            }
        }
    }
    if (state.interaction.mode === 'drawing_edge') { scheduleRenderEdgesThrottled(screenToWorld(e.clientX, e.clientY)); }
    if (state.interaction.mode === 'selecting') {
        const wc = screenToWorld(e.clientX, e.clientY);
        const x = Math.min(wc.x, state.interaction.worldStartX); const y = Math.min(wc.y, state.interaction.worldStartY);
        const w = Math.abs(wc.x - state.interaction.worldStartX); const h = Math.abs(wc.y - state.interaction.worldStartY);
        selectionBox.style.left = x + 'px'; selectionBox.style.top = y + 'px'; selectionBox.style.width = w + 'px'; selectionBox.style.height = h + 'px';
        const nextSelection = new Set(state.interaction.selectionBaseNodes || []);
        state.nodes.forEach(node => {
            const nodeW = node.width || 200; const nodeH = node.height || 48;
            if (!(node.x > x + w || node.x + nodeW < x || node.y > y + h || node.y + nodeH < y)) nextSelection.add(node.id);
        });
        replaceSelectedNodes(nextSelection);
    }
}

function finalizeDraggedCopies() {
    const ids = [];
    for (const node of state.nodes) {
        if (!node?.isTemporaryClone) continue;
        delete node.isTemporaryClone;
        ids.push(node.id);
    }
    if (ids.length) markCanvasDependenciesDirty(ids);
    return ids.length > 0;
}

function resetCanvasInteractionState(options = {}) {
    cancelPendingCanvasPointerMove();
    commitDraggedNodeTransforms();
    const wasDrawingEdge = state.interaction.mode === 'drawing_edge';
    state.interaction.tempEdgeStartId = null;
    state.interaction.tempEdgeStartPort = null;
    if (state.interaction.mode === 'selecting' && selectionBox) {
        selectionBox.style.display = 'none';
    }
    window.canvasPanShield?.classList.remove('active', 'mode-drag');
    if (container) {
        container.classList.remove('is-panning');
    }
    document.body.classList.remove('canvas-is-panning');
    document.body.classList.remove('canvas-is-dragging-node');
    if (state.interaction.mode === 'panning' && container) {
        const isSpaceActive = !!(state.keys.space && (typeof window.isCanvasTextInputActive === 'function' ? !window.isCanvasTextInputActive() : true));
        const targetCursor = isSpaceActive ? 'grab' : '';
        if (container.style.cursor !== targetCursor) container.style.cursor = targetCursor;
        if (isSpaceActive) {
            container.classList.add('is-space-pressed');
        } else {
            container.classList.remove('is-space-pressed');
        }
    }
    state.interaction.mode = 'idle';
    state.interaction.preserveSelectionOnPan = false;
    if (viewport) {
        viewport.classList.remove('is-panning');
    }
    if (typeof window.updateNodesViewportVisibility === 'function') window.updateNodesViewportVisibility();
    window.flushGenerationTickIfNeeded?.();
    state.interaction.shouldCloneOnDrag = false;
    state.interaction.dragSelectionBounds = null;
    state.interaction.dragSnapCandidates = null;
    state.interaction.resizeGroupItems = [];
    state.interaction.resizeGroupBounds = null;
    state.interaction.selectionBaseNodes = null;
    // 清理异常中断（如 Alt+拖拽途中切窗失焦）残留的临时克隆占位标记
    if (Array.isArray(state.nodes) && finalizeDraggedCopies()) commitCanvasEdit();
    clearSnapGuides();
    if (typeof cancelScheduledRenderEdges === 'function') cancelScheduledRenderEdges();
    const isLightboxActive = (window.elLightbox && window.elLightbox.classList.contains('show'))
        || (Date.now() - (window.lastLightboxCloseAt || 0) < 400);
    const shouldRenderEdges = options.renderEdges !== undefined ? options.renderEdges : wasDrawingEdge;
    if (shouldRenderEdges && !isLightboxActive) {
        if (typeof renderEdges === 'function') renderEdges();
    }
    if (typeof refreshCanvasEdgeInteractionState === 'function') refreshCanvasEdgeInteractionState();
    if (typeof window.updateShortcutTips === 'function') window.updateShortcutTips();
}
window.resetCanvasInteractionState = resetCanvasInteractionState;

function handleCanvasPointerUp(e) {
    flushPendingCanvasPointerMove();
    let shouldRenderEdgesOnReset = false;
    try {
        if (state.interaction.mode === 'panning') {
            window.canvasPanShield?.classList.remove('active');
            if (container) {
                container.classList.remove('is-panning');
                const isSpaceActive = !!(state.keys.space && (typeof window.isCanvasTextInputActive === 'function' ? !window.isCanvasTextInputActive() : true));
                const targetCursor = isSpaceActive ? 'grab' : '';
                if (container.style.cursor !== targetCursor) container.style.cursor = targetCursor;
                if (isSpaceActive) {
                    container.classList.add('is-space-pressed');
                } else {
                    container.classList.remove('is-space-pressed');
                }
            }
            document.body.classList.remove('canvas-is-panning');
            if (viewport) {
                viewport.classList.remove('is-panning');
            }
            if (typeof window.updateNodesViewportVisibility === 'function') window.updateNodesViewportVisibility();
            window.updateNavigator?.();
            window.flushGenerationTickIfNeeded?.();
            const shouldPreserveSelection = state.interaction.preserveSelectionOnPan || state.keys.space;
            state.interaction.preserveSelectionOnPan = false;
            if (!state.interaction.panningMoved && !shouldPreserveSelection) {
                replaceSelectedNodes(new Set());
            }
        }
        if (state.interaction.mode === 'drawing_edge') {
            const sourceId = state.interaction.tempEdgeStartId;
            const sourcePort = state.interaction.tempEdgeStartPort || 'output';
            let targetId = null;
            let targetPort = null;

            const targetEl = (e.target instanceof Element)
                ? e.target
                : ((typeof document.elementFromPoint === 'function' && typeof e.clientX === 'number')
                    ? document.elementFromPoint(e.clientX, e.clientY)
                    : null);

            const portEl = targetEl?.closest?.('.port');
            const nodeEl = targetEl?.closest?.('.node');
            if (portEl) {
                targetId = portEl.dataset.nodeid;
                targetPort = portEl.dataset.type;
            } else if (nodeEl) {
                targetId = nodeEl.id;
                targetPort = sourcePort === 'input' ? 'output' : 'input';
            }

            let addedEdge = false;
            const isReverseDrag = sourcePort === 'input' && targetPort === 'output';
            const isSameDirectionPorts = (sourcePort === 'input' && targetPort === 'input')
                || (sourcePort === 'output' && targetPort === 'output');
            if (targetId && sourceId && targetId !== sourceId && !isSameDirectionPorts && state.nodes.some(n => n.id === sourceId)) {
                const sources = state.keys.shift && state.selectedNodes.has(sourceId) ? state.selectedNodes : [sourceId];
                addedEdge = connectCanvasEdges(Array.from(sources, id => ({
                    source: isReverseDrag ? targetId : id,
                    target: isReverseDrag ? id : targetId,
                    sourcePort: isReverseDrag ? 'output' : sourcePort,
                    targetPort: isReverseDrag ? 'input' : targetPort
                })));
            } else if (!targetId && e.isTrusted !== false && typeof e.clientX === 'number') {
                const wc = screenToWorld(e.clientX, e.clientY);
                showMenu(e.clientX, e.clientY, wc.x, wc.y, sourceId, sourcePort, !!state.keys.shift);
            }

            if (typeof cancelScheduledRenderEdges === 'function') cancelScheduledRenderEdges();
            commitCanvasEdit({}, { record: !!addedEdge, edges: true, align: true });
        }
        if (state.interaction.mode === 'dragging_node') {
            commitDraggedNodeTransforms();
            const hasTempClone = finalizeDraggedCopies();
            if (state.interaction.moved || hasTempClone) {
                commitCanvasEdit({}, { record: !!state.interaction.moved, nodes: hasTempClone, edges: hasTempClone });
            }
            if (state.interaction.moved) {
                window.updateNavigator?.();
                shouldRenderEdgesOnReset = true;
            }
        }
        if (state.interaction.mode === 'resizing' && state.interaction.moved) {
            commitCanvasEdit({}, { nodes: false });
            window.clearEdgePortSizeCache?.();
            window.scheduleNodeAutoSize?.(state.interaction.resizeNodeId);
            (state.interaction.resizeGroupItems || []).forEach(item => window.scheduleNodeAutoSize?.(item.id));
            window.updateNavigator?.();
            shouldRenderEdgesOnReset = true;
        }
        if (state.interaction.mode === 'selecting') {
            if (selectionBox) selectionBox.style.display = 'none';
            updateAlignPanelVisibility();
        }
    } finally {
        resetCanvasInteractionState({ renderEdges: shouldRenderEdgesOnReset });
    }
}

// 连线悬停/剪刀态检测涉及 DOM 命中测试，在高刷屏上每秒可被 mousemove 触发上百次。
// 用 rAF 合并到每帧最多一次，并始终使用最新一次的指针位置。
let pendingEdgeInteractionProbe = null;
let edgeInteractionProbeRaf = null;

function flushEdgeInteractionProbe() {
    edgeInteractionProbeRaf = null;
    const probe = pendingEdgeInteractionProbe;
    pendingEdgeInteractionProbe = null;
    if (!probe || typeof updateCanvasEdgeInteractionState !== 'function') return;
    // 切页、撤销或上一笔已经结束时，不能拿旧位置去剪当前画布。
    if (probe.view !== window.canvasTabs?.getActiveTab()?.viewToken || probe.edges !== state.edges) return;
    if (probe.from && probe.from !== canvasScissorSession.lastPoint) return;
    updateCanvasEdgeInteractionState(probe.target, probe.x, probe.y);
}

// 松键可能早于下一帧。只补交按住剪刀组合键时已开始的最后一段，不把普通悬停当成笔画。
function flushPendingScissorMove() {
    if (!pendingEdgeInteractionProbe?.from || !isCanvasScissorModifierActive()) return;
    if (edgeInteractionProbeRaf !== null) cancelAnimationFrame(edgeInteractionProbeRaf);
    flushEdgeInteractionProbe();
}

function scheduleEdgeInteractionProbe(target, x, y) {
    const from = typeof isCanvasScissorModifierActive === 'function' && isCanvasScissorModifierActive() &&
        canvasScissorSession.active ? canvasScissorSession.lastPoint : null;
    pendingEdgeInteractionProbe = { target, x, y, from, edges: state.edges, view: window.canvasTabs?.getActiveTab()?.viewToken };
    if (edgeInteractionProbeRaf !== null) return;
    edgeInteractionProbeRaf = requestAnimationFrame(flushEdgeInteractionProbe);
}

// 框选时单帧内会连发多次 mousemove。拖拽和平移仍由 pointermove 直接驱动，
// 用 rAF 合并为每帧仅应用一次最新指针坐标，松手时同步 flush 保证落点像素精确。
let pendingCanvasPointerMove = null;
let canvasPointerMoveRaf = null;

function flushPendingCanvasPointerMove() {
    if (canvasPointerMoveRaf !== null) {
        cancelAnimationFrame(canvasPointerMoveRaf);
        canvasPointerMoveRaf = null;
    }
    const pending = pendingCanvasPointerMove;
    pendingCanvasPointerMove = null;
    if (!pending) return;
    if (state.interaction.mode === 'idle' || state.interaction.mode === 'hover') return;
    processCanvasPointerMove(pending, { syncRender: true });
}

function cancelPendingCanvasPointerMove() {
    if (canvasPointerMoveRaf !== null) {
        cancelAnimationFrame(canvasPointerMoveRaf);
        canvasPointerMoveRaf = null;
    }
    pendingCanvasPointerMove = null;
}

function scheduleCanvasPointerMove(e) {
    pendingCanvasPointerMove = { clientX: e.clientX, clientY: e.clientY };
    if (canvasPointerMoveRaf !== null) return;
    canvasPointerMoveRaf = requestAnimationFrame(() => {
        canvasPointerMoveRaf = null;
        const latest = pendingCanvasPointerMove;
        pendingCanvasPointerMove = null;
        if (!latest) return;
        if (state.interaction.mode === 'idle' || state.interaction.mode === 'hover') return;
        processCanvasPointerMove(latest, { syncRender: true });
    });
}

function handlePointerButtonsReleasedDuringActiveMode(e) {
    const targetEl = (e.target instanceof Element)
        ? e.target
        : ((typeof document.elementFromPoint === 'function' && typeof e.clientX === 'number')
            ? document.elementFromPoint(e.clientX, e.clientY)
            : document.body);
    const simulatedEvent = new MouseEvent('mouseup', {
        bubbles: true,
        cancelable: true,
        clientX: e.clientX,
        clientY: e.clientY,
        button: 0
    });
    if (targetEl && typeof targetEl.dispatchEvent === 'function') {
        targetEl.dispatchEvent(simulatedEvent);
    } else {
        handleCanvasPointerUp(simulatedEvent);
    }
    if (state.interaction.mode !== 'idle') {
        resetCanvasInteractionState();
    }
}

// 对齐调试窗口拖拽的零抖动直驱链路：dragging_node / panning 直接由 pointermove 同步驱动，
// 消除额外一层 requestAnimationFrame 包装带来的与 Chromium 输入重采样错拍抖动。
window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    if (window.elLightbox && window.elLightbox.classList.contains('show')) return;
    const mode = state.interaction.mode;
    if (mode !== 'dragging_node' && mode !== 'panning') return;
    currentMouseX = e.clientX;
    currentMouseY = e.clientY;
    if (e.buttons === 0) {
        handlePointerButtonsReleasedDuringActiveMode(e);
        return;
    }
    processCanvasPointerMove(e, { syncRender: true });
}, { passive: true });

window.addEventListener('mousemove', (e) => {
    if (window.elLightbox && window.elLightbox.classList.contains('show')) return;
    const mode = state.interaction.mode;
    if (mode === 'dragging_node' || mode === 'panning') return;
    if (e.buttons === 0 && mode !== 'idle' && mode !== 'hover') {
        handlePointerButtonsReleasedDuringActiveMode(e);
        return;
    }
    currentMouseX = e.clientX;
    currentMouseY = e.clientY;
    if (mode === 'selecting') {
        scheduleCanvasPointerMove(e);
        return;
    }
    processCanvasPointerMove(e);
    if (mode === 'idle') {
        scheduleEdgeInteractionProbe(e.target, e.clientX, e.clientY);
    }
});

// 指针释放统一入口：pointerup 在鼠标设备上先于 mouseup 触发，
// 若两者都直接调用会让 handleCanvasPointerUp（及内部的 renderEdges）在一次释放里跑两遍。
// 这里以 pointerup 为主通道，mouseup 仅作为无 Pointer Events 场景的兜底。
window.addEventListener('mouseup', (e) => {
    if (state.interaction.mode === 'idle') return;
    handleCanvasPointerUp(e);
});
window.addEventListener('pointerup', (e) => {
    if (state.interaction.mode === 'pinching' || e.pointerType === 'touch') return;
    if (state.interaction.mode !== 'idle' && (e.buttons === 0 || !e.buttons)) {
        handleCanvasPointerUp(e);
    }
}, { capture: true });

container.addEventListener('wheel', (e) => {
    if (isScrollableWheelTarget(e.target)) {
        e.stopPropagation();
        return;
    }
    e.preventDefault();
    hideMenu();
    hideImgMenu();
    if (viewport && !viewport.classList.contains('is-zooming')) {
        viewport.classList.add('is-zooming');
    }
    document.body.classList.add('canvas-is-zooming');
    enableViewportGpuComposite();
    const delta = e.deltaY * 0.001; let newZoom = state.zoom * (1 - delta); newZoom = Math.max(CANVAS_MIN_ZOOM, Math.min(newZoom, CANVAS_MAX_ZOOM));
    const worldX = (e.clientX - state.panX) / state.zoom; const worldY = (e.clientY - state.panY) / state.zoom;
    state.panX = e.clientX - worldX * newZoom; state.panY = e.clientY - worldY * newZoom; state.zoom = newZoom;
    stepZoomLodIfNeeded(newZoom);
    renderViewport({ skipMaintenance: true, isZooming: true });
    window.scheduleNavigatorViewportUpdate?.({ allowOutOfBounds: true, useCachedLayout: false });
    if (state.edges.length) scheduleRenderEdgesThrottled();
    scheduleWheelZoomMaintenanceFlush();
}, { passive: false });

container.addEventListener('dblclick', (e) => {
    if (e.target === container || e.target === viewport || e.target === edgesLayer) {
        const hitEdge = typeof getCanvasEdgeAtPoint === 'function' ? getCanvasEdgeAtPoint(e.clientX, e.clientY) : null;
        if (hitEdge && removeEdgeAndRecord(hitEdge)) {
            e.preventDefault();
            return;
        }
        const worldCoords = screenToWorld(e.clientX, e.clientY);
        showMenu(e.clientX, e.clientY, worldCoords.x, worldCoords.y);
    }
});

container.addEventListener('contextmenu', (e) => {
    const target = e.target;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable || target.closest('[contenteditable="true"]')) {
        return;
    }
    if (e.defaultPrevented) return;
    if (target.closest('#context-menu') || target.closest('#img-context-menu') || target.closest('#align-panel')) return;

    e.preventDefault();
    const worldCoords = screenToWorld(e.clientX, e.clientY);
    showMenu(e.clientX, e.clientY, worldCoords.x, worldCoords.y);
});

// 快捷键指示器

window.renderViewport = renderViewport;
window.updateCanvasBackgroundPosition = updateCanvasBackgroundPosition;
window.scheduleRenderEdges = scheduleRenderEdges;
window.updateSelectionStatus = updateSelectionStatus;
window.refreshNodeSelectionClasses = refreshNodeSelectionClasses;
window.focusNodeSelection = focusNodeSelection;
window.removeEdgeAndRecord = removeEdgeAndRecord;
window.clearNodePortEdgesAndRecord = clearNodePortEdgesAndRecord;
window.selectCanvasEdgeNodes = selectCanvasEdgeNodes;
window.isSelectedAINodeControlTarget = isSelectedAINodeControlTarget;
window.getBaseNodeResizeMinSize = getBaseNodeResizeMinSize;
window.getNodeResizeMinSize = getNodeResizeMinSize;
window.prepareResizeInteraction = prepareResizeInteraction;
window.updateAlignPanelVisibility = updateAlignPanelVisibility;
window.clearSnapGuides = clearSnapGuides;
window.hidePromptRefTooltip = hidePromptRefTooltip;
window.movePromptRefTooltip = movePromptRefTooltip;
window.showPromptRefTooltip = showPromptRefTooltip;
window.showThumbnailLargePreview = showThumbnailLargePreview;
window.moveThumbnailLargePreview = moveThumbnailLargePreview;
window.hideThumbnailLargePreview = hideThumbnailLargePreview;
window.renderSnapGuides = renderSnapGuides;
window.buildBoundsRect = buildBoundsRect;
window.getSelectedDragBounds = getSelectedDragBounds;
window.computeDragSnap = computeDragSnap;
window.replaceSelectedNodes = replaceSelectedNodes;
window.prepareDraggedNodeItems = prepareDraggedNodeItems;
window.showMenu = showMenu;
window.hideMenu = hideMenu;
window.processCanvasPointerMove = processCanvasPointerMove;
window.scheduleWheelZoomMaintenanceFlush = scheduleWheelZoomMaintenanceFlush;
window.syncSelectedNodesZoomScale = syncSelectedNodesZoomScale;
window.clearSelectedNodesZoomScale = clearSelectedNodesZoomScale;
window.enableViewportGpuComposite = enableViewportGpuComposite;
window.stepZoomLodIfNeeded = stepZoomLodIfNeeded;
window.triggerViewportReRasterize = triggerViewportReRasterize;

