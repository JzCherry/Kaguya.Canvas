// === 裁剪与拼回节点 ===
const cropImageLoadCache = new Map();
const CROP_IMAGE_CACHE_MAX_ITEMS = 24;
const scheduledCropOutputTasks = new WeakMap();
const activeCropPointerNodeIds = new Set();
const CROP_ASPECT_RATIO_OPTIONS = [
    { value: 'free', label: '自由比例' },
    { value: '1:1', label: '1:1' },
    { value: '1:4', label: '1:4' },
    { value: '1:8', label: '1:8' },
    { value: '2:3', label: '2:3' },
    { value: '3:2', label: '3:2' },
    { value: '3:4', label: '3:4' },
    { value: '4:1', label: '4:1' },
    { value: '4:3', label: '4:3' },
    { value: '4:5', label: '4:5' },
    { value: '5:4', label: '5:4' },
    { value: '8:1', label: '8:1' },
    { value: '9:16', label: '9:16' },
    { value: '16:9', label: '16:9' },
    { value: '21:9', label: '21:9' }
];
const CROP_FIXED_ASPECT_VALUES = CROP_ASPECT_RATIO_OPTIONS.map(item => item.value).filter(value => value !== 'free');

async function normalizeImageUrlForCanvas(url) {
    if (!url || url.startsWith('data:')) return url || '';
    if (typeof fetchImageBlob !== 'function') return url;
    try {
        const blob = await fetchImageBlob(url);
        return await blobToDataUrl(blob);
    } catch (e) {
        return url;
    }
}

async function loadCropImage(url) {
    const key = String(url || '');
    if (!key) throw new Error('缺少图片');
    if (!cropImageLoadCache.has(key)) {
        const loadPromise = (async () => {
            const sourceUrl = await normalizeImageUrlForCanvas(key);
            return new Promise((resolve, reject) => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => resolve(img);
                img.onerror = () => reject(new Error('图片加载失败'));
                img.src = sourceUrl;
            });
        })().catch(error => {
            cropImageLoadCache.delete(key);
            throw error;
        });
        cropImageLoadCache.set(key, loadPromise);
        // 缓存的是已解码的 Image 元素，反复更换裁剪源会无上限堆积整张位图，
        // 这里按 FIFO 限制常驻条目数
        if (cropImageLoadCache.size > CROP_IMAGE_CACHE_MAX_ITEMS) {
            const oldestKey = cropImageLoadCache.keys().next().value;
            if (oldestKey !== undefined && oldestKey !== key) cropImageLoadCache.delete(oldestKey);
        }
    } else {
        // 命中即视为最近使用，重新插入以维持 FIFO 淘汰顺序贴近 LRU
        const cached = cropImageLoadCache.get(key);
        cropImageLoadCache.delete(key);
        cropImageLoadCache.set(key, cached);
    }
    return cropImageLoadCache.get(key);
}

function getInputNodesForNode(node, owner = CanvasDocument.active) {
    if (!node || !owner) return [];
    return getCanvasEdgeSources(owner.edges.filter(edge => edge.target === node.id), owner.nodes);
}

function getCropSourceImageInfo(node) {
    const sourceNode = getInputNodesForNode(node).find(inputNode => {
        if (!inputNode || inputNode.id === node.id) return false;
        if (inputNode.type === 'folder') {
            return typeof getFolderNodeImageRefs === 'function' && getFolderNodeImageRefs(inputNode).length > 0;
        }
        return !!getNodeOutputImageUrl(inputNode);
    });
    if (!sourceNode) return null;
    let url = getNodeOutputImageUrl(sourceNode);
    if (!url && sourceNode.type === 'folder') {
        const firstRef = typeof getFolderNodeImageRefs === 'function' ? getFolderNodeImageRefs(sourceNode)[0] : null;
        url = firstRef?.originalUrl || (firstRef?.url && firstRef.url !== firstRef.thumb ? firstRef.url : '') || '';
    }
    return {
        node: sourceNode,
        url,
        title: sourceNode.title || '图片',
        width: sourceNode.origW || sourceNode.cropResultOrigW || sourceNode.stitchResultOrigW || null,
        height: sourceNode.origH || sourceNode.cropResultOrigH || sourceNode.stitchResultOrigH || null
    };
}

async function getCropSourceFullImageUrl(node, outputOwner = null) {
    const info = getCropSourceImageInfo(node);
    if (!info?.node) return '';
    const src = info.node;
    const item = src.type === 'preview' ? getPreviewActiveImage(src) : src;
    const url = await getNodeOutputImageUrlAsync(src, outputOwner);
    if (!url || (item?.imageRef && url === item.thumb && item.thumb !== item.fullImage)) return '';
    return url;
}

const cropOutputRequests = new WeakMap();
const restoredCropSelections = new WeakSet();
// 每轮成功枚举才更新来源。仅以条目身份比较，同名同大小的替换也能生效。
const cropFolderEntries = new WeakMap();

function restoreCropSelection(node) {
    if (!hasCropSelection(node)) {
        invalidateCropOutput(node);
        return;
    }
    if (node.cropRect || node.cropMeta || node.cropBrushPaths?.length) restoredCropSelections.add(node);
}

function syncCropSourceSignature(node, sourceInfo) {
    const source = sourceInfo?.node;
    if (!source && restoredCropSelections.has(node) && getInputNodesForNode(node).length) return;
    const active = source?.type === 'preview' ? getPreviewActiveImage(source) : source;
    const ref = active?.imageRef || '';
    const legacy = source ? source.id + ':' + hashTextForSignature(sourceInfo.url) : '';
    const signature = ref ? source.id + ':ref:' + ref : legacy;
    // 旧文件保存的是临时地址的散列。重开时只在第一次绑定同一来源时接回选区。
    const restored = restoredCropSelections.delete(node);
    if (source?.type === 'folder') {
        const entry = source.folderImages?.[0];
        const previous = cropFolderEntries.get(node);
        cropFolderEntries.set(node, entry);
        if (previous && previous !== entry && !restored) invalidateCropOutput(node);
    } else {
        cropFolderEntries.delete(node);
    }
    if (node.cropSourceSignature === signature) return;
    const sameSource = source && (node.cropMeta?.originalNodeId
        ? node.cropMeta.originalNodeId === source.id
        : String(node.cropSourceSignature || '').startsWith(source.id + ':'));
    const keep = (restored && sameSource) || (ref && node.cropSourceSignature === legacy);
    node.cropSourceSignature = signature;
    if (keep) return;
    node.cropRect = null;
    node.cropBrushPaths = [];
    node.cropBrushEraserPaths = [];
    invalidateCropOutput(node);
    node.cropStatus = sourceInfo ? '选中节点后开始裁剪' : '';
}

function invalidateCropOutput(node) {
    cancelScheduledCropNodeOutput(node);
    cropOutputRequests.delete(node);
    node.imageRef = '';
    node.cropResultThumb = '';
    node.cropResultThumbMaxSize = 0;
    node.cropResultUrl = '';
    node.cropResultOrigW = null;
    node.cropResultOrigH = null;
    node.cropResolvedAspectRatio = '';
    node.cropMeta = null;
    node.cropResultPending = false;
    node.cropOutputRequested = false;
}

function getDefaultCropRect() {
    return { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
}

function parseCropAspectRatio(value) {
    const match = String(value || '').trim().match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
    if (!match) return null;
    const w = parseFloat(match[1]);
    const h = parseFloat(match[2]);
    return w && h ? w / h : null;
}

function getClosestCropAspectRatio(width, height) {
    const ratio = Number(width) / Math.max(Number(height) || 1, 1);
    let best = CROP_FIXED_ASPECT_VALUES[0] || '1:1';
    let bestScore = Infinity;
    CROP_FIXED_ASPECT_VALUES.forEach(value => {
        const candidate = parseCropAspectRatio(value);
        if (!candidate) return;
        const score = Math.abs(Math.log(ratio / candidate));
        if (score < bestScore) {
            best = value;
            bestScore = score;
        }
    });
    return best;
}

function getCropResolvedAspectRatio(node) {
    if (!node) return '';
    if ((node.cropMode || 'rect') !== 'brush' && node.cropAspectRatio && node.cropAspectRatio !== 'free') return node.cropAspectRatio;
    return node.cropResolvedAspectRatio || '';
}

function normalizeCropRect(rect) {
    const input = rect || getDefaultCropRect();
    let x = Math.max(0, Math.min(1, Number(input.x) || 0));
    let y = Math.max(0, Math.min(1, Number(input.y) || 0));
    let w = Math.max(0, Math.min(1, Number(input.w) || 0));
    let h = Math.max(0, Math.min(1, Number(input.h) || 0));
    if (w < 0.01 || h < 0.01) return getDefaultCropRect();
    if (x + w > 1) w = 1 - x;
    if (y + h > 1) h = 1 - y;
    return { x, y, w, h };
}

function clampCropPoint(point) {
    return {
        x: Math.max(0, Math.min(1, Number(point?.x) || 0)),
        y: Math.max(0, Math.min(1, Number(point?.y) || 0))
    };
}

function getContainedImageRect(canvasW, canvasH, imageW, imageH) {
    const scale = Math.min(canvasW / Math.max(imageW, 1), canvasH / Math.max(imageH, 1));
    const w = imageW * scale;
    const h = imageH * scale;
    return {
        x: (canvasW - w) / 2,
        y: (canvasH - h) / 2,
        w,
        h,
        scale
    };
}

function drawCanvasEmptyState(ctx, width, height, text) {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#cbd5e1';
    ctx.setLineDash([5, 5]);
    ctx.strokeRect(10, 10, Math.max(0, width - 20), Math.max(0, height - 20));
    ctx.setLineDash([]);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, width / 2, height / 2);
}

