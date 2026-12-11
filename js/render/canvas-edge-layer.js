// === Canvas 连线绘制层 ===
const CANVAS_EDGE_MAX_DPR = 2;
const CANVAS_EDGE_HIT_SEGMENTS = 32;
const CANVAS_EDGE_OVERSCAN = 360;
const CANVAS_EDGE_PAN_PREVIEW_LIMIT = 340;
const CANVAS_EDGE_MAX_PIXELS = 8500000;

let canvasEdgeHitCache = [];
let canvasEdgeHitCacheStale = false;
let canvasEdgeLastRenderView = null;
let canvasEdgeHoveredKey = '';
let canvasEdgePreviewTransform = '';
let canvasEdgeSafePanBounds = {
    minTx: -CANVAS_EDGE_PAN_PREVIEW_LIMIT,
    maxTx: CANVAS_EDGE_PAN_PREVIEW_LIMIT,
    minTy: -CANVAS_EDGE_PAN_PREVIEW_LIMIT,
    maxTy: CANVAS_EDGE_PAN_PREVIEW_LIMIT
};

function getCanvasEdgeLayer() {
    return window.edgesLayer || document.getElementById('edges-layer');
}

function isCanvasEdgeLayer(layer = getCanvasEdgeLayer()) {
    return !!layer && layer.tagName && layer.tagName.toLowerCase() === 'canvas';
}

function getCanvasEdgeKey(edge) {
    if (!edge) return '';
    return [
        edge.source || '',
        edge.target || '',
        edge.sourcePort || 'output',
        edge.targetPort || 'input'
    ].join('::');
}

function isSameCanvasEdge(a, b) {
    return getCanvasEdgeKey(a) === getCanvasEdgeKey(b);
}

function setCanvasEdgeHover(edge) {
    const nextKey = getCanvasEdgeKey(edge);
    if (canvasEdgeHoveredKey === nextKey) return false;
    canvasEdgeHoveredKey = nextKey;
    return true;
}

function getCanvasEdgeCurrentView() {
    return {
        panX: Number(state.panX) || 0,
        panY: Number(state.panY) || 0,
        zoom: Math.max(Number(state.zoom) || 1, 0.0001)
    };
}

function clearCanvasEdgePreviewTransform() {
    const canvas = getCanvasEdgeLayer();
    if (!isCanvasEdgeLayer(canvas)) return;
    if (canvasEdgePreviewTransform !== '') {
        canvas.style.transform = '';
        canvasEdgePreviewTransform = '';
    }
    if (canvas.style.transformOrigin !== '0px 0px') canvas.style.transformOrigin = '0 0';
}

function applyCanvasEdgePreviewTransform() {
    const canvas = getCanvasEdgeLayer();
    if (!isCanvasEdgeLayer(canvas) || !canvasEdgeLastRenderView) return false;

    const current = getCanvasEdgeCurrentView();
    const ratio = current.zoom / Math.max(canvasEdgeLastRenderView.zoom || 1, 0.0001);
    const tx = current.panX - ratio * canvasEdgeLastRenderView.panX;
    const ty = current.panY - ratio * canvasEdgeLastRenderView.panY;

    const nextTransform = `translate(${tx}px, ${ty}px) scale(${ratio})`;
    if (canvas.style.transformOrigin !== '0px 0px') canvas.style.transformOrigin = '0 0';
    if (canvasEdgePreviewTransform !== nextTransform) {
        canvas.style.transform = nextTransform;
        canvasEdgePreviewTransform = nextTransform;
    }
    return true;
}

function applyCanvasEdgePanPreviewTransform() {
    const canvas = getCanvasEdgeLayer();
    if (!isCanvasEdgeLayer(canvas) || !canvasEdgeLastRenderView) return false;

    const current = getCanvasEdgeCurrentView();
    if (Math.abs(current.zoom - (canvasEdgeLastRenderView.zoom || 1)) >= 0.0001) return false;

    const tx = current.panX - canvasEdgeLastRenderView.panX;
    const ty = current.panY - canvasEdgeLastRenderView.panY;
    if (!(tx > canvasEdgeSafePanBounds.minTx && tx < canvasEdgeSafePanBounds.maxTx &&
        ty > canvasEdgeSafePanBounds.minTy && ty < canvasEdgeSafePanBounds.maxTy)) {
        return false;
    }

    const nextTransform = `translate3d(${tx}px, ${ty}px, 0px)`;
    if (canvasEdgePreviewTransform !== nextTransform) {
        canvas.style.transform = nextTransform;
        canvasEdgePreviewTransform = nextTransform;
    }
    canvasEdgeHitCacheStale = true;
    return true;
}

function resizeEdgeCanvas(canvas) {
    const viewportW = Math.max(1, window.innerWidth || 1);
    const viewportH = Math.max(1, window.innerHeight || 1);
    const cssW = viewportW + CANVAS_EDGE_OVERSCAN * 2;
    const cssH = viewportH + CANVAS_EDGE_OVERSCAN * 2;
    const rawDpr = Math.max(1, Math.min(window.devicePixelRatio || 1, CANVAS_EDGE_MAX_DPR));
    const maxSafeDpr = Math.sqrt(CANVAS_EDGE_MAX_PIXELS / Math.max(1, cssW * cssH));
    const dpr = Math.max(1, Math.min(rawDpr, maxSafeDpr));
    const nextW = Math.round(cssW * dpr);
    const nextH = Math.round(cssH * dpr);

    if (canvas.width !== nextW) canvas.width = nextW;
    if (canvas.height !== nextH) canvas.height = nextH;
    const cssWStr = `${cssW}px`;
    const cssHStr = `${cssH}px`;
    if (canvas.style.width !== cssWStr) canvas.style.width = cssWStr;
    if (canvas.style.height !== cssHStr) canvas.style.height = cssHStr;

    return { cssW, cssH, viewportW, viewportH, dpr, overscan: CANVAS_EDGE_OVERSCAN };
}

