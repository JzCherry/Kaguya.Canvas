// === 连线渲染逻辑 ===
function getPortCoords(nodeId, type) {
    const node = state.nodes.find(n => n.id === nodeId);
    if (!node) return {x: 0, y: 0};
    const bounds = getNodeBounds(nodeId);
    const xCoord = type === 'input' ? bounds.x - 7 : bounds.x + bounds.w + 7;
    const yCoord = bounds.y + (bounds.h / 2); 
    return {x: xCoord, y: yCoord};
}

const _edgeNodeSizeCache = new Map();

function invalidateEdgePortSizeCache(nodeId) {
    if (!nodeId) return;
    _edgeNodeSizeCache.delete(nodeId);
}

function clearEdgePortSizeCache() {
    _edgeNodeSizeCache.clear();
}

function getPortCoordsFromNode(node, type) {
    if (!node) return { x: 0, y: 0 };
    const mode = state?.interaction?.mode;
    const vp = window.viewport;
    const isInteractiveMove = mode === 'dragging_node'
        || mode === 'panning'
        || mode === 'pinching'
        || !!(vp && (vp.classList.contains('is-zooming') || vp.classList.contains('is-panning')));
    let w = Number(node.width);
    let h = Number(node.height);

    if (isInteractiveMove) {
        const cached = _edgeNodeSizeCache.get(node.id);
        if (cached) {
            w = cached.w;
            h = cached.h;
        } else {
            w = w || 200;
            h = h || 150;
        }
    } else {
        const el = document.getElementById(node.id);
        if (el && el.offsetHeight > 0) {
            h = el.offsetHeight;
            w = el.offsetWidth || w;
        }
        w = w || 200;
        h = h || 150;
        _edgeNodeSizeCache.set(node.id, { w, h });
    }
    const xCoord = type === 'input' ? node.x - 7 : node.x + w + 7;
    const yCoord = node.y + (h / 2);
    return { x: xCoord, y: yCoord };
}

const EDGE_RENDER_BUFFER = 900;

function drawBezier(x1, y1, x2, y2, port1 = 'output', port2 = 'input', sourceNode = null, targetNode = null, channelOffset = 0) {
    if (typeof getBezierWorldSegments === 'function') {
        const segments = getBezierWorldSegments({ x: x1, y: y1 }, { x: x2, y: y2 }, port1, port2, sourceNode, targetNode, channelOffset);
        if (segments && segments.length > 0) {
            let d = `M ${segments[0].p0.x} ${segments[0].p0.y}`;
            for (let i = 0; i < segments.length; i++) {
                const seg = segments[i];
                if (seg.type === 'line') {
                    d += ` L ${seg.p1.x} ${seg.p1.y}`;
                } else {
                    d += ` C ${seg.p1.x} ${seg.p1.y}, ${seg.p2.x} ${seg.p2.y}, ${seg.p3.x} ${seg.p3.y}`;
                }
            }
            return d;
        }
    }

    const offset = Math.max(Math.abs(x2 - x1) / 2, 50);
    const dir1 = port1 === 'input' ? -1 : 1; 
    const dir2 = port2 === 'input' ? -1 : 1;
    return `M ${x1} ${y1} C ${x1 + offset * dir1} ${y1}, ${x2 + offset * dir2} ${y2}, ${x2} ${y2}`;
}

function drawCircuitSvgPath(x1, y1, x2, y2, port1 = 'output', port2 = 'input', channelOffset = 0, stubOffset = 0) {
    const start = { x: x1, y: y1 };
    const end = { x: x2, y: y2 };
    const points = typeof getCircuitPathWorldPoints === 'function' 
        ? getCircuitPathWorldPoints(start, end, port1, port2, channelOffset, stubOffset)
        : [start, { x: (x1 + x2) / 2, y: y1 }, { x: (x1 + x2) / 2, y: y2 }, end];

    if (points.length < 2) return `M ${x1} ${y1} L ${x2} ${y2}`;

    let pathD = `M ${points[0].x} ${points[0].y}`;
    const radius = 10;

    for (let i = 0; i < points.length - 1; i++) {
        const pCurrent = points[i];
        const pNext = points[i + 1];
        const pAfter = points[i + 2];

        if (pAfter) {
            // 给拐角加上 Q 贝塞尔圆角
            const dx1 = pNext.x - pCurrent.x;
            const dy1 = pNext.y - pCurrent.y;
            const len1 = Math.hypot(dx1, dy1);

            const dx2 = pAfter.x - pNext.x;
            const dy2 = pAfter.y - pNext.y;
            const len2 = Math.hypot(dx2, dy2);

            const r = Math.min(radius, len1 / 2, len2 / 2);
            if (r > 1) {
                const cornerStartX = pNext.x - (dx1 / len1) * r;
                const cornerStartY = pNext.y - (dy1 / len1) * r;
                const cornerEndX = pNext.x + (dx2 / len2) * r;
                const cornerEndY = pNext.y + (dy2 / len2) * r;

                pathD += ` L ${cornerStartX} ${cornerStartY} Q ${pNext.x} ${pNext.y} ${cornerEndX} ${cornerEndY}`;
            } else {
                pathD += ` L ${pNext.x} ${pNext.y}`;
            }
        } else {
            pathD += ` L ${pNext.x} ${pNext.y}`;
        }
    }
    return pathD;
}