function drawCropRectOverlay(ctx, view, rect) {
    const crop = normalizeCropRect(rect);
    const x = view.x + crop.x * view.w;
    const y = view.y + crop.y * view.h;
    const w = crop.w * view.w;
    const h = crop.h * view.h;
    ctx.save();
    ctx.fillStyle = 'rgba(37, 99, 235, 0.12)';
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    ctx.restore();
}

function drawCropBrushOverlay(ctx, view, node, sourceW) {
    const paths = Array.isArray(node.cropBrushPaths) ? node.cropBrushPaths : [];
    const eraserPaths = Array.isArray(node.cropBrushEraserPaths) ? node.cropBrushEraserPaths : [];
    if (paths.length === 0 && eraserPaths.length === 0) return;
    const brushWidth = Math.max(8, (Number(node.cropBrushSize) || 42) * view.w / Math.max(sourceW, 1));
    const eraserWidth = Math.max(8, (Number(node.cropEraserSize) || Number(node.cropBrushSize) || 42) * view.w / Math.max(sourceW, 1));
    const drawPaths = (items, style, width, dash = []) => {
        ctx.save();
        ctx.strokeStyle = style;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        items.forEach(path => {
            const points = (path || []).map(clampCropPoint);
            if (points.length === 0) return;
            ctx.beginPath();
            ctx.moveTo(view.x + points[0].x * view.w, view.y + points[0].y * view.h);
            if (points.length === 1) {
                ctx.lineTo(view.x + points[0].x * view.w + 0.01, view.y + points[0].y * view.h + 0.01);
            } else {
                points.slice(1).forEach(point => ctx.lineTo(view.x + point.x * view.w, view.y + point.y * view.h));
            }
            ctx.stroke();
        });
        ctx.restore();
    };
    ctx.save();
    drawPaths(paths, 'rgba(37, 99, 235, 0.44)', brushWidth);
    drawPaths(eraserPaths, 'rgba(220, 38, 38, 0.56)', eraserWidth, [6, 5]);
    ctx.restore();
}

function prepareCropCanvasContext(canvas, options = {}) {
    let cssW = Number(canvas.__cropCssW) || 0;
    let cssH = Number(canvas.__cropCssH) || 0;
    if (!options.reuseSize || !cssW || !cssH) {
        const rect = canvas.getBoundingClientRect();
        cssW = Math.max(1, Math.round(rect.width || canvas.clientWidth || 320));
        cssH = Math.max(1, Math.round(rect.height || canvas.clientHeight || 220));
    }
    const dpr = window.devicePixelRatio || 1;
    const pixelW = Math.round(cssW * dpr);
    const pixelH = Math.round(cssH * dpr);
    if (canvas.width !== pixelW) canvas.width = pixelW;
    if (canvas.height !== pixelH) canvas.height = pixelH;
    canvas.__cropCssW = cssW;
    canvas.__cropCssH = cssH;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, cssW, cssH };
}

function drawLoadedCropCanvas(canvas, node, img, options = {}) {
    const { ctx, cssW, cssH } = prepareCropCanvasContext(canvas, options);
    const sourceW = img.naturalWidth || img.width;
    const sourceH = img.naturalHeight || img.height;
    const view = getContainedImageRect(cssW, cssH, sourceW, sourceH);
    node.cropView = { ...view, sourceW, sourceH };
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, cssW, cssH);

    if ((node.cropMode || 'rect') === 'brush') {
        // 1. 先绘制半透明原图做背景
        ctx.save();
        ctx.globalAlpha = 0.35;
        ctx.drawImage(img, view.x, view.y, view.w, view.h);
        ctx.restore();

        // 2. 绘制高亮的涂抹区域
        const paths = Array.isArray(node.cropBrushPaths) ? node.cropBrushPaths : [];
        const eraserPaths = Array.isArray(node.cropBrushEraserPaths) ? node.cropBrushEraserPaths : [];

        if (paths.length > 0) {
            // 创建遮罩 Canvas
            const maskCanvas = document.createElement('canvas');
            maskCanvas.width = view.w;
            maskCanvas.height = view.h;
            const maskCtx = maskCanvas.getContext('2d');
            maskCtx.fillStyle = '#000';
            maskCtx.strokeStyle = '#000';
            maskCtx.lineCap = 'round';
            maskCtx.lineJoin = 'round';

            const brushWidth = Math.max(2, (Number(node.cropBrushSize) || 42) * view.w / Math.max(sourceW, 1));
            maskCtx.lineWidth = brushWidth;

            paths.forEach(path => {
                const points = (path || []).map(clampCropPoint);
                if (points.length === 0) return;
                maskCtx.beginPath();
                maskCtx.moveTo(points[0].x * view.w, points[0].y * view.h);
                if (points.length === 1) {
                    maskCtx.arc(points[0].x * view.w, points[0].y * view.h, brushWidth / 2, 0, Math.PI * 2);
                    maskCtx.fill();
                } else {
                    points.slice(1).forEach(point => maskCtx.lineTo(point.x * view.w, point.y * view.h));
                    maskCtx.stroke();
                }
            });

            if (eraserPaths.length > 0) {
                const eraserWidth = Math.max(2, (Number(node.cropEraserSize) || Number(node.cropBrushSize) || 42) * view.w / Math.max(sourceW, 1));
                maskCtx.globalCompositeOperation = 'destination-out';
                maskCtx.lineWidth = eraserWidth;

                eraserPaths.forEach(path => {
                    const points = (path || []).map(clampCropPoint);
                    if (points.length === 0) return;
                    maskCtx.beginPath();
                    maskCtx.moveTo(points[0].x * view.w, points[0].y * view.h);
                    if (points.length === 1) {
                        maskCtx.arc(points[0].x * view.w, points[0].y * view.h, eraserWidth / 2, 0, Math.PI * 2);
                        maskCtx.fill();
                    } else {
                        points.slice(1).forEach(point => maskCtx.lineTo(point.x * view.w, point.y * view.h));
                        maskCtx.stroke();
                    }
                });
            }

            // 用离屏 Canvas 将不透明原图和遮罩融合
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = view.w;
            tempCanvas.height = view.h;
            const tempCtx = tempCanvas.getContext('2d');
            tempCtx.drawImage(img, 0, 0, view.w, view.h);
            tempCtx.globalCompositeOperation = 'destination-in';
            tempCtx.drawImage(maskCanvas, 0, 0);

            // 绘制到主画布上
            ctx.drawImage(tempCanvas, view.x, view.y);
        }

        // 3. 绘制鼠标悬停时的随动画笔大小圆形光标
        if (isCropNodeSelected(node) && canvas.__cropMouseLocalX != null && canvas.__cropMouseLocalY != null) {
            const currentSize = (node.cropBrushTool || 'brush') === 'eraser'
                ? (Number(node.cropEraserSize) || Number(node.cropBrushSize) || 42)
                : (Number(node.cropBrushSize) || 42);
            const cursorRadius = (currentSize * view.w / Math.max(sourceW, 1)) / 2;

            ctx.save();
            ctx.beginPath();
            ctx.arc(canvas.__cropMouseLocalX, canvas.__cropMouseLocalY, cursorRadius, 0, Math.PI * 2);

            // 双重描边保证在任何背景色上均可辨识
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
            ctx.lineWidth = 2.5;
            ctx.stroke();

            ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.lineWidth = 1;
            ctx.stroke();

            ctx.restore();
        }
    } else {
        ctx.drawImage(img, view.x, view.y, view.w, view.h);
        drawCropRectOverlay(ctx, view, node.cropRect || getDefaultCropRect());
    }
}

function requestCropCanvasDraw(canvas, node) {
    if (!canvas || !node || !canvas.__cropLoadedImage) return;
    if (canvas.__cropDrawFrame) return;
    canvas.__cropDrawFrame = requestAnimationFrame(() => {
        canvas.__cropDrawFrame = null;
        drawLoadedCropCanvas(canvas, node, canvas.__cropLoadedImage, { reuseSize: true });
    });
}

function cancelScheduledCropNodeOutput(nodeId) {
    const node = typeof nodeId === 'object' ? nodeId : state.nodes.find(item => item.id === nodeId);
    const task = scheduledCropOutputTasks.get(node);
    if (!task) return;
    if (task.type === 'idle' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(task.id);
    } else {
        clearTimeout(task.id);
    }
    scheduledCropOutputTasks.delete(node);
    node.cropResultPending = false;
}

function isCropOutputInteractionBusy(nodeId = '') {
    const mode = state?.interaction?.mode || 'idle';
    return mode !== 'idle' || (nodeId && activeCropPointerNodeIds.has(nodeId));
}

function updateCropFooterStatus(node) {
    const footerStatus = node?.id ? document.getElementById(node.id)?.querySelector('.crop-footer > span:first-child') : null;
    if (footerStatus) footerStatus.textContent = node.cropStatus || '';
}

function clearCropNodeResult(node, status) {
    if (!node) return;
    invalidateCropOutput(node);
    node.cropResolvedAspectRatio = node.cropAspectRatio && node.cropAspectRatio !== 'free' ? node.cropAspectRatio : '';
    if (status) node.cropStatus = status;
    updateCropFooterStatus(node);
}

function hasCropSelection(node) {
    if (!node) return false;
    if ((node.cropMode || 'rect') === 'brush') return Array.isArray(node.cropBrushPaths) && node.cropBrushPaths.length > 0;
    return true; // 矩形模式默认已有有效选区（getDefaultCropRect）
}