function edgeWorldToScreen(point) {
    const zoom = Math.max(Number(state.zoom) || 1, 0.0001);
    return {
        x: point.x * zoom + state.panX,
        y: point.y * zoom + state.panY
    };
}

// ================= 贝塞尔曲线算法与智能避让绕行系统 =================

/**
 * 计算贝塞尔连线段（世界坐标 World Space）
 * 1. 标准前向流动：优雅流畅的单段三次贝塞尔 (Standard Cubic Bezier)
 * 2. 上下错位/反向回环：智能避让绕行复合平滑贝塞尔 (Smart Detour Dual-U Bezier，杜绝斜切穿透节点)
 * 3. 同侧连接：饱满大 C 弧形贝塞尔 (Large C Bezier)
 */
function getBezierWorldSegments(start, end, sourcePort = 'output', targetPort = 'input', sourceNode = null, targetNode = null, channelOffset = 0) {
    const sDir = sourcePort === 'input' ? -1 : 1; // 1: 节点右侧向外 (+X), -1: 节点左侧向外 (-X)
    const tDir = targetPort === 'input' ? -1 : 1; // -1: 汇入节点左侧 (朝+X插进), 1: 汇入节点右侧 (朝-X插进)
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    // 1. 同侧端口处理：右出连右进 (output -> output)
    if (sDir === 1 && tDir === 1) {
        const maxX = Math.max(start.x, end.x);
        const arc = Math.max(45, Math.min(100, absDy * 0.35));
        return [{
            type: 'bezier',
            p0: { x: start.x, y: start.y },
            p1: { x: maxX + arc * 1.33, y: start.y },
            p2: { x: maxX + arc * 1.33, y: end.y },
            p3: { x: end.x, y: end.y }
        }];
    }
    // 同侧端口处理：左出连左进 (input -> input)
    if (sDir === -1 && tDir === -1) {
        const minX = Math.min(start.x, end.x);
        const arc = Math.max(45, Math.min(100, absDy * 0.35));
        return [{
            type: 'bezier',
            p0: { x: start.x, y: start.y },
            p1: { x: minX - arc * 1.33, y: start.y },
            p2: { x: minX - arc * 1.33, y: end.y },
            p3: { x: end.x, y: end.y }
        }];
    }

    // 2. 判定两节点在垂直方向上是否真正具有足够通行的安全间隙通道 (至少 14px 缝隙)
    let hasVerticalGap = false;
    let gapMidY = (start.y + end.y) / 2;
    if (sourceNode && targetNode) {
        const sTop = Number(sourceNode.y);
        const sBottom = sTop + (Number(sourceNode.height) || 150);
        const tTop = Number(targetNode.y);
        const tBottom = tTop + (Number(targetNode.height) || 150);

        if (end.y >= start.y) {
            // 源在上方，目标在下方
            if (tTop - sBottom >= 14) {
                hasVerticalGap = true;
                gapMidY = (sBottom + tTop) / 2;
            }
        } else {
            // 源在下方，目标在上方
            if (sTop - tBottom >= 14) {
                hasVerticalGap = true;
                gapMidY = (tBottom + sTop) / 2;
            }
        }
    }

    // 3. 【核心分支 A】：右出 -> 左进 (sDir === 1 && tDir === -1)
    if (sDir === 1 && tDir === -1) {
        // 仅当目标端口严重逆流位于起点左后方 (dx < -30) 且垂直方向明确有安全通行空隙时，才启用层间 U 弯避让穿梭
        const shouldDetour = (dx < -30 && hasVerticalGap);

        if (!shouldDetour) {
            // 采用顺向流自适应阻尼三次贝塞尔 (Adaptive Monotonic S-Curve)
            // 彻底根绝在小空间、错位或重叠情况下的反向向左折返与麻花扭曲
            let tension;
            if (dx >= 40) {
                tension = Math.max(dx * 0.5, 45);
            } else {
                const verticalDamping = Math.min(Math.max(absDy * 0.16, 0), 38);
                const forwardDamping = dx > 0 ? dx * 0.35 : 0;
                tension = Math.max(16, Math.min(48, forwardDamping + verticalDamping));
            }
            return [{
                type: 'bezier',
                p0: { x: start.x, y: start.y },
                p1: { x: start.x + tension, y: start.y },
                p2: { x: end.x - tension, y: end.y },
                p3: { x: end.x, y: end.y }
            }];
        }

        // 大跨度逆流且有安全缝隙：走精致 U 弯避让
        const midY = gapMidY + channelOffset;
        const h1 = Math.abs(midY - start.y);
        const h2 = Math.abs(end.y - midY);
        const arc1 = Math.max(16, Math.min(36, h1 * 0.36));
        const arc2 = Math.max(16, Math.min(36, h2 * 0.36));
        const m1X = start.x;
        const m2X = end.x;

        const segments = [];
        segments.push({
            type: 'bezier',
            p0: { x: start.x, y: start.y },
            p1: { x: start.x + arc1 * 1.15, y: start.y },
            p2: { x: start.x + arc1 * 1.15, y: midY },
            p3: { x: m1X, y: midY }
        });

        if (m1X > m2X) {
            segments.push({
                type: 'line',
                p0: { x: m1X, y: midY },
                p1: { x: m2X, y: midY }
            });
        }

        segments.push({
            type: 'bezier',
            p0: { x: m2X, y: midY },
            p1: { x: end.x - arc2 * 1.15, y: midY },
            p2: { x: end.x - arc2 * 1.15, y: end.y },
            p3: { x: end.x, y: end.y }
        });
        return segments;
    }

    // 4. 【核心分支 B】：左出 -> 右进 (sDir === -1 && tDir === 1，镜像对称)
    if (sDir === -1 && tDir === 1) {
        const shouldDetour = (dx > 30 && hasVerticalGap);

        if (!shouldDetour) {
            let tension;
            if (dx <= -40) {
                tension = Math.max(-dx * 0.5, 45);
            } else {
                const verticalDamping = Math.min(Math.max(absDy * 0.16, 0), 38);
                const forwardDamping = dx < 0 ? (-dx) * 0.35 : 0;
                tension = Math.max(16, Math.min(48, forwardDamping + verticalDamping));
            }
            return [{
                type: 'bezier',
                p0: { x: start.x, y: start.y },
                p1: { x: start.x - tension, y: start.y },
                p2: { x: end.x + tension, y: end.y },
                p3: { x: end.x, y: end.y }
            }];
        }

        const midY = gapMidY + channelOffset;
        const h1 = Math.abs(midY - start.y);
        const h2 = Math.abs(end.y - midY);
        const arc1 = Math.max(16, Math.min(36, h1 * 0.36));
        const arc2 = Math.max(16, Math.min(36, h2 * 0.36));
        const m1X = start.x;
        const m2X = end.x;

        const segments = [];
        segments.push({
            type: 'bezier',
            p0: { x: start.x, y: start.y },
            p1: { x: start.x - arc1 * 1.15, y: start.y },
            p2: { x: start.x - arc1 * 1.15, y: midY },
            p3: { x: m1X, y: midY }
        });

        if (m1X < m2X) {
            segments.push({
                type: 'line',
                p0: { x: m1X, y: midY },
                p1: { x: m2X, y: midY }
            });
        }

        segments.push({
            type: 'bezier',
            p0: { x: m2X, y: midY },
            p1: { x: end.x + arc2 * 1.15, y: midY },
            p2: { x: end.x + arc2 * 1.15, y: end.y },
            p3: { x: end.x, y: end.y }
        });
        return segments;
    }

    // 5. 兜底
    const offset = Math.max(absDx * 0.5, 45);
    return [{
        type: 'bezier',
        p0: { x: start.x, y: start.y },
        p1: { x: start.x + offset * sDir, y: start.y },
        p2: { x: end.x + offset * tDir, y: end.y },
        p3: { x: end.x, y: end.y }
    }];
}

