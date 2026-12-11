const EDGE_SCISSOR_CURSOR = `url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2232%22%20height%3D%2232%22%20viewBox%3D%220%200%2032%2032%22%3E%3Cg%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222.55%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Ccircle%20cx%3D%228.5%22%20cy%3D%229.5%22%20r%3D%224.1%22%2F%3E%3Ccircle%20cx%3D%228.5%22%20cy%3D%2222.5%22%20r%3D%224.1%22%2F%3E%3Cpath%20d%3D%22M12.1%2012.1%2026.4%204.8%22%2F%3E%3Cpath%20d%3D%22M12.1%2019.9%2026.4%2027.2%22%2F%3E%3Cpath%20d%3D%22M12.2%2014.4%2023%2025.2%22%2F%3E%3Cpath%20d%3D%22M12.2%2017.6%2023%206.8%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E") 15 16, crosshair`;

let hoveredCanvasEdge = null;
let hoveredCanvasEdgeNodeIds = [];
let shiftEdgeCursorNodeId = '';
let canvasScissorSession = {
    active: false,
    cutKeys: new Set(),
    cutCount: 0,
    dirty: false,
    lastPoint: null
};

function isCanvasEdgeSurfaceTarget(target) {
    return target === container || target === viewport || target === edgesLayer;
}

function syncEdgeHoverNodeClasses() {
    if (!viewport) return;
    const hoveredIds = new Set(hoveredCanvasEdgeNodeIds);
    viewport.querySelectorAll('.node').forEach(nodeEl => {
        nodeEl.classList.toggle('edge-hover-linked', hoveredIds.has(nodeEl.id));
    });
}

function setCanvasInteractionCursor(cursor) {
    if (container) container.style.cursor = cursor || '';
    if (edgesLayer) edgesLayer.style.cursor = cursor || '';
}

function setShiftEdgeCursorNode(nodeEl) {
    const nextId = nodeEl ? nodeEl.id : '';
    if (shiftEdgeCursorNodeId === nextId) return;
    if (shiftEdgeCursorNodeId) {
        const prevEl = document.getElementById(shiftEdgeCursorNodeId);
        if (prevEl) prevEl.classList.remove('shift-edge-cursor');
    }
    shiftEdgeCursorNodeId = nextId;
    if (nodeEl) nodeEl.classList.add('shift-edge-cursor');
}

function getShiftEdgeCursorNode(target) {
    if (!state?.keys?.shift || state?.interaction?.mode !== 'idle') return null;
    if (!target || typeof target.closest !== 'function') return null;
    const nodeEl = target.closest('.node');
    if (!nodeEl || !viewport || !viewport.contains(nodeEl)) return null;
    if (target.closest('.port')) return null;
    if (target.closest('button, select, input, textarea, .shortcut-key-input')) return null;
    if (target.closest('.node-content-text, .node-ai-prompt, .rich-ref-editor, [contenteditable="true"]')) return null;
    if (target.closest('.model-selector, .node-resize-handle, .ref-img-item')) return null;

    const node = state.nodes.find(item => item.id === nodeEl.id);
    if (!node) return null;
    const cropCanvasTarget = node.type === 'crop' && target.closest('canvas');
    if (target.closest('canvas') && !(cropCanvasTarget && !state.selectedNodes.has(node.id))) return null;
    if (target.closest('img') && !target.closest('.node-type-img') && !target.closest('.node-type-image') && !target.closest('.node-type-preview') && !target.closest('.node-type-compare') && !target.closest('.node-type-stitch')) return null;
    return nodeEl;
}

function setHoveredCanvasEdge(edge) {
    const sameEdge = typeof isSameCanvasEdge === 'function'
        ? isSameCanvasEdge(hoveredCanvasEdge, edge)
        : hoveredCanvasEdge === edge;
    if (sameEdge) return false;
    hoveredCanvasEdge = edge || null;
    window.hoveredCanvasEdge = hoveredCanvasEdge;
    hoveredCanvasEdgeNodeIds = edge ? [edge.source, edge.target].filter(Boolean) : [];
    if (typeof setCanvasEdgeHover === 'function') setCanvasEdgeHover(edge || null);
    syncEdgeHoverNodeClasses();
    if (typeof scheduleRenderEdges === 'function') scheduleRenderEdges();
    if (typeof window.updateShortcutTips === 'function') window.updateShortcutTips();
    return true;
}

function clearCanvasEdgeHover() {
    return setHoveredCanvasEdge(null);
}

function clearCanvasEdgeHoverIfMatches(edge) {
    if (!edge || !hoveredCanvasEdge) return false;
    const sameEdge = typeof isSameCanvasEdge === 'function'
        ? isSameCanvasEdge(hoveredCanvasEdge, edge)
        : hoveredCanvasEdge === edge;
    if (!sameEdge) return false;
    return clearCanvasEdgeHover();
}

function isCanvasScissorModifierActive() {
    return !!(state?.keys?.ctrl && state?.keys?.shift);
}

function beginCanvasScissorSession(clientX, clientY) {
    if (canvasScissorSession.active) return;
    canvasScissorSession.active = true;
    canvasScissorSession.cutKeys = new Set();
    canvasScissorSession.cutCount = 0;
    canvasScissorSession.dirty = false;
    canvasScissorSession.lastPoint = {
        x: Number(clientX) || 0,
        y: Number(clientY) || 0
    };
}