function scheduleCropNodeOutputAfterEdit(node, options = {}) {
    if (!node || !hasCropSelection(node) || !getCropSourceImageInfo(node)) return;
    node.cropOutputRequested = false;
    scheduleCropNodeOutput(node, {
        delayMs: options.delayMs ?? 360,
        timeoutMs: options.timeoutMs ?? 1800,
        outputToFolder: options.outputToFolder !== false,
        recordHistory: false,
        showErrors: false
    });
}

async function renderCropCanvas(canvas, node) {
    if (!canvas || !node) return;
    const { ctx, cssW, cssH } = prepareCropCanvasContext(canvas);
    const sourceInfo = getCropSourceImageInfo(node);
    syncCropSourceSignature(node, sourceInfo);
    const renderToken = {};
    canvas.__cropRenderToken = renderToken;
    if (!sourceInfo) {
        node.cropView = null;
        canvas.__cropLoadedImage = null;
        canvas.__cropLoadedSignature = '';
        drawCanvasEmptyState(ctx, cssW, cssH, '从左侧连接图片后开始裁剪');
        return;
    }

    const owner = CanvasDocument.active;
    const source = sourceInfo.node;
    const folderEntry = source.folderImages?.[0];
    const signature = node.cropSourceSignature;
    const current = () => canvas.__cropRenderToken === renderToken && owner.isCurrent(node)
        && node.cropSourceSignature === signature && getCropSourceImageInfo(node)?.node === source
        && (source.type !== 'folder' || source.folderImages?.[0] === folderEntry);
    try {
        let loadUrl = sourceInfo.url;
        if (typeof getCropSourceFullImageUrl === 'function') {
            try {
                const asyncUrl = await getCropSourceFullImageUrl(node);
                if (asyncUrl) loadUrl = asyncUrl;
            } catch (_) {}
        } else if (sourceInfo.node?.type === 'folder' && typeof getNodeOutputImageUrlAsync === 'function') {
            loadUrl = await getNodeOutputImageUrlAsync(sourceInfo.node);
            sourceInfo.url = loadUrl;
        }
        const img = await loadCropImage(loadUrl);
        if (!current()) return;
        canvas.__cropLoadedImage = img;
        canvas.__cropLoadedSignature = node.cropSourceSignature || '';
        drawLoadedCropCanvas(canvas, node, img);
        if (!node.cropResultUrl && !node.cropResultPending && getCropSourceImageInfo(node)) {
            scheduleCropNodeOutputAfterEdit(node, { delayMs: 0, timeoutMs: 800, outputToFolder: false });
        }
    } catch (error) {
        if (!current()) return;
        node.cropView = null;
        canvas.__cropLoadedImage = null;
        canvas.__cropLoadedSignature = '';
        drawCanvasEmptyState(ctx, cssW, cssH, '图片加载失败');
    }
}

function cropLocalPointFromEvent(canvas, event) {
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, Number(canvas.__cropCssW) || rect.width || canvas.clientWidth || 1);
    const cssH = Math.max(1, Number(canvas.__cropCssH) || rect.height || canvas.clientHeight || 1);
    const scaleX = cssW / Math.max(rect.width || cssW, 1);
    const scaleY = cssH / Math.max(rect.height || cssH, 1);
    return {
        x: (event.clientX - rect.left) * scaleX,
        y: (event.clientY - rect.top) * scaleY
    };
}


function cropPointFromLocal(node, localPoint) {
    const view = node.cropView;
    if (!view) return null;
    return clampCropPoint({
        x: (localPoint.x - view.x) / Math.max(view.w, 1),
        y: (localPoint.y - view.y) / Math.max(view.h, 1)
    });
}

function cropPointFromEvent(canvas, node, event) {
    return cropPointFromLocal(node, cropLocalPointFromEvent(canvas, event));
}

function getCropRectFromPoints(start, end) {
    const a = clampCropPoint(start);
    const b = clampCropPoint(end);
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const w = Math.max(0.01, Math.abs(a.x - b.x));
    const h = Math.max(0.01, Math.abs(a.y - b.y));
    return normalizeCropRect({ x, y, w, h });
}

function getFixedAspectCropRectFromPoints(start, end, aspectRatio, sourceW, sourceH) {
    const ratio = parseCropAspectRatio(aspectRatio);
    if (!ratio || !sourceW || !sourceH) return getCropRectFromPoints(start, end);
    const a = clampCropPoint(start);
    const b = clampCropPoint(end);
    const dirX = b.x >= a.x ? 1 : -1;
    const dirY = b.y >= a.y ? 1 : -1;
    const maxW = Math.max(0.01, dirX > 0 ? 1 - a.x : a.x);
    const maxH = Math.max(0.01, dirY > 0 ? 1 - a.y : a.y);
    let w = Math.min(Math.max(0.01, Math.abs(b.x - a.x)), maxW);
    let h = Math.min(Math.max(0.01, Math.abs(b.y - a.y)), maxH);
    const hFromW = w * sourceW / (ratio * sourceH);
    if (hFromW <= h) h = hFromW;
    else w = h * ratio * sourceH / sourceW;
    if (h > maxH) {
        h = maxH;
        w = h * ratio * sourceH / sourceW;
    }
    if (w > maxW) {
        w = maxW;
        h = w * sourceW / (ratio * sourceH);
    }
    w = Math.max(0.01, Math.min(w, maxW));
    h = Math.max(0.01, Math.min(h, maxH));
    return normalizeCropRect({
        x: dirX > 0 ? a.x : a.x - w,
        y: dirY > 0 ? a.y : a.y - h,
        w,
        h
    });
}

function getCropRectHandleAtPoint(node, localPoint) {
    const view = node.cropView;
    if (!view || !node.cropRect) return '';
    const crop = normalizeCropRect(node.cropRect);
    const left = view.x + crop.x * view.w;
    const top = view.y + crop.y * view.h;
    const right = left + crop.w * view.w;
    const bottom = top + crop.h * view.h;
    const edgePad = Math.max(8, Math.min(14, Math.min(view.w, view.h) * 0.035));
    const nearLeft = Math.abs(localPoint.x - left) <= edgePad;
    const nearRight = Math.abs(localPoint.x - right) <= edgePad;
    const nearTop = Math.abs(localPoint.y - top) <= edgePad;
    const nearBottom = Math.abs(localPoint.y - bottom) <= edgePad;
    const insideX = localPoint.x >= left - edgePad && localPoint.x <= right + edgePad;
    const insideY = localPoint.y >= top - edgePad && localPoint.y <= bottom + edgePad;
    if (!insideX || !insideY) return '';
    if (nearTop && nearLeft) return 'nw';
    if (nearTop && nearRight) return 'ne';
    if (nearBottom && nearLeft) return 'sw';
    if (nearBottom && nearRight) return 'se';
    if (nearTop) return 'n';
    if (nearRight) return 'e';
    if (nearBottom) return 's';
    if (nearLeft) return 'w';
    return '';
}

function isPointInsideCropRect(node, point) {
    if (!node.cropRect) return false;
    const crop = normalizeCropRect(node.cropRect);
    return point.x >= crop.x && point.x <= crop.x + crop.w && point.y >= crop.y && point.y <= crop.y + crop.h;
}

function moveCropRect(startRect, startPoint, point) {
    const rect = normalizeCropRect(startRect);
    const dx = point.x - startPoint.x;
    const dy = point.y - startPoint.y;
    return normalizeCropRect({
        x: Math.max(0, Math.min(1 - rect.w, rect.x + dx)),
        y: Math.max(0, Math.min(1 - rect.h, rect.y + dy)),
        w: rect.w,
        h: rect.h
    });
}

function clampCropNumber(value, min, max) {
    return Math.max(min, Math.min(max, Number(value) || 0));
}

function getNormalizedCropAspectRatio(aspectRatio, sourceW, sourceH) {
    const ratio = parseCropAspectRatio(aspectRatio);
    if (!ratio || !sourceW || !sourceH) return null;
    return ratio * sourceH / sourceW;
}

function resizeFixedAspectCropRectFromHandle(startRect, handle, point, aspectRatio, sourceW, sourceH) {
    const rect = normalizeCropRect(startRect);
    const normalizedRatio = getNormalizedCropAspectRatio(aspectRatio, sourceW, sourceH);
    if (!normalizedRatio) return null;

    const right = rect.x + rect.w;
    const bottom = rect.y + rect.h;
    const minSize = 0.01;

    if (handle.length === 2) {
        const anchor = {
            x: handle.includes('w') ? right : rect.x,
            y: handle.includes('n') ? bottom : rect.y
        };
        return getFixedAspectCropRectFromPoints(anchor, point, aspectRatio, sourceW, sourceH);
    }

    const centerX = rect.x + rect.w / 2;
    const centerY = rect.y + rect.h / 2;

    if (handle === 'e' || handle === 'w') {
        const maxWByEdge = handle === 'e' ? 1 - rect.x : right;
        const maxHCentered = Math.max(minSize, Math.min(1, 2 * Math.min(centerY, 1 - centerY)));
        const maxW = Math.max(minSize, Math.min(maxWByEdge, maxHCentered * normalizedRatio));
        const rawW = handle === 'e' ? point.x - rect.x : right - point.x;
        const w = clampCropNumber(rawW, minSize, maxW);
        const h = clampCropNumber(w / normalizedRatio, minSize, maxHCentered);
        return normalizeCropRect({
            x: handle === 'e' ? rect.x : right - w,
            y: clampCropNumber(centerY - h / 2, 0, 1 - h),
            w,
            h
        });
    }

    if (handle === 'n' || handle === 's') {
        const maxHByEdge = handle === 's' ? 1 - rect.y : bottom;
        const maxWCentered = Math.max(minSize, Math.min(1, 2 * Math.min(centerX, 1 - centerX)));
        const maxH = Math.max(minSize, Math.min(maxHByEdge, maxWCentered / normalizedRatio));
        const rawH = handle === 's' ? point.y - rect.y : bottom - point.y;
        const h = clampCropNumber(rawH, minSize, maxH);
        const w = clampCropNumber(h * normalizedRatio, minSize, maxWCentered);
        return normalizeCropRect({
            x: clampCropNumber(centerX - w / 2, 0, 1 - w),
            y: handle === 's' ? rect.y : bottom - h,
            w,
            h
        });
    }

    return null;
}