function getCanvasEdgeCurve(start, end, sourcePort = 'output', targetPort = 'input', sourceNode = null, targetNode = null, channelOffset = 0) {
    const worldSegments = getBezierWorldSegments(start, end, sourcePort, targetPort, sourceNode, targetNode, channelOffset);
    const screenSegments = worldSegments.map(seg => {
        if (seg.type === 'line') {
            return {
                type: 'line',
                p0: edgeWorldToScreen(seg.p0),
                p1: edgeWorldToScreen(seg.p1)
            };
        }
        return {
            type: 'bezier',
            p0: edgeWorldToScreen(seg.p0),
            p1: edgeWorldToScreen(seg.p1),
            p2: edgeWorldToScreen(seg.p2),
            p3: edgeWorldToScreen(seg.p3)
        };
    });

    const firstSeg = screenSegments[0];
    const lastSeg = screenSegments[screenSegments.length - 1];

    return {
        p0: firstSeg.p0,
        p1: firstSeg.type === 'bezier' ? firstSeg.p1 : firstSeg.p0,
        p2: lastSeg.type === 'bezier' ? lastSeg.p2 : lastSeg.p1,
        p3: lastSeg.type === 'bezier' ? lastSeg.p3 : lastSeg.p1,
        segments: screenSegments
    };
}

function appendCanvasEdgeCurveToPath(ctx, curve) {
    if (!curve) return;
    if (curve.segments && curve.segments.length > 0) {
        ctx.moveTo(curve.segments[0].p0.x, curve.segments[0].p0.y);
        for (let i = 0; i < curve.segments.length; i++) {
            const seg = curve.segments[i];
            if (seg.type === 'line') {
                ctx.lineTo(seg.p1.x, seg.p1.y);
            } else {
                ctx.bezierCurveTo(seg.p1.x, seg.p1.y, seg.p2.x, seg.p2.y, seg.p3.x, seg.p3.y);
            }
        }
    } else if (curve.p0 && curve.p1 && curve.p2 && curve.p3) {
        ctx.moveTo(curve.p0.x, curve.p0.y);
        ctx.bezierCurveTo(curve.p1.x, curve.p1.y, curve.p2.x, curve.p2.y, curve.p3.x, curve.p3.y);
    }
}

function strokeCanvasEdge(ctx, curve, options = {}) {
    if (!curve) return;
    ctx.save();
    if (options.alpha !== undefined) ctx.globalAlpha = options.alpha;
    ctx.beginPath();
    appendCanvasEdgeCurveToPath(ctx, curve);
    ctx.strokeStyle = options.stroke || '#94a3b8';
    ctx.lineWidth = options.lineWidth || Math.max(1, 2 * (Number(state.zoom) || 1));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (options.dash) ctx.setLineDash(options.dash);
    ctx.stroke();
    ctx.restore();
}

function sampleCanvasBezier(curve, t) {
    const inv = 1 - t;
    const a = inv * inv * inv;
    const b = 3 * inv * inv * t;
    const c = 3 * inv * t * t;
    const d = t * t * t;
    return {
        x: a * curve.p0.x + b * curve.p1.x + c * curve.p2.x + d * curve.p3.x,
        y: a * curve.p0.y + b * curve.p1.y + c * curve.p2.y + d * curve.p3.y
    };
}