function finishCanvasScissorSession(options = {}) {
    if (!canvasScissorSession.active) return false;
    const shouldNotify = options.notify !== false;
    const shouldRecordHistory = options.recordHistory !== false;
    const didCutEdges = canvasScissorSession.dirty && canvasScissorSession.cutCount > 0;
    const cutCount = canvasScissorSession.cutCount;

    canvasScissorSession.active = false;
    canvasScissorSession.cutKeys = new Set();
    canvasScissorSession.cutCount = 0;
    canvasScissorSession.dirty = false;
    canvasScissorSession.lastPoint = null;

    if (didCutEdges) {
        if (typeof renderNodes === 'function') renderNodes();
        if (typeof renderEdges === 'function') renderEdges();
        if (typeof updateAlignPanelVisibility === 'function') updateAlignPanelVisibility();
        if (shouldRecordHistory && typeof recordHistory === 'function') recordHistory();
        if (shouldNotify && typeof showToast === 'function') showToast(`已切断 ${cutCount} 条连线`);
    }
    return didCutEdges;
}

function cutCanvasEdgesAlongStroke(clientX, clientY) {
    const currentPoint = {
        x: Number(clientX) || 0,
        y: Number(clientY) || 0
    };
    const lastPoint = canvasScissorSession.lastPoint || currentPoint;
    if (Math.hypot(currentPoint.x - lastPoint.x, currentPoint.y - lastPoint.y) < 1) {
        canvasScissorSession.lastPoint = currentPoint;
        return;
    }
    const hitEdges = typeof getCanvasEdgesAlongStroke === 'function'
        ? getCanvasEdgesAlongStroke(lastPoint.x, lastPoint.y, currentPoint.x, currentPoint.y)
        : [];

    let removedAnyEdge = false;
    hitEdges.forEach(edge => {
        const edgeKey = typeof getCanvasEdgeKey === 'function' ? getCanvasEdgeKey(edge) : `${edge.source || ''}::${edge.target || ''}`;
        if (!edgeKey || canvasScissorSession.cutKeys.has(edgeKey)) return;
        if (typeof removeEdgeAndRecord !== 'function') return;
        const removed = removeEdgeAndRecord(edge, {
            skipRender: true,
            recordHistory: false
        });
        if (!removed) return;
        canvasScissorSession.cutKeys.add(edgeKey);
        canvasScissorSession.cutCount += 1;
        canvasScissorSession.dirty = true;
        removedAnyEdge = true;
        clearCanvasEdgeHoverIfMatches(edge);
    });

    canvasScissorSession.lastPoint = currentPoint;

    if (removedAnyEdge) {
        if (typeof renderEdges === 'function') renderEdges();
        if (typeof updateAlignPanelVisibility === 'function') updateAlignPanelVisibility();
    }
}

function updateCanvasEdgeInteractionState(target, clientX = currentMouseX, clientY = currentMouseY) {
    if (state?.interaction?.mode !== 'idle') {
        finishCanvasScissorSession({ notify: true });
        clearCanvasEdgeHover();
        setShiftEdgeCursorNode(null);
        if (state?.interaction?.mode !== 'panning') {
            setCanvasInteractionCursor('');
        }
        return false;
    }

    const isTextInput = typeof window.isCanvasTextInputActive === 'function' ? window.isCanvasTextInputActive(target) : false;
    if (state?.keys?.space && !isTextInput) {
        finishCanvasScissorSession({ notify: true });
        clearCanvasEdgeHover();
        setShiftEdgeCursorNode(null);
        return false;
    }

    const shiftCursorNode = getShiftEdgeCursorNode(target);
    if (shiftCursorNode) {
        finishCanvasScissorSession({ notify: true });
        clearCanvasEdgeHover();
        setShiftEdgeCursorNode(shiftCursorNode);
        setCanvasInteractionCursor('');
        return true;
    }

    setShiftEdgeCursorNode(null);

    if (!isCanvasEdgeSurfaceTarget(target)) {
        finishCanvasScissorSession({ notify: true });
        clearCanvasEdgeHover();
        setCanvasInteractionCursor('');
        return false;
    }

    if (isCanvasScissorModifierActive()) {
        beginCanvasScissorSession(clientX, clientY);
        clearCanvasEdgeHover();
        setCanvasInteractionCursor(EDGE_SCISSOR_CURSOR);
        cutCanvasEdgesAlongStroke(clientX, clientY);
        return true;
    }

    finishCanvasScissorSession({ notify: true });

    const hitEdge = typeof getCanvasEdgeAtPoint === 'function'
        ? getCanvasEdgeAtPoint(clientX, clientY)
        : null;
    setHoveredCanvasEdge(hitEdge);
    setCanvasInteractionCursor(hitEdge ? 'pointer' : '');
    return !!hitEdge;
}

function refreshCanvasEdgeInteractionState() {
    const target = document.elementFromPoint(currentMouseX, currentMouseY);
    return updateCanvasEdgeInteractionState(target, currentMouseX, currentMouseY);
}

function clearCanvasEdgeInteractionState(options = {}) {
    finishCanvasScissorSession(options);
    clearCanvasEdgeHover();
    setShiftEdgeCursorNode(null);
    setCanvasInteractionCursor('');
}

window.addEventListener('mouseout', (e) => {
    if (e.relatedTarget) return;
    clearCanvasEdgeInteractionState({ notify: true });
});

window.addEventListener('blur', () => {
    clearCanvasEdgeInteractionState({ notify: false, recordHistory: true });
});

window.syncEdgeHoverNodeClasses = syncEdgeHoverNodeClasses;
window.clearCanvasEdgeHover = clearCanvasEdgeHover;
window.clearCanvasEdgeHoverIfMatches = clearCanvasEdgeHoverIfMatches;
window.finishCanvasScissorSession = finishCanvasScissorSession;
window.updateCanvasEdgeInteractionState = updateCanvasEdgeInteractionState;
window.refreshCanvasEdgeInteractionState = refreshCanvasEdgeInteractionState;
window.clearCanvasEdgeInteractionState = clearCanvasEdgeInteractionState;