function resizeCropRectFromHandle(startRect, handle, startPoint, point, aspectRatio = '', sourceW = 0, sourceH = 0) {
    const fixedRect = aspectRatio && aspectRatio !== 'free'
        ? resizeFixedAspectCropRectFromHandle(startRect, handle, point, aspectRatio, sourceW, sourceH)
        : null;
    if (fixedRect) return fixedRect;

    const rect = normalizeCropRect(startRect);
    const right = rect.x + rect.w;
    const bottom = rect.y + rect.h;
    let left = rect.x;
    let top = rect.y;
    let newRight = right;
    let newBottom = bottom;
    const dx = point.x - startPoint.x;
    const dy = point.y - startPoint.y;
    if (handle.includes('w')) left = Math.min(right - 0.01, Math.max(0, rect.x + dx));
    if (handle.includes('e')) newRight = Math.max(left + 0.01, Math.min(1, right + dx));
    if (handle.includes('n')) top = Math.min(bottom - 0.01, Math.max(0, rect.y + dy));
    if (handle.includes('s')) newBottom = Math.max(top + 0.01, Math.min(1, bottom + dy));
    return normalizeCropRect({
        x: left,
        y: top,
        w: newRight - left,
        h: newBottom - top
    });
}

function isCropNodeSelected(node) {
    return !!(node && state?.selectedNodes && state.selectedNodes.has(node.id));
}

function updateCropCanvasCursor(canvas, node, event) {
    if (!canvas || !node || canvas.__cropPointerId) return;
    if (!isCropNodeSelected(node)) {
        canvas.style.cursor = 'grab';
        return;
    }
    if ((node.cropMode || 'rect') === 'brush') {
        canvas.style.cursor = 'none';
        return;
    }
    const local = cropLocalPointFromEvent(canvas, event);
    const point = cropPointFromLocal(node, local);
    if (!point) {
        canvas.style.cursor = 'crosshair';
        return;
    }
    const handle = getCropRectHandleAtPoint(node, local);
    if (handle) {
        canvas.style.cursor = (handle === 'n' || handle === 's') ? 'ns-resize'
            : (handle === 'e' || handle === 'w') ? 'ew-resize'
            : (handle === 'nw' || handle === 'se') ? 'nwse-resize'
            : 'nesw-resize';
    } else {
        canvas.style.cursor = isPointInsideCropRect(node, point) ? 'move' : 'crosshair';
    }
}