// ================= 电路板模式 (Orthogonal Circuit Router) 算法 =================

/**
 * 计算电路板正交关键节点（World 坐标）
 */
function getCircuitPathWorldPoints(start, end, sourcePort = 'output', targetPort = 'input', channelOffset = 0, stubOffset = 0) {
    const sDir = sourcePort === 'input' ? -1 : 1;
    const tDir = targetPort === 'input' ? -1 : 1;
    
    // 引线长度微调，使相同/相邻端口引线错开
    const stubS = Math.max(18, 24 + stubOffset * 6);
    const stubT = Math.max(18, 24 + stubOffset * 6);

    const p0 = { x: start.x, y: start.y };
    const pStart = { x: start.x + stubS * sDir, y: start.y };
    const pEnd = { x: end.x + stubT * tDir, y: end.y };
    const pN = { x: end.x, y: end.y };

    const points = [p0, pStart];

    // 标准左右走向
    if (sDir === 1 && tDir === -1 && pEnd.x > pStart.x + 8) {
        const midX = (pStart.x + pEnd.x) / 2 + channelOffset;
        const clampedMidX = Math.max(pStart.x + 4, Math.min(pEnd.x - 4, midX));
        points.push({ x: clampedMidX, y: pStart.y });
        points.push({ x: clampedMidX, y: pEnd.y });
    } else if (sDir === -1 && tDir === 1 && pStart.x > pEnd.x + 8) {
        // 反向
        const midX = (pStart.x + pEnd.x) / 2 + channelOffset;
        const clampedMidX = Math.min(pStart.x - 4, Math.max(pEnd.x + 4, midX));
        points.push({ x: clampedMidX, y: pStart.y });
        points.push({ x: clampedMidX, y: pEnd.y });
    } else {
        // 绕行走向 (目标在起点同侧或背侧)
        let midY = (pStart.y + pEnd.y) / 2;
        if (Math.abs(pStart.y - pEnd.y) < 30) {
            midY += (pStart.y <= pEnd.y ? -45 : 45) + channelOffset;
        } else {
            midY += channelOffset;
        }
        points.push({ x: pStart.x, y: midY });
        points.push({ x: pEnd.x, y: midY });
    }

    points.push(pEnd);
    points.push(pN);

    // 过滤连续重复或极近点
    const cleaned = [points[0]];
    for (let i = 1; i < points.length; i++) {
        const prev = cleaned[cleaned.length - 1];
        const curr = points[i];
        if (Math.hypot(curr.x - prev.x, curr.y - prev.y) > 0.5) {
            cleaned.push(curr);
        }
    }
    return cleaned;
}

/**
 * 转换为 Screen 屏幕坐标并简化共线
 */
function getCanvasEdgeCircuitPath(start, end, sourcePort = 'output', targetPort = 'input', channelOffset = 0, stubOffset = 0) {
    const worldPoints = getCircuitPathWorldPoints(start, end, sourcePort, targetPort, channelOffset, stubOffset);
    const screenPoints = worldPoints.map(pt => edgeWorldToScreen(pt));
    
    const simplified = [screenPoints[0]];
    for (let i = 1; i < screenPoints.length - 1; i++) {
        const prev = simplified[simplified.length - 1];
        const curr = screenPoints[i];
        const next = screenPoints[i + 1];

        const isHoriz = Math.abs(prev.y - curr.y) < 0.5 && Math.abs(curr.y - next.y) < 0.5;
        const isVert = Math.abs(prev.x - curr.x) < 0.5 && Math.abs(curr.x - next.x) < 0.5;
        if (!isHoriz && !isVert) {
            simplified.push(curr);
        }
    }
    simplified.push(screenPoints[screenPoints.length - 1]);
    return simplified;
}

/**
 * 全局连线通道分配（计算并行 offset 与出入口 stub offset）
 */
function buildCircuitChannelMaps(activeEdges, nodesById, getPortCoordsFromNodeRef) {
    const channelMap = new Map();
    const sourceGroupMap = new Map();
    const targetGroupMap = new Map();

    activeEdges.forEach((edge, idx) => {
        const key = getCanvasEdgeKey(edge);
        const sKey = `${edge.source}_${edge.sourcePort || 'output'}`;
        const tKey = `${edge.target}_${edge.targetPort || 'input'}`;

        if (!sourceGroupMap.has(sKey)) sourceGroupMap.set(sKey, []);
        sourceGroupMap.get(sKey).push(key);

        if (!targetGroupMap.has(tKey)) targetGroupMap.set(tKey, []);
        targetGroupMap.get(tKey).push(key);
    });

    activeEdges.forEach((edge, idx) => {
        const key = getCanvasEdgeKey(edge);
        const sKey = `${edge.source}_${edge.sourcePort || 'output'}`;
        const tKey = `${edge.target}_${edge.targetPort || 'input'}`;

        const sList = sourceGroupMap.get(sKey) || [];
        const tList = targetGroupMap.get(tKey) || [];

        const sIdx = sList.indexOf(key);
        const tIdx = tList.indexOf(key);
        const stubOffset = Math.max(sIdx, tIdx);

        // 利用全局索引分配中间通道 offset，间距 12px
        const total = activeEdges.length;
        const rawOffset = ((idx % 7) - 3) * 12;

        channelMap.set(key, {
            channelOffset: rawOffset,
            stubOffset: stubOffset
        });
    });

    return channelMap;
}