function drawEdgePath(x1, y1, x2, y2, port1 = 'output', port2 = 'input', channelOffset = 0, stubOffset = 0, sourceNode = null, targetNode = null) {
    if (window.appSettings && window.appSettings.connectionStyle === 'circuit') {
        return drawCircuitSvgPath(x1, y1, x2, y2, port1, port2, channelOffset, stubOffset);
    }
    return drawBezier(x1, y1, x2, y2, port1, port2, sourceNode, targetNode, channelOffset);
}

function shouldRenderEdgeInViewport(start, end, rect) {
    if (!rect) return true;
    const minX = Math.min(start.x, end.x);
    const maxX = Math.max(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const maxY = Math.max(start.y, end.y);
    return !(
        minX > rect.right + EDGE_RENDER_BUFFER ||
        maxX < rect.left - EDGE_RENDER_BUFFER ||
        minY > rect.bottom + EDGE_RENDER_BUFFER ||
        maxY < rect.top - EDGE_RENDER_BUFFER
    );
}

// 边渲染节流：拖拽/resize 期间使用 RAF 合并
let _edgesRAF = null;
let _edgesPendingTempEnd = undefined;
const _edgeNodesByIdMap = new Map();

function renderEdges(tempEdgeEnd = null) {
    if (!tempEdgeEnd) {
        _edgesPendingTempEnd = undefined;
    }
    _edgeNodesByIdMap.clear();
    const nodes = state.nodes;
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node) _edgeNodesByIdMap.set(node.id, node);
    }
    const nodesById = _edgeNodesByIdMap;
    const viewportRect = typeof getNodeRenderWorldRect === 'function' ? getNodeRenderWorldRect() : null;

    if (typeof renderCanvasEdges === 'function' && renderCanvasEdges({
        nodesById,
        viewportRect,
        tempEdgeEnd,
        getPortCoordsFromNode,
        shouldRenderEdgeInViewport
    })) {
        return;
    }

    const layer = window.edgesLayer || document.getElementById('edges-layer');
    if (!layer) return;

    let svgContent = '';
    state.edges.forEach((edge, idx) => {
        const sPort = edge.sourcePort || 'output'; 
        const tPort = edge.targetPort || 'input';
        const sourceNode = nodesById.get(edge.source);
        const targetNode = nodesById.get(edge.target);
        if (!sourceNode || !targetNode) return;
        const start = getPortCoordsFromNode(sourceNode, sPort); 
        const end = getPortCoordsFromNode(targetNode, tPort);
        if (!shouldRenderEdgeInViewport(start, end, viewportRect)) return;

        const pathD = drawEdgePath(start.x, start.y, end.x, end.y, sPort, tPort, (idx % 5 - 2) * 12, idx % 5, sourceNode, targetNode);
        const safeSource = typeof escapeHtml === 'function' ? escapeHtml(edge.source) : edge.source;
        const safeTarget = typeof escapeHtml === 'function' ? escapeHtml(edge.target) : edge.target;
        svgContent += `<g class="edge-group" data-source="${safeSource}" data-target="${safeTarget}"><path class="edge-visual" d="${pathD}" fill="none" stroke="var(--edge-color, #94a3b8)" stroke-width="2" /><path class="edge-hitbox" d="${pathD}" fill="none" stroke="transparent" stroke-width="15" /></g>`;
    });
    if (state.interaction.mode === 'drawing_edge' && tempEdgeEnd) {
        const sourceId = state.interaction.tempEdgeStartId; 
        const sourcePort = state.interaction.tempEdgeStartPort || 'output';
        
        const isBatch = !!(state.keys.shift && state.selectedNodes && state.selectedNodes.has(sourceId));
        const sourceIds = isBatch ? Array.from(state.selectedNodes) : [sourceId];
        
        sourceIds.forEach(sid => {
            const sourceNode = nodesById.get(sid);
            if (sourceNode) {
                const start = getPortCoordsFromNode(sourceNode, sourcePort);
                const guessTargetPort = sourcePort === 'input' ? 'output' : 'input';
                const pathD = drawEdgePath(start.x, start.y, tempEdgeEnd.x, tempEdgeEnd.y, sourcePort, guessTargetPort, 0, 0, sourceNode, null);
                svgContent += `<path d="${pathD}" fill="none" stroke="var(--edge-temp, #3b82f6)" stroke-width="2" stroke-dasharray="5,5" />`;
            }
        });
    }
    layer.innerHTML = svgContent;
}

function scheduleRenderEdgesThrottled(tempEdgeEnd = null) {
    _edgesPendingTempEnd = tempEdgeEnd;
    if (_edgesRAF) return;
    _edgesRAF = requestAnimationFrame(() => {
        _edgesRAF = null;
        renderEdges(_edgesPendingTempEnd);
        _edgesPendingTempEnd = undefined;
    });
}

function cancelScheduledRenderEdges() {
    if (_edgesRAF) {
        cancelAnimationFrame(_edgesRAF);
        _edgesRAF = null;
    }
    _edgesPendingTempEnd = undefined;
}

window.getPortCoords = getPortCoords;
window.getPortCoordsFromNode = getPortCoordsFromNode;
window.invalidateEdgePortSizeCache = invalidateEdgePortSizeCache;
window.clearEdgePortSizeCache = clearEdgePortSizeCache;
window.drawBezier = drawBezier;
window.drawEdgePath = drawEdgePath;
window.renderEdges = renderEdges;
window.scheduleRenderEdgesThrottled = scheduleRenderEdgesThrottled;
window.cancelScheduledRenderEdges = cancelScheduledRenderEdges;