function getBrushBounds(paths, sourceW, sourceH, brushSize) {
    const allPoints = (paths || []).flat().map(clampCropPoint);
    if (allPoints.length === 0) return null;
    const padX = (Math.max(4, brushSize || 42) / 2) / Math.max(sourceW, 1);
    const padY = (Math.max(4, brushSize || 42) / 2) / Math.max(sourceH, 1);
    const minX = Math.max(0, Math.min(...allPoints.map(p => p.x)) - padX);
    const minY = Math.max(0, Math.min(...allPoints.map(p => p.y)) - padY);
    const maxX = Math.min(1, Math.max(...allPoints.map(p => p.x)) + padX);
    const maxY = Math.min(1, Math.max(...allPoints.map(p => p.y)) + padY);
    if (maxX <= minX || maxY <= minY) return null;
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function drawBrushMaskPaths(maskCtx, meta, paths, size) {
    maskCtx.lineWidth = Math.max(4, Number(size) || 42);
    (paths || []).forEach(path => {
        const points = (path || []).map(clampCropPoint);
        if (points.length === 0) return;
        maskCtx.beginPath();
        const startX = points[0].x * meta.originalW - meta.x;
        const startY = points[0].y * meta.originalH - meta.y;
        maskCtx.moveTo(startX, startY);
        if (points.length === 1) {
            maskCtx.arc(startX, startY, maskCtx.lineWidth / 2, 0, Math.PI * 2);
            maskCtx.fill();
        } else {
            points.slice(1).forEach(point => {
                maskCtx.lineTo(point.x * meta.originalW - meta.x, point.y * meta.originalH - meta.y);
            });
            maskCtx.stroke();
        }
    });
}

function createBrushMaskCanvas(meta, width, height) {
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = width;
    maskCanvas.height = height;
    const maskCtx = maskCanvas.getContext('2d');
    maskCtx.fillStyle = '#000';
    maskCtx.strokeStyle = '#000';
    maskCtx.lineCap = 'round';
    maskCtx.lineJoin = 'round';
    drawBrushMaskPaths(maskCtx, meta, meta.brushPaths || [], meta.brushSize);
    maskCtx.globalCompositeOperation = 'destination-out';
    drawBrushMaskPaths(maskCtx, meta, meta.eraserPaths || [], meta.eraserSize);
    maskCtx.globalCompositeOperation = 'source-over';
    return maskCanvas;
}

function applyBrushMask(ctx, meta, width, height) {
    const maskCanvas = createBrushMaskCanvas(meta, width, height);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(maskCanvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
}

function getStitchFeatherRadius(node, width, height) {
    const value = Math.max(0, Math.min(128, Math.round(Number(node?.stitchFeatherRadius) || 0)));
    return Math.min(value, Math.floor(Math.max(0, Math.min(Number(width) || 0, Number(height) || 0)) / 2));
}

function createRectStitchFeatherMask(width, height, featherRadius) {
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = width;
    maskCanvas.height = height;
    const maskCtx = maskCanvas.getContext('2d');
    const imageData = maskCtx.createImageData(width, height);
    const radius = Math.max(1, featherRadius);
    for (let y = 0; y < height; y++) {
        const edgeY = Math.min(y + 1, height - y);
        for (let x = 0; x < width; x++) {
            const edgeX = Math.min(x + 1, width - x);
            const alpha = Math.max(0, Math.min(1, Math.min(edgeX, edgeY) / radius));
            const index = (y * width + x) * 4;
            imageData.data[index] = 0;
            imageData.data[index + 1] = 0;
            imageData.data[index + 2] = 0;
            imageData.data[index + 3] = Math.round(alpha * 255);
        }
    }
    maskCtx.putImageData(imageData, 0, 0);
    return maskCanvas;
}

function createSoftBrushStitchMask(meta, width, height, featherRadius) {
    const hardMask = createBrushMaskCanvas(meta, width, height);
    if (!featherRadius) return hardMask;
    const softMask = document.createElement('canvas');
    softMask.width = width;
    softMask.height = height;
    const softCtx = softMask.getContext('2d');
    softCtx.filter = `blur(${featherRadius}px)`;
    softCtx.drawImage(hardMask, 0, 0);
    softCtx.filter = 'none';
    return softMask;
}

function applyStitchFeatherMask(ctx, meta, width, height, featherRadius) {
    if (!featherRadius && meta.mode !== 'brush') return;
    const maskCanvas = meta.mode === 'brush'
        ? createSoftBrushStitchMask(meta, width, height, featherRadius)
        : createRectStitchFeatherMask(width, height, featherRadius);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(maskCanvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
}

function getBrushBoundsWithEraser(node, sourceW, sourceH) {
    const bounds = getBrushBounds(node.cropBrushPaths || [], sourceW, sourceH, node.cropBrushSize);
    if (!bounds) return null;
    return bounds;
}

function expandCropRectToSourceAspect(rect, aspectRatio, sourceW, sourceH) {
    const crop = normalizeCropRect(rect);
    const targetNormalizedRatio = Number(aspectRatio) * Number(sourceH) / Math.max(Number(sourceW) || 1, 1);
    if (!targetNormalizedRatio || !Number.isFinite(targetNormalizedRatio)) return crop;
    const centerX = crop.x + crop.w / 2;
    const centerY = crop.y + crop.h / 2;
    let w = crop.w;
    let h = crop.h;
    if (w / h < targetNormalizedRatio) w = h * targetNormalizedRatio;
    else h = w / targetNormalizedRatio;
    w = Math.min(1, Math.max(crop.w, w));
    h = Math.min(1, Math.max(crop.h, h));
    let x = Math.max(0, Math.min(1 - w, centerX - w / 2));
    let y = Math.max(0, Math.min(1 - h, centerY - h / 2));
    return normalizeCropRect({ x, y, w, h });
}

function appendCropBrushPoint(node, point) {
    const tool = node.cropBrushTool === 'eraser' ? 'eraser' : 'brush';
    const key = tool === 'eraser' ? 'cropBrushEraserPaths' : 'cropBrushPaths';
    if (!Array.isArray(node[key])) node[key] = [];
    node[key].push([point]);
    return key;
}

function pushCropBrushPoint(node, point) {
    const tool = node.cropBrushTool === 'eraser' ? 'eraser' : 'brush';
    const key = tool === 'eraser' ? 'cropBrushEraserPaths' : 'cropBrushPaths';
    const path = node[key] && node[key][node[key].length - 1];
    if (path) path.push(point);
}

// 切页只停止前台刷新，已发起的计算和文件输出仍属于原画布。
function canFinishImageOutput(owner, node) {
    return owner.owns(node) && canvasTabs.isOpen(owner);
}

async function updateCropNodeOutput(node) {
    const owner = CanvasDocument.active;
    if (!owner?.owns(node)) return '';
    if (!hasCropSelection(node)) {
        invalidateCropOutput(node);
        return '';
    }
    const request = {};
    cropOutputRequests.set(node, request);
    const current = () => cropOutputRequests.get(node) === request && hasCropSelection(node) && canFinishImageOutput(owner, node);
    node.cropResultPending = true;
    node.cropOutputRequested = false;
    const sourceInfo = getCropSourceImageInfo(node);
    if (!sourceInfo) throw new Error('请先从左侧连接图片');
    
    const fullUrl = await getCropSourceFullImageUrl(node, owner);
    if (!current()) return '';
    if (!fullUrl) throw new Error('裁剪需要原图，请检查图片来源后重试');
    const img = await loadCropImage(fullUrl);

    if (!current()) return '';
    const sourceW = img.naturalWidth || img.width;
    const sourceH = img.naturalHeight || img.height;
    const mode = node.cropMode || 'rect';
    let crop = normalizeCropRect(node.cropRect || getDefaultCropRect());
    if (mode === 'brush') {
        const bounds = getBrushBoundsWithEraser(node, sourceW, sourceH);
        if (!bounds) throw new Error('请先用画笔涂出要保留的区域');
        crop = node.cropBrushForceSquare ? expandCropRectToSourceAspect(bounds, 1, sourceW, sourceH) : bounds;
    }

    const sx = Math.max(0, Math.floor(crop.x * sourceW));
    const sy = Math.max(0, Math.floor(crop.y * sourceH));
    const sw = Math.max(1, Math.min(sourceW - sx, Math.round(crop.w * sourceW)));
    const sh = Math.max(1, Math.min(sourceH - sy, Math.round(crop.h * sourceH)));
    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    const meta = {
        mode,
        originalNodeId: sourceInfo.node?.id || '',
        originalUrl: sourceInfo.url && !sourceInfo.url.startsWith('data:image/') ? sourceInfo.url : '',
        originalW: sourceW,
        originalH: sourceH,
        x: sx,
        y: sy,
        w: sw,
        h: sh,
        rect: crop,
        brushSize: Number(node.cropBrushSize) || 42,
        eraserSize: Number(node.cropEraserSize) || Number(node.cropBrushSize) || 42,
        brushPaths: mode === 'brush' ? (node.cropBrushPaths || []).map(path => path.map(clampCropPoint)) : [],
        eraserPaths: mode === 'brush' ? (node.cropBrushEraserPaths || []).map(path => path.map(clampCropPoint)) : []
    };
    if (mode === 'brush') applyBrushMask(ctx, meta, sw, sh);

    NodeRegistry.replaceOutput(node, canvas.toDataURL('image/png'), sw, sh);
    node.cropResolvedAspectRatio = '';
    meta.aspectRatio = getCropResolvedAspectRatio(node);
    node.cropMeta = meta;
    node.cropResultPending = false;
    node.cropStatus = mode === 'brush' ? '画笔裁剪已准备输出' : '矩形裁剪已准备输出';

    // 自动为裁剪结果注册工作区资源库，获取专属 imageRef，杜绝后续降质
    if (node.cropResultUrl && typeof window.registerWorkspaceImageBlobFromUrl === 'function') {
        window.registerWorkspaceImageBlobFromUrl(node.cropResultUrl, {
            prefix: 'crop', resources: owner.imageResources,
            filename: `${node.title || '裁剪'}.png`
        }).then(ref => {
            if (ref && current()) node.imageRef = ref;
        }).catch(() => {});
    }

    // 立即为裁剪结果生成缩略图，确保在绘图节点中能正常显示
    if (node.cropResultUrl && typeof buildCanvasPreviewImage === 'function') {
        Promise.resolve().then(async () => {
            try {
                if (!current()) return;
                const thumb = await buildCanvasPreviewImage(node.cropResultUrl);
                if (!current()) return;
                const sizeOpt = { origW: sw, origH: sh };
                let isSafeThumb = typeof isSafeCanvasThumbnailUrl === 'function'
                    ? isSafeCanvasThumbnailUrl(thumb, [node.cropResultUrl], sizeOpt)
                    : thumb;
                if (!isSafeThumb && thumb && (thumb.startsWith('data:image/') || thumb.startsWith('blob:'))) {
                    isSafeThumb = thumb;
                }
                if (isSafeThumb) {
                    node.cropResultThumb = isSafeThumb;
                    node.cropResultThumbMaxSize = typeof getCanvasPreviewImageSizeLimit === 'function' 
                        ? getCanvasPreviewImageSizeLimit() 
                        : 420;
                    if (owner.isCurrent(node)) {
                        markNodeDirty(node.id);
                        renderNodes();
                    }
                }
            } catch (e) {
                // 缩略图生成失败不影响裁剪结果
            }
        });
    }

    return node.cropResultUrl;
}

// 在开始计算时固定输出目标。等待文件写入期间用户可以换目录或切页，不把回执写到新目标。
function captureCropOutputFolders(owner, node, enabled) {
    if (!enabled) return [];
    const ids = new Set(owner.edges.filter(e => e.source === node.id).map(e => e.target));
    return owner.nodes.filter(n => n.type === 'folder' && ids.has(n.id))
        .map(folder => ({ folder, target: { ...folder } }));
}

async function saveCropOutput(owner, node, outputs, url, kind, current) {
    let failures = 0;
    const filename = kind + '_' + Date.now() + '.png';
    for (const { folder, target } of outputs) {
        const stillSelected = () => current() && owner.owns(folder) &&
            owner.edges.some(e => e.source === node.id && e.target === folder.id) &&
            folder.folderPath === target.folderPath && folder[folderBinding] === target[folderBinding];
        if (!stillSelected()) { failures++; continue; }
        let result;
        try {
            result = await saveImageResultsToFolderNode([{ url, filename }], target, { owner });
        } catch { result = { saved: 0, failed: 1 }; }
        const ok = result?.saved === 1 && !result.failed;
        if (!ok) failures++;
        if (!stillSelected()) continue;
        if (ok) {
            try { await refreshFolderNodeImages(folder, { silent: true, owner }); }
            catch { console.warn('[output] 文件已写入，目录未刷新'); }
        }
        if (!stillSelected()) continue;
        folder.folderError = ok ? '' : (result?.errors?.[0] || '未能写入目标目录');
        folder.folderStatus = ok ? '已保存 1 张图片' : '图片保存失败';
        if (owner.isCurrent(folder)) markNodeDirty(folder.id);
    }
    if (failures && current()) {
        const label = kind === 'crop' ? '裁剪' : '拼回';
        showToast(`${label}已完成，${failures} 个文件夹未保存，请检查目录`, 'warning');
    }
    return failures;
}

function runCropNodeOutput(node, options = {}) {
    const owner = CanvasDocument.active;
    if (!node || !owner?.owns(node)) return Promise.resolve('');
    cancelScheduledCropNodeOutput(node);
    const outputs = captureCropOutputFolders(owner, node, options.outputToFolder);
    const pending = updateCropNodeOutput(node);
    const request = cropOutputRequests.get(node);
    return pending.then(async url => {
        if (!url || cropOutputRequests.get(node) !== request || !canFinishImageOutput(owner, node)) return '';
        const current = () => canFinishImageOutput(owner, node) && cropOutputRequests.get(node) === request && node.cropResultUrl === url;
        if (options.recordHistory) canvasTabs.recordChange(owner, { changedNodeIds: [node.id] });
        if (outputs.length) await saveCropOutput(owner, node, outputs, url, 'crop', current);
        if (!current()) return '';

        if (owner.isCurrent(node)) markCanvasOutputsChanged([node.id]);
        commitCanvasEdit({}, { owner, node, edges: true, record: false });
        return url;
    }).catch(error => {
        if (cropOutputRequests.get(node) !== request || !canFinishImageOutput(owner, node)) return '';
        node.cropResultPending = false;
        node.cropStatus = error.message || '裁剪失败';
        if (owner.isCurrent(node)) {
            markNodeDirty(node.id);
            renderNodes();
        }
        if (options.showErrors !== false) showToast(node.cropStatus);
        throw error;
    });
}

function scheduleCropNodeOutput(node, options = {}) {
    const owner = CanvasDocument.active;
    if (!node?.id || !owner?.owns(node)) return;
    cancelScheduledCropNodeOutput(node);

    node.cropResultPending = true;
    const run = () => {
        scheduledCropOutputTasks.delete(node);
        if (!owner.isCurrent(node)) {
            node.cropResultPending = false;
            return;
        }
        if (isCropOutputInteractionBusy(node.id)) {
            scheduleCropNodeOutput(node, { ...options, delayMs: 180 });
            return;
        }
        runCropNodeOutput(node, { ...options, showErrors: false }).catch(() => {});
    };

    const startIdle = () => {
        if (typeof window.requestIdleCallback === 'function') {
            const idleId = window.requestIdleCallback(run, { timeout: options.timeoutMs || 1200 });
            scheduledCropOutputTasks.set(node, { outputToFolder: !!options.outputToFolder, type: 'idle', id: idleId });
        } else {
            const timeoutId = setTimeout(run, 0);
            scheduledCropOutputTasks.set(node, { outputToFolder: !!options.outputToFolder, type: 'timeout', id: timeoutId });
        }
    };

    const delayId = setTimeout(startIdle, options.delayMs ?? 260);
    scheduledCropOutputTasks.set(node, { outputToFolder: !!options.outputToFolder, type: 'timeout', id: delayId });
}

async function outputCropNodeAsImageNode(node) {
    const owner = CanvasDocument.active;
    if (!node || !owner?.owns(node)) return '';
    const url = await runCropNodeOutput(node, { recordHistory: false, showErrors: true, outputToFolder: true });
    if (!url) return;
    const current = () => node.cropResultUrl === url && hasCropSelection(node) && owner.isCurrent(node);
    const w = Number(node.cropResultOrigW) || Number(node.cropMeta?.w) || 0;
    const h = Number(node.cropResultOrigH) || Number(node.cropMeta?.h) || 0;
    const size = typeof computeImageNodeFastSize === 'function' && w && h
        ? computeImageNodeFastSize(w, h)
        : { width: 300, height: 300 };
    const targetHeight = size?.height || 300;
    const sourceHeight = Number(node.height) || 390;
    const x = (Number(node.x) || 0) + (Number(node.width) || 420) + 60;
    const y = (Number(node.y) || 0) + (sourceHeight - targetHeight) / 2;
    const title = `${node.title || '裁剪'} 输出`;

    // 自动为裁剪出的高清位图注册工作区 imageRef，持久化无损存储
    let imageRef = node.imageRef || '';
    if (!imageRef && url && typeof window.registerWorkspaceImageBlobFromUrl === 'function') {
        try {
            imageRef = await window.registerWorkspaceImageBlobFromUrl(url, {
                prefix: 'crop',
                filename: `${title}.png`
            });
            if (imageRef && current()) node.imageRef = imageRef;
        } catch (_) {}
    }

    if (!current()) return;
    let newNodeId = '';

    if (typeof createImageNodeFromSource === 'function') {
        newNodeId = await createImageNodeFromSource({
            x,
            y,
            title,
            src: url,
            displaySrc: node.cropResultThumb || url,
            origW: w,
            origH: h,
            imageRef: imageRef || node.imageRef || '',
            sourceKind: 'crop-output',
            canInsert: current,
            fromAutoChain: true,
            deferRender: true
        });
    } else {
        newNodeId = createNode({
            x,
            y,
            title,
            type: 'image',
            content: node.cropResultThumb || url,
            thumb: node.cropResultThumb || url,
            fullImage: url,
            imageRef: imageRef || node.imageRef || '',
            origW: w || null,
            origH: h || null,
            width: size.width,
            height: size.height,
            sourceKind: 'crop-output',
            fromAutoChain: true,
            deferRender: true
        });
    }

    if (newNodeId) {
        state.selectedNodes.clear();
        state.selectedNodes.add(newNodeId);
        markNodeDirty(node.id);
        markNodeDirty(newNodeId);
        commitCanvasEdit({}, { owner, node, edges: true, align: true });
        showToast('已输出裁剪图');
    }
    return newNodeId;
}

function bindCropNode(el, node) {
    const canvas = el.querySelector('.crop-canvas');
    if (!canvas) return;
    requestAnimationFrame(() => renderCropCanvas(canvas, node));

    el.querySelectorAll('.crop-mode-btn').forEach(btn => {
        btn.addEventListener('mousedown', e => e.stopPropagation());
        btn.addEventListener('click', e => {
            e.stopPropagation();
            node.cropMode = btn.dataset.cropMode || 'rect';
            clearCropNodeResult(node, '裁剪模式已更新');
            markNodeDirty(node.id);
            commitCanvasEdit({}, { edges: true });
            scheduleCropNodeOutputAfterEdit(node);
        });
    });

    const ratioMenu = el.querySelector('.crop-ratio-select-wrap');
    if (ratioMenu) {
        const trigger = ratioMenu.querySelector('.ai-param-trigger');
        const options = ratioMenu.querySelectorAll('.ai-param-option');
        
        if (trigger) {
            const openRatioMenu = () => {
                document.querySelectorAll('.ms-dropdown.show').forEach(dropdownEl => {
                    dropdownEl.classList.remove('show');
                    dropdownEl.closest('.node')?.classList.remove('model-dropdown-open');
                });
                document.querySelectorAll('.ai-param-menu.open').forEach(menu => {
                    if (menu !== ratioMenu) {
                        menu.classList.remove('open');
                        menu.closest('.node')?.classList.remove('param-dropdown-open');
                    }
                });
                ratioMenu.classList.add('open');
                el.classList.add('param-dropdown-open');
                requestAnimationFrame(() => window.KaguyaMotion?.enhanceDropdown?.(ratioMenu.querySelector('.ai-param-options'), '.ai-param-option'));
            };
            const closeRatioMenu = () => {
                ratioMenu.classList.remove('open');
                el.classList.remove('param-dropdown-open');
            };
            if (window.KaguyaDropdownHold?.bindTrigger) {
                window.KaguyaDropdownHold.bindTrigger({
                    trigger,
                    menuRoot: ratioMenu,
                    getPanel: () => ratioMenu.querySelector('.ai-param-options'),
                    itemSelector: '.ai-param-option',
                    isDisabled: () => !!trigger.disabled,
                    isOpen: () => ratioMenu.classList.contains('open'),
                    onBeforeMouseDown: () => {
                        if (typeof focusNodeSelection === 'function') focusNodeSelection(node.id);
                    },
                    open: openRatioMenu,
                    close: closeRatioMenu
                });
            } else {
                trigger.addEventListener('mousedown', () => {
                    if (typeof focusNodeSelection === 'function') focusNodeSelection(node.id);
                });
                trigger.addEventListener('click', e => {
                    e.stopPropagation();
                    if (ratioMenu.classList.contains('open')) closeRatioMenu();
                    else openRatioMenu();
                });
            }
        }
        
        options.forEach(option => {
            option.addEventListener('click', e => {
                e.stopPropagation();
                const nextVal = option.dataset.value || 'free';
                node.cropAspectRatio = nextVal;
                if (node.cropAspectRatio !== 'free') {
                    node.cropResolvedAspectRatio = node.cropAspectRatio;
                }
                clearCropNodeResult(node, '裁剪比例已更新');
                ratioMenu.classList.remove('open');
                el.classList.remove('param-dropdown-open');
                markNodeDirty(node.id);
                commitCanvasEdit({}, { edges: true });
                scheduleCropNodeOutputAfterEdit(node);
            });
        });
    }

    const clearBtn = el.querySelector('.crop-clear-btn');
    if (clearBtn) {
        clearBtn.addEventListener('mousedown', e => e.stopPropagation());
        clearBtn.addEventListener('click', e => {
            e.stopPropagation();
            delete node.userManualSize;
            node.height = 390;
            node.cropRect = null;
            node.cropBrushPaths = [];
            node.cropBrushEraserPaths = [];
            clearCropNodeResult(node, '已清空裁剪区域');
            window.syncAllNodeOrderedReferenceImages?.();
            markNodeDirty(node.id);
            commitCanvasEdit({}, { edges: true });
        });
    }

    const outputBtn = el.querySelector('.crop-output-btn');
    if (outputBtn) {
        outputBtn.addEventListener('mousedown', e => e.stopPropagation());
        outputBtn.addEventListener('click', e => {
            e.stopPropagation();
            delete node.userManualSize;
            outputBtn.disabled = true;
            outputBtn.textContent = '输出中';
            outputCropNodeAsImageNode(node).catch(error => {
                showToast(error.message || '输出失败');
            }).finally(() => {
                outputBtn.disabled = false;
                outputBtn.textContent = '输出';
            });
        });
    }

    el.querySelectorAll('.crop-tool-btn').forEach(btn => {
        btn.addEventListener('mousedown', e => e.stopPropagation());
        btn.addEventListener('click', e => {
            e.stopPropagation();
            node.cropBrushTool = btn.dataset.cropTool === 'eraser' ? 'eraser' : 'brush';
            markNodeDirty(node.id);
            commitCanvasEdit({ changedNodeIds: [node.id] }, { edges: true });
        });
    });

    const sizeInput = el.querySelector('.crop-brush-size-input');
    if (sizeInput) {
        sizeInput.addEventListener('mousedown', e => e.stopPropagation());
        sizeInput.addEventListener('input', e => {
            e.stopPropagation();
            const nextSize = Math.max(4, Math.min(360, Number(e.target.value) || 42));
            if ((node.cropBrushTool || 'brush') === 'eraser') node.cropEraserSize = nextSize;
            else node.cropBrushSize = nextSize;
            requestCropCanvasDraw(canvas, node);
        });
        sizeInput.addEventListener('change', e => {
            e.stopPropagation();
            clearCropNodeResult(node, (node.cropBrushTool || 'brush') === 'eraser' ? '橡皮擦大小已更新' : '画笔大小已更新');
            markNodeDirty(node.id);
            commitCanvasEdit({ changedNodeIds: [node.id] }, { edges: true });
            scheduleCropNodeOutputAfterEdit(node);
        });
    }

    const squareInput = el.querySelector('.crop-brush-square-input');
    if (squareInput) {
        squareInput.addEventListener('mousedown', e => e.stopPropagation());
        squareInput.addEventListener('change', e => {
            e.stopPropagation();
            node.cropBrushForceSquare = !!squareInput.checked;
            clearCropNodeResult(node, node.cropBrushForceSquare ? '画笔输出已设为 1:1' : '画笔输出已取消 1:1');
            markNodeDirty(node.id);
            commitCanvasEdit({ changedNodeIds: [node.id] }, { edges: true });
            scheduleCropNodeOutputAfterEdit(node);
        });
    }

    canvas.addEventListener('mousedown', e => {
        if (isCropNodeSelected(node)) e.stopPropagation();
    });
    canvas.addEventListener('pointermove', e => {
        const local = cropLocalPointFromEvent(canvas, e);
        canvas.__cropMouseLocalX = local.x;
        canvas.__cropMouseLocalY = local.y;
        updateCropCanvasCursor(canvas, node, e);
        if ((node.cropMode || 'rect') === 'brush' && isCropNodeSelected(node)) {
            requestCropCanvasDraw(canvas, node);
        }
    });
    canvas.addEventListener('pointerleave', () => {
        canvas.__cropMouseLocalX = null;
        canvas.__cropMouseLocalY = null;
        if ((node.cropMode || 'rect') === 'brush' && isCropNodeSelected(node)) {
            requestCropCanvasDraw(canvas, node);
        }
    });
    canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0 || !isCropNodeSelected(node)) return;
        const sourceInfo = getCropSourceImageInfo(node);
        if (!sourceInfo) {
            showToast('请先连接图片到裁剪节点');
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        canvas.setPointerCapture(e.pointerId);
        canvas.__cropPointerId = e.pointerId;
        canvas.__cropDidChange = false;
        activeCropPointerNodeIds.add(node.id);
        const localPoint = cropLocalPointFromEvent(canvas, e);
        const point = cropPointFromLocal(node, localPoint);
        if (!point) {
            canvas.__cropPointerId = null;
            activeCropPointerNodeIds.delete(node.id);
            try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
            return;
        }
        if ((node.cropMode || 'rect') === 'brush') {
            appendCropBrushPoint(node, point);
            canvas.__cropDragAction = 'brush';
            canvas.__cropDidChange = true;
        } else {
            const handle = getCropRectHandleAtPoint(node, localPoint);
            const inside = isPointInsideCropRect(node, point);
            canvas.__cropDragAction = handle ? 'resize' : (inside ? 'move' : 'draw');
            canvas.__cropDragHandle = handle;
            canvas.__cropDragStartPoint = point;
            canvas.__cropDragStartRect = node.cropRect ? normalizeCropRect(node.cropRect) : null;
            if (canvas.__cropDragAction === 'draw') {
                node.cropDragStart = point;
                node.cropRect = { x: point.x, y: point.y, w: 0.01, h: 0.01 };
                canvas.__cropDidChange = true;
            }
        }
        requestCropCanvasDraw(canvas, node);
    });
    canvas.addEventListener('pointermove', e => {
        if (canvas.__cropPointerId !== e.pointerId) return;
        e.preventDefault();
        const local = cropLocalPointFromEvent(canvas, e);
        canvas.__cropMouseLocalX = local.x;
        canvas.__cropMouseLocalY = local.y;
        const point = cropPointFromEvent(canvas, node, e);
        if (!point) return;
        let changed = false;
        if ((node.cropMode || 'rect') === 'brush') {
            pushCropBrushPoint(node, point);
            changed = true;
        } else if (canvas.__cropDragAction === 'move' && canvas.__cropDragStartRect && canvas.__cropDragStartPoint) {
            node.cropRect = moveCropRect(canvas.__cropDragStartRect, canvas.__cropDragStartPoint, point);
            changed = true;
        } else if (canvas.__cropDragAction === 'resize' && canvas.__cropDragStartRect && canvas.__cropDragStartPoint && canvas.__cropDragHandle) {
            node.cropRect = resizeCropRectFromHandle(
                canvas.__cropDragStartRect,
                canvas.__cropDragHandle,
                canvas.__cropDragStartPoint,
                point,
                node.cropAspectRatio,
                node.cropView?.sourceW,
                node.cropView?.sourceH
            );
            changed = true;
        } else if (node.cropDragStart) {
            node.cropRect = node.cropAspectRatio && node.cropAspectRatio !== 'free'
                ? getFixedAspectCropRectFromPoints(node.cropDragStart, point, node.cropAspectRatio, node.cropView?.sourceW, node.cropView?.sourceH)
                : getCropRectFromPoints(node.cropDragStart, point);
            changed = true;
        }
        if (changed) canvas.__cropDidChange = true;
        requestCropCanvasDraw(canvas, node);
    });
    const stopPointer = e => {
        if (canvas.__cropPointerId !== e.pointerId) return;
        e.preventDefault();
        const didChange = !!canvas.__cropDidChange;
        canvas.__cropPointerId = null;
        canvas.__cropDidChange = false;
        activeCropPointerNodeIds.delete(node.id);
        node.cropDragStart = null;
        canvas.__cropDragAction = '';
        canvas.__cropDragHandle = '';
        canvas.__cropDragStartPoint = null;
        canvas.__cropDragStartRect = null;
        canvas.__cropMouseLocalX = null;
        canvas.__cropMouseLocalY = null;
        canvas.style.cursor = (node.cropMode || 'rect') === 'brush' ? 'none' : canvas.style.cursor;
        if (didChange) {
            clearCropNodeResult(node, (node.cropMode || 'rect') === 'brush' ? ((node.cropBrushTool || 'brush') === 'eraser' ? '橡皮擦区域已更新，正在准备输出' : '画笔区域已更新，正在准备输出') : '裁剪区域已更新，正在准备输出');
            commitCanvasEdit({ changedNodeIds: [node.id] }, { node, nodes: false });
            scheduleCropNodeOutputAfterEdit(node);
        } else {
            requestCropCanvasDraw(canvas, node);
        }
    };
    canvas.addEventListener('pointerup', stopPointer);
    canvas.addEventListener('pointercancel', stopPointer);
}

function hashTextForSignature(text) {
    const value = String(text || '');
    let hash = 0;
    for (let i = 0; i < value.length; i++) hash = ((hash << 5) - hash + value.charCodeAt(i)) | 0;
    return Math.abs(hash).toString(36);
}

function getStitchInputs(node) {
    const inputs = getInputNodesForNode(node);
    const cropNode = inputs.find(input => input && input.type === 'crop' && input.cropMeta && input.cropResultUrl);
    const patchCandidates = inputs.filter(input => input && input !== cropNode && (input.type === 'preview' || getNodeOutputImageUrl(input)));
    const patchNode = patchCandidates.find(input => input.type === 'preview') || patchCandidates[0] || null;
    const patchWaiting = !!(patchNode && patchNode.type === 'preview' && patchNode.isGenerating);
    const patchUrl = patchNode && !patchWaiting ? getNodeOutputImageUrl(patchNode) : '';
    return { cropNode: cropNode || null, patchNode, patchUrl, patchWaiting };
}

function getStitchInputSignature(node) {
    const { cropNode, patchUrl } = getStitchInputs(node);
    if (!cropNode || !patchUrl) return '';
    const meta = cropNode.cropMeta || {};
    return [
        cropNode.id,
        hashTextForSignature(cropNode.cropResultUrl || ''),
        hashTextForSignature(patchUrl),
        meta.mode,
        meta.x,
        meta.y,
        meta.w,
        meta.h,
        meta.originalW,
        meta.originalH,
        hashTextForSignature(JSON.stringify(meta.brushPaths || [])),
        hashTextForSignature(JSON.stringify(meta.eraserPaths || [])),
        getStitchFeatherRadius(node, meta.w, meta.h)
    ].join('|');
}

const stitchRequests = new WeakMap();

async function updateStitchNodeOutput(node) {
    const request = {};
    stitchRequests.set(node, request);
    try {
        return await composeStitchImage(node, request);
    } catch (error) {
        if (stitchRequests.get(node) !== request) return '';
        throw error;
    } finally {
        if (stitchRequests.get(node) === request) {
            stitchRequests.delete(node);
            node.isStitching = false;
        }
    }
}

async function composeStitchImage(node, request) {
    const { cropNode, patchNode, patchUrl, patchWaiting } = getStitchInputs(node);
    if (!cropNode || !cropNode.cropMeta) throw new Error('请连接裁剪节点');
    if (patchWaiting) throw new Error('等待预览节点完成');
    if (!patchNode || !patchUrl) throw new Error('请连接绘图成功后的预览节点');
    const meta = cropNode.cropMeta;
    node.isStitching = true;
    node.stitchStatus = '正在拼回...';
    const owner = CanvasDocument.active;
    const originalNode = meta.originalNodeId ? owner.findNode(meta.originalNodeId) : null;
    const signature = getStitchInputSignature(node);
    const cropUrl = cropNode.cropResultUrl;
    const original = originalNode && getNodeOutputImageUrl(originalNode);
    const sources = getInputNodesForNode(node, owner);
    const feather = node.stitchFeatherRadius;
    const unchanged = [originalNode, patchNode].filter(Boolean).map(source => {
        const item = source.type === 'preview' ? getPreviewActiveImage(source) : source;
        const ref = item?.imageRef, url = item?.url, content = item?.content;
        return () => owner.owns(source) && (source.type !== 'preview' ||
            (!source.isGenerating && getPreviewActiveImage(source) === item)) &&
            item?.imageRef === ref && item?.url === url && item?.content === content;
    });
    const current = () => {
        if (stitchRequests.get(node) !== request || !canFinishImageOutput(owner, node)) return false;
        if (!owner.isCurrent(node)) {
            const inputs = getInputNodesForNode(node, owner);
            return inputs.length === sources.length && inputs.every((source, i) => source === sources[i]) &&
                cropNode.cropMeta === meta && cropNode.cropResultUrl === cropUrl &&
                node.stitchFeatherRadius === feather && unchanged.every(check => check());
        }
        const live = getStitchInputs(node);
        return live.cropNode === cropNode && live.patchNode === patchNode && live.patchUrl === patchUrl &&
            cropNode.cropMeta === meta && cropNode.cropResultUrl === cropUrl && signature === getStitchInputSignature(node) &&
            (!meta.originalNodeId || owner.nodes.find(item => item.id === meta.originalNodeId) === originalNode) &&
            (!originalNode || getNodeOutputImageUrl(originalNode) === original);
    };
    const stale = () => {
        if (stitchRequests.get(node) === request) node.stitchStatus = '输入或画布已变化，请重新拼回';
        return '';
    };
    // 在切页前一起绑定原图与补丁，不能从新画布按同一编号补读。
    const read = async (source, fallback) => {
        if (source && typeof getNodeOutputImageUrlAsync === 'function') {
            try { return await getNodeOutputImageUrlAsync(source, owner) || fallback; } catch (_) {}
        }
        return fallback;
    };
    const [originalUrl, fullPatchUrl] = await Promise.all([
        read(originalNode, original || meta.originalUrl), read(patchNode, patchUrl)
    ]);
    if (!current()) return stale();
    if (!originalUrl) throw new Error('找不到裁剪前原图');
    const [originalImg, patchImg] = await Promise.all([
        loadCropImage(originalUrl),
        loadCropImage(fullPatchUrl)
    ]);
    if (!current()) return stale();
    const canvas = document.createElement('canvas');
    canvas.width = meta.originalW || (originalImg.naturalWidth || originalImg.width);
    canvas.height = meta.originalH || (originalImg.naturalHeight || originalImg.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(originalImg, 0, 0, canvas.width, canvas.height);
    const featherRadius = getStitchFeatherRadius(node, meta.w, meta.h);
    const patchCanvas = document.createElement('canvas');
    patchCanvas.width = meta.w;
    patchCanvas.height = meta.h;
    const patchCtx = patchCanvas.getContext('2d');
    patchCtx.imageSmoothingEnabled = true;
    patchCtx.imageSmoothingQuality = 'high';
    patchCtx.drawImage(patchImg, 0, 0, meta.w, meta.h);
    applyStitchFeatherMask(patchCtx, meta, meta.w, meta.h, featherRadius);
    ctx.drawImage(patchCanvas, meta.x, meta.y);
    const result = canvas.toDataURL('image/png');
    NodeRegistry.replaceOutput(node, result, canvas.width, canvas.height);
    node.stitchStatus = `已拼回 ${formatResolution(canvas.width, canvas.height)}${featherRadius ? ` · 羽化${featherRadius}px` : ''}`;
    node.stitchInputSignature = signature;

    // 自动为拼回超清原图注册工作区 imageRef
    if (node.stitchResultUrl && typeof window.registerWorkspaceImageBlobFromUrl === 'function') {
        const output = node.stitchResultUrl;
        window.registerWorkspaceImageBlobFromUrl(output, {
            prefix: 'stitch', resources: owner.imageResources,
            filename: `${node.title || '拼回'}.png`
        }).then(ref => {
            if (ref && node.stitchResultUrl === output && canFinishImageOutput(owner, node)) node.imageRef = ref;
        }).catch(() => {});
    }

    return node.stitchResultUrl;
}

function bindStitchNode(el, node) {
    const owner = CanvasDocument.active;
    const runBtn = el.querySelector('.stitch-run-btn');
    const run = (manual = false, outputToFolder = true) => {
        if (!owner.isCurrent(node)) return;
        delete node.userManualSize;
        const outputs = captureCropOutputFolders(owner, node, outputToFolder);
        updateStitchNodeOutput(node).then(async url => {
            if (!canFinishImageOutput(owner, node)) return;
            if (!url) {
                if (node.isStitching || !owner.isCurrent(node)) return;
                if (manual) showToast(node.stitchStatus);
                markNodeDirty(node.id);
                renderNodes();
                return;
            }
            if (node.stitchResultUrl !== url) return;
            if (manual) canvasTabs.recordChange(owner, { changedNodeIds: [node.id] });
            const current = () => canFinishImageOutput(owner, node) && node.stitchResultUrl === url;
            const failures = outputs.length ? await saveCropOutput(owner, node, outputs, url, 'stitch', current) : 0;
            if (!current()) return;
            if (owner.isCurrent(node)) markNodeDirty(node.id);
            commitCanvasEdit({}, { owner, node, edges: true, record: false });
            if (manual && !failures) showToast('已拼回原图', 'success');
        }).catch(error => {
            if (!owner.isCurrent(node) || node.isStitching) return;
            node.stitchStatus = error.message || '拼回失败';
            markNodeDirty(node.id);
            renderNodes();
            if (manual) showToast(node.stitchStatus);
        });
    };
    if (runBtn) {
        runBtn.addEventListener('mousedown', e => e.stopPropagation());
        runBtn.addEventListener('click', e => {
            e.stopPropagation();
            run(true);
        });
    }

    const featherInput = el.querySelector('.stitch-feather-input');
    if (featherInput) {
        featherInput.addEventListener('mousedown', e => e.stopPropagation());
        featherInput.addEventListener('input', e => {
            e.stopPropagation();
            node.stitchFeatherRadius = Math.max(0, Math.min(128, Math.round(Number(e.target.value) || 0)));
            const valueEl = el.querySelector('.stitch-feather-value');
            if (valueEl) valueEl.textContent = `${node.stitchFeatherRadius}px`;
        });
        featherInput.addEventListener('change', e => {
            e.stopPropagation();
            node.stitchFeatherRadius = Math.max(0, Math.min(128, Math.round(Number(e.target.value) || 0)));
            node.stitchInputSignature = '';
            markNodeDirty(node.id);
            commitCanvasEdit({ changedNodeIds: [node.id] }, { owner, node, nodes: false });
            run(false);
        });
    }

    const signature = getStitchInputSignature(node);
    if (signature && signature !== node.stitchInputSignature && !node.isStitching) {
        setTimeout(() => {
            if (!node.isStitching && signature === getStitchInputSignature(node) && signature !== node.stitchInputSignature) {
                run(false, false);
            }
        }, 0);
    }
}

function refreshConnectedStitchNodesForSource(sourceNodeId) {
    const owner = CanvasDocument.active;
    if (!sourceNodeId || !owner) return;
    const stitchNodes = owner.edges
        .filter(edge => edge.source === sourceNodeId)
        .map(edge => owner.nodes.find(item => item.id === edge.target && item.type === 'stitch'))
        .filter(Boolean);
    stitchNodes.forEach(stitchNode => {
        const inputs = getStitchInputs(stitchNode);
        markNodeDirty(stitchNode.id);
        if (inputs.patchWaiting) {
            stitchNode.stitchStatus = '等待预览完成';
            return;
        }
        if (inputs.patchNode && !inputs.patchUrl) {
            stitchNode.stitchStatus = '等待预览图片';
            return;
        }
        const signature = getStitchInputSignature(stitchNode);
        if (signature && signature !== stitchNode.stitchInputSignature && !stitchNode.isStitching) {
            updateStitchNodeOutput(stitchNode).then(url => {
                if (!owner.isCurrent(stitchNode) || stitchNode.isStitching) return;
                markNodeDirty(stitchNode.id);
                commitCanvasEdit({ changedNodeIds: [stitchNode.id] }, {
                    owner, node: stitchNode, edges: true, record: !!url && stitchNode.stitchResultUrl === url
                });
            }).catch(error => {
                if (!owner.isCurrent(stitchNode) || stitchNode.isStitching) return;
                stitchNode.stitchStatus = error.message || '拼回失败';
                markNodeDirty(stitchNode.id);
                renderNodes();
            });
        }
    });
}

window.hasCropSelection = hasCropSelection;
window.restoreCropSelection = restoreCropSelection;
window.getCropSourceImageInfo = getCropSourceImageInfo;
window.CROP_ASPECT_RATIO_OPTIONS = CROP_ASPECT_RATIO_OPTIONS;
window.getCropResolvedAspectRatio = getCropResolvedAspectRatio;
window.syncCropSourceSignature = syncCropSourceSignature;
window.updateCropNodeOutput = updateCropNodeOutput;
window.cancelScheduledCropNodeOutput = cancelScheduledCropNodeOutput;
window.runCropNodeOutput = runCropNodeOutput;
window.scheduleCropNodeOutput = scheduleCropNodeOutput;
window.outputCropNodeAsImageNode = outputCropNodeAsImageNode;
window.bindCropNode = bindCropNode;
window.getStitchInputs = getStitchInputs;
window.updateStitchNodeOutput = updateStitchNodeOutput;
window.bindStitchNode = bindStitchNode;
window.refreshConnectedStitchNodesForSource = refreshConnectedStitchNodesForSource;

// === 自动在失去焦点时完成裁剪 ===
let previouslySelectedCrops = new Set();

function checkCropNodeSelectionDeselected() {
    if (!window.state || !Array.isArray(state.nodes)) return;
    const selected = new Set(state.nodes.filter(node => node.type === 'crop' && state.selectedNodes?.has(node.id)));
    for (const node of previouslySelectedCrops) {
        if (selected.has(node) || !state.nodes.includes(node)) continue;
        const task = scheduledCropOutputTasks.get(node);
        // 失焦只提前执行本次编辑的待处理任务。单纯查看和切换画布不产生新输出。
        if (task && hasCropSelection(node) && getCropSourceImageInfo(node)) {
            runCropNodeOutput(node, { recordHistory: true, showErrors: false, outputToFolder: task.outputToFolder }).catch(() => {});
        }
    }
    previouslySelectedCrops = selected;
}

// 优先注册到安全业务事件总线，彻底消除对全局 window.onNodeSelectionChange 的猴子补丁劫持
if (window.CanvasBus && typeof window.CanvasBus.on === 'function') {
    window.CanvasBus.on('node:selection-changed', checkCropNodeSelectionDeselected);
} else {
    const oldOnSelectionChange = window.onNodeSelectionChange;
    window.onNodeSelectionChange = () => {
        if (typeof oldOnSelectionChange === 'function') {
            try { oldOnSelectionChange(); } catch (e) { console.error(e); }
        }
        checkCropNodeSelectionDeselected();
    };
}