/**
 * 搜集并计算正交折线段之间的相交点 (Cross Bridge Jumps)
 */
function buildCircuitIntersections(edgePathList) {
    const hSegs = [];
    const vSegs = [];

    edgePathList.forEach(item => {
        const pts = item.screenPoints;
        for (let i = 0; i < pts.length - 1; i++) {
            const p1 = pts[i];
            const p2 = pts[i + 1];
            if (Math.abs(p1.y - p2.y) < 0.5) {
                // 水平段
                const minX = Math.min(p1.x, p2.x);
                const maxX = Math.max(p1.x, p2.x);
                if (maxX - minX > 10) {
                    hSegs.push({ key: item.key, x1: minX, x2: maxX, y: p1.y });
                }
            } else if (Math.abs(p1.x - p2.x) < 0.5) {
                // 垂直段
                const minY = Math.min(p1.y, p2.y);
                const maxY = Math.max(p1.y, p2.y);
                if (maxY - minY > 10) {
                    vSegs.push({ key: item.key, y1: minY, y2: maxY, x: p1.x });
                }
            }
        }
    });

    const jumpsMap = new Map(); // key -> Array of yCross

    vSegs.forEach(v => {
        hSegs.forEach(h => {
            if (v.key === h.key) return; // 同一条线忽略相交
            // 判断是否交叉
            if (v.x > h.x1 + 6 && v.x < h.x2 - 6 && h.y > v.y1 + 6 && h.y < v.y2 - 6) {
                if (!jumpsMap.has(v.key)) jumpsMap.set(v.key, []);
                jumpsMap.get(v.key).push(h.y);
            }
        });
    });

    return jumpsMap;
}

function appendCanvasCircuitEdgeToPath(ctx, screenPoints, jumps, radius, jumpR) {
    if (!screenPoints || screenPoints.length < 2) return;
    ctx.moveTo(screenPoints[0].x, screenPoints[0].y);

    for (let i = 0; i < screenPoints.length - 1; i++) {
        const pCurrent = screenPoints[i];
        const pNext = screenPoints[i + 1];
        const pAfter = screenPoints[i + 2];

        const isVertical = Math.abs(pCurrent.x - pNext.x) < 0.5;

        if (isVertical && jumps && jumps.length > 0) {
            const x = pCurrent.x;
            const yStart = pCurrent.y;
            const yEnd = pNext.y;
            const minY = Math.min(yStart, yEnd);
            const maxY = Math.max(yStart, yEnd);
            const isDown = yEnd > yStart;

            const validJumps = jumps
                .filter(jY => jY > minY + jumpR + 4 && jY < maxY - jumpR - 4)
                .sort((a, b) => isDown ? a - b : b - a);

            if (validJumps.length > 0) {
                for (let j = 0; j < validJumps.length; j++) {
                    const jY = validJumps[j];
                    const bridgeStart = isDown ? jY - jumpR : jY + jumpR;
                    ctx.lineTo(x, bridgeStart);
                    ctx.arc(
                        x,
                        jY,
                        jumpR,
                        isDown ? -Math.PI / 2 : Math.PI / 2,
                        isDown ? Math.PI / 2 : -Math.PI / 2,
                        false
                    );
                }
            }

            if (pAfter) {
                ctx.arcTo(pNext.x, pNext.y, pAfter.x, pAfter.y, radius);
            } else {
                ctx.lineTo(pNext.x, pNext.y);
            }
        } else if (pAfter) {
            ctx.arcTo(pNext.x, pNext.y, pAfter.x, pAfter.y, radius);
        } else {
            ctx.lineTo(pNext.x, pNext.y);
        }
    }
}

/**
 * 在 Context2D 中绘制电路板正交折线（包含圆角与弧形跨线拱）
 */
function strokeCanvasCircuitEdge(ctx, screenPoints, jumps = [], options = {}) {
    if (!screenPoints || screenPoints.length < 2) return;
    const zoom = Math.max(Number(state.zoom) || 1, 0.0001);
    const radius = Math.min(10 * zoom, 12);
    const jumpR = Math.min(6 * zoom, 6);

    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = options.stroke || '#94a3b8';
    ctx.lineWidth = options.lineWidth || Math.max(1, 2 * zoom);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (options.dash) ctx.setLineDash(options.dash);

    appendCanvasCircuitEdgeToPath(ctx, screenPoints, jumps, radius, jumpR);

    ctx.stroke();
    ctx.restore();
}

let _edgeThemeColorCacheKey = '';
let _edgeThemeColorCache = null;

function getCanvasThemeColor(token, fallback) {
    const root = document.documentElement;
    const themeKey = `${root.getAttribute('data-canvas-theme') || ''}|${root.getAttribute('data-coldgrid-mode') || ''}`;
    if (_edgeThemeColorCacheKey !== themeKey || !_edgeThemeColorCache) {
        const computed = getComputedStyle(root);
        _edgeThemeColorCache = {
            '--edge-color': computed.getPropertyValue('--edge-color').trim(),
            '--edge-hover': computed.getPropertyValue('--edge-hover').trim(),
            '--edge-temp': computed.getPropertyValue('--edge-temp').trim()
        };
        _edgeThemeColorCacheKey = themeKey;
    }
    const value = _edgeThemeColorCache[token] !== undefined
        ? _edgeThemeColorCache[token]
        : getComputedStyle(root).getPropertyValue(token).trim();
    return value || fallback;
}

function distanceToSegmentSq(point, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 0.0001) {
        const px = point.x - a.x;
        const py = point.y - a.y;
        return px * px + py * py;
    }
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lenSq));
    const x = a.x + dx * t;
    const y = a.y + dy * t;
    const px = point.x - x;
    const py = point.y - y;
    return px * px + py * py;
}

function isPointNearCanvasCurve(point, curve, hitWidth) {
    if (!curve) return false;
    const hitSq = hitWidth * hitWidth;

    if (curve.segments && curve.segments.length > 0) {
        for (let s = 0; s < curve.segments.length; s++) {
            const seg = curve.segments[s];
            if (seg.type === 'line') {
                if (distanceToSegmentSq(point, seg.p0, seg.p1) <= hitSq) return true;
            } else {
                let prev = seg.p0;
                const segSteps = Math.max(8, Math.floor(CANVAS_EDGE_HIT_SEGMENTS / curve.segments.length));
                for (let i = 1; i <= segSteps; i++) {
                    const curr = sampleCanvasBezier(seg, i / segSteps);
                    if (distanceToSegmentSq(point, prev, curr) <= hitSq) return true;
                    prev = curr;
                }
            }
        }
        return false;
    }

    let prev = curve.p0;
    for (let i = 1; i <= CANVAS_EDGE_HIT_SEGMENTS; i++) {
        const curr = sampleCanvasBezier(curve, i / CANVAS_EDGE_HIT_SEGMENTS);
        if (distanceToSegmentSq(point, prev, curr) <= hitSq) return true;
        prev = curr;
    }
    return false;
}

function isPointNearCanvasCircuitPath(point, screenPoints, hitWidth) {
    if (!screenPoints || screenPoints.length < 2) return false;
    const hitSq = hitWidth * hitWidth;
    for (let i = 0; i < screenPoints.length - 1; i++) {
        if (distanceToSegmentSq(point, screenPoints[i], screenPoints[i + 1]) <= hitSq) {
            return true;
        }
    }
    return false;
}

function isPointNearCanvasEdgeItem(point, hitItem, hitWidth) {
    if (!hitItem) return false;
    if (hitItem.type === 'circuit') {
        return isPointNearCanvasCircuitPath(point, hitItem.screenPoints, hitWidth);
    }
    return isPointNearCanvasCurve(point, hitItem.curve, hitWidth);
}

// ================= 主连线渲染函数 =================

function isCanvasEdgeInteractiveFrame() {
    const mode = state?.interaction?.mode;
    if (mode === 'panning' || mode === 'dragging_node' || mode === 'resizing' || mode === 'pinching') {
        return true;
    }
    const vp = window.viewport;
    return !!(vp && (vp.classList.contains('is-zooming') || vp.classList.contains('is-panning')));
}

function renderCanvasEdges(options = {}) {
    if (window.elLightbox && window.elLightbox.classList.contains('show')) {
        return true;
    }
    const canvas = getCanvasEdgeLayer();
    if (!isCanvasEdgeLayer(canvas)) return false;

    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    clearCanvasEdgePreviewTransform();
    const { cssW, cssH, viewportW, viewportH, dpr, overscan } = resizeEdgeCanvas(canvas);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.setTransform(dpr, 0, 0, dpr, overscan * dpr, overscan * dpr);

    const isInteractiveFrame = isCanvasEdgeInteractiveFrame();
    if (isInteractiveFrame) {
        canvasEdgeHitCacheStale = true;
    } else {
        canvasEdgeHitCache = [];
        canvasEdgeHitCacheStale = false;
    }

    const nodesById = options.nodesById || new Map();
    const viewportRect = options.viewportRect || null;
    const getPortCoordsFromNodeRef = options.getPortCoordsFromNode;
    const shouldRenderEdgeRef = options.shouldRenderEdgeInViewport;
    if (typeof getPortCoordsFromNodeRef !== 'function') return true;

    const zoom = Math.max(Number(state.zoom) || 1, 0.0001);
    const panX = Number(state.panX) || 0;
    const panY = Number(state.panY) || 0;
    const safeMinX = -overscan;
    const safeMaxX = viewportW + overscan;
    const safeMinY = -overscan;
    const safeMaxY = viewportH + overscan;
    let hasLeftOverflow = false;
    let hasRightOverflow = false;
    let hasTopOverflow = false;
    let hasBottomOverflow = false;

    const normalWidth = Math.max(1.5, 2.2 * zoom);
    const tempWidth = Math.max(1.5, 2.2 * zoom);
    const dashSize = Math.max(4, 5 * zoom);
    const edgeColor = getCanvasThemeColor('--edge-color', '#94a3b8');
    const edgeHoverColor = getCanvasThemeColor('--edge-hover', '#2563eb');
    const edgeTempColor = getCanvasThemeColor('--edge-temp', '#3b82f6');

    const isCircuitMode = !!(window.appSettings && window.appSettings.connectionStyle === 'circuit');

    // 1. 过滤在视口内的 active edges，同时探测过扫区外是否还有未绘制的外部连线
    const activeEdges = [];
    const edges = state.edges;
    for (let i = 0; i < edges.length; i++) {
        const edge = edges[i];
        const sourceNode = nodesById.get(edge.source);
        const targetNode = nodesById.get(edge.target);
        if (!sourceNode || !targetNode) continue;

        const sourcePort = edge.sourcePort || 'output';
        const targetPort = edge.targetPort || 'input';
        const start = getPortCoordsFromNodeRef(sourceNode, sourcePort);
        const end = getPortCoordsFromNodeRef(targetNode, targetPort);

        const sx = start.x * zoom + panX;
        const sy = start.y * zoom + panY;
        const ex = end.x * zoom + panX;
        const ey = end.y * zoom + panY;
        if (Math.min(sx, ex) < safeMinX) hasLeftOverflow = true;
        if (Math.max(sx, ex) > safeMaxX) hasRightOverflow = true;
        if (Math.min(sy, ey) < safeMinY) hasTopOverflow = true;
        if (Math.max(sy, ey) > safeMaxY) hasBottomOverflow = true;

        if (typeof shouldRenderEdgeRef === 'function' && !shouldRenderEdgeRef(start, end, viewportRect)) continue;

        activeEdges.push({
            edge,
            sourceNode,
            targetNode,
            sourcePort,
            targetPort,
            start,
            end,
            key: getCanvasEdgeKey(edge)
        });
    }

    canvasEdgeSafePanBounds = {
        minTx: hasRightOverflow ? -CANVAS_EDGE_PAN_PREVIEW_LIMIT : -Infinity,
        maxTx: hasLeftOverflow ? CANVAS_EDGE_PAN_PREVIEW_LIMIT : Infinity,
        minTy: hasBottomOverflow ? -CANVAS_EDGE_PAN_PREVIEW_LIMIT : -Infinity,
        maxTy: hasTopOverflow ? CANVAS_EDGE_PAN_PREVIEW_LIMIT : Infinity
    };

    if (isCircuitMode) {
        // ===== 电路板模式渲染逻辑（普通边单次合批描边） =====
        const channelMaps = buildCircuitChannelMaps(activeEdges, nodesById, getPortCoordsFromNodeRef);

        const edgePathList = activeEdges.map(item => {
            const offsets = channelMaps.get(item.key) || { channelOffset: 0, stubOffset: 0 };
            const screenPoints = getCanvasEdgeCircuitPath(
                item.start,
                item.end,
                item.sourcePort,
                item.targetPort,
                offsets.channelOffset,
                offsets.stubOffset
            );
            return { ...item, screenPoints };
        });

        const jumpsMap = buildCircuitIntersections(edgePathList);
        const radius = Math.min(10 * zoom, 12);
        const jumpR = Math.min(6 * zoom, 6);
        let hoveredCircuitItem = null;
        let hasNormalCircuit = false;

        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < edgePathList.length; i++) {
            const item = edgePathList[i];
            const jumps = jumpsMap.get(item.key) || [];
            if (!isInteractiveFrame && canvasEdgeHoveredKey && item.key === canvasEdgeHoveredKey) {
                hoveredCircuitItem = { item, jumps };
            } else {
                appendCanvasCircuitEdgeToPath(ctx, item.screenPoints, jumps, radius, jumpR);
                hasNormalCircuit = true;
            }
            if (!isInteractiveFrame) {
                canvasEdgeHitCache.push({
                    edge: item.edge,
                    screenPoints: item.screenPoints,
                    key: item.key,
                    type: 'circuit'
                });
            }
        }
        if (hasNormalCircuit) {
            ctx.strokeStyle = edgeColor;
            ctx.lineWidth = normalWidth;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.stroke();
        }
        ctx.restore();

        if (hoveredCircuitItem) {
            strokeCanvasCircuitEdge(ctx, hoveredCircuitItem.item.screenPoints, hoveredCircuitItem.jumps, {
                stroke: edgeHoverColor,
                lineWidth: Math.max(normalWidth, 3 * zoom)
            });
        }

        // 拖拽连线（预览虚线）
        if (state.interaction.mode === 'drawing_edge' && options.tempEdgeEnd) {
            const sourceId = state.interaction.tempEdgeStartId;
            const sourcePort = state.interaction.tempEdgeStartPort || 'output';
            const isBatch = !!(state.keys.shift && state.selectedNodes && state.selectedNodes.has(sourceId));
            const sourceIds = isBatch ? Array.from(state.selectedNodes) : [sourceId];

            sourceIds.forEach(sid => {
                const sourceNode = nodesById.get(sid);
                if (sourceNode) {
                    const start = getPortCoordsFromNodeRef(sourceNode, sourcePort);
                    const guessTargetPort = sourcePort === 'input' ? 'output' : 'input';
                    const screenPoints = getCanvasEdgeCircuitPath(start, options.tempEdgeEnd, sourcePort, guessTargetPort, 0, 0);
                    strokeCanvasCircuitEdge(ctx, screenPoints, [], {
                        stroke: edgeTempColor,
                        lineWidth: tempWidth,
                        dash: [dashSize, dashSize]
                    });
                }
            });
        }
    } else {
        // ===== 经典与智能避让贝塞尔曲线渲染逻辑（普通边单次合批描边） =====
        const bezierWidth = Math.max(1, 1.8 * zoom);

        let bezierChannelMap = null;
        let detourGroups = null;
        for (let i = 0; i < activeEdges.length; i++) {
            const item = activeEdges[i];
            const sDir = item.sourcePort === 'input' ? -1 : 1;
            const tDir = item.targetPort === 'input' ? -1 : 1;
            const dx = item.end.x - item.start.x;
            const isForwardLR = (sDir === 1 && tDir === -1 && dx >= 30);
            const isForwardRL = (sDir === -1 && tDir === 1 && dx <= -30);
            if (!isForwardLR && !isForwardRL) {
                if (!detourGroups) detourGroups = new Map();
                const rawMidY = (item.start.y + item.end.y) / 2;
                const bucket = Math.round(rawMidY / 24) * 24;
                let list = detourGroups.get(bucket);
                if (!list) {
                    list = [];
                    detourGroups.set(bucket, list);
                }
                list.push(item.key);
            }
        }

        if (detourGroups) {
            bezierChannelMap = new Map();
            detourGroups.forEach(keys => {
                if (keys.length <= 1) {
                    for (let k = 0; k < keys.length; k++) bezierChannelMap.set(keys[k], 0);
                    return;
                }
                const step = 8;
                const n = keys.length;
                for (let idx = 0; idx < n; idx++) {
                    bezierChannelMap.set(keys[idx], (idx - (n - 1) / 2) * step);
                }
            });
        }

        let hoveredCurve = null;
        let hasNormalBezier = false;

        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < activeEdges.length; i++) {
            const item = activeEdges[i];
            const chOffset = bezierChannelMap ? (bezierChannelMap.get(item.key) || 0) : 0;
            const curve = getCanvasEdgeCurve(item.start, item.end, item.sourcePort, item.targetPort, item.sourceNode, item.targetNode, chOffset);
            if (!isInteractiveFrame && canvasEdgeHoveredKey && item.key === canvasEdgeHoveredKey) {
                hoveredCurve = curve;
            } else {
                appendCanvasEdgeCurveToPath(ctx, curve);
                hasNormalBezier = true;
            }
            if (!isInteractiveFrame) {
                canvasEdgeHitCache.push({
                    edge: item.edge,
                    curve,
                    key: item.key,
                    type: 'bezier'
                });
            }
        }
        if (hasNormalBezier) {
            ctx.globalAlpha = 0.8;
            ctx.strokeStyle = edgeColor;
            ctx.lineWidth = bezierWidth;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.stroke();
        }
        ctx.restore();

        if (hoveredCurve) {
            strokeCanvasEdge(ctx, hoveredCurve, {
                stroke: edgeHoverColor,
                lineWidth: Math.max(2, 2.8 * zoom),
                alpha: 1.0
            });
        }

        if (state.interaction.mode === 'drawing_edge' && options.tempEdgeEnd) {
            const sourceId = state.interaction.tempEdgeStartId;
            const sourcePort = state.interaction.tempEdgeStartPort || 'output';
            const isBatch = !!(state.keys.shift && state.selectedNodes && state.selectedNodes.has(sourceId));
            const sourceIds = isBatch ? Array.from(state.selectedNodes) : [sourceId];

            sourceIds.forEach(sid => {
                const sourceNode = nodesById.get(sid);
                if (sourceNode) {
                    const start = getPortCoordsFromNodeRef(sourceNode, sourcePort);
                    const guessTargetPort = sourcePort === 'input' ? 'output' : 'input';
                    const curve = getCanvasEdgeCurve(start, options.tempEdgeEnd, sourcePort, guessTargetPort, sourceNode, null, 0);
                    strokeCanvasEdge(ctx, curve, {
                        stroke: edgeTempColor,
                        lineWidth: tempWidth,
                        dash: [dashSize, dashSize]
                    });
                }
            });
        }
    }

    canvasEdgeLastRenderView = getCanvasEdgeCurrentView();
    return true;
}

function ensureCanvasEdgeHitCacheFresh() {
    if (canvasEdgeHitCacheStale && !isCanvasEdgeInteractiveFrame() && typeof window.renderEdges === 'function') {
        window.renderEdges();
    }
}

function getCanvasEdgeAtPoint(clientX, clientY) {
    ensureCanvasEdgeHitCacheFresh();
    if (!canvasEdgeHitCache.length) return null;
    const point = { x: clientX, y: clientY };
    const hitWidth = Math.max(8, 8 * (Number(state.zoom) || 1));

    for (let i = canvasEdgeHitCache.length - 1; i >= 0; i--) {
        const item = canvasEdgeHitCache[i];
        if (isPointNearCanvasEdgeItem(point, item, hitWidth)) return item.edge;
    }
    return null;
}

function getCanvasEdgesAlongStroke(fromClientX, fromClientY, toClientX, toClientY) {
    ensureCanvasEdgeHitCacheFresh();
    if (!canvasEdgeHitCache.length) return [];
    const start = { x: Number(fromClientX) || 0, y: Number(fromClientY) || 0 };
    const end = { x: Number(toClientX) || 0, y: Number(toClientY) || 0 };
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    const steps = Math.max(1, Math.ceil(distance / 6));
    const hitWidth = Math.max(10, 10 * (Number(state.zoom) || 1));
    const hits = [];
    const seen = new Set();

    for (let i = canvasEdgeHitCache.length - 1; i >= 0; i--) {
        const item = canvasEdgeHitCache[i];
        if (!item || seen.has(item.key)) continue;
        let matched = false;
        for (let step = 0; step <= steps; step++) {
            const ratio = step / steps;
            const point = {
                x: start.x + (end.x - start.x) * ratio,
                y: start.y + (end.y - start.y) * ratio
            };
            if (isPointNearCanvasEdgeItem(point, item, hitWidth)) {
                matched = true;
                break;
            }
        }
        if (!matched) continue;
        hits.push(item.edge);
        seen.add(item.key);
    }

    return hits;
}

window.isCanvasEdgeLayer = isCanvasEdgeLayer;
window.renderCanvasEdges = renderCanvasEdges;
window.applyCanvasEdgePreviewTransform = applyCanvasEdgePreviewTransform;
window.applyCanvasEdgePanPreviewTransform = applyCanvasEdgePanPreviewTransform;
window.clearCanvasEdgePreviewTransform = clearCanvasEdgePreviewTransform;
window.getCanvasEdgeAtPoint = getCanvasEdgeAtPoint;
window.getCanvasEdgeKey = getCanvasEdgeKey;
window.isSameCanvasEdge = isSameCanvasEdge;
window.setCanvasEdgeHover = setCanvasEdgeHover;
window.getCanvasEdgesAlongStroke = getCanvasEdgesAlongStroke;
window.getCircuitPathWorldPoints = getCircuitPathWorldPoints;
window.getBezierWorldSegments = getBezierWorldSegments;
