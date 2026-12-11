// === 节点渲染逻辑 ===
const NODE_ICON_MAP = {
    'ai': '<svg class="svg-icon" viewBox="0 0 24 24"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>',
    'preview': '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
    'text': '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><line x1="10" y1="9" x2="8" y2="9"/></svg>',
    'image': '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
    'imageProcessor': '<svg class="svg-icon" viewBox="0 0 24 24"><line x1="21" y1="4" x2="14" y2="4"/><line x1="10" y1="4" x2="3" y2="4"/><line x1="21" y1="12" x2="12" y2="12"/><line x1="8" y1="12" x2="3" y2="12"/><line x1="21" y1="20" x2="16" y2="20"/><line x1="12" y1="20" x2="3" y2="20"/><line x1="14" y1="2" x2="14" y2="6"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="16" y1="18" x2="16" y2="22"/></svg>',
    'parallel': '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M6 9v12"/><path d="M18 9v6"/><path d="M9 6h6"/></svg>',
    'folder': '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
    'compare': '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/><polyline points="8 10 6 12 8 14"/><polyline points="16 10 18 12 16 14"/></svg>',
    'chat': '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    'crop': '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/></svg>',
    'stitch': '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="8" height="18" x="3" y="3" rx="1"/><rect width="8" height="18" x="13" y="3" rx="1"/><path d="M11 9h2"/><path d="M11 15h2"/></svg>',
    'sketch': '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M18.375 2.625a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z"/></svg>',
    'camera': '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>',
    'default': '<svg class="svg-icon" viewBox="0 0 24 24"><path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>'
};
const NODE_RENDER_BUFFER = 800;
const NODE_LIGHT_RENDER_ZOOM = 0.18;
const NODE_LIGHT_RENDER_THRESHOLDS = [
    { count: 160, zoom: 0.32 },
    { count: 100, zoom: 0.24 }
];
let renderNodesRAF = null;
let pendingRenderNodesOptions = null;
let folderRefThumbObserver = null;
const folderRefThumbLoading = new Set();
const imageCanvasThumbLoading = new Set();
const previewCanvasThumbLoading = new Set();
const stitchCanvasThumbLoading = new Set();

const CANVAS_THUMBNAIL_MAX_CONCURRENCY = Math.min(8, Math.max(3, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? Math.floor(navigator.hardwareConcurrency / 2) : 4)));
let activeCanvasThumbnailWorkers = 0;
const pendingCanvasThumbnailQueue = [];

function runCanvasThumbnailJob(taskFn) {
    return new Promise((resolve, reject) => {
        const execute = async () => {
            activeCanvasThumbnailWorkers++;
            try {
                const res = await taskFn();
                resolve(res);
            } catch (err) {
                reject(err);
            } finally {
                activeCanvasThumbnailWorkers--;
                if (pendingCanvasThumbnailQueue.length > 0) {
                    const next = pendingCanvasThumbnailQueue.shift();
                    if (typeof next === 'function') next();
                }
            }
        };
        if (activeCanvasThumbnailWorkers < CANVAS_THUMBNAIL_MAX_CONCURRENCY) {
            execute();
        } else {
            pendingCanvasThumbnailQueue.push(execute);
        }
    });
}

function getCanvasThumbnailLoadingCount() {
    return imageCanvasThumbLoading.size + previewCanvasThumbLoading.size + stitchCanvasThumbLoading.size;
}
window.getCanvasThumbnailLoadingCount = getCanvasThumbnailLoadingCount;

window.thumbnailCache = window.thumbnailCache || new Map();

function addToThumbnailCache(key, value) {
    if (!key || !value || typeof key !== 'string') return;
    const cache = window.thumbnailCache;
    if (!cache) return;
    if (cache.size >= 300 && !cache.has(key)) {
        const firstKey = cache.keys().next().value;
        if (firstKey !== undefined) {
            const evicted = cache.get(firstKey);
            cache.delete(firstKey);
            // 被淘汰的缩略图若是 Blob URL，必须显式释放，否则底层位图内存无法回收
            if (typeof evicted === 'string' && evicted.startsWith('blob:') && evicted !== value) {
                try { URL.revokeObjectURL(evicted); } catch (err) { /* URL 已失效时无需处理 */ }
            }
        }
    }
    cache.set(key, value);
}
window.addToThumbnailCache = addToThumbnailCache;

window.NODE_LIGHT_RENDER_ZOOM = NODE_LIGHT_RENDER_ZOOM;

const GPT_IMAGE_RATIO_SIZES = {
    'Auto': [
        { value: 'Auto', label: '自动' }
    ],
    '1:1': [
        { value: 'Auto', label: '自动' },
        { value: '1024x1024', label: '1024 x 1024 (小)' },
        { value: '2048x2048', label: '2048 x 2048 (中)' },
        { value: '2880x2880', label: '2880 x 2880 (大)' }
    ],
    '2:3': [
        { value: 'Auto', label: '自动' },
        { value: '1024x1536', label: '1024 x 1536 (小)' },
        { value: '1344x2016', label: '1344 x 2016 (中)' },
        { value: '2336x3504', label: '2336 x 3504 (大)' }
    ],
    '3:2': [
        { value: 'Auto', label: '自动' },
        { value: '1536x1024', label: '1536 x 1024 (小)' },
        { value: '2016x1344', label: '2016 x 1344 (中)' },
        { value: '3504x2336', label: '3504 x 2336 (大)' }
    ],
    '3:4': [
        { value: 'Auto', label: '自动' },
        { value: '1152x1536', label: '1152 x 1536 (小)' },
        { value: '1536x2048', label: '1536 x 2048 (中)' },
        { value: '2448x3264', label: '2448 x 3264 (大)' }
    ],
    '4:3': [
        { value: 'Auto', label: '自动' },
        { value: '1536x1152', label: '1536 x 1152 (小)' },
        { value: '2048x1536', label: '2048 x 1536 (中)' },
        { value: '3264x2448', label: '3264 x 2448 (大)' }
    ],
    '4:5': [
        { value: 'Auto', label: '自动' },
        { value: '1024x1280', label: '1024 x 1280 (小)' },
        { value: '1536x1920', label: '1536 x 1920 (中)' },
        { value: '2560x3200', label: '2560 x 3200 (大)' }
    ],
    '5:4': [
        { value: 'Auto', label: '自动' },
        { value: '1280x1024', label: '1280 x 1024 (小)' },
        { value: '1920x1536', label: '1920 x 1536 (中)' },
        { value: '3200x2560', label: '3200 x 2560 (大)' }
    ],
    '9:16': [
        { value: 'Auto', label: '自动' },
        { value: '864x1536', label: '864 x 1536 (小)' },
        { value: '1152x2048', label: '1152 x 2048 (中)' },
        { value: '2160x3840', label: '2160 x 3840 (大)' }
    ],
    '16:9': [
        { value: 'Auto', label: '自动' },
        { value: '1536x864', label: '1536 x 864 (小)' },
        { value: '2048x1152', label: '2048 x 1152 (中)' },
        { value: '3840x2160', label: '3840 x 2160 (大)' }
    ],
    '21:9': [
        { value: 'Auto', label: '自动' },
        { value: '1568x672', label: '1568 x 672 (小)' },
        { value: '2016x864', label: '2016 x 864 (中)' },
        { value: '3808x1632', label: '3808 x 1632 (大)' }
    ]
};
window.GPT_IMAGE_RATIO_SIZES = GPT_IMAGE_RATIO_SIZES;

function getNodeRenderWorldRect() {
    const zoom = Math.max(Number(state.zoom) || 1, 0.0001);
    const left = -state.panX / zoom;
    const top = -state.panY / zoom;
    const right = (window.innerWidth - state.panX) / zoom;
    const bottom = (window.innerHeight - state.panY) / zoom;
    return {
        x: left,
        y: top,
        left,
        top,
        right,
        bottom,
        w: right - left,
        h: bottom - top
    };
}

function getNodeRenderSize(node) {
    const fallbackSizes = {
        ai: { w: 560, h: 570 },
        text: { w: 340, h: 300 },
        preview: { w: 380, h: 300 },
        chat: { w: 500, h: 460 },
        parallel: { w: 200, h: 180 },
        folder: { w: 340, h: 200 },
        compare: { w: 400, h: 340 },
        crop: { w: 420, h: 390 },
        stitch: { w: 360, h: 310 },
        imageProcessor: { w: 760, h: 460 },
        sketch: { w: 320, h: 240 },
        image: { w: 300, h: 300 }
    };
    const fallback = fallbackSizes[node.type] || { w: 300, h: 300 };
    return {
        w: Number(node.width) || fallback.w,
        h: Number(node.height) || fallback.h
    };
}

function shouldRenderNodeInViewport(node, rect) {
    return true;
}

function getNodeLightRenderZoom() {
    const nodeCount = Array.isArray(state.nodes) ? state.nodes.length : 0;
    const matched = NODE_LIGHT_RENDER_THRESHOLDS.find(item => nodeCount >= item.count);
    return matched ? matched.zoom : NODE_LIGHT_RENDER_ZOOM;
}

function shouldUseLightNodeRender() {
    return false;
}

window.getNodeLightRenderZoom = getNodeLightRenderZoom;
window.shouldUseLightNodeRender = shouldUseLightNodeRender;

function requestRenderNavigatorUpdate() {
    if (typeof scheduleNavigatorUpdate === 'function') scheduleNavigatorUpdate();
    else if (typeof updateNavigator === 'function') updateNavigator();
}

// === 视口边界动态裁剪与动画休眠引擎 (工业级节能标准) ===
function updateNodesViewportVisibility() {
    if (!window.state || !Array.isArray(window.state.nodes) || !window.state.nodes.length) return;
    if (typeof window.screenToWorld !== 'function') return;

    const PADDING = 280; // 宽裕的缓冲区，确保平移边缘不露馅
    const tl = window.screenToWorld(-PADDING, -PADDING);
    const br = window.screenToWorld(window.innerWidth + PADDING, window.innerHeight + PADDING);
    const viewLeft = Math.min(tl.x, br.x);
    const viewTop = Math.min(tl.y, br.y);
    const viewRight = Math.max(tl.x, br.x);
    const viewBottom = Math.max(tl.y, br.y);

    const nodes = window.state.nodes;
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const el = document.getElementById(node.id);
        if (!el) continue;

        const w = Number(node.width) || 380;
        const h = Number(node.height) || 300;
        const x = Number(node.x) || 0;
        const y = Number(node.y) || 0;

        const isOffscreen = (x + w < viewLeft || x > viewRight || y + h < viewTop || y > viewBottom);
        if (el.classList.contains('node-offscreen') !== isOffscreen) {
            el.classList.toggle('node-offscreen', isOffscreen);
        }
    }
}
window.updateNodesViewportVisibility = updateNodesViewportVisibility;

function normalizeCanvasImageUrl(value) {
    return String(value || '').trim();
}

function getWorkspaceImageFullUrl(imageRef) {
    if (!imageRef || typeof getWorkspaceImageUrl !== 'function') return '';
    return getWorkspaceImageUrl(imageRef) || '';
}

function getCanvasPreviewImageSizeLimit() {
    const quality = window.appSettings?.canvasImageQuality;
    if (quality === 'original') return 99999;
    return Math.max(1, Number(window.CANVAS_PREVIEW_IMAGE_SIZE) || 420);
}

function isSafeCanvasThumbnailUrl(candidate, fullCandidates = [], options = {}) {
    const value = normalizeCanvasImageUrl(candidate);
    if (!value) return '';
    if (value.startsWith('data:image/svg+xml')) return value;
    const fullSet = new Set(fullCandidates.map(normalizeCanvasImageUrl).filter(Boolean));
    if (fullSet.has(value)) {
        if (options && Number(options.origW) > 0 && Number(options.origH) > 0) {
            const limit = getCanvasPreviewImageSizeLimit();
            if (Number(options.origW) <= limit && Number(options.origH) <= limit) {
                return value;
            }
        }
        if (value.startsWith('data:image/') && value.length < 350000) {
            return value;
        }
        return '';
    }
    return value;
}

function hasTaggedCanvasPreviewThumb(source) {
    const size = Number(source?.canvasThumbMaxSize || 0) || 0;
    return size > 0 && size === getCanvasPreviewImageSizeLimit();
}

function getImageNodeFullCandidates(node) {
    if (!node) return [];
    return [node.fullImage, node.original, getWorkspaceImageFullUrl(node.imageRef)].filter(Boolean);
}

function getImageNodeFullUrl(node) {
    if (!node) return '';
    return getWorkspaceImageFullUrl(node.imageRef) || node.fullImage || node.original || node.content || node.thumb || '';
}

function getImageNodeDisplayUrl(node) {
    if (!node) return '';
    if (window.appSettings?.canvasImageQuality === 'original') {
        return getImageNodeFullUrl(node);
    }
    const fullCandidates = getImageNodeFullCandidates(node);
    const sizeOpt = { origW: node.origW, origH: node.origH };
    let thumb = isSafeCanvasThumbnailUrl(node.thumb, fullCandidates, sizeOpt)
        || isSafeCanvasThumbnailUrl(node.content, fullCandidates, sizeOpt)
        || '';
    if (!thumb) {
        const fullUrl = getImageNodeFullUrl(node);
        if (fullUrl && window.thumbnailCache && window.thumbnailCache.has(fullUrl)) {
            const cached = window.thumbnailCache.get(fullUrl);
            if (cached) {
                node.thumb = cached;
                node.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
                thumb = cached;
            }
        }
    }
    if (thumb && !hasTaggedCanvasPreviewThumb(node)) {
        // 若存在旧版/跨版本缩略图但未打当前尺寸 Tag 标记，自动补齐 tag 并保护现有 thumb 绝不硬截断为 ''
        node.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
    }
    return thumb;
}

function getPreviewResultFullUrl(res) {
    if (!res) return '';
    const packedUrl = getWorkspaceImageFullUrl(res.imageRef);
    if (packedUrl) return packedUrl;
    return res.originalUrl || res.fullImage || res.url || res.thumb || '';
}

function getPreviewResultFullCandidates(res) {
    if (!res) return [];
    return [getPreviewResultFullUrl(res), res.url, res.originalUrl, res.fullImage, getWorkspaceImageFullUrl(res.imageRef)].filter(Boolean);
}

function getPreviewResultDisplayUrl(res, node) {
    if (!res) return '';
    if (window.appSettings?.canvasImageQuality === 'original') {
        return getPreviewResultFullUrl(res) || res.url || res.originalUrl || '';
    }
    const sizeOpt = { origW: res.origW || res.width, origH: res.origH || res.height };
    let thumb = isSafeCanvasThumbnailUrl(res.thumb, getPreviewResultFullCandidates(res), sizeOpt);
    if (!thumb) {
        const fullUrl = getPreviewResultFullUrl(res);
        if (fullUrl && window.thumbnailCache && window.thumbnailCache.has(fullUrl)) {
            const cached = window.thumbnailCache.get(fullUrl);
            if (cached) {
                res.thumb = cached;
                res.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
                thumb = cached;
            }
        }
    }
    if (thumb && !hasTaggedCanvasPreviewThumb(res)) {
        // 若存在缩略图但缺失 Tag 标记，补齐 tag 并兜底保留显示，防止渲染变为空白
        res.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
    }
    return thumb;
}

function scheduleImageNodeCanvasThumbnail(node) {
    if (!node || !node.id || typeof buildCanvasPreviewImage !== 'function') return;
    const fullUrl = getImageNodeFullUrl(node);
    const sizeOpt = { origW: node.origW, origH: node.origH };
    if (!fullUrl || isSafeCanvasThumbnailUrl(node.thumb, getImageNodeFullCandidates(node), sizeOpt)) return;
    if (typeof window.thumbnailCache?.get === 'function' && window.thumbnailCache.has(fullUrl)) {
        const cached = window.thumbnailCache.get(fullUrl);
        if (cached) {
            node.content = cached;
            node.thumb = cached;
            node.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
            return;
        }
    }
    const key = `${node.id}:${fullUrl}`;
    if (imageCanvasThumbLoading.has(key)) return;
    imageCanvasThumbLoading.add(key);
    window.updateCanvasStatus?.();
    runCanvasThumbnailJob(async () => {
        const latest = state.nodes.find(item => item.id === node.id);
        if (!latest) return;
        const latestFullUrl = getImageNodeFullUrl(latest);
        const thumb = await buildCanvasPreviewImage(latestFullUrl);
        const latestSizeOpt = { origW: latest.origW, origH: latest.origH };
        let safeThumb = isSafeCanvasThumbnailUrl(thumb, getImageNodeFullCandidates(latest), latestSizeOpt);
        if (!safeThumb && thumb && (thumb.startsWith('data:image/') || thumb.startsWith('blob:'))) {
            safeThumb = thumb;
        }
        if (!safeThumb) return;
        latest.content = safeThumb;
        latest.thumb = safeThumb;
        latest.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
        if (latestFullUrl) addToThumbnailCache(latestFullUrl, safeThumb);
        latest.imageAutoFitSignature = latest.imageAutoFitSignature || (typeof getImageAutoFitSignature === 'function' ? getImageAutoFitSignature(safeThumb, latest.origW, latest.origH) : '');
        markNodeDirty(latest.id);
        renderNodes();
        requestRenderNavigatorUpdate();
    }).catch(() => {
        const latest = state.nodes.find(item => item.id === node.id);
        if (latest && (latest.thumb || latest.content)) {
            latest.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
        }
    }).finally(() => {
        imageCanvasThumbLoading.delete(key);
        window.updateCanvasStatus?.();
    });
}

function schedulePreviewResultCanvasThumbnail(node, resultIndex) {
    if (!node || !node.id || typeof buildCanvasPreviewImage !== 'function') return;
    const res = Array.isArray(node.results) ? node.results[resultIndex] : null;
    const sizeOpt = res ? { origW: res.origW || res.width, origH: res.origH || res.height } : {};
    if (!res || res.type !== 'image' || isSafeCanvasThumbnailUrl(res.thumb, getPreviewResultFullCandidates(res), sizeOpt)) return;
    const fullUrl = getPreviewResultFullUrl(res) || res.url || res.originalUrl || '';
    if (!fullUrl) return;
    const key = `${node.id}:${resultIndex}:${fullUrl}`;
    if (previewCanvasThumbLoading.has(key)) return;
    previewCanvasThumbLoading.add(key);
    window.updateCanvasStatus?.();
    runCanvasThumbnailJob(async () => {
        const latest = state.nodes.find(item => item.id === node.id);
        const latestRes = latest && Array.isArray(latest.results) ? latest.results[resultIndex] : null;
        if (!latestRes || latestRes.type !== 'image') return;
        const latestFullUrl = getPreviewResultFullUrl(latestRes) || latestRes.url || latestRes.originalUrl || '';
        const thumb = await buildCanvasPreviewImage(latestFullUrl);
        const latestSizeOpt = { origW: latestRes.origW || latestRes.width, origH: latestRes.origH || latestRes.height };
        let safeThumb = isSafeCanvasThumbnailUrl(thumb, getPreviewResultFullCandidates(latestRes), latestSizeOpt);
        if (!safeThumb && thumb && (thumb.startsWith('data:image/') || thumb.startsWith('blob:'))) {
            safeThumb = thumb;
        }
        if (!safeThumb) return;
        latestRes.thumb = safeThumb;
        latestRes.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
        if (latestFullUrl) addToThumbnailCache(latestFullUrl, safeThumb);
        markNodeDirty(latest.id);
        renderNodes();
        requestRenderNavigatorUpdate();
    }).catch(() => {
        const latest = state.nodes.find(item => item.id === node.id);
        const latestRes = latest && Array.isArray(latest.results) ? latest.results[resultIndex] : null;
        if (latestRes && (latestRes.thumb || latestRes.url)) {
            latestRes.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
        }
    }).finally(() => {
        previewCanvasThumbLoading.delete(key);
        window.updateCanvasStatus?.();
    });
}

function scheduleNodeResultCanvasThumbnail(node, fullUrl, thumbField, loadingSet) {
    if (!node || !node.id || !fullUrl || !thumbField || typeof buildCanvasPreviewImage !== 'function') return;
    const key = `${node.id}:${thumbField}:${fullUrl}`;
    if (loadingSet.has(key)) return;
    loadingSet.add(key);
    window.updateCanvasStatus?.();
    runCanvasThumbnailJob(async () => {
        const latest = state.nodes.find(item => item.id === node.id);
        if (!latest) return;
        const latestFullUrl = latest.stitchResultUrl || latest.cropResultUrl || latest.processorResultUrl || fullUrl;
        const thumb = await buildCanvasPreviewImage(latestFullUrl);
        const latestSizeOpt = {
            origW: latest.cropResultOrigW || latest.stitchResultOrigW || latest.processorResultOrigW,
            origH: latest.cropResultOrigH || latest.stitchResultOrigH || latest.processorResultOrigH
        };
        let safeThumb = isSafeCanvasThumbnailUrl(thumb, [latestFullUrl], latestSizeOpt);
        if (!safeThumb && thumb && (thumb.startsWith('data:image/') || thumb.startsWith('blob:'))) {
            safeThumb = thumb;
        }
        if (!safeThumb) return;
        latest[thumbField] = safeThumb;
        latest[`${thumbField}MaxSize`] = getCanvasPreviewImageSizeLimit();
        if (latestFullUrl) addToThumbnailCache(latestFullUrl, safeThumb);
        markNodeDirty(latest.id);
        renderNodes();
        requestRenderNavigatorUpdate();
    }).catch(() => {}).finally(() => {
        loadingSet.delete(key);
        window.updateCanvasStatus?.();
    });
}

function hasImageSketchEdit(source) {
    return !!(source && (source.imageSketch || source.sourceQuality === 'image-sketch'));
}

function buildImageEditedBadge(source) {
    return hasImageSketchEdit(source)
        ? '<span class="img-edited-badge" title="已使用草图编辑">已编辑</span>'
        : '';
}

function getNodeCanvasDisplayImageUrl(node) {
    if (!node) return '';
    if (node.type === 'image' || node.type === 'sketch') return getImageNodeDisplayUrl(node);
    if (node.type === 'preview') {
        const items = getPreviewImageItems(node);
        if (!items.length) return '';
        const active = items.find(item => item.index === node.activePreviewIndex) || items[0];
        return getPreviewResultDisplayUrl(active.res, node);
    }
    if (node.type === 'folder') {
        const firstImage = typeof getFolderNodeImageRefs === 'function' ? getFolderNodeImageRefs(node)[0] : null;
        return firstImage ? (firstImage.thumb || '') : '';
    }
    if (node.type === 'crop') {
        const sizeOpt = { origW: node.cropResultOrigW, origH: node.cropResultOrigH };
        let thumb = isSafeCanvasThumbnailUrl(node.cropResultThumb, [node.cropResultUrl], sizeOpt) || '';
        if (!thumb && node.cropResultUrl) {
            if (window.thumbnailCache && window.thumbnailCache.has(node.cropResultUrl)) {
                const cached = window.thumbnailCache.get(node.cropResultUrl);
                if (cached) {
                    node.cropResultThumb = cached;
                    node.cropResultThumbMaxSize = getCanvasPreviewImageSizeLimit();
                    thumb = cached;
                }
            }
        }
        return thumb || node.cropResultUrl || '';
    }
    if (node.type === 'stitch') {
        const sizeOpt = { origW: node.stitchResultOrigW, origH: node.stitchResultOrigH };
        let thumb = isSafeCanvasThumbnailUrl(node.stitchResultThumb, [node.stitchResultUrl], sizeOpt) || '';
        if (!thumb && node.stitchResultUrl) {
            if (window.thumbnailCache && window.thumbnailCache.has(node.stitchResultUrl)) {
                const cached = window.thumbnailCache.get(node.stitchResultUrl);
                if (cached) {
                    node.stitchResultThumb = cached;
                    node.stitchResultThumbMaxSize = getCanvasPreviewImageSizeLimit();
                    thumb = cached;
                }
            }
        }
        return thumb || node.stitchResultUrl || '';
    }
    if (node.type === 'imageProcessor') {
        const sizeOpt = { origW: node.processorResultOrigW, origH: node.processorResultOrigH };
        let thumb = isSafeCanvasThumbnailUrl(node.processorResultThumb, [node.processorResultUrl], sizeOpt) || '';
        if (!thumb && node.processorResultUrl) {
            if (window.thumbnailCache && window.thumbnailCache.has(node.processorResultUrl)) {
                const cached = window.thumbnailCache.get(node.processorResultUrl);
                if (cached) {
                    node.processorResultThumb = cached;
                    node.processorResultThumbMaxSize = getCanvasPreviewImageSizeLimit();
                    thumb = cached;
                }
            }
        }
        return thumb || node.processorResultUrl || '';
    }
    return '';
}

function getNodeImageDisplayName(node) {
    if (!node) return '';
    if (node.type === 'preview') {
        const items = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
        if (items.length > 0) {
            const active = items.find(item => item.index === node.activePreviewIndex) || items[0];
            if (active && active.res && typeof getPreviewResultFilename === 'function') {
                return getPreviewResultFilename(active.res, active.index, node.title || '预览');
            }
        }
    }
    if ((node.type === 'image' || node.type === 'sketch') && typeof getImageTargetFilename === 'function') {
        return getImageTargetFilename({ nodeId: node.id, kind: node.type });
    }
    return node.title || '';
}

function scheduleNodeCanvasThumbnailIfNeeded(node) {
    if (!node) return;
    if (node.type === 'image' || node.type === 'sketch') {
        scheduleImageNodeCanvasThumbnail(node);
        return;
    }
    if (node.type === 'preview') {
        const items = getPreviewImageItems(node);
        const active = items.find(item => item.index === node.activePreviewIndex) || items[0];
        if (active) schedulePreviewResultCanvasThumbnail(node, active.index);
        return;
    }
    if (node.type === 'crop' && node.cropResultUrl && !getNodeCanvasDisplayImageUrl(node)) {
        scheduleNodeResultCanvasThumbnail(node, node.cropResultUrl, 'cropResultThumb', stitchCanvasThumbLoading);
        return;
    }
    if (node.type === 'stitch' && node.stitchResultUrl && !getNodeCanvasDisplayImageUrl(node)) {
        scheduleNodeResultCanvasThumbnail(node, node.stitchResultUrl, 'stitchResultThumb', stitchCanvasThumbLoading);
        return;
    }
    if (node.type === 'imageProcessor' && node.processorResultUrl && !getNodeCanvasDisplayImageUrl(node)) {
        scheduleNodeResultCanvasThumbnail(node, node.processorResultUrl, 'processorResultThumb', stitchCanvasThumbLoading);
        return;
    }
}

function createRenderedNodeElement(node, options = {}) {
    const el = document.createElement('div');
    el.__nodeRef = node;
    el.dataset.renderMode = 'full';
    applyNodeElementLayout(el, node);
    const innerContent = buildNodeInnerContent(node);

    if (node.type === 'group') {
        el.innerHTML = `
            <div class="port input" data-type="input" data-nodeid="${node.id}"></div>
            ${innerContent}
            <div class="port output" data-type="output" data-nodeid="${node.id}"></div>
            <div class="node-resize-handle resize-se" data-resize-direction="se"></div>
            <div class="node-resize-handle resize-s" data-resize-direction="s"></div>
            <div class="node-resize-handle resize-e" data-resize-direction="e"></div>
        `;
    } else {
        el.innerHTML = `
            <div class="port input" data-type="input" data-nodeid="${node.id}"></div>
            ${buildNodeSizeBadgeContent(node)}
            ${innerContent}
            <div class="port output" data-type="output" data-nodeid="${node.id}"></div>
            ${buildResizeHandlesContent()}
        `;
    }

    if (options.oldImages) reuseMatchingImages(el, options.oldImages);
    if (options.existingEl && node.type === 'preview') reuseMatchingPendingLoaders(el, options.existingEl);
    bindNodeEvents(el, node);
    if (typeof window.observeNodeContentSize === 'function' && node.type !== 'group') window.observeNodeContentSize(el, node);
    return el;
}

function safeCreateRenderedNodeElement(node, options = {}) {
    try {
        return createRenderedNodeElement(node, options);
    } catch (err) {
        console.error(`[renderNodes] 节点 ${node?.id} (${node?.type}) 渲染异常，已启用安全占位隔离:`, err);
        const fallbackEl = document.createElement('div');
        fallbackEl.className = 'node node-render-error';
        fallbackEl.id = node?.id || ('fallback_' + Math.random().toString(36).slice(2));
        fallbackEl.dataset.nodeType = node?.type || 'unknown';
        fallbackEl.style.left = (Number(node?.x) || 0) + 'px';
        fallbackEl.style.top = (Number(node?.y) || 0) + 'px';
        fallbackEl.style.width = Math.max(160, Number(node?.width) || 240) + 'px';
        fallbackEl.style.height = Math.max(80, Number(node?.height) || 140) + 'px';
        fallbackEl.innerHTML = `
            <div class="port input" data-type="input" data-nodeid="${fallbackEl.id}"></div>
            <div style="padding:10px; font-size:11px; color:var(--danger, #ef4444); background:var(--surface-soft); border:1px solid var(--danger, #ef4444); border-radius:6px; height:100%; box-sizing:border-box; display:flex; flex-direction:column; justify-content:center;">
                <strong>节点渲染异常</strong>
                <div style="font-size:10px; color:var(--text-muted); margin-top:4px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(node?.title || node?.type || '未知节点')} (${escapeHtml(err?.message || '解析错误')})</div>
            </div>
            <div class="port output" data-type="output" data-nodeid="${fallbackEl.id}"></div>
        `;
        return fallbackEl;
    }
}

function getNodeLightLabel(node) {
    if (!node) return '';
    const title = String(node.title || '').trim();
    if (title) return title;
    const typeLabels = {
        ai: '绘图',
        preview: '预览',
        text: '文本',
        image: '图片',
        parallel: '并行',
        folder: '文件夹',
        compare: '对比',
        chat: '对话',
        crop: '裁剪',
        stitch: '拼回',
        sketch: '草图',
        imageProcessor: '图片处理',
        camera: '机位',
        group: '编组'
    };
    return typeLabels[node.type] || '节点';
}

function createLightNodeElement(node) {
    const el = document.createElement('div');
    el.dataset.renderMode = 'light';
    applyNodeElementLayout(el, node);
    el.classList.add('node-light');
    el.title = getNodeLightLabel(node);
    el.innerHTML = `
        ${buildNodeSizeBadgeContent(node)}
        <div class="node-light-title">${escapeHtml(getNodeLightLabel(node))}</div>
    `;
    bindLightNodeEvents(el, node);
    return el;
}

function syncLightNodeElement(el, node) {
    applyNodeElementLayout(el, node);
    el.classList.add('node-light');
    el.dataset.renderMode = 'light';
    const label = getNodeLightLabel(node);
    el.title = label;
    const titleEl = el.querySelector('.node-light-title');
    if (titleEl && titleEl.textContent !== label) titleEl.textContent = label;
}

function scheduleRenderNodes(options = {}) {
    const nextOptions = options || {};
    if (!pendingRenderNodesOptions) {
        pendingRenderNodesOptions = { ...nextOptions };
    } else {
        pendingRenderNodesOptions = {
            ...pendingRenderNodesOptions,
            ...nextOptions,
            viewportOnly: pendingRenderNodesOptions.viewportOnly === true && nextOptions.viewportOnly === true,
            forceUpdateLayout: pendingRenderNodesOptions.forceUpdateLayout === true || nextOptions.forceUpdateLayout === true,
            skipNavigator: pendingRenderNodesOptions.skipNavigator === true && nextOptions.skipNavigator === true
        };
    }
    if (renderNodesRAF) cancelAnimationFrame(renderNodesRAF);
    renderNodesRAF = requestAnimationFrame(() => {
        const queuedOptions = pendingRenderNodesOptions || {};
        renderNodesRAF = null;
        pendingRenderNodesOptions = null;
        renderNodes(queuedOptions);
    });
}

function getNodeTypeClass(node) {
    return node.type === "image" ? " node-type-image node-type-img" : ((node.type === "preview" || node.type === "compare" || node.type === "ai" || node.type === "chat" || node.type === "folder" || node.type === "crop" || node.type === "stitch" || node.type === "sketch" || node.type === "imageProcessor" || node.type === "camera" || node.type === "group" || node.type === "text") ? " node-type-" + node.type : "");
}

function getNodePortByHalf(nodeEl, clientX) {
    const rect = nodeEl.getBoundingClientRect();
    return clientX < rect.left + rect.width / 2 ? 'input' : 'output';
}

function getPreviewImageItems(node) {
    return (node.results || [])
        .map((res, index) => ({ res, index }))
        .filter(item => item.res && item.res.type === 'image');
}

function getPreviewGridMetrics(resultCount) {
    const total = Math.max(1, Number(resultCount) || 1);
    const cols = total === 1 ? 1 : (total <= 4 ? 2 : 3);
    const rows = Math.ceil(total / cols);
    return {
        total,
        cols,
        rows,
        cellSize: 150,
        gapX: 6,
        gapY: 6,
        paddingX: 12,
        paddingY: 12
    };
}

function getPreviewGridAspectRatioForCount(resultCount) {
    const metrics = getPreviewGridMetrics(resultCount);
    const contentW = metrics.cols * metrics.cellSize + Math.max(0, metrics.cols - 1) * metrics.gapX + metrics.paddingX;
    const contentH = metrics.rows * metrics.cellSize + Math.max(0, metrics.rows - 1) * metrics.gapY + metrics.paddingY;
    return contentW / Math.max(contentH, 1);
}
window.getPreviewGridAspectRatioForCount = getPreviewGridAspectRatioForCount;

function getPreviewGridCellClassNames(index, metrics) {
    const cols = Math.max(1, Number(metrics?.cols) || 1);
    const rows = Math.max(1, Number(metrics?.rows) || 1);
    const row = Math.floor(index / cols);
    const col = index % cols;
    const classes = ['preview-grid-cell'];
    if (row === 0 && col === 0) classes.push('preview-grid-corner-tl');
    if (row === 0 && col === cols - 1) classes.push('preview-grid-corner-tr');
    if (row === rows - 1 && col === 0) classes.push('preview-grid-corner-bl');
    if (row === rows - 1 && col === cols - 1) classes.push('preview-grid-corner-br');
    return classes.join(' ');
}

function fitPreviewNodeToGrid(node) {
    if (!node || node.type !== 'preview' || (node.previewMode || 'grid') !== 'grid') return false;
    const results = Array.isArray(node.results) ? node.results : [];
    if (results.length < 1) return false;
    const currentW = Number(node.width) || 380;
    const currentH = Number(node.height) || 300;
    const ratio = getPreviewGridAspectRatioForCount(results.length);
    const nextH = Math.max(140, Math.round(currentW / ratio));
    if (nextH === currentH) return false;
    node.height = nextH;
    return true;
}

function getPreviewActiveImageItem(node) {
    const imageItems = getPreviewImageItems(node);
    if (!imageItems.length) return null;
    return imageItems.find(item => item.index === node.activePreviewIndex) || imageItems[0];
}

function shouldFitPreviewNodeToActiveImage(node) {
    if (!node || node.type !== 'preview') return false;
    const results = Array.isArray(node.results) ? node.results : [];
    const imageItems = getPreviewImageItems(node);
    return (imageItems.length === 1 && results.length === 1) || node.previewMode === 'focus';
}

function fitPreviewNodeToActiveImage(node) {
    if (!shouldFitPreviewNodeToActiveImage(node)) return false;
    const activeItem = getPreviewActiveImageItem(node);
    const w = Number(activeItem?.res?.origW) || 0;
    const h = Number(activeItem?.res?.origH) || 0;
    if (!w || !h) return false;
    const currentW = Math.max(160, Number(node.width) || 380);
    const currentH = Number(node.height) || 300;
    const nextH = Math.max(120, Math.round(currentW * h / Math.max(w, 1)));
    if (Math.abs(nextH - currentH) <= 2) return false;
    node.height = nextH;
    return true;
}

function fitPreviewNodeToContent(node) {
    return shouldFitPreviewNodeToActiveImage(node)
        ? fitPreviewNodeToActiveImage(node)
        : fitPreviewNodeToGrid(node);
}

function togglePreviewNodeViewMode(nodeId) {
    if (!nodeId || !window.state || !Array.isArray(window.state.nodes)) return;
    const node = window.state.nodes.find(n => n.id === nodeId);
    if (!node || node.type !== 'preview') return;
    const imageItems = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
    if (imageItems.length <= 1) return;

    if (node.previewMode === 'focus') {
        node.previewMode = 'grid';
    } else {
        node.previewMode = 'focus';
        if (node.activePreviewIndex == null || !imageItems.some(item => item.index === node.activePreviewIndex)) {
            node.activePreviewIndex = imageItems[0]?.index ?? 0;
        }
    }
    if (typeof fitPreviewNodeToContent === 'function') {
        fitPreviewNodeToContent(node);
    }
    markNodeDirty(node.id);
    renderNodes();
    renderEdges();
}
window.togglePreviewNodeViewMode = togglePreviewNodeViewMode;

function handlePreviewImageLoad(img, nodeId, resultIndex) {
    if (!img || !img.naturalWidth) return;
    const box = img.closest('.preview-img-container');
    const frame = img.closest('.preview-img-frame') || box;
    if (typeof window.applyImageTransparencyBackground === 'function') {
        window.applyImageTransparencyBackground(img, frame);
    }
    const node = state.nodes.find(n => n.id === nodeId);
    const res = node && node.results ? node.results[resultIndex] : null;
    const rb = box && box.querySelector('.img-res-tag');

    if (!node || !res || res.type !== 'image') {
        if (rb) rb.textContent = formatResolution(img.naturalWidth, img.naturalHeight);
        return;
    }

    let bytes = res.sourceBytes || res.bytes;
    if (!bytes && res.imageRef && typeof window.getWorkspaceImageResource === 'function') {
        const resource = window.getWorkspaceImageResource(res.imageRef);
        if (resource && resource.size) {
            bytes = resource.size;
        }
    }

    const fullUrl = getPreviewResultFullUrl(res) || res.url || '';
    let isSrcMatchingFull = false;
    try {
        isSrcMatchingFull = (new URL(img.src).href === new URL(fullUrl, window.location.href).href);
    } catch(e) {
        isSrcMatchingFull = (img.src === fullUrl);
    }
    const isOriginalImage = isSrcMatchingFull || (window.appSettings?.canvasImageQuality === 'original');

    if (isOriginalImage) {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const changedSize = res.origW !== w || res.origH !== h;
        res.origW = w;
        res.origH = h;
        let txt = formatResolution(w, h, bytes);
        if (res.cost != null) txt += ` · ￥${res.cost}`;
        if (rb) rb.textContent = txt;
        if (box) box.dataset.previewRes = txt;
        const previewNodeEl = box ? box.closest('.node-type-preview') : null;
        if (previewNodeEl && previewNodeEl.dataset.previewHoverIndex === String(resultIndex)) {
            const overlayResEl = previewNodeEl.querySelector(':scope > .preview-hover-overlay .img-res-tag');
            if (overlayResEl) overlayResEl.textContent = txt;
        }
        const changedNodeSize = fitPreviewNodeToContent(node);
        if (changedSize || changedNodeSize) requestRenderNavigatorUpdate();
        if (changedNodeSize) {
            markNodeDirty(node.id);
            scheduleRenderNodes({ forceUpdateLayout: true });
            if (typeof window.scheduleRenderEdges === 'function') window.scheduleRenderEdges();
            else if (typeof window.renderEdges === 'function') window.renderEdges();
        }
        return;
    }

    if (res.origW && res.origH) {
        let txt = formatResolution(res.origW, res.origH, bytes);
        if (res.cost != null) txt += ` · ￥${res.cost}`;
        if (rb) rb.textContent = txt;
        if (box) box.dataset.previewRes = txt;
        const previewNodeEl = box ? box.closest('.node-type-preview') : null;
        if (previewNodeEl && previewNodeEl.dataset.previewHoverIndex === String(resultIndex)) {
            const overlayResEl = previewNodeEl.querySelector(':scope > .preview-hover-overlay .img-res-tag');
            if (overlayResEl) overlayResEl.textContent = txt;
        }
        const changedNodeSize = fitPreviewNodeToContent(node);
        if (changedNodeSize) {
            markNodeDirty(node.id);
            requestRenderNavigatorUpdate();
            scheduleRenderNodes({ forceUpdateLayout: true });
            if (typeof window.scheduleRenderEdges === 'function') window.scheduleRenderEdges();
            else if (typeof window.renderEdges === 'function') window.renderEdges();
        }
        return;
    }

    if (rb) {
        rb.textContent = '-- × --';
    }
}

function isPointerInsideElement(el) {
    if (!el || typeof document.elementFromPoint !== 'function') return false;
    const x = Number(window.currentMouseX);
    const y = Number(window.currentMouseY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const hitTarget = document.elementFromPoint(x, y);
    return !!(hitTarget && el.contains(hitTarget));
}

function shouldKeepPreviewMetaVisible(el, node) {
    return !!(
        node && node.type === 'preview' && el && el.classList
        && el.classList.contains('preview-meta-visible')
        && isPointerInsideElement(el)
    );
}

function preservePreviewHoverState(existingEl, nextEl, node) {
    if (!shouldKeepPreviewMetaVisible(existingEl, node) || !nextEl) return;
    nextEl.classList.add('preview-meta-visible');
    const oldOverlay = existingEl.querySelector(':scope > .preview-hover-overlay');
    const nextOverlay = nextEl.querySelector(':scope > .preview-hover-overlay');
    if (!oldOverlay || !nextOverlay) return;
    const oldName = oldOverlay.querySelector('.img-name-text');
    const oldRes = oldOverlay.querySelector('.img-res-tag');
    const nextName = nextOverlay.querySelector('.img-name-text');
    const nextRes = nextOverlay.querySelector('.img-res-tag');
    const hoverIndex = existingEl.dataset.previewHoverIndex || '';
    if (hoverIndex) {
        nextEl.dataset.previewHoverIndex = hoverIndex;
        const nextSource = nextEl.querySelector(
            `.preview-img-container[data-index="${hoverIndex}"], .preview-thumb[data-index="${hoverIndex}"]`
        );
        if (nextSource) {
            if (nextName) nextName.textContent = nextSource.dataset.previewName || '';
            if (nextRes) nextRes.textContent = nextSource.dataset.previewRes || '';
            return;
        }
    }
    if (oldName && nextName) nextName.textContent = oldName.textContent || '';
    if (oldRes && nextRes) nextRes.textContent = oldRes.textContent || '';
}

function applyNodeElementLayout(el, node) {
    const keepPreviewMetaVisible = shouldKeepPreviewMetaVisible(el, node);
    if (node.type === 'ai') {
        node.width = Math.max(Number(node.width) || 0, 400);
        node.height = Math.max(Number(node.height) || 0, 570);
    }
    if (node.type === 'text') {
        node.width = Math.max(Number(node.width) || 0, 220);
        node.height = Math.max(Number(node.height) || 0, 140);
    }
    if (node.type === 'camera') {
        node.width = Math.max(Number(node.width) || 0, 360);
        node.height = Math.max(Number(node.height) || 0, 730);
    }
    if (node.type === 'folder' && !node.folderManualSize) {
        const hasImages = typeof getFolderNodeImageRefs === 'function' && getFolderNodeImageRefs(node).length > 0;
        if (hasImages) {
            node.height = Math.max(Number(node.height) || 0, 220);
        }
    }
    el.className = "node" + getNodeTypeClass(node) + (state.selectedNodes.has(node.id) ? " selected" : "") + (node.imageMissing ? " node-image-missing" : "");
    if (keepPreviewMetaVisible) el.classList.add('preview-meta-visible');
    el.id = node.id;
    el.dataset.nodeType = node.type || 'default';
    el.style.left = node.x + 'px'; el.style.top = node.y + 'px';
    if(node.width) el.style.width = node.width + 'px';
    if(node.height) el.style.height = node.height + 'px';
}

function buildNodeTitleContent(node) {
    if (node.type === 'image' || node.type === 'preview' || node.type === 'compare') return '';
    if (node.type === 'ai') {
        const aiInEdges = state.edges.filter(e => e.target === node.id);
        const aiSources = aiInEdges.map(e => state.nodes.find(n => n.id === e.source)).filter(Boolean);
        let connectedInfoHtml = '';
        if (aiSources.length > 0) {
            const typeNames = { text: '文本', image: '图片', chat: '对话', parallel: '并行', folder: '文件夹', ai: '绘图', preview: '预览', crop: '裁剪', stitch: '拼回', camera: '机位', group: '编组', default: '节点' };
            const typeCounts = {};
            aiSources.forEach(src => { typeCounts[src.type] = (typeCounts[src.type] || 0) + 1; });
            const infoText = Object.keys(typeCounts).map(type => `${typeNames[type] || type} ${typeCounts[type]}`).join('、');
            connectedInfoHtml = `<div class="ai-connected-info" title="左侧已连接：${escapeHtml(infoText)}">左侧已连接: ${escapeHtml(infoText)}</div>`;
        }
        return `
            <div class="node-title node-title-ai">
                <div class="title-text">${escapeHtml(node.title || '')}</div>
                ${connectedInfoHtml}
            </div>
        `;
    }
    const iconMap = NODE_ICON_MAP;
    if (node.type === 'text' && !node.debugNode) {
        return `
            <div class="node-title node-title-text">
                <div class="title-text">${iconMap[node.type] || iconMap['default']} ${escapeHtml(node.title || '')}</div>
                <button class="text-node-action text-line-split-btn" type="button" title="按行拆分为多个文本节点">
                    <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="21" y1="6" x2="3" y2="6"/><line x1="15" y1="12" x2="3" y2="12"/><line x1="17" y1="18" x2="3" y2="18"/><polyline points="16 10 20 14 16 18"/></svg>
                    <span>行拆分</span>
                </button>
            </div>
        `;
    }
    return `<div class="node-title"><div class="title-text">${iconMap[node.type] || iconMap['default']} ${escapeHtml(node.title || '')}</div></div>`;
}

function buildResizeHandlesContent() {
    const handles = ['nw', 'ne', 'se', 'sw', 's', 'e']
        .map(dir => `<div class="node-resize-handle resize-${dir}" data-resize-direction="${dir}"></div>`)
        .join('');
    return handles;
}

function buildNodeSizeBadgeContent(node) {
    const size = getNodeRenderSize(node);
    return `<div class="node-size-badge">${Math.round(size.w)} × ${Math.round(size.h)}</div>`;
}

function getReferenceCanvasDisplayUrl(ref) {
    if (!ref || typeof ref === 'string') return '';
    if (ref.type === 'folder-image' || ref.type === 'folder-collapsed-ref' || ref.type === 'parallel-collapsed-ref') {
        let thumb = ref.thumb || '';
        if (!thumb) {
            const cacheKey = ref.path || `${ref.folderNodeId}:${ref.relativePath || ref.path || ref.name || ''}`;
            if (cacheKey && window.thumbnailCache && window.thumbnailCache.has(cacheKey)) {
                const cached = window.thumbnailCache.get(cacheKey);
                if (cached) {
                    ref.thumb = cached;
                    thumb = cached;
                }
            }
        }
        return thumb;
    }
    const fullCandidates = [ref.url, ref.originalUrl, ref.fullImage].filter(Boolean);
    let safeThumb = isSafeCanvasThumbnailUrl(ref.thumb, fullCandidates);
    if (!safeThumb) {
        const fullUrl = ref.originalUrl || ref.fullImage || ref.url || '';
        if (fullUrl && window.thumbnailCache && window.thumbnailCache.has(fullUrl)) {
            const cached = window.thumbnailCache.get(fullUrl);
            if (cached) {
                ref.thumb = cached;
                safeThumb = cached;
            }
        }
    }
    return safeThumb || ref.url || ref.originalUrl || ref.fullImage || '';
}

function scheduleReferenceCanvasThumbnailIfNeeded(ref) {
    if (!ref || !ref.nodeId) return;
    const sourceNode = state.nodes.find(item => item.id === ref.nodeId);
    if (sourceNode) scheduleNodeCanvasThumbnailIfNeeded(sourceNode);
}

function buildRefPanelHtml(node) {
    // 公用的参考图逻辑 (支持 ai 和 chat 模块)
    let refPanelHtml = '';
    if (node.type === 'ai' || node.type === 'chat') {
        const orderedRefs = typeof syncNodeOrderedReferenceImages === 'function'
            ? syncNodeOrderedReferenceImages(node, { includeParallelInputs: node.type === 'ai' })
            : (node.orderedRefImages || []);
        
        if (orderedRefs.length > 0) {
            refPanelHtml = `<div class="ref-images-panel">`;
            orderedRefs.forEach((refItem, idx) => {
                const imgSrc = getReferenceCanvasDisplayUrl(refItem);
                if (!imgSrc) scheduleReferenceCanvasThumbnailIfNeeded(refItem);
                const isGhost = state.interaction.dragRefIndex === idx ? 'ref-drag-ghost' : '';
                
                const isFolderImage = refItem && (
                    refItem.type === 'folder-image' || 
                    (refItem.type === 'parallel-ref' && refItem.refType === 'folder-image')
                );
                
                const imageHtml = imgSrc
                    ? `<img src="${escapeHtml(imgSrc)}" draggable="false" decoding="async" />`
                    : `<div class="ref-img-placeholder ${isFolderImage ? 'folder-ref-thumb-pending' : ''}"></div>`;
                
                const badgeText = refItem && refItem.type === 'parallel-ref' ? 'P' : idx + 1;
                const badgeClass = 'ref-img-badge';
                const titleText = `拖动排序。点击插入 图${idx+1} 引用按钮到提示词`;

                refPanelHtml += `
                    <div class="ref-img-item ${isGhost}" data-nodeid="${escapeHtml(node.id)}" data-index="${idx}" title="${escapeHtml(titleText)}">
                        ${imageHtml}
                        <div class="${badgeClass}">${badgeText}</div>
                    </div>
                `;
            });

            refPanelHtml += `</div>`;
        }
    }
    return refPanelHtml;
}


function ensureFolderRefThumbObserver() {
    if (folderRefThumbObserver || typeof IntersectionObserver !== 'function') return folderRefThumbObserver;
    folderRefThumbObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            folderRefThumbObserver.unobserve(entry.target);
            loadFolderRefThumbForItem(entry.target);
        });
    }, { root: null, rootMargin: '120px' });
    return folderRefThumbObserver;
}

function observeFolderReferenceThumbnails(el) {
    const pendingItems = Array.from(el.querySelectorAll('.folder-ref-thumb-pending'))
        .map(placeholder => placeholder.closest('.ref-img-item'))
        .filter(Boolean);
    if (!pendingItems.length) return;
    const observer = ensureFolderRefThumbObserver();
    pendingItems.forEach(item => {
        if (item.classList.contains('ref-img-collapsed-folder')) {
            loadFolderRefThumbForItem(item);
        } else {
            if (observer) observer.observe(item);
            else loadFolderRefThumbForItem(item);
        }
    });
}

async function loadFolderRefThumbForItem(item) {
    if (!item || item.dataset.thumbLoading === 'true') return;
    const nodeId = item.dataset.nodeid || '';
    const index = Number(item.dataset.index);
    const node = state.nodes.find(n => n.id === nodeId);
    const ref = node && Array.isArray(node.orderedRefImages) ? node.orderedRefImages[index] : null;
    const isFolderImage = ref && (
        ref.type === 'folder-image' || 
        (ref.type === 'parallel-ref' && ref.refType === 'folder-image') ||
        ref.type === 'folder-collapsed-ref' ||
        ref.type === 'parallel-collapsed-ref'
    );
    if (!ref || !isFolderImage || typeof loadFolderReferenceThumbnail !== 'function') return;

    const identity = typeof getReferenceImageIdentity === 'function'
        ? getReferenceImageIdentity(ref)
        : `${ref.folderNodeId || ''}:${ref.relativePath || ref.path || ref.name || ''}`;
    const loadingKey = `${nodeId}:${index}:${identity}`;
    if (folderRefThumbLoading.has(loadingKey)) return;
    folderRefThumbLoading.add(loadingKey);
    item.dataset.thumbLoading = 'true';
    item.classList.add('ref-img-loading');
    window.updateCanvasStatus?.();

    try {
        const thumb = await loadFolderReferenceThumbnail(ref, 180);
        const currentNode = state.nodes.find(n => n.id === nodeId);
        const currentRef = currentNode && Array.isArray(currentNode.orderedRefImages) ? currentNode.orderedRefImages[index] : null;
        const currentIdentity = currentRef && typeof getReferenceImageIdentity === 'function'
            ? getReferenceImageIdentity(currentRef)
            : identity;
        if (!thumb || !item.isConnected || currentIdentity !== identity) return;
        const placeholder = item.querySelector('.folder-ref-thumb-pending');
        if (placeholder) {
            placeholder.outerHTML = `<img src="${escapeHtml(thumb)}" draggable="false" decoding="async" />`;
        }
    } catch (e) {
        item.classList.add('ref-img-load-failed');
    } finally {
        folderRefThumbLoading.delete(loadingKey);
        item.dataset.thumbLoading = 'false';
        item.classList.remove('ref-img-loading');
        window.updateCanvasStatus?.();
    }
}

function buildChatNodeContent(node, refPanelHtml) {
    const currentModel = getAllModels().find(m => m.id === node.model);
    const currentModelName = currentModel ? getModelDisplayName(currentModel) : (node.model || '选择对话模型');
    const messages = Array.isArray(node.messages) ? node.messages : [];
    const hasMessages = messages.length > 0;

    const msgsHtml = messages.map((msg, index) => {
        const isUser = msg.role === 'user';
        const isSystem = msg.role === 'system';
        const avatar = isUser ? '🧑' : (isSystem ? '⚠️' : '🤖');
        const authorName = isUser ? '我' : (isSystem ? '系统提示' : 'AI');
        const roleClass = isUser ? 'user' : (isSystem ? 'system' : 'ai');

        return `
            <div class="chat-msg ${roleClass}" data-msg-index="${index}">
                ${!isSystem ? `<div class="chat-avatar">${avatar}</div>` : ''}
                <div class="chat-msg-body">
                    ${!isSystem ? `
                        <div class="chat-msg-meta">
                            <span class="chat-msg-author">${authorName}</span>
                            <span class="chat-msg-time">${escapeHtml(msg.time || '')}</span>
                        </div>
                    ` : ''}
                    <div class="chat-bubble-wrap">
                        ${!isSystem ? `
                            <div class="chat-bubble-actions">
                                <button class="chat-bubble-action" type="button" data-action="copy-chat-msg" data-msg-index="${index}" title="复制消息" aria-label="复制消息">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path></svg>
                                </button>
                                <button class="chat-bubble-action" type="button" data-action="rewrite-chat-msg" data-msg-index="${index}" title="填入输入框" aria-label="填入输入框">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 10 4 15 9 20"></polyline><path d="M20 4v7a4 4 0 0 1-4 4H4"></path></svg>
                                </button>
                                <button class="chat-bubble-action chat-bubble-action-del" type="button" data-action="delete-chat-msg" data-msg-index="${index}" title="删除此条" aria-label="删除此条">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
                                </button>
                            </div>
                        ` : ''}
                        <div class="chat-bubble">${renderChatMessageContent(msg.content)}</div>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    return `
        <div class="chat-container">
            <div class="chat-config-bar">
                <div class="chat-bar-left">
                    <div class="model-selector ai-model-selector chat-model-selector" id="ms-${node.id}">
                        <div class="ms-trigger" title="${escapeHtml(node.model || '')}"><span class="ms-trigger-text">${escapeHtml(currentModelName || '')}</span></div>
                        <div class="ms-dropdown">
                            <input type="text" class="ms-search" placeholder="搜索模型...">
                            <div class="ms-list"></div>
                        </div>
                    </div>
                </div>
                <div class="chat-bar-right">
                    <div class="chat-history-pill" title="携带的历史上下文轮数">
                        <span class="chat-history-label">上下文</span>
                        <input type="number" class="chat-history-count" value="${escapeHtml(node.historyCount || 3)}" min="1" max="99" aria-label="上下文轮数">
                        <span class="chat-history-unit">轮</span>
                    </div>
                    <button class="chat-clear-btn" type="button" data-action="clear-chat-history" title="清空对话记录" aria-label="清空对话记录">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path></svg>
                    </button>
                </div>
            </div>
            ${refPanelHtml}
            <div class="chat-list" id="chat-list-${node.id}">
                ${hasMessages ? msgsHtml : `
                    <div class="chat-empty-placeholder">
                        <span class="chat-empty-text">输入消息开始对话</span>
                    </div>
                `}
                ${node.isGenerating ? `
                    <div class="chat-msg ai generating-msg">
                        <div class="chat-avatar">🤖</div>
                        <div class="chat-msg-body">
                            <div class="chat-bubble chat-thinking-bubble">
                                <div class="chat-thinking-dots"><span></span><span></span><span></span></div>
                                <span class="chat-thinking-text">思考中...</span>
                            </div>
                        </div>
                    </div>
                ` : ''}
            </div>
            <div class="chat-composer">
                <div class="node-ai-prompt chat-rich-input rich-ref-editor" id="chat-input-${node.id}" contenteditable="true" spellcheck="false" autocorrect="off" autocapitalize="off" translate="no" data-placeholder="输入消息，Enter 发送，Shift+Enter 换行">${renderPromptRichText(node.chatDraft || '', node.orderedRefImages || [])}</div>
                <button class="chat-send-btn ${node.isGenerating ? 'is-loading' : ''}" type="button" ${node.isGenerating ? 'disabled' : ''} onclick="sendChatMessage('${node.id}')" title="发送 (Enter)" aria-label="发送消息">
                    ${node.isGenerating ? `
                        <svg class="chat-btn-spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"></circle><path d="M12 2a10 10 0 0 1 10 10" stroke-linecap="round"></path></svg>
                    ` : `
                        <svg class="chat-send-icon" viewBox="0 0 24 24"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>
                    `}
                </button>
            </div>
        </div>
    `;
}

function renderAIGenerationBadgesHtml(stats, options = {}) {
    if (!stats || (stats.total === 0 && !options.alwaysShow)) return '';
    const success = Number(stats.success) || 0;
    const failed = Number(stats.failed) || 0;
    const pending = Number(stats.pending) || 0;
    const total = Number(stats.total) || 0;

    if (total === 0 && !options.alwaysShow) return '';

    const badges = [];

    // 成功 (绿色)
    if (success > 0 || options.showZero) {
        badges.push(`
            <span class="ai-stat-badge stat-success" title="成功 ${success} 张">
                <svg class="svg-icon badge-icon" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
                <span class="badge-num">${success}</span>
            </span>
        `);
    }

    // 失败 (红色)
    if (failed > 0 || options.showZero) {
        badges.push(`
            <span class="ai-stat-badge stat-failed" title="失败 ${failed} 张">
                <svg class="svg-icon badge-icon" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                <span class="badge-num">${failed}</span>
            </span>
        `);
    }

    // 生成中 (黄色)
    if (pending > 0 || options.showZero) {
        badges.push(`
            <span class="ai-stat-badge stat-pending" title="生成中 ${pending} 张">
                <svg class="svg-icon badge-icon spin-subtle" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" stroke-opacity="0.25"/><path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
                <span class="badge-num">${pending}</span>
            </span>
        `);
    }

    if (badges.length === 0) return '';
    return `<span class="ai-gen-progress-badges ${options.extraClass || ''}">${badges.join('')}</span>`;
}

function getAINodeGenerationStats(node) {
    if (!node) return { total: 0, success: 0, failed: 0, pending: 0 };
    
    let targetNodes = [];
    if (Array.isArray(node.activeGenerationTargets) && node.activeGenerationTargets.length > 0) {
        const targetIds = new Set(node.activeGenerationTargets.map(tn => typeof tn === 'object' ? tn?.id : tn).filter(Boolean));
        targetNodes = (state.nodes || []).filter(n => targetIds.has(n.id) && n.type === 'preview');
    }
    
    // 如果没有找到 targets，尝试通过 edges 查找所有下游预览节点
    if (targetNodes.length === 0 && Array.isArray(state.edges)) {
        const downstreamIds = new Set(state.edges.filter(e => e.source === node.id).map(e => e.target));
        targetNodes = (state.nodes || []).filter(n => downstreamIds.has(n.id) && n.type === 'preview');
    }

    let total = 0;
    let success = 0;
    let failed = 0;
    let pending = 0;

    if (targetNodes && targetNodes.length > 0) {
        targetNodes.forEach(pn => {
            if (Array.isArray(pn.results) && pn.results.length > 0) {
                pn.results.forEach((r, idx) => {
                    if (!r) return;
                    total++;
                    const isRegeneratingSlot = pn.regeneratingSlots && pn.regeneratingSlots[idx] != null;
                    if (isRegeneratingSlot || r.type === 'pending') {
                        pending++;
                    } else if (r.type === 'image') {
                        success++;
                    } else if (r.type === 'error') {
                        failed++;
                    }
                });
            } else if (pn.isGenerating) {
                const count = Math.max(1, Number(node.imageCount) || 1);
                total += count;
                pending += count;
            }
        });
    }

    return { total, success, failed, pending };
}

function updateAINodeBadgesInPlace(node) {
    if (!node || node.type !== 'ai') return false;
    const nodeEl = document.getElementById(node.id);
    if (!nodeEl) return false;
    const badgesSlot = nodeEl.querySelector(`#ai-node-badges-${node.id}`) || nodeEl.querySelector('.ai-node-badges-slot');
    if (!badgesSlot) return false;
    const stats = getAINodeGenerationStats(node);
    const sig = `${stats.success}_${stats.failed}_${stats.pending}_${stats.total}`;
    if (node._lastBadgeSig === sig && badgesSlot.firstElementChild) {
        return true;
    }
    node._lastBadgeSig = sig;
    badgesSlot.innerHTML = renderAIGenerationBadgesHtml(stats);
    return true;
}

function buildAINodeContent(node, refPanelHtml) {

        const currentModel = getAllModels().find(m => m.id === node.model);
        let currentModelName = currentModel ? getModelDisplayName(currentModel) : node.model;
        const drawingParams = typeof getModelDrawingParams === 'function'
            ? getModelDrawingParams(node.model)
            : (window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
        const hasRatio = drawingParams.includes('ratio');
        const hasSize = drawingParams.includes('size');
        const hasResolution = drawingParams.includes('resolution');
        const hasCount = drawingParams.includes('count');
        const hasMode = drawingParams.includes('mode');
        const hasQuality = drawingParams.includes('quality');
        const hasFormat = drawingParams.includes('format');
        const hasBackground = drawingParams.includes('background');
        const hasThinking = drawingParams.includes('thinking');
        const hasGrounding = drawingParams.includes('grounding');

        const promptFavoriteActive = typeof isPromptFavorite === 'function' && isPromptFavorite(node.prompt || '');
        const favoritePrompts = typeof getNormalizedFavoritePrompts === 'function' ? getNormalizedFavoritePrompts() : [];
        const activeParamFavoriteId = typeof getAIParamFavoriteId === 'function' ? getAIParamFavoriteId(node) : '';
        const paramFavoriteActive = !!activeParamFavoriteId;
        const paramFavoriteChips = buildAIParamFavoriteChipsHtml(activeParamFavoriteId);
        const reversePromptText = node.reversePrompt || window.DEFAULT_REVERSE_REF_PROMPT || '';
        const reversePromptFavoriteActive = typeof isReversePromptFavorite === 'function' && isReversePromptFavorite(reversePromptText);
        const reverseFavorites = typeof getNormalizedFavoriteReversePrompts === 'function' ? getNormalizedFavoriteReversePrompts() : [];
        const chatModels = getAllModels().filter(m => m.type === 'chat');
        const reverseModelValue = node.reverseModel || (chatModels[0]?.id || aiConfig.defaultModel);
        const reverseModelOptions = (chatModels.length ? chatModels : getAllModels()).map(model => `
            <option value="${escapeHtml(model.id)}" ${reverseModelValue === model.id ? 'selected' : ''}>${escapeHtml(getModelDisplayName(model))}</option>
        `).join('');
        const aiStartTime = typeof getLatestAINodeGenerationStartTime === 'function'
            ? getLatestAINodeGenerationStartTime(node)
            : node.activeGenerationStartTime;
        const aiElapsed = typeof formatGenerationElapsedSeconds === 'function'
            ? formatGenerationElapsedSeconds(aiStartTime)
            : '0';
        const isGPT = typeof window.isGPTImageModel === 'function' && window.isGPTImageModel(node.model);
        const stats = getAINodeGenerationStats(node);
        if (isGPT && ['1:4', '1:8', '4:1', '8:1'].includes(node.aspectRatio)) {
            node.aspectRatio = 'Auto';
        }
        const ratioOptions = isGPT ? [
            { value: 'Auto', label: '自动' },
            { value: '1:1', label: '1:1' },
            { value: '2:3', label: '2:3' },
            { value: '3:2', label: '3:2' },
            { value: '3:4', label: '3:4' },
            { value: '4:3', label: '4:3' },
            { value: '4:5', label: '4:5' },
            { value: '5:4', label: '5:4' },
            { value: '9:16', label: '9:16' },
            { value: '16:9', label: '16:9' },
            { value: '21:9', label: '21:9' }
        ] : [
            { value: 'Auto', label: '自动' },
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

        let sizeOptions = (isGPT && typeof GPT_IMAGE_RATIO_SIZES !== 'undefined')
            ? (GPT_IMAGE_RATIO_SIZES[node.aspectRatio || 'Auto'] || GPT_IMAGE_RATIO_SIZES['Auto'])
            : [
                { value: 'Auto', label: '自动' },
                { value: '512px', label: '512px' },
                { value: '1K', label: '1K' },
                { value: '2K', label: '2K' },
                { value: '4K', label: '4K' },
                { value: '8K', label: '8K' }
            ];

        let resOptions = [];
        if (hasResolution) {
            const popularSizes = window.GPT_IMAGE_2_POPULAR_SIZES || [
                { value: 'auto', label: '自动 (默认)' },
                { value: '1024x1024', label: '1024 x 1024 (正方形)' },
                { value: '1536x1024', label: '1536 x 1024 (横向)' },
                { value: '1024x1536', label: '1024 x 1536 (竖屏)' },
                { value: '2048x2048', label: '2048 x 2048 (2K 正方形)' },
                { value: '2048x1152', label: '2048 x 1152 (2K 横向)' },
                { value: '3840x2160', label: '3840 x 2160 (4K 横向)' },
                { value: '2160x3840', label: '2160 x 3840 (4K 竖屏)' }
            ];
            resOptions = [...popularSizes];
            const currentSize = String(node.imageSize || 'auto').trim();
            if (currentSize && !resOptions.some(opt => opt.value.toLowerCase() === currentSize.toLowerCase())) {
                resOptions.push({ value: currentSize, label: `${currentSize} (自定义)` });
            }
            resOptions.push({ value: '__custom__', label: '+ 自定义分辨率...' });
        }

        const countOptions = [
            { value: '1', label: '1 张' },
            { value: '2', label: '2 张' },
            { value: '4', label: '4 张' },
            { value: '9', label: '9 张' }
        ];
        const modeOptions = [
            { value: 'async', label: '异步' },
            { value: 'sync', label: '同步' }
        ];

        let paramItemsHtml = '';
        let totalParamCols = 0;
        if (hasRatio) {
            paramItemsHtml += buildAIParamMenu('node-ai-ratio', '比例', node.aspectRatio || 'Auto', ratioOptions);
            totalParamCols++;
        }
        if (hasSize) {
            paramItemsHtml += buildAIParamMenu('node-ai-size', '尺寸', node.imageSize || 'Auto', sizeOptions);
            totalParamCols++;
        }
        if (hasResolution) {
            paramItemsHtml += buildAIParamMenu('node-ai-size', '分辨率', node.imageSize || 'auto', resOptions);
            totalParamCols++;
        }
        if (hasCount) {
            paramItemsHtml += buildAIParamMenu('node-ai-count', '数量', node.imageCount || '1', countOptions);
            totalParamCols++;
        }
        if (hasMode) {
            paramItemsHtml += buildAIParamMenu('node-ai-generation-mode', '模式', node.generationMode || 'async', modeOptions);
            totalParamCols++;
        }
        if (hasQuality) {
            paramItemsHtml += buildAIParamMenu('node-ai-quality', '质量', node.imageQuality || 'auto', [
                { value: 'auto', label: 'Auto' },
                { value: 'low', label: '低的' },
                { value: 'medium', label: '中间' },
                { value: 'high', label: '高的' }
            ]);
            totalParamCols++;
        }
        if (hasFormat) {
            paramItemsHtml += buildAIParamMenu('node-ai-format', '格式', node.imageFormat || 'png', [
                { value: 'png', label: 'PNG' },
                { value: 'jpeg', label: 'JPG' },
                { value: 'svg', label: 'SVG' }
            ]);
            totalParamCols++;
        }
        if (hasBackground) {
            paramItemsHtml += buildAIParamMenu('node-ai-background', '背景', node.imageBackground || 'auto', [
                { value: 'auto', label: '自动' },
                { value: 'opaque', label: '不透明' },
                { value: 'transparent', label: '透明' }
            ]);
            totalParamCols++;
        }
        if (hasThinking) {
            paramItemsHtml += buildAIParamMenu('node-ai-thinking', '思考能力', node.thinking || 'medium', [
                { value: 'off', label: '关闭' },
                { value: 'minimal', label: '轻度' },
                { value: 'medium', label: '中度' },
                { value: 'high', label: '深度' }
            ]);
            totalParamCols++;
        }
        if (hasGrounding) {
            paramItemsHtml += buildAIParamMenu('node-ai-grounding', 'Google图文检索', (node.grounding === 'on' || node.grounding === true) ? 'on' : 'off', [
                { value: 'off', label: '关闭' },
                { value: 'on', label: '开启' }
            ]);
            totalParamCols++;
        }
        if (totalParamCols === 0) {
            paramItemsHtml = buildAIParamMenu('node-ai-ratio', '比例', node.aspectRatio || 'Auto', ratioOptions)
                + buildAIParamMenu('node-ai-size', '尺寸', node.imageSize || 'Auto', sizeOptions)
                + buildAIParamMenu('node-ai-count', '数量', node.imageCount || '1', countOptions);
            totalParamCols = 3;
        }

        return `
            <div class="node-ai-prompt rich-ref-editor" contenteditable="true" spellcheck="false" autocorrect="off" autocapitalize="off" translate="no" data-placeholder="描述想要生成的画面内容...">${renderPromptRichText(node.prompt, node.orderedRefImages || [])}</div>
            <div class="prompt-fav-toolbar">
                <button class="prompt-fav-btn ${promptFavoriteActive ? 'active' : ''}" type="button">${promptFavoriteActive ? '已收藏提示词' : '收藏提示词'}</button>
                ${buildPromptFavoriteMenu(favoritePrompts)}
            </div>
            ${refPanelHtml}
            <div class="reverse-ref-panel ${node.reverseRefEnabled || node.compressRefEnabled ? 'open' : ''} ${node.reverseRefEnabled ? 'show-settings' : ''}">
                <label class="reverse-ref-toggle reverse-ref-toggle-first">
                    <input type="checkbox" class="reverse-ref-checkbox" ${node.reverseRefEnabled ? 'checked' : ''}>
                    <span>反推参考图</span>
                    <em>开启后用反推提示词文生图</em>
                </label>
                <label class="reverse-ref-toggle reverse-ref-toggle-second">
                    <input type="checkbox" class="compress-ref-checkbox" ${node.compressRefEnabled ? 'checked' : ''}>
                    <span>压缩参考图</span>
                    <em>极大提升上传和生图时间</em>
                </label>
                <div class="reverse-ref-settings">
                    <div class="reverse-ref-model-row">
                        <span class="ai-param-label">语言模型</span>
                        <select class="reverse-model-select">${reverseModelOptions}</select>
                    </div>
                    <textarea class="reverse-prompt-input" spellcheck="false">${escapeHtml(reversePromptText)}</textarea>
                    <div class="reverse-prompt-toolbar">
                        <button class="reverse-prompt-fav-btn ${reversePromptFavoriteActive ? 'active' : ''}" type="button">${reversePromptFavoriteActive ? '已收藏反推' : '收藏反推'}</button>
                        ${buildReversePromptMenu(reverseFavorites)}
                    </div>
                </div>
            </div>
            <div class="ai-control-panel">
                <div class="ai-param-row ai-model-row">
                    <span class="ai-param-label">模型</span>
                    <div class="model-selector ai-model-selector" id="ms-${node.id}">
                        <div class="ms-trigger" title="${escapeHtml(node.model || '')}"><span class="ms-trigger-text">${escapeHtml(currentModelName || '')}</span></div>
                        <div class="ms-dropdown">
                            <input type="text" class="ms-search" placeholder="搜索模型...">
                            <div class="ms-list"></div>
                        </div>
                    </div>
                </div>
                <div class="ai-settings-grid param-cols-${totalParamCols}" style="--param-cols:${totalParamCols};">
                    ${paramItemsHtml}
                </div>
                <div class="ai-param-fav-row">
                    <button class="ai-param-fav-toggle ${paramFavoriteActive ? 'active' : ''}" type="button">${paramFavoriteActive ? '已收藏参数' : '收藏参数'}</button>
                    <div class="ai-param-fav-list">
                        ${paramFavoriteChips || '<span class="ai-param-fav-empty">收藏后显示在这里</span>'}
                    </div>
                </div>
                ${node.isGenerating ? `
                    <div class="ai-generate-actions">
                        <button class="node-ai-timer-btn" type="button" disabled>
                            <span class="ai-timer-text"><span class="node-ai-phase-label">${node.retryStatusText ? node.retryStatusText : (node.aiGenerationPhase === 'waiting' ? `等待中(${node.waitingRemainingSec ?? 3}s)` : (node.aiGenerationPhase === 'submitting' ? '提交中' : '生成中'))}</span> <span id="ai-timer-${node.id}" class="node-ai-timer-value">${aiElapsed}</span>s</span>
                            <span id="ai-node-badges-${node.id}" class="ai-node-badges-slot">
                                ${renderAIGenerationBadgesHtml(stats)}
                            </span>
                        </button>
                        <button class="node-ai-stop-btn" type="button" title="中止当前生成">
                            <svg class="svg-icon btn-icon" viewBox="0 0 24 24"><rect width="14" height="14" x="5" y="5" rx="2"/></svg>
                            <span class="btn-text">中止</span>
                        </button>
                        <button class="node-ai-btn ai-regenerate-btn" type="button" title="再次生成">
                            <svg class="svg-icon btn-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                            <span class="btn-text">再次生成</span>
                        </button>
                    </div>
                ` : `
                    <button class="node-ai-btn" type="button" title="发送生成">
                        <span class="btn-text">发 送 生 成</span>
                    </button>
                `}
            </div>
        `;
}

function renderPreviewLoaderHtml(phase = 'generating', downloadProgress = null, options = {}) {
    const isMini = options.mini === true;
    const slotIndexAttr = options.slotIndex != null ? ` data-slot-index="${options.slotIndex}"` : '';
    let stage = 'generating';
    let progressPct = 0;

    if (downloadProgress) {
        if (typeof downloadProgress === 'string' && downloadProgress.endsWith('%')) {
            stage = 'downloading-progress';
            progressPct = parseInt(downloadProgress, 10) || 0;
        } else {
            stage = 'downloading-indeterminate';
        }
    } else if (phase === 'waiting') {
        stage = 'waiting';
    } else if (phase === 'submitting' || phase === 'uploading') {
        stage = 'submitting';
    } else {
        stage = 'generating';
    }

    const miniClass = isMini ? ' kaguya-preview-loader-mini' : '';
    return `
        <div class="kaguya-preview-loader${miniClass}" data-phase="${stage}"${slotIndexAttr}>
            <div class="kaguya-loader-stage stage-waiting-submitting">
                <div class="kaguya-loader-circle" aria-hidden="true">
                    <span class="kaguya-loader-circle-track"></span>
                    <span class="kaguya-loader-circle-mask"><span class="kaguya-loader-circle-sweep"></span></span>
                </div>
            </div>
            <div class="kaguya-loader-stage stage-generating">
                <div class="kaguya-loader-blocks-wrapper">
                    <div class="kaguya-loader-blocks"></div>
                </div>
            </div>
            <div class="kaguya-loader-stage stage-downloading-indeterminate">
                <div class="kaguya-loader-bar-indeterminate"></div>
            </div>
            <div class="kaguya-loader-stage stage-downloading-progress" style="--progress: ${progressPct}%;">
                <div class="kaguya-loader-bar-progress"></div>
            </div>
        </div>`;
}
window.renderPreviewLoaderHtml = renderPreviewLoaderHtml;

function getPreviewResultImageMeta(res, index, node) {
    if (!res) return { nameText: '', infoText: '' };
    let bytes = res.sourceBytes || res.bytes;
    if (!bytes && res.imageRef && typeof window.getWorkspaceImageResource === 'function') {
        const resource = window.getWorkspaceImageResource(res.imageRef);
        if (resource && resource.size) {
            bytes = resource.size;
        }
    }
    let infoText = formatResolution(res.origW, res.origH, bytes);
    if (res.cost != null) {
        infoText += ` · ￥${res.cost}`;
    }
    const nodeTitle = (node && node.title) || '预览';
    const total = (node && Array.isArray(node.results)) ? node.results.length : 1;
    const nameText = typeof getPreviewResultFilename === 'function'
        ? getPreviewResultFilename(res, index, nodeTitle)
        : (total === 1 ? nodeTitle : `${nodeTitle} ${(index != null ? index : 0) + 1}`);
    return { nameText, infoText };
}

function buildPreviewHoverOverlayHtml(node, item, usesSingleHoverOverlay = false) {
    if (!item || !item.res) return '';
    const meta = getPreviewResultImageMeta(item.res, item.index, node);
    const editedBadge = buildImageEditedBadge(item.res);
    const singleClass = usesSingleHoverOverlay ? ' preview-single-hover-overlay' : '';
    return `
                        <div class="img-overlay-top preview-hover-overlay${singleClass}">
                            <span class="img-name-tag image-renamable-name" title="双击名称重命名">${NODE_ICON_MAP.preview} <span class="img-name-text">${escapeHtml(meta.nameText)}</span>${editedBadge}</span>
                            <span class="img-res-tag">${escapeHtml(meta.infoText)}</span>
                        </div>`;
}

function isDirectRegenerateEnabled() {
    return !(window.appSettings && window.appSettings.previewRegenerateRequireHotkey);
}

function buildPreviewCellRegenerateButton(node, resultIndex = null) {
    const canRegenerate = typeof canRegeneratePreviewNode === 'function' && canRegeneratePreviewNode(node);
    if (!canRegenerate) return '';
    const requireRegenerateHotkey = !!(window.appSettings && window.appSettings.previewRegenerateRequireHotkey);
    const regenerateHotkeyLabel = typeof getPreviewRegenerateHotkeyLabel === 'function' ? getPreviewRegenerateHotkeyLabel(window.appSettings?.previewRegenerateHotkey) : 'Shift';
    const regenerateTitle = requireRegenerateHotkey
        ? (regenerateHotkeyLabel ? `按住 ${regenerateHotkeyLabel} 悬停后再次生成` : '已关闭图片悬停再次生成入口')
        : '按上级绘图节点参数再次生成';
    const parsedIndex = resultIndex == null ? null : parseInt(resultIndex, 10);
    const indexAttr = Number.isInteger(parsedIndex) ? ` data-index="${parsedIndex}"` : '';
    return `
            <button class="preview-regenerate-float-btn" type="button"${indexAttr} title="${escapeHtml(regenerateTitle)}">
                <svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                <span>再次生成</span>
            </button>`;
}

function buildPreviewCellStopButton(resultIndex = null) {
    const parsedIndex = resultIndex == null ? null : parseInt(resultIndex, 10);
    const indexAttr = Number.isInteger(parsedIndex) ? ` data-index="${parsedIndex}"` : '';
    return `
            <button class="preview-stop-float-btn" type="button"${indexAttr} title="停止当前生成">
                <svg class="svg-icon" viewBox="0 0 24 24"><rect width="14" height="14" x="5" y="5" rx="2"/></svg>
                <span>停止生成</span>
            </button>`;
}

function buildPreviewCellRegeneratingOverlay(node, index) {
    if (!node || !node.regeneratingSlots) return '';
    const startedAt = Number(node.regeneratingSlots[index]);
    if (!Number.isFinite(startedAt) || !startedAt) return '';
    const elapsed = typeof formatGenerationElapsedSeconds === 'function'
        ? formatGenerationElapsedSeconds(startedAt)
        : '0';
    const downloadProgress = node.downloadStatuses && node.downloadStatuses[index];
    const itemRetry = (node.retryStatuses && (node.retryStatuses[index] ?? node.retryStatuses[Number(index)])) || node.retryStatusText;
    const regeneratingLabel = itemRetry || (downloadProgress ? `下载中(${downloadProgress})` : '生成中');
    const loaderHtml = renderPreviewLoaderHtml('generating', downloadProgress, { mini: true, slotIndex: index });
    return `
        <div class="preview-regenerating-overlay">
            <div class="preview-regenerating-pill">
                ${loaderHtml}
                <span class="preview-regenerating-label-span">${regeneratingLabel}</span>
                <span class="preview-regenerating-time"><span data-preview-timer="${node.id}" data-start-time="${startedAt}">${elapsed}</span>s</span>
            </div>
        </div>`;
}

function buildPreviewGridImageCellHtml(node, item, extraClass = '', styleText = '') {
    const res = item.res || {};
    const meta = getPreviewResultImageMeta(res, item.index, node);
    const outputUrl = getPreviewResultFullUrl(res) || res.url || res.thumb || '';
    const displayUrl = getPreviewResultDisplayUrl(res, node);
    const thumbKey = `${node.id}:${item.index}:${outputUrl}`;
    const isThumbPreparing = previewCanvasThumbLoading.has(thumbKey);
    const downloadProgress = node.downloadStatuses && (node.downloadStatuses[item.index] ?? node.downloadStatuses[Number(item.index)]);
    const isDownloading = !!downloadProgress;
    const isDownloadFailed = !!(res.downloadError || (!res.imageRef && !displayUrl && outputUrl && outputUrl.startsWith('http') && !isThumbPreparing && !isDownloading));

    if (!displayUrl && outputUrl && !isDownloadFailed) {
        schedulePreviewResultCanvasThumbnail(node, item.index);
    }

    let imageBody = '';
    if (displayUrl) {
        imageBody = `<img class="preview-img" src="${escapeHtml(displayUrl)}" data-display-src="${escapeHtml(displayUrl)}" data-full-src="${escapeHtml(outputUrl || displayUrl)}" draggable="false" decoding="async" onload="handlePreviewImageLoad(this, '${escapeHtml(node.id)}', ${item.index})" />`;
    } else if (isDownloading) {
        const loaderHtml = renderPreviewLoaderHtml('downloading', downloadProgress, { slotIndex: item.index });
        imageBody = `
            <div class="preview-pending-thumb">
                ${loaderHtml}
                <span class="preview-pending-label-span">下载中(${downloadProgress})</span>
            </div>`;
    } else if (isDownloadFailed) {
        const errorReason = res.downloadErrorMsg || '网络波动或下载超时';
        imageBody = `
            <div class="preview-pending-thumb preview-download-error-state" title="${escapeHtml(errorReason)}">
                <svg class="svg-icon" viewBox="0 0 24 24" style="color:var(--danger);width:20px;height:20px;"><path d="M12 9v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"/></svg>
                <span style="color:var(--danger);font-weight:650;">原图未下载完成</span>
                <button class="preview-retry-btn" type="button" onclick="event.stopPropagation();if(typeof window.retryDownloadPreviewImage==='function')window.retryDownloadPreviewImage('${escapeHtml(node.id)}', ${item.index})">
                    <svg class="svg-icon" viewBox="0 0 24 24" style="width:13px;height:13px;margin-right:2px;"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.83.98 6.57 2.57L21 8"/><path d="M21 3v5h-5"/></svg>
                    <span>重新下载</span>
                </button>
            </div>`;
    } else if (isThumbPreparing) {
        const loaderHtml = renderPreviewLoaderHtml('submitting');
        imageBody = `<div class="preview-pending-thumb">${loaderHtml}<span>正在准备缩略图</span></div>`;
    } else {
        imageBody = `<div class="preview-pending-thumb"><span>正在准备缩略图</span><span>原图已保留在功能通道</span></div>`;
    }

    const isSlotRegenerating = !!(node && node.regeneratingSlots && Number.isFinite(Number(node.regeneratingSlots[item.index])) && Number(node.regeneratingSlots[item.index]) > 0);
    const pendingStateClass = displayUrl ? '' : ' preview-pending-state';

    return `
        <div class="preview-img-container ${extraClass}${pendingStateClass}" data-index="${item.index}" data-url="${escapeHtml(outputUrl)}" data-preview-name="${escapeHtml(meta.nameText)}" data-preview-res="${escapeHtml(meta.infoText)}" style="${styleText}">
            <div class="preview-img-frame">
                ${imageBody}
            </div>
            ${isSlotRegenerating ? buildPreviewCellStopButton(item.index) : buildPreviewCellRegenerateButton(node, item.index)}
            ${buildPreviewCellRegeneratingOverlay(node, item.index)}
        </div>`;
}

function buildPreviewNodeContent(node) {
    let innerContent = '';
    const iconMap = NODE_ICON_MAP;
    const previewElapsed = typeof formatGenerationElapsedSeconds === 'function'
        ? formatGenerationElapsedSeconds(node.startTime)
        : '0';
    const canRegenerate = typeof canRegeneratePreviewNode === 'function' && canRegeneratePreviewNode(node);
    const retryableResultTotal = Array.isArray(node.results)
        ? node.results.filter(res => res && (res.type === 'image' || res.type === 'error')).length
        : 0;
    const requireRegenerateHotkey = !!(window.appSettings && window.appSettings.previewRegenerateRequireHotkey);
    const regenerateHotkeyLabel = typeof getPreviewRegenerateHotkeyLabel === 'function' ? getPreviewRegenerateHotkeyLabel(window.appSettings?.previewRegenerateHotkey) : 'Shift';
    const regenerateTitle = requireRegenerateHotkey
        ? (regenerateHotkeyLabel ? `按住 ${regenerateHotkeyLabel} 悬停后再次生成` : '已关闭图片悬停再次生成入口')
        : '按上级绘图节点参数再次生成';
    const retryAllTitle = requireRegenerateHotkey
        ? (regenerateHotkeyLabel ? `按住 ${regenerateHotkeyLabel} 悬停后全部重试` : '已关闭预览节点顶部悬停操作入口')
        : '重新生成当前预览节点内的全部结果';
    const splitTitle = requireRegenerateHotkey
        ? (regenerateHotkeyLabel ? `按住 ${regenerateHotkeyLabel} 悬停后打散为单图预览节点` : '已关闭预览节点顶部悬停操作入口')
        : '打散为单图预览节点';
    const buildRegenerateButton = (resultIndex = null) => {
        if (!canRegenerate) return '';
        const parsedIndex = resultIndex == null ? null : parseInt(resultIndex, 10);
        const indexAttr = Number.isInteger(parsedIndex) ? ` data-index="${parsedIndex}"` : '';
        return `
                <button class="preview-regenerate-float-btn" type="button"${indexAttr} title="${escapeHtml(regenerateTitle)}">
                    <svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                    <span>再次生成</span>
                </button>`;
    };
    const buildPreviewActionToolbar = (extraButtons = '') => {
        const buttons = `${extraButtons}`.trim();
        return buttons ? `<div class="preview-action-toolbar">${buttons}</div>` : '';
    };
    const buildPendingPreview = (index, ratioCSS = '', extraClass = 'preview-grid-cell') => {
        const startedAt = node.pendingStartTime || node.startTime || Date.now();
        const elapsed = typeof formatGenerationElapsedSeconds === 'function'
            ? formatGenerationElapsedSeconds(startedAt)
            : previewElapsed;
        const downloadProgress = node.downloadStatuses && node.downloadStatuses[index];
        const itemRetry = (node.retryStatuses && (node.retryStatuses[index] ?? node.retryStatuses[Number(index)])) || node.retryStatusText;
        const pendingLabel = itemRetry || (downloadProgress
            ? `图片下载中(${downloadProgress})`
            : (node.generationPhase === 'waiting'
                ? `等待中(${node.waitingRemainingSec ?? 3}s)`
                : (node.generationPhase === 'uploading'
                    ? '图片上传中'
                    : (node.generationPhase === 'submitting' ? '提交中' : '生成中'))));
        const loaderHtml = renderPreviewLoaderHtml(node.generationPhase, downloadProgress, { slotIndex: index });
        return `
                    <div class="preview-img-container ${extraClass} preview-pending-container" data-index="${index}" style="${ratioCSS}">
                        <div class="preview-pending-thumb">
                            ${loaderHtml}
                            <span class="preview-pending-label-span">${pendingLabel}</span>
                            <span class="preview-pending-time"><span id="timer-${node.id}-${index}" data-preview-timer="${node.id}" data-start-time="${startedAt}">${elapsed}</span>s</span>
                        </div>
                        ${buildPreviewCellStopButton(index)}
                    </div>`;
    };
    const getRegeneratingSlotStartTime = (index) => {
        if (!node || !node.regeneratingSlots) return 0;
        const startedAt = Number(node.regeneratingSlots[index]);
        return Number.isFinite(startedAt) ? startedAt : 0;
    };
    const buildRegeneratingOverlay = (index) => {
        const startedAt = getRegeneratingSlotStartTime(index);
        if (!startedAt) return '';
        const elapsed = typeof formatGenerationElapsedSeconds === 'function'
            ? formatGenerationElapsedSeconds(startedAt)
            : '0';
        const downloadProgress = node.downloadStatuses && node.downloadStatuses[index];
        const itemRetry = (node.retryStatuses && (node.retryStatuses[index] ?? node.retryStatuses[Number(index)])) || node.retryStatusText;
        const regeneratingLabel = itemRetry || (downloadProgress ? `下载中(${downloadProgress})` : '生成中');
        const loaderHtml = renderPreviewLoaderHtml('generating', downloadProgress, { mini: true, slotIndex: index });
        return `
                        <div class="preview-regenerating-overlay">
                            <div class="preview-regenerating-pill">
                                ${loaderHtml}
                                <span class="preview-regenerating-label-span">${regeneratingLabel}</span>
                                <span class="preview-regenerating-time"><span data-preview-timer="${node.id}" data-start-time="${startedAt}">${elapsed}</span>s</span>
                            </div>
                        </div>`;
    };
    const buildErrorPreview = (index = 0, extraClass = '') => {
        const parsedIndex = parseInt(index, 10);
        const resultIndex = Number.isInteger(parsedIndex) ? parsedIndex : 0;
        const resErr = (node.results && node.results[resultIndex] && node.results[resultIndex].error) || '';
        const rawErr = resErr || (node.errorMessages && node.errorMessages[0]) || '';
        const friendlyReason = (node.results && node.results[resultIndex] && node.results[resultIndex].friendlyErrorMsg)
            || node.friendlyErrorMsg
            || (typeof window.parseFriendlyErrorMessage === 'function' ? window.parseFriendlyErrorMessage(rawErr) : '生成请求失败');
        const tooltipText = rawErr ? `原始错误: ${rawErr}\n(完整日志请查看历史记录)` : '详细报错请查看历史记录';
        
        const taskId = (node.pendingTaskInfo && node.pendingTaskInfo.taskId) || node.lastTaskId || '';
        const shortTaskId = taskId ? (taskId.length > 12 ? taskId.substring(0, 10) + '...' : taskId) : '';
        const actionBtnText = taskId ? `根据 ID (${shortTaskId}) 重新获取` : '输入 Task ID 重新获取';
        const actionBtnTitle = taskId ? `使用已保存的任务 ID [${taskId}] 重新向服务器拉取生成的图片` : '手动输入服务端的 Task ID 重新拉取图片，避免重复发起请求';

        const actionBtnHtml = `
            <button class="preview-error-main-btn preview-fetch-by-taskid-btn" type="button" data-index="${resultIndex}" title="${escapeHtml(actionBtnTitle)}">
                <svg class="svg-icon" viewBox="0 0 24 24" style="width:14px;height:14px;margin-right:3px;"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
                <span>${escapeHtml(actionBtnText)}</span>
            </button>`;

        const isSlotRegenerating = getRegeneratingSlotStartTime(resultIndex) > 0;

        return `<div class="preview-error-thumb ${extraClass}" data-index="${resultIndex}" title="${escapeHtml(tooltipText)}">
            <div class="preview-error-header" style="display:flex;align-items:center;gap:4px;margin-bottom:2px;">
                <svg class="svg-icon" viewBox="0 0 24 24" style="width:16px;height:16px;color:var(--danger);"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                <strong style="font-size:13px;color:var(--danger);">生成未完成</strong>
            </div>
            <span class="preview-error-reason">${escapeHtml(friendlyReason)}</span>
            ${actionBtnHtml}
            ${isSlotRegenerating ? buildPreviewCellStopButton(resultIndex) : ''}
            ${buildRegeneratingOverlay(resultIndex)}
        </div>`;
    };

        if (node.isGenerating && (!node.results || node.results.length === 0)) {
            innerContent += buildPreviewActionToolbar();
            let pendingText = '正在生成...';
            const firstDownloadProgress = node.downloadStatuses ? Object.values(node.downloadStatuses)[0] : null;
            if (node.retryStatusText) {
                pendingText = node.retryStatusText;
            } else if (node.downloadStatuses && Object.keys(node.downloadStatuses).length > 0) {
                const progresses = Object.values(node.downloadStatuses);
                pendingText = `图片下载中(${progresses.join(', ')})...`;
            } else if (node.generationPhase === 'waiting') {
                pendingText = `等待中(${node.waitingRemainingSec ?? 3}s)...`;
            } else if (node.generationPhase === 'uploading') {
                pendingText = '图片上传中...';
            } else if (node.generationPhase === 'submitting') {
                pendingText = '提交中...';
            }
            const loaderHtml = renderPreviewLoaderHtml(node.generationPhase, firstDownloadProgress);
            innerContent += `
                <div class="preview-empty">
                    ${loaderHtml}
                    <span style="font-weight:600;"><span class="preview-empty-label-span">${pendingText}</span> <span id="timer-${node.id}" data-preview-timer="${node.id}" data-start-time="${node.startTime || Date.now()}" style="font-family:monospace; color:var(--accent);">${previewElapsed}</span>s</span>
                    ${buildPreviewCellStopButton(null)}
                </div>`;
        } else if (node.errorMessages && node.errorMessages.length > 0 && (!node.results || node.results.length === 0)) {
            const retryAllButton = canRegenerate ? `
                    <button class="preview-regenerate-all-btn" type="button" title="${escapeHtml(retryAllTitle)}">
                        <svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                        <span>全部重试</span>
                    </button>` : '';
            innerContent += buildPreviewActionToolbar(retryAllButton);
            innerContent += `
                <div class="preview-grid" style="grid-template-columns: repeat(1, minmax(0, 1fr));">
                    ${buildErrorPreview(0)}
                </div>`;
        } else if (!node.results || node.results.length === 0) {
            innerContent += buildPreviewActionToolbar();
            innerContent += `<div class="preview-empty">等待数据接入</div>`;
        } else {
            const imageItems = getPreviewImageItems(node);
            const total = node.results.length;
            const imageTotal = imageItems.length;
            const splitCandidateTotal = Array.isArray(node.results)
                ? node.results.filter(res => res && (res.type === 'image' || res.type === 'error')).length
                : imageTotal;
            const activeIndex = imageItems.some(item => item.index === node.activePreviewIndex)
                ? node.activePreviewIndex
                : (imageItems[0] ? imageItems[0].index : 0);
            const activeItem = imageItems.find(item => item.index === activeIndex) || imageItems[0];
            const isSingleImageMode = imageTotal === 1 && total === 1 && activeItem;
            const isFocusMode = node.previewMode === 'focus' && imageTotal > 1 && activeItem;
            const usesSingleHoverOverlay = isSingleImageMode || isFocusMode;
            const toggleModeTitle = requireRegenerateHotkey
                ? (regenerateHotkeyLabel ? `按住 ${regenerateHotkeyLabel} 悬停后切换为${isFocusMode ? '网格查看' : '大图查看'}` : '已关闭预览节点顶部悬停操作入口')
                : `切换为${isFocusMode ? '网格查看' : '大图查看'}`;
            const toggleModeButton = imageTotal > 1 ? `
                    <button class="preview-action-btn preview-toggle-mode-btn" type="button" title="${escapeHtml(toggleModeTitle)}">
                        ${isFocusMode ? `
                        <svg class="svg-icon" viewBox="0 0 24 24"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>
                        <span>网格查看</span>` : `
                        <svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
                        <span>大图查看</span>`}
                    </button>` : '';
            const retryAllButton = canRegenerate && retryableResultTotal > 0 ? `
                    <button class="preview-regenerate-all-btn" type="button" title="${escapeHtml(retryAllTitle)}">
                        <svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                        <span>全部重试</span>
                    </button>` : '';
            const splitButton = splitCandidateTotal > 1 && typeof canSplitPreviewNode === 'function' && canSplitPreviewNode(node) ? `
                    <button class="preview-split-btn" type="button" title="${escapeHtml(splitTitle)}">
                        <svg class="svg-icon" viewBox="0 0 24 24"><rect width="8" height="8" x="3" y="3" rx="2"/><rect width="8" height="8" x="13" y="3" rx="2"/><rect width="8" height="8" x="3" y="13" rx="2"/><rect width="8" height="8" x="13" y="13" rx="2"/></svg>
                        <span>打散</span>
                    </button>` : '';
            const getPreviewImageMeta = (item) => {
                const res = item.res;
                let bytes = res.sourceBytes || res.bytes;
                if (!bytes && res.imageRef && typeof window.getWorkspaceImageResource === 'function') {
                    const resource = window.getWorkspaceImageResource(res.imageRef);
                    if (resource && resource.size) {
                        bytes = resource.size;
                    }
                }
                let infoText = formatResolution(res.origW, res.origH, bytes);
                if (res.cost != null) {
                    infoText += ` · ￥${res.cost}`;
                }
                const nameText = typeof getPreviewResultFilename === 'function'
                    ? getPreviewResultFilename(res, item.index, node.title || '预览')
                    : (imageTotal === 1 ? (node.title || '预览') : `${node.title || '预览'} ${item.index + 1}`);
                return { nameText, infoText };
            };
            const buildPreviewImage = (item, extraClass = '', styleText = '') => {
                return buildPreviewGridImageCellHtml(node, item, extraClass, styleText);
            };

            if (activeItem) innerContent += buildPreviewHoverOverlayHtml(node, activeItem, usesSingleHoverOverlay);
            innerContent += buildPreviewActionToolbar(`${toggleModeButton}${splitButton}${retryAllButton}`);
            if (isFocusMode || isSingleImageMode) {
                innerContent += `
                    <div class="preview-focus">
                        <div class="preview-focus-main">
                            ${buildPreviewImage(activeItem, 'preview-main-image', '')}
                        </div>
                    </div>`;
                if (!isSingleImageMode && imageTotal > 1) {
                    const panelThumbs = imageItems.map(item => {
                        const meta = getPreviewImageMeta(item);
                        const rawThumbUrl = getPreviewResultDisplayUrl(item.res, node);
                        const rawFullUrl = getPreviewResultFullUrl(item.res) || item.res.url || '';
                        const thumbKey = `${node.id}:${item.index}:${rawFullUrl}`;
                        const isPreparing = previewCanvasThumbLoading.has(thumbKey);
                        const isDownloadErr = !!(item.res.downloadError || (!item.res.imageRef && !rawThumbUrl && rawFullUrl.startsWith('http') && !isPreparing));

                        if (!rawThumbUrl && rawFullUrl && !isDownloadErr) schedulePreviewResultCanvasThumbnail(node, item.index);
                        let thumbHtml = '';
                        if (rawThumbUrl) {
                            thumbHtml = `<img src="${escapeHtml(rawThumbUrl)}" draggable="false" decoding="async" />`;
                        } else if (isDownloadErr) {
                            thumbHtml = `<div class="preview-pending-thumb" title="未下载完成"><svg class="svg-icon" viewBox="0 0 24 24" style="color:var(--danger);width:14px;height:14px;"><path d="M12 9v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"/></svg></div>`;
                        } else {
                            thumbHtml = `<div class="preview-pending-thumb"><span>准备中</span></div>`;
                        }
                        const activeClass = item.index === activeIndex ? 'active' : '';
                        return `
                            <div class="preview-thumb ${activeClass}" data-index="${item.index}" data-url="${escapeHtml(rawFullUrl)}" data-preview-name="${escapeHtml(meta.nameText)}" data-preview-res="${escapeHtml(meta.infoText)}">
                                ${thumbHtml}
                                <span class="preview-thumb-index">${item.index + 1}</span>
                            </div>`;
                    }).join('');
                    innerContent += `
                        <div class="preview-thumb-panel">
                            <div class="preview-thumb-panel-title">${imageTotal} 张</div>
                            <div class="preview-thumb-panel-list">${panelThumbs}</div>
                        </div>`;
                }
            } else {
                const gridMetrics = getPreviewGridMetrics(total);
                const cols = gridMetrics.cols;
                const gridStyle = `grid-template-columns: repeat(${cols}, minmax(0, 1fr));`;
                innerContent += `<div class="preview-grid" style="${gridStyle}">`;
                (node.results || []).forEach((res, index) => {
                    if (!res) return;
                    const cellClass = getPreviewGridCellClassNames(index, gridMetrics);
                    if (res.type === 'image') {
                        const ratioCSS = 'aspect-ratio: 1; height: auto;';
                        innerContent += buildPreviewImage({ res, index }, cellClass, ratioCSS);
                    } else if (res.type === 'pending') {
                        innerContent += buildPendingPreview(index, 'aspect-ratio: 1; height: auto;', cellClass);
                    } else if (res.type === 'error') {
                        innerContent += buildErrorPreview(index, cellClass);
                    } else if (res.type === 'text') {
                        innerContent += `<div class="node-content-text ${cellClass}" style="grid-column: 1 / -1; background:#f1f5f9;" contenteditable="true">${escapeHtml(res.content || '')}</div>`;
                    }
                });
                innerContent += `</div>`;
            }
        }
    return innerContent;
}

function buildNodeInnerContent(node) {
    if (node.type === 'group') {
        return buildGroupNodeContent(node);
    }
    let innerContent = buildNodeTitleContent(node);
    const refPanelHtml = buildRefPanelHtml(node);

    // 1. 优先调用节点插件注册表 (实现节点完全解耦与开放扩展)
    if (window.NodeRegistry && typeof window.NodeRegistry.safeRenderContent === 'function') {
        const pluginHtml = window.NodeRegistry.safeRenderContent(node, { refPanelHtml });
        if (pluginHtml !== null && pluginHtml !== undefined) {
            return innerContent + pluginHtml;
        }
    }

    // 2. 兜底回退到既有单体分支（向后兼容保障）
    if (node.type === 'text') {
        innerContent += buildTextNodeContent(node);
    } else if (node.type === 'parallel') {
        innerContent += buildParallelNodeContent(node);
    } else if (node.type === 'folder') {
        innerContent += buildFolderNodeContent(node);
    } else if (node.type === 'image') {
        innerContent += buildImageNodeContent(node);
    } else if (node.type === 'sketch') {
        innerContent += buildSketchNodeContent(node);
    } else if (node.type === 'compare') {
        innerContent += buildCompareNodeContent(node);
    } else if (node.type === 'chat') {
        innerContent += buildChatNodeContent(node, refPanelHtml);
    } else if (node.type === 'ai') {
        innerContent += buildAINodeContent(node, refPanelHtml);
    } else if (node.type === 'preview') {
        innerContent += buildPreviewNodeContent(node);
    } else if (node.type === 'crop') {
        innerContent += buildCropNodeContent(node);
    } else if (node.type === 'imageProcessor') {
        innerContent += buildImageProcessorNodeContent(node);
    } else if (node.type === 'stitch') {
        innerContent += buildStitchNodeContent(node);
    } else if (node.type === 'camera') {
        innerContent += typeof buildCameraNodeContent === 'function' ? buildCameraNodeContent(node) : '';
    }

    return innerContent;
}

function selectImageFilenameBase(input) {
    if (!input) return;
    const value = input.value || '';
    const dotIndex = value.lastIndexOf('.');
    const selectionEnd = dotIndex > 0 ? dotIndex : value.length;
    input.setSelectionRange(0, selectionEnd);
}

function bindImageFilenameRename(nameTag, targetResolver) {
    if (!nameTag || typeof renameImageTarget !== 'function') return;
    nameTag.classList.add('image-renamable-name');
    nameTag.setAttribute('aria-label', '双击名称重命名');
    nameTag.addEventListener('mousedown', event => event.stopPropagation());
    nameTag.addEventListener('click', event => event.stopPropagation());
    nameTag.addEventListener('dblclick', event => {
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
        const target = typeof targetResolver === 'function' ? targetResolver() : targetResolver;
        if (!target || !target.nodeId) return;
        const textEl = nameTag.querySelector('.img-name-text');
        if (!textEl || nameTag.querySelector('.image-name-input')) return;

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'image-name-input';
        input.value = textEl.textContent || '';
        input.maxLength = 180;
        input.spellcheck = false;
        input.autocomplete = 'off';
        input.setAttribute('aria-label', '图片文件名');

        let settled = false;
        const finish = (commit) => {
            if (settled) return;
            settled = true;
            if (!commit) {
                input.replaceWith(textEl);
                return;
            }
            const result = renameImageTarget(target, input.value);
            if (!result || !result.ok) {
                if (result?.reason === 'empty' && typeof showToast === 'function') {
                    showToast('图片名称不能为空');
                }
                if (input.isConnected) input.replaceWith(textEl);
                return;
            }
            if (!result.changed && input.isConnected) input.replaceWith(textEl);
        };

        input.addEventListener('mousedown', event => event.stopPropagation());
        input.addEventListener('click', event => event.stopPropagation());
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                finish(true);
            } else if (event.key === 'Escape') {
                event.preventDefault();
                finish(false);
            }
        });
        input.addEventListener('blur', () => finish(true));
        textEl.replaceWith(input);
        input.focus();
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => selectImageFilenameBase(input));
        } else {
            selectImageFilenameBase(input);
        }
    });
}

function bindNodeEvents(el, node) {
    // === 绑定事件 ===
    const textContent = el.querySelector('.node-content-text');
    if (textContent) {
        textContent.addEventListener('mousedown', e => e.stopPropagation());
        const syncTextContent = (target) => {
            const raw = (target.textContent || '').replace(/[\u200B\u00A0\s\r\n]/g, '');
            if (!raw && target.innerHTML !== '') {
                target.innerHTML = '';
            }
            node.content = target.innerText;
            renderEdges();
        };
        textContent.addEventListener('input', e => syncTextContent(e.target));
        textContent.addEventListener('blur', e => syncTextContent(e.target));
    }
    const debugNodeActions = el.querySelectorAll('.debug-node-action');
    debugNodeActions.forEach(btn => {
        btn.addEventListener('mousedown', e => { e.stopPropagation(); e.preventDefault(); });
        btn.addEventListener('click', e => {
            e.stopPropagation();
            if (btn.dataset.action === 'copy-debug') copyDebugNodeContent(node.id, btn);
            if (btn.dataset.action === 'export-debug') exportDebugNodeContent(node.id);
        });
    });
    
    if (node.type === 'chat') {
        const chatInput = el.querySelector(`#chat-input-${node.id}`);
        const historyCountInput = el.querySelector('.chat-history-count');
        const chatActionButtons = el.querySelectorAll('.chat-bubble-action');
        const chatBubbleImages = el.querySelectorAll('.chat-bubble-image');
        
            if (chatInput) {
                if (typeof cleanEditorEmptyArtifacts === 'function') {
                    cleanEditorEmptyArtifacts(chatInput);
                }
                chatInput.addEventListener('mousedown', e => {
                    focusNodeSelection(node.id);
                    if (typeof ensureEditorCaretValid === 'function') {
                        setTimeout(() => ensureEditorCaretValid(chatInput), 0);
                    }
                    e.stopPropagation();
                });
                chatInput.addEventListener('compositionstart', () => {
                    chatInput._isComposing = true;
                });
                chatInput.addEventListener('compositionupdate', () => {
                    chatInput._isComposing = true;
                });
                chatInput.addEventListener('compositionend', () => {
                    chatInput._isComposing = false;
                    node.chatDraft = serializePromptRichText(chatInput);
                    if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(chatInput);
                    savePromptSelection(chatInput);
                });
                chatInput.addEventListener('input', e => {
                    if (chatInput._isComposing || e.isComposing) return;
                    node.chatDraft = serializePromptRichText(e.target);
                    if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(chatInput);
                    savePromptSelection(chatInput);
                });
            chatInput.addEventListener('focus', () => {
                if (typeof ensureEditorCaretValid === 'function') {
                    ensureEditorCaretValid(chatInput);
                }
                savePromptSelection(chatInput);
            });
            chatInput.addEventListener('mouseup', () => savePromptSelection(chatInput));
            chatInput.addEventListener('keyup', (e) => {
                if (chatInput._isComposing || e.isComposing || e.keyCode === 229) return;
                savePromptSelection(chatInput);
            });
            chatInput.addEventListener('click', (e) => {
                const delBtn = e.target.closest ? e.target.closest('.prompt-ref-del') : null;
                if (delBtn) {
                    e.preventDefault();
                    e.stopPropagation();
                    const token = delBtn.closest('.prompt-ref-token');
                    if (token && chatInput.contains(token)) {
                        const prev = token.previousSibling;
                        const next = token.nextSibling;
                        token.remove();
                        if (next && next.nodeType === Node.TEXT_NODE && next.nodeValue.startsWith('\u200B')) {
                            next.nodeValue = next.nodeValue.replace(/^\u200B+/, '');
                        }
                        const sel = window.getSelection();
                        const range = document.createRange();
                        if (prev && prev.nodeType === Node.TEXT_NODE) {
                            range.setStart(prev, prev.nodeValue.length);
                        } else if (next && next.nodeType === Node.TEXT_NODE) {
                            range.setStart(next, 0);
                        } else {
                            range.selectNodeContents(chatInput);
                            range.collapse(false);
                        }
                        range.collapse(true);
                        if (sel) {
                            sel.removeAllRanges();
                            sel.addRange(range);
                        }
                        savePromptSelection(chatInput);
                        if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(chatInput);
                        chatInput.dispatchEvent(new Event('input', { bubbles: true }));
                        recordHistory();
                    }
                }
            });
            chatInput.addEventListener('keydown', e => {
                if (chatInput._isComposing || e.isComposing || e.keyCode === 229) {
                    return;
                }
                if ((e.ctrlKey || e.altKey || e.metaKey) && /^[1-9]$/.test(e.key)) {
                    const refIndex = parseInt(e.key, 10) - 1;
                    if ((node.orderedRefImages || []).length > refIndex) {
                        e.preventDefault();
                        insertPromptRefAtCursor(node.id, refIndex);
                    }
                    return;
                }
                if (e.key === 'Backspace') {
                    if (typeof handleRichEditorBackspace === 'function' && handleRichEditorBackspace(e, chatInput)) {
                        return;
                    }
                }
                if (e.key === 'Delete') {
                    if (typeof handleRichEditorDelete === 'function' && handleRichEditorDelete(e, chatInput)) {
                        return;
                    }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendChatMessage(node.id);
                    return;
                }
                if (e.key === 'Enter' && e.shiftKey) {
                    e.preventDefault();
                    document.execCommand('insertLineBreak');
                }
            });
            chatInput.addEventListener('paste', (e) => handleRichEditorPaste(e, node.id));
            chatInput.addEventListener('copy', (e) => {
                if (typeof handleRichEditorCopy === 'function') handleRichEditorCopy(e, chatInput);
            });
            chatInput.addEventListener('cut', (e) => {
                if (typeof handleRichEditorCut === 'function') handleRichEditorCut(e, chatInput);
            });
            chatInput.addEventListener('mouseover', (e) => {
                const targetEl = e.target.nodeType === 1 ? e.target : e.target.parentElement;
                const token = targetEl && targetEl.closest ? targetEl.closest('.prompt-ref-token') : null;
                if (!token || !chatInput.contains(token)) return;
                if (token.dataset.refUrl) showPromptRefTooltip(token.dataset.refUrl, e.clientX, e.clientY);
            });
            chatInput.addEventListener('mousemove', (e) => {
                const targetEl = e.target.nodeType === 1 ? e.target : e.target.parentElement;
                const token = targetEl && targetEl.closest ? targetEl.closest('.prompt-ref-token') : null;
                if (token && chatInput.contains(token) && token.dataset.refUrl) {
                    if (!promptRefTooltip.classList.contains('show')) showPromptRefTooltip(token.dataset.refUrl, e.clientX, e.clientY);
                    else movePromptRefTooltip(e.clientX, e.clientY);
                }
            });
            chatInput.addEventListener('mouseout', (e) => {
                const targetEl = e.target.nodeType === 1 ? e.target : e.target.parentElement;
                const token = targetEl && targetEl.closest ? targetEl.closest('.prompt-ref-token') : null;
                if (!token || !chatInput.contains(token)) return;
                const nextToken = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.prompt-ref-token') : null;
                if (nextToken !== token) hidePromptRefTooltip();
            });
            chatInput.addEventListener('blur', () => hidePromptRefTooltip());
        }
        if (historyCountInput) {
            historyCountInput.addEventListener('mousedown', e => e.stopPropagation());
            historyCountInput.addEventListener('change', e => {
                let val = parseInt(e.target.value, 10);
                if (isNaN(val) || val < 1) val = 1;
                if (val > 99) val = 99;
                node.historyCount = val;
                e.target.value = val;
                recordHistory();
            });
        }
        const clearBtn = el.querySelector('[data-action="clear-chat-history"]');
        if (clearBtn) {
            clearBtn.addEventListener('mousedown', e => { e.stopPropagation(); e.preventDefault(); });
            clearBtn.addEventListener('click', e => {
                e.stopPropagation();
                if (!Array.isArray(node.messages) || node.messages.length === 0) return;
                node.messages = [];
                markNodeDirty(node.id);
                renderNodes();
                recordHistory();
                showToast('已清空对话记录');
            });
        }
        chatActionButtons.forEach(btn => {
            btn.addEventListener('mousedown', e => { e.stopPropagation(); e.preventDefault(); });
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const msgIndex = parseInt(btn.dataset.msgIndex, 10);
                const msg = (node.messages || [])[msgIndex];
                if (!msg) return;
                if (btn.dataset.action === 'copy-chat-msg') {
                    const text = getPromptDisplayText(normalizeLegacyPromptRefs(msg.content || ''));
                    try {
                        await navigator.clipboard.writeText(text);
                        if (window.morphIcon) {
                            window.morphIcon(btn, '<polyline points="20 6 9 17 4 12"/>', 'snappy');
                            setTimeout(() => {
                                window.morphIcon(btn, '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>', 'snappy');
                            }, 1500);
                        }
                        showToast('已复制消息');
                    } catch (err) {
                        showToast('复制失败');
                    }
                } else if (btn.dataset.action === 'rewrite-chat-msg') {
                    setChatDraft(node.id, msg.content || '', true);
                } else if (btn.dataset.action === 'delete-chat-msg') {
                    node.messages.splice(msgIndex, 1);
                    markNodeDirty(node.id);
                    renderNodes();
                    recordHistory();
                    showToast('已删除消息');
                }
            });
        });
        chatBubbleImages.forEach(img => {
            img.addEventListener('mousedown', e => e.stopPropagation());
            img.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                openLightboxSingle(img.dataset.chatImageUrl || img.src, { name: '对话图片' });
            });
        });
        setTimeout(() => {
            const listEl = document.getElementById(`chat-list-${node.id}`);
            if (listEl) listEl.scrollTop = listEl.scrollHeight;
        }, 10);
    }

    if (node.type === 'ai' || node.type === 'chat') {
        observeFolderReferenceThumbnails(el);
        const refItems = el.querySelectorAll('.ref-img-item');
        refItems.forEach(item => {
            let previewTimer = null;
            item.addEventListener('mouseenter', (e) => {
                if (state.interaction.dragRefIndex !== null) return;
                const idx = parseInt(item.dataset.index);
                const nodeRefImages = node.orderedRefImages || [];
                const refItem = nodeRefImages[idx];
                if (!refItem) return;
                
                const imgSrc = getReferenceCanvasDisplayUrl(refItem);
                const largeUrl = refItem.originalUrl || refItem.fullImage || refItem.url || imgSrc;
                if (!largeUrl) return;

                previewTimer = setTimeout(() => {
                    if (typeof showThumbnailLargePreview === 'function') {
                        showThumbnailLargePreview(largeUrl, e.clientX, e.clientY);
                    }
                }, 500);
            });

            item.addEventListener('mousemove', (e) => {
                if (typeof moveThumbnailLargePreview === 'function') {
                    moveThumbnailLargePreview(e.clientX, e.clientY);
                }
            });

            const clearPreview = () => {
                if (previewTimer) {
                    clearTimeout(previewTimer);
                    previewTimer = null;
                }
                if (typeof hideThumbnailLargePreview === 'function') {
                    hideThumbnailLargePreview();
                }
            };
            item.addEventListener('mouseleave', clearPreview);

            item.addEventListener('mousedown', (e) => {
                clearPreview();
                e.preventDefault();
                e.stopPropagation(); 
                const idx = parseInt(item.dataset.index);
                let currentIdx = idx;
                let isDrag = false;
                const startX = e.clientX; const startY = e.clientY;
                
                const mouseMoveHandler = (moveEvent) => {
                    if (!isDrag && (Math.abs(moveEvent.clientX - startX) > 3 || Math.abs(moveEvent.clientY - startY) > 3)) {
                        isDrag = true;
                        state.interaction.dragRefIndex = idx;
                        item.classList.add('ref-drag-ghost');
                        
                        let dragThumbnail = document.getElementById('drag-ref-thumbnail-preview');
                        if (!dragThumbnail) {
                            dragThumbnail = document.createElement('div');
                            dragThumbnail.id = 'drag-ref-thumbnail-preview';
                            dragThumbnail.style.position = 'fixed';
                            dragThumbnail.style.pointerEvents = 'none';
                            dragThumbnail.style.zIndex = '99999';
                            dragThumbnail.style.width = '64px';
                            dragThumbnail.style.height = '64px';
                            dragThumbnail.style.borderRadius = 'var(--radius-sm, 8px)';
                            dragThumbnail.style.border = '2px solid var(--accent, #3b82f6)';
                            dragThumbnail.style.boxShadow = 'var(--shadow-card, 0 4px 12px rgba(0,0,0,0.15))';
                            dragThumbnail.style.background = 'var(--surface, #ffffff)';
                            dragThumbnail.style.backgroundSize = 'cover';
                            dragThumbnail.style.backgroundPosition = 'center';
                            dragThumbnail.style.backgroundRepeat = 'no-repeat';
                            dragThumbnail.style.opacity = '0.8';
                            dragThumbnail.style.transform = 'translate(12px, 12px)';
                            document.body.appendChild(dragThumbnail);
                        }
                        
                        const imgEl = item.querySelector('img');
                        if (imgEl && imgEl.src) {
                            dragThumbnail.style.backgroundImage = `url(${JSON.stringify(imgEl.src)})`;
                            dragThumbnail.innerHTML = '';
                            dragThumbnail.style.display = 'block';
                        } else {
                            dragThumbnail.style.backgroundImage = 'none';
                            dragThumbnail.style.display = 'block';
                            const badge = item.querySelector('.ref-img-badge');
                            const badgeText = badge ? badge.textContent : '';
                            dragThumbnail.innerHTML = `<div style="width:100%; height:100%; display:flex; align-items:center; justify-content:center; font-size:12px; color:var(--text-soft, #6b7280); font-weight:bold; background:var(--surface-soft, #f3f4f6); border-radius:var(--radius-sm, 8px);">${badgeText || 'Pic'}</div>`;
                        }
                    }
                    
                    if(isDrag) {
                        const dragThumbnail = document.getElementById('drag-ref-thumbnail-preview');
                        if (dragThumbnail) {
                            dragThumbnail.style.left = `${moveEvent.clientX}px`;
                            dragThumbnail.style.top = `${moveEvent.clientY}px`;
                        }
                        
                        const dropTarget = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)?.closest('.ref-img-item');
                        if (dropTarget && dropTarget.dataset.nodeid === node.id) {
                            const dropIdx = parseInt(dropTarget.dataset.index, 10);
                            if (dropIdx === currentIdx || Number.isNaN(dropIdx)) return;
                            const arr = node.orderedRefImages;
                            if (!Array.isArray(arr) || currentIdx < 0 || currentIdx >= arr.length || dropIdx < 0 || dropIdx >= arr.length) return;
                            const moved = arr.splice(currentIdx, 1)[0];
                            arr.splice(dropIdx, 0, moved);
                            
                            currentIdx = dropIdx;
                            state.interaction.dragRefIndex = dropIdx; 
                            markNodeDirty(node.id);
                            renderNodes(); updateAlignPanelVisibility();
                        }
                    }
                };
                
                const mouseUpHandler = () => {
                    document.removeEventListener('mousemove', mouseMoveHandler);
                    document.removeEventListener('mouseup', mouseUpHandler);
                    window.removeEventListener('blur', mouseUpHandler);
                    state.interaction.dragRefIndex = null;
                    
                    const dragThumbnail = document.getElementById('drag-ref-thumbnail-preview');
                    if (dragThumbnail) {
                        dragThumbnail.style.display = 'none';
                        dragThumbnail.innerHTML = '';
                    }
                    
                    if(!isDrag && (node.type === 'ai' || node.type === 'chat')) {
                        insertPromptRefAtCursor(node.id, idx, { recordHistory: false });
                        updateAlignPanelVisibility();
                        return;
                    }
                    if (isDrag) {
                        // 拖拽改变了参考图顺序后，同步更新输入框中可能引用的图片缩略图及状态
                        const promptEditor = getRichRefEditor ? getRichRefEditor(node.id) : null;
                        if (promptEditor && node.type === 'ai') {
                            const serialized = serializePromptRichText(promptEditor);
                            node.prompt = serialized;
                            if (typeof setRichEditorContent === 'function') {
                                setRichEditorContent(promptEditor, serialized, node.orderedRefImages || [], false);
                            }
                        } else if (node.type === 'chat') {
                            const chatInput = document.getElementById(`chat-input-${node.id}`);
                            if (chatInput && typeof setRichEditorContent === 'function') {
                                const serialized = serializePromptRichText(chatInput);
                                node.chatDraft = serialized;
                                setRichEditorContent(chatInput, serialized, node.orderedRefImages || [], false);
                            }
                        }
                    }
                    recordHistory();
                    markNodeDirty(node.id);
                    renderNodes(); updateAlignPanelVisibility();
                };
                document.addEventListener('mousemove', mouseMoveHandler);
                document.addEventListener('mouseup', mouseUpHandler);
                window.addEventListener('blur', mouseUpHandler);
            });
        });


        // 模型下拉列表公用逻辑
        const msTrigger = el.querySelector('.ms-trigger');
        const msDropdown = el.querySelector('.ms-dropdown');
        const msSearch = el.querySelector('.ms-search');
        const msList = el.querySelector('.ms-list');

        if (msTrigger && msDropdown) {
            msTrigger.addEventListener('mousedown', (e) => {
                e.stopPropagation();
                focusNodeSelection(node.id);
                const isShowing = msDropdown.classList.contains('show');
                document.querySelectorAll('.ms-dropdown.show').forEach(dropdownEl => {
                    dropdownEl.classList.remove('show');
                    dropdownEl.closest('.node')?.classList.remove('model-dropdown-open');
                });
                if (!isShowing) {
                    msDropdown.classList.add('show');
                    el.classList.add('model-dropdown-open');
                    renderDropdownList(msList, node.id, '');
                    setTimeout(() => msSearch.focus(), 50);
                } else {
                    el.classList.remove('model-dropdown-open');
                }
            });
            msDropdown.addEventListener('mousedown', e => e.stopPropagation());
            msDropdown.addEventListener('wheel', e => e.stopPropagation(), { passive: true });
            if(msSearch) msSearch.addEventListener('input', (e) => renderDropdownList(msList, node.id, e.target.value));
            msTrigger.addEventListener('wheel', (e) => {
                if (!isSelectedAINodeControlTarget(e.target)) return;
                if (!(window.appSettings && window.appSettings.aiParamWheelCycle)) return;
                if (msDropdown.classList.contains('show')) return;
                e.preventDefault();
                e.stopPropagation();
                cycleNodeModel(node.id, e.deltaY > 0 ? 1 : -1);
            }, { passive: false });
        }

        // 仅 AI 画图专属的输入与生成绑定
        if (node.type === 'ai') {
            const aiPrompt = el.querySelector('.node-ai-prompt');
            const aiRatio = el.querySelector('.node-ai-ratio');
            const aiSize = el.querySelector('.node-ai-size');
            const aiCount = el.querySelector('.node-ai-count');
            const aiGenerationMode = el.querySelector('.node-ai-generation-mode');
            const aiQuality = el.querySelector('.node-ai-quality');
            const aiFormat = el.querySelector('.node-ai-format');
            const aiBackground = el.querySelector('.node-ai-background');
            const aiThinking = el.querySelector('.node-ai-thinking');
            const aiGrounding = el.querySelector('.node-ai-grounding');
            const aiBtn = el.querySelector('.node-ai-btn');
            const aiStopBtn = el.querySelector('.node-ai-stop-btn');
            const aiControlPanel = el.querySelector('.ai-control-panel');
            const promptFavToolbar = el.querySelector('.prompt-fav-toolbar');
            const promptFavBtn = el.querySelector('.prompt-fav-btn');
            const promptFavMenu = el.querySelector('.prompt-fav-menu');
            const paramFavBtn = el.querySelector('.ai-param-fav-toggle');
            const paramFavChips = el.querySelectorAll('.ai-param-fav-chip');
            const reverseRefPanel = el.querySelector('.reverse-ref-panel');
            const reverseRefCheckbox = el.querySelector('.reverse-ref-checkbox');
            const reverseModelSelect = el.querySelector('.reverse-model-select');
            const reversePromptInput = el.querySelector('.reverse-prompt-input');
            const reversePromptFavBtn = el.querySelector('.reverse-prompt-fav-btn');
            const reversePromptMenu = el.querySelector('.reverse-prompt-menu');
            const updateGPTSizesDropdown = () => {
                const isGPTModel = typeof window.isGPTImageModel === 'function' && window.isGPTImageModel(node.model);
                if (!isGPTModel) return;
                if (!aiSize) return;
                const ratio = node.aspectRatio || 'Auto';
                const sizes = GPT_IMAGE_RATIO_SIZES[ratio] || GPT_IMAGE_RATIO_SIZES['Auto'];
                
                const currentValue = node.imageSize || 'Auto';
                const activeOption = sizes.find(opt => opt.value === currentValue) || sizes[0] || { value: currentValue, label: currentValue };
                
                const optionHtml = sizes.map(option => `
                    <button class="ai-param-option ${option.value === currentValue ? 'active' : ''}" type="button" data-value="${escapeHtml(option.value)}">
                        ${escapeHtml(option.label)}
                    </button>
                `).join('');
                
                const optionsContainer = aiSize.querySelector('.ai-param-options');
                if (optionsContainer) {
                    optionsContainer.innerHTML = optionHtml;
                    const options = optionsContainer.querySelectorAll('.ai-param-option');
                    options.forEach(option => {
                        option.addEventListener('click', e => {
                            e.stopPropagation();
                            updateAIParamValue(aiSize, 'imageSize', option.dataset.value);
                            aiSize.classList.remove('open');
                            el.classList.remove('param-dropdown-open');
                        });
                    });
                }
                
                const triggerText = aiSize.querySelector('.ai-param-trigger span');
                const trigger = aiSize.querySelector('.ai-param-trigger');
                if (triggerText) triggerText.textContent = activeOption.label;
                if (trigger) trigger.title = activeOption.label;
                aiSize.dataset.value = activeOption.value;
            };

            const refreshParamFavoriteState = () => {
                const activeFavoriteId = typeof getAIParamFavoriteId === 'function' ? getAIParamFavoriteId(node) : '';
                const active = !!activeFavoriteId;
                if (paramFavBtn) {
                    paramFavBtn.classList.toggle('active', active);
                    paramFavBtn.textContent = active ? '已收藏参数' : '收藏参数';
                }
                el.querySelectorAll('.ai-param-fav-chip').forEach(chip => {
                    const isActive = chip.dataset.favoriteId === activeFavoriteId;
                    chip.classList.toggle('active', isActive);
                    chip.setAttribute('aria-pressed', isActive ? 'true' : 'false');
                });
            };
            if (!window.__aiParamMenuCloseBound) {
                document.addEventListener('mousedown', e => {
                    if (e.target.closest('.ai-param-menu')) return;
                    document.querySelectorAll('.ai-param-menu.open').forEach(menu => {
                        menu.classList.remove('open');
                        menu.closest('.node')?.classList.remove('param-dropdown-open');
                    });
                });
                window.__aiParamMenuCloseBound = true;
            }
            const closeAIParamMenus = (exceptMenu = null) => {
                document.querySelectorAll('.ai-param-menu.open').forEach(menu => {
                    if (menu === exceptMenu) return;
                    menu.classList.remove('open');
                    menu.closest('.node')?.classList.remove('param-dropdown-open');
                });
            };
            const syncAIParamMenuValue = (menu, value) => {
                if (!menu) return;
                const nextValue = String(value);
                menu.dataset.value = nextValue;
                const options = Array.from(menu.querySelectorAll('.ai-param-option'));
                options.forEach(option => option.classList.toggle('active', option.dataset.value === nextValue));
                const activeOption = options.find(option => option.dataset.value === nextValue) || options[0];
                const triggerText = menu.querySelector('.ai-param-trigger span');
                const trigger = menu.querySelector('.ai-param-trigger');
                if (activeOption && triggerText) triggerText.textContent = activeOption.textContent.trim();
                if (activeOption && trigger) trigger.title = activeOption.textContent.trim();
            };
            const updateAIParamValue = (menu, propName, value) => {
                const nextValue = String(value);
                const isGPT2 = typeof window.isGPTImage2Model === 'function' && window.isGPTImage2Model(node.model);
                
                if (propName === 'imageSize' && isGPT2 && nextValue === '__custom__') {
                    closeAIParamMenus();
                    setTimeout(() => {
                        const currentVal = node.imageSize && node.imageSize !== 'auto' ? node.imageSize : '1920x1080';
                        const userInput = prompt('请输入自定义分辨率 (例如 1920x1080):', currentVal);
                        if (userInput === null) return;
                        const trimmed = String(userInput || '').trim();
                        if (!trimmed) return;
                        const normalized = typeof window.normalizeGPTImage2Resolution === 'function'
                            ? window.normalizeGPTImage2Resolution(trimmed)
                            : trimmed;
                        if (normalized && normalized !== 'auto') {
                            const cleanedInput = trimmed.replace(/[×*,\s]+/g, 'x').toLowerCase();
                            if (normalized.toLowerCase() !== cleanedInput) {
                                showToast(`已自动调整为最接近的支持分辨率: ${normalized}`, 'info');
                            }
                            node.imageSize = normalized;
                            saveLastAIParams(node);
                            refreshParamFavoriteState();
                            markNodeDirty(node.id);
                            renderNodes();
                            recordHistory();
                        } else {
                            showToast('输入的分辨率格式无效', 'warning');
                        }
                    }, 50);
                    return;
                }
                
                const isGPTModel = typeof window.isGPTImageModel === 'function' && window.isGPTImageModel(node.model);
                
                if (propName === 'aspectRatio' && isGPTModel) {
                    const oldRatio = String(node.aspectRatio || 'Auto');
                    const oldSizes = GPT_IMAGE_RATIO_SIZES[oldRatio] || GPT_IMAGE_RATIO_SIZES['Auto'];
                    const currentSize = String(node.imageSize || 'Auto');
                    const oldIndex = oldSizes.findIndex(opt => opt.value.toLowerCase() === currentSize.toLowerCase());
                    
                    node.aspectRatio = nextValue;
                    
                    const newSizes = GPT_IMAGE_RATIO_SIZES[nextValue] || GPT_IMAGE_RATIO_SIZES['Auto'];
                    const targetIndex = oldIndex >= 0 && oldIndex < newSizes.length ? oldIndex : 0;
                    node.imageSize = newSizes[targetIndex].value;
                    
                    saveLastAIParams(node);
                    refreshParamFavoriteState();
                    syncAIParamMenuValue(menu, nextValue);
                    updateGPTSizesDropdown();
                    recordHistory();
                    return;
                }
                
                if (String(node[propName] || '') === nextValue) {
                    syncAIParamMenuValue(menu, nextValue);
                    return;
                }
                node[propName] = nextValue;
                saveLastAIParams(node);
                refreshParamFavoriteState();
                syncAIParamMenuValue(menu, nextValue);
                recordHistory();
            };
            const stepAIParamMenu = (menu, propName, step) => {
                let options = Array.from(menu.querySelectorAll('.ai-param-option'));
                options = options.filter(opt => opt.dataset.value !== '__custom__');
                if (options.length <= 1) return;
                const currentValue = String(node[propName] || menu.dataset.value || '');
                const currentIndex = options.findIndex(option => option.dataset.value === currentValue);
                const safeIndex = currentIndex >= 0 ? currentIndex : 0;
                const nextOption = options[(safeIndex + step + options.length) % options.length];
                if (nextOption) updateAIParamValue(menu, propName, nextOption.dataset.value);
            };
            const bindAIParamMenu = (menu, propName) => {
                if (!menu) return;
                const trigger = menu.querySelector('.ai-param-trigger');
                const options = menu.querySelectorAll('.ai-param-option');
                if (trigger) {
                    trigger.addEventListener('mousedown', () => {
                        focusNodeSelection(node.id);
                    });
                    trigger.addEventListener('click', e => {
                        e.stopPropagation();
                        document.querySelectorAll('.ms-dropdown.show').forEach(dropdownEl => {
                            dropdownEl.classList.remove('show');
                            dropdownEl.closest('.node')?.classList.remove('model-dropdown-open');
                        });
                        const shouldOpen = !menu.classList.contains('open');
                        closeAIParamMenus(menu);
                        menu.classList.toggle('open', shouldOpen);
                        el.classList.toggle('param-dropdown-open', shouldOpen);
                    });
                }
                options.forEach(option => {
                    option.addEventListener('click', e => {
                        e.stopPropagation();
                        updateAIParamValue(menu, propName, option.dataset.value);
                        menu.classList.remove('open');
                        el.classList.remove('param-dropdown-open');
                    });
                });
                menu.addEventListener('wheel', e => {
                    if (!isSelectedAINodeControlTarget(e.target)) return;
                    if (!(window.appSettings && window.appSettings.aiParamWheelCycle)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    stepAIParamMenu(menu, propName, e.deltaY > 0 ? 1 : -1);
                }, { passive: false });
            };
            const bindFavoriteMenu = (menu, onSelect, options = {}) => {
                if (!menu) return;
                const preserveEditor = options && options.preserveEditorFocus;
                const trigger = menu.querySelector('.ai-param-trigger');
                const optionButtons = menu.querySelectorAll('.ai-param-option');
                if (trigger) {
                    trigger.addEventListener('mousedown', e => {
                        if (preserveEditor) {
                            if (typeof savePromptSelection === 'function') savePromptSelection(preserveEditor);
                            e.preventDefault();
                        }
                        focusNodeSelection(node.id);
                    });
                    trigger.addEventListener('click', e => {
                        e.stopPropagation();
                        if (trigger.disabled) return;
                        document.querySelectorAll('.ms-dropdown.show').forEach(dropdownEl => {
                            dropdownEl.classList.remove('show');
                            dropdownEl.closest('.node')?.classList.remove('model-dropdown-open');
                        });
                        const shouldOpen = !menu.classList.contains('open');
                        closeAIParamMenus(menu);
                        menu.classList.toggle('open', shouldOpen);
                        el.classList.toggle('param-dropdown-open', shouldOpen);
                    });
                }
                optionButtons.forEach(option => {
                    option.addEventListener('mousedown', e => {
                        if (preserveEditor) {
                            if (typeof savePromptSelection === 'function') savePromptSelection(preserveEditor);
                            e.preventDefault();
                        }
                    });
                    option.addEventListener('click', e => {
                        e.stopPropagation();
                        if (typeof onSelect === 'function') onSelect(option.dataset.favoriteId);
                        menu.classList.remove('open');
                        el.classList.remove('param-dropdown-open');
                    });
                });
            };

            if (aiPrompt) {
                if (typeof cleanEditorEmptyArtifacts === 'function') {
                    cleanEditorEmptyArtifacts(aiPrompt);
                }
                aiPrompt.addEventListener('mousedown', e => {
                    focusNodeSelection(node.id);
                    if (typeof ensureEditorCaretValid === 'function') {
                        setTimeout(() => ensureEditorCaretValid(aiPrompt), 0);
                    }
                    e.stopPropagation();
                });
                aiPrompt.addEventListener('compositionstart', () => {
                    aiPrompt._isComposing = true;
                    if (typeof hideRichEditorEnterHint === 'function') hideRichEditorEnterHint(aiPrompt);
                });
                aiPrompt.addEventListener('compositionupdate', () => {
                    aiPrompt._isComposing = true;
                });
                aiPrompt.addEventListener('compositionend', () => {
                    aiPrompt._isComposing = false;
                    node.prompt = serializePromptRichText(aiPrompt);
                    if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(aiPrompt);
                    savePromptSelection(aiPrompt);
                    window.scheduleAiPromptAutoGrow?.(node.id, el);
                    requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                });
                aiPrompt.addEventListener('input', e => {
                    if (aiPrompt._isComposing || e.isComposing) return;
                    node.prompt = serializePromptRichText(e.target);
                    if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(aiPrompt);
                    savePromptSelection(aiPrompt);
                    window.scheduleAiPromptAutoGrow?.(node.id, el);
                    requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                });
                aiPrompt.addEventListener('focus', () => {
                    if (typeof ensureEditorCaretValid === 'function') {
                        ensureEditorCaretValid(aiPrompt);
                    }
                    savePromptSelection(aiPrompt);
                    requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                });
                aiPrompt.addEventListener('mouseup', () => {
                    savePromptSelection(aiPrompt);
                    requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                });
                aiPrompt.addEventListener('keyup', (e) => {
                    if (aiPrompt._isComposing || e.isComposing || e.keyCode === 229) return;
                    savePromptSelection(aiPrompt);
                    requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                });
                aiPrompt.addEventListener('click', (e) => {
                    const delBtn = e.target.closest ? e.target.closest('.prompt-ref-del') : null;
                    if (delBtn) {
                        e.preventDefault();
                        e.stopPropagation();
                        const token = delBtn.closest('.prompt-ref-token');
                        if (token && aiPrompt.contains(token)) {
                            const prev = token.previousSibling;
                            const next = token.nextSibling;
                            token.remove();
                            if (next && next.nodeType === Node.TEXT_NODE && next.nodeValue.startsWith('\u200B')) {
                                next.nodeValue = next.nodeValue.replace(/^\u200B+/, '');
                            }
                            const sel = window.getSelection();
                            const range = document.createRange();
                            if (prev && prev.nodeType === Node.TEXT_NODE) {
                                range.setStart(prev, prev.nodeValue.length);
                            } else if (next && next.nodeType === Node.TEXT_NODE) {
                                range.setStart(next, 0);
                            } else {
                                range.selectNodeContents(aiPrompt);
                                range.collapse(false);
                            }
                            range.collapse(true);
                            if (sel) {
                                sel.removeAllRanges();
                                sel.addRange(range);
                            }
                            savePromptSelection(aiPrompt);
                            if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(aiPrompt);
                            aiPrompt.dispatchEvent(new Event('input', { bubbles: true }));
                            recordHistory();
                            requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                        }
                    }
                });
                aiPrompt.addEventListener('keydown', (e) => {
                    if (aiPrompt._isComposing || e.isComposing || e.keyCode === 229) {
                        return;
                    }
                    if ((e.ctrlKey || e.altKey || e.metaKey) && /^[1-9]$/.test(e.key)) {
                        const refIndex = parseInt(e.key, 10) - 1;
                        if ((node.orderedRefImages || []).length > refIndex) {
                            e.preventDefault();
                            insertPromptRefAtCursor(node.id, refIndex);
                        }
                        return;
                    }
                    if (e.key === 'Backspace') {
                        if (typeof handleRichEditorBackspace === 'function' && handleRichEditorBackspace(e, aiPrompt)) {
                            requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                            return;
                        }
                    }
                    if (e.key === 'Delete') {
                        if (typeof handleRichEditorDelete === 'function' && handleRichEditorDelete(e, aiPrompt)) {
                            requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                            return;
                        }
                    }
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        hideRichEditorEnterHint(aiPrompt);
                        if (e.shiftKey) {
                            document.execCommand('insertLineBreak');
                            requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                            return;
                        }
                        if (e.ctrlKey || (typeof shouldGenerateFromBlankLine === 'function' && shouldGenerateFromBlankLine(aiPrompt))) {
                            generateAIImage(node.id);
                            return;
                        }
                        document.execCommand('insertLineBreak');
                        requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                    }
                });
                aiPrompt.addEventListener('paste', (e) => {
                    handleRichEditorPaste(e, node.id);
                    requestAnimationFrame(() => {
                        updateRichEditorEnterHint(aiPrompt);
                        window.scheduleAiPromptAutoGrow?.(node.id, el);
                    });
                });
                aiPrompt.addEventListener('copy', (e) => {
                    if (typeof handleRichEditorCopy === 'function') handleRichEditorCopy(e, aiPrompt);
                });
                aiPrompt.addEventListener('cut', (e) => {
                    if (typeof handleRichEditorCut === 'function') handleRichEditorCut(e, aiPrompt);
                    requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                });
                aiPrompt.addEventListener('mouseover', (e) => {
                    const targetEl = e.target.nodeType === 1 ? e.target : e.target.parentElement;
                    const token = targetEl && targetEl.closest ? targetEl.closest('.prompt-ref-token') : null;
                    if (!token || !aiPrompt.contains(token)) return;
                    if (token.dataset.refUrl) showPromptRefTooltip(token.dataset.refUrl, e.clientX, e.clientY);
                });
                aiPrompt.addEventListener('mousemove', (e) => {
                    const targetEl = e.target.nodeType === 1 ? e.target : e.target.parentElement;
                    const token = targetEl && targetEl.closest ? targetEl.closest('.prompt-ref-token') : null;
                    if (token && aiPrompt.contains(token) && token.dataset.refUrl) {
                        if (!promptRefTooltip.classList.contains('show')) showPromptRefTooltip(token.dataset.refUrl, e.clientX, e.clientY);
                        else movePromptRefTooltip(e.clientX, e.clientY);
                    }
                });
                aiPrompt.addEventListener('mouseout', (e) => {
                    const targetEl = e.target.nodeType === 1 ? e.target : e.target.parentElement;
                    const token = targetEl && targetEl.closest ? targetEl.closest('.prompt-ref-token') : null;
                    if (!token || !aiPrompt.contains(token)) return;
                    const nextToken = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.prompt-ref-token') : null;
                    if (nextToken !== token) hidePromptRefTooltip();
                });
                aiPrompt.addEventListener('blur', () => { hidePromptRefTooltip(); hideRichEditorEnterHint(aiPrompt); recordHistory(); });
            }
            // 局部刷新提示词收藏 UI 状态和菜单
            const refreshPromptFavoriteUI = () => {
                const active = typeof isPromptFavorite === 'function' && isPromptFavorite(node.prompt || '');
                if (promptFavBtn) {
                    promptFavBtn.classList.toggle('active', active);
                    promptFavBtn.textContent = active ? '已收藏提示词' : '收藏提示词';
                }
                const favoritePrompts = typeof getNormalizedFavoritePrompts === 'function' ? getNormalizedFavoritePrompts() : [];
                const menuContainer = el.querySelector('.prompt-fav-toolbar');
                if (menuContainer) {
                    const oldMenu = menuContainer.querySelector('.prompt-fav-menu');
                    if (oldMenu && typeof buildPromptFavoriteMenu === 'function') {
                        const tempDiv = document.createElement('div');
                        tempDiv.innerHTML = buildPromptFavoriteMenu(favoritePrompts);
                        const newMenu = tempDiv.firstElementChild;
                        if (newMenu) {
                            oldMenu.replaceWith(newMenu);
                            bindFavoriteMenu(newMenu, applyPromptFavorite, { preserveEditorFocus: aiPrompt });
                        }
                    }
                }
            };

            const applyPromptFavorite = favoriteId => {
                if (!favoriteId) return;
                const favorite = getNormalizedFavoritePrompts().find(item => item.id === favoriteId);
                if (!favorite) return;
                if (aiPrompt && typeof insertPlainTextIntoRichEditor === 'function') {
                    insertPlainTextIntoRichEditor(aiPrompt, favorite.text);
                    node.prompt = serializePromptRichText(aiPrompt);
                } else {
                    node.prompt = `${node.prompt || ''}${favorite.text}`;
                    if (aiPrompt) setRichEditorContent(aiPrompt, node.prompt, node.orderedRefImages || [], true);
                    recordHistory();
                }
                refreshPromptFavoriteUI();
                showToast('已插入常用提示词');
            };

            if (promptFavBtn) {
                promptFavBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    if (aiPrompt) node.prompt = serializePromptRichText(aiPrompt);
                    toggleFavoritePrompt(node.prompt || '');
                    refreshPromptFavoriteUI();
                });
            }
            bindFavoriteMenu(promptFavMenu, applyPromptFavorite, { preserveEditorFocus: aiPrompt });

            if (reverseRefCheckbox) {
                reverseRefCheckbox.addEventListener('change', e => {
                    e.stopPropagation();
                    delete node.userManualSize;
                    const checked = !!reverseRefCheckbox.checked;
                    node.reverseRefEnabled = checked;
                    if (!node.reversePrompt) node.reversePrompt = window.DEFAULT_REVERSE_REF_PROMPT || '';
                    saveLastAIParams(node);
                    
                    const panel = reverseRefCheckbox.closest('.reverse-ref-panel');
                    if (panel) {
                        panel.classList.toggle('show-settings', checked);
                        panel.classList.toggle('open', checked || !!node.compressRefEnabled);
                    }
                    refreshParamFavoriteState();
                    if (typeof renderEdges === 'function') renderEdges();
                    recordHistory();
                });
            }
            const compressRefCheckbox = el.querySelector('.compress-ref-checkbox');
            if (compressRefCheckbox) {
                compressRefCheckbox.addEventListener('change', e => {
                    e.stopPropagation();
                    delete node.userManualSize;
                    const checked = !!compressRefCheckbox.checked;
                    node.compressRefEnabled = checked;
                    saveLastAIParams(node);
                    
                    const panel = compressRefCheckbox.closest('.reverse-ref-panel');
                    if (panel) {
                        panel.classList.toggle('open', !!node.reverseRefEnabled || checked);
                    }
                    refreshParamFavoriteState();
                    if (typeof renderEdges === 'function') renderEdges();
                    recordHistory();
                });
            }
            if (reverseModelSelect) {
                reverseModelSelect.addEventListener('change', e => {
                    e.stopPropagation();
                    node.reverseModel = reverseModelSelect.value;
                    saveLastAIParams(node);
                    refreshParamFavoriteState();
                    recordHistory();
                });
            }
            if (reversePromptInput) {
                reversePromptInput.addEventListener('input', e => {
                    node.reversePrompt = e.target.value;
                    saveLastAIParams(node);
                });
                reversePromptInput.addEventListener('blur', () => recordHistory());
            }

            // 局部刷新反推提示词收藏 UI 状态和菜单
            const refreshReversePromptFavoriteUI = () => {
                const reversePromptText = node.reversePrompt || window.DEFAULT_REVERSE_REF_PROMPT || '';
                const active = typeof isReversePromptFavorite === 'function' && isReversePromptFavorite(reversePromptText);
                if (reversePromptFavBtn) {
                    reversePromptFavBtn.classList.toggle('active', active);
                    reversePromptFavBtn.textContent = active ? '已收藏反推' : '收藏反推';
                }
                const reverseFavorites = typeof getNormalizedFavoriteReversePrompts === 'function' ? getNormalizedFavoriteReversePrompts() : [];
                const menuContainer = el.querySelector('.reverse-ref-settings');
                if (menuContainer) {
                    const oldMenu = menuContainer.querySelector('.reverse-prompt-menu');
                    if (oldMenu && typeof buildReversePromptMenu === 'function') {
                        const tempDiv = document.createElement('div');
                        tempDiv.innerHTML = buildReversePromptMenu(reverseFavorites);
                        const newMenu = tempDiv.firstElementChild;
                        if (newMenu) {
                            oldMenu.replaceWith(newMenu);
                            bindFavoriteMenu(newMenu, applyReversePromptFavorite);
                        }
                    }
                }
            };

            const applyReversePromptFavorite = favoriteId => {
                if (!favoriteId) return;
                const favorite = getNormalizedFavoriteReversePrompts().find(item => item.id === favoriteId);
                if (!favorite) return;
                node.reversePrompt = favorite.text;
                if (reversePromptInput) reversePromptInput.value = node.reversePrompt;
                refreshReversePromptFavoriteUI();
                recordHistory();
                showToast('已套用反推提示词');
            };

            if (reversePromptFavBtn) {
                reversePromptFavBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    if (reversePromptInput) node.reversePrompt = reversePromptInput.value;
                    toggleFavoriteReversePrompt(node.reversePrompt || window.DEFAULT_REVERSE_REF_PROMPT || '');
                    refreshReversePromptFavoriteUI();
                });
            }
            bindFavoriteMenu(reversePromptMenu, applyReversePromptFavorite);

            // 局部刷新参数收藏 UI 状态和快捷芯片
            const refreshParamFavoriteUI = () => {
                const activeFavoriteId = typeof getAIParamFavoriteId === 'function' ? getAIParamFavoriteId(node) : '';
                const active = !!activeFavoriteId;
                if (paramFavBtn) {
                    paramFavBtn.classList.toggle('active', active);
                    paramFavBtn.textContent = active ? '已收藏参数' : '收藏参数';
                }
                
                const favListEl = el.querySelector('.ai-param-fav-list');
                if (favListEl) {
                    favListEl.innerHTML = buildAIParamFavoriteChipsHtml(activeFavoriteId);
                    bindAIParamFavListEvents(favListEl, node);
                }
            };

            if (paramFavBtn) {
                paramFavBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    if (toggleFavoriteAIParams(node)) {
                        refreshParamFavoriteUI();
                    }
                });
                paramFavBtn.addEventListener('contextmenu', e => {
                    e.preventDefault();
                    e.stopPropagation();
                    openAIParamFavoritesManagerModal();
                });
            }
            const favListEl = el.querySelector('.ai-param-fav-list');
            if (favListEl) {
                bindAIParamFavListEvents(favListEl, node);
            }
            bindAIParamMenu(aiRatio, 'aspectRatio');
            bindAIParamMenu(aiSize, 'imageSize');
            bindAIParamMenu(aiCount, 'imageCount');
            bindAIParamMenu(aiGenerationMode, 'generationMode');
            if (aiQuality) bindAIParamMenu(aiQuality, 'imageQuality');
            if (aiFormat) bindAIParamMenu(aiFormat, 'imageFormat');
            if (aiBackground) bindAIParamMenu(aiBackground, 'imageBackground');
            if (aiThinking) bindAIParamMenu(aiThinking, 'thinking');
            if (aiGrounding) bindAIParamMenu(aiGrounding, 'grounding');
            if (aiStopBtn) {
                aiStopBtn.addEventListener('mousedown', e => e.stopPropagation());
                aiStopBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    if (typeof cancelAIImageGeneration === 'function') cancelAIImageGeneration(node.id);
                });
            }
            if (aiBtn) {
                aiBtn.addEventListener('mousedown', e => e.stopPropagation());
                aiBtn.addEventListener('click', () => generateAIImage(node.id, {
                    forceNewPreviews: aiBtn.classList.contains('ai-regenerate-btn')
                }));
            }
        }
    }

    function bindSinglePreviewContainer(container, node, el, setPreviewHoverMeta, isPreviewActionHotkeyAllowed) {
        if (!container || !node) return;
        if (container.__previewEventsBound) return;
        container.__previewEventsBound = true;

        if (!setPreviewHoverMeta) {
            setPreviewHoverMeta = (sourceEl) => {
                if (!el) return;
                if (!sourceEl || sourceEl.classList.contains('preview-pending-container')) {
                    delete el.dataset.previewHoverIndex;
                    el.classList.remove('preview-meta-visible');
                    return;
                }
                const previewHoverOverlay = el.querySelector(':scope > .preview-hover-overlay');
                if (!previewHoverOverlay) return;
                el.dataset.previewHoverIndex = sourceEl.dataset.index || '';
                const nameText = sourceEl.dataset.previewName || '';
                const resText = sourceEl.dataset.previewRes || '';
                const nameEl = previewHoverOverlay.querySelector('.img-name-text');
                const resEl = previewHoverOverlay.querySelector('.img-res-tag');
                if (nameEl && nameEl.textContent !== nameText) nameEl.textContent = nameText;
                if (resEl && resEl.textContent !== resText) resEl.textContent = resText;
                if (!el.classList.contains('preview-meta-visible')) el.classList.add('preview-meta-visible');
            };
        }
        if (!isPreviewActionHotkeyAllowed) {
            isPreviewActionHotkeyAllowed = () => typeof isPreviewRegenerateHotkeyPressed !== 'function' || isPreviewRegenerateHotkeyPressed();
        }

        const regenerateBtn = container.querySelector('.preview-regenerate-float-btn');
        if (regenerateBtn && !regenerateBtn.__bound) {
            regenerateBtn.__bound = true;
            regenerateBtn.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();
            });
            regenerateBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                if (!isPreviewActionHotkeyAllowed()) return;
                const buttonIndex = regenerateBtn.dataset.index != null ? parseInt(regenerateBtn.dataset.index, 10) : null;
                const resultIndex = Number.isInteger(buttonIndex)
                    ? buttonIndex
                    : parseInt(container.dataset.index, 10);
                if (Number.isInteger(resultIndex)) node.activePreviewIndex = resultIndex;
                if (typeof regeneratePreviewNode === 'function') regeneratePreviewNode(node.id, {
                    forceSingleImage: true,
                    replaceResultIndex: Number.isInteger(resultIndex) ? resultIndex : undefined
                });
            });
        }

        const stopBtn = container.querySelector('.preview-stop-float-btn');
        if (stopBtn && !stopBtn.__bound) {
            stopBtn.__bound = true;
            stopBtn.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();
            });
            stopBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                const buttonIndex = stopBtn.dataset.index != null ? parseInt(stopBtn.dataset.index, 10) : null;
                const resultIndex = Number.isInteger(buttonIndex)
                    ? buttonIndex
                    : (container.dataset.index != null ? parseInt(container.dataset.index, 10) : null);
                if (typeof window.cancelPreviewImageGeneration === 'function') {
                    window.cancelPreviewImageGeneration(node.id, Number.isInteger(resultIndex) ? resultIndex : null);
                }
            });
        }

        let clickTimer = null;
        let wasSelectedOnMouseDown = false;
        let lastPreviewLightboxOpenAt = 0;
        const shouldIgnorePreviewLightboxTarget = (target) => {
            return !!(target && target.closest && target.closest('button, .preview-regenerate-float-btn, .preview-regenerating-overlay'));
        };
        const getPreviewContainerFullUrl = (res) => {
            const packedUrl = (res?.imageRef && typeof getWorkspaceImageUrl === 'function') ? getWorkspaceImageUrl(res.imageRef) : '';
            if (packedUrl) return packedUrl;
            const fullUrl = getPreviewResultFullUrl(res);
            if (fullUrl && fullUrl !== res?.thumb) return fullUrl;
            if (res && (res.originalUrl || res.fullImage || (res.url && res.url !== res.thumb))) {
                return res.originalUrl || res.fullImage || res.url;
            }
            const img = container.querySelector('.preview-img');
            return fullUrl || container.dataset.url || (img && (img.dataset.fullSrc || img.getAttribute('data-full-src'))) || getPreviewResultDisplayUrl(res, node) || '';
        };
        const openPreviewContainerLightbox = (e) => {
            if (shouldIgnorePreviewLightboxTarget(e.target)) return;
            if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
            if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                state.interaction.mode = 'idle';
            }
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            const now = Date.now();
            if (now - lastPreviewLightboxOpenAt < 250) return;
            lastPreviewLightboxOpenAt = now;
            const resultIndex = parseInt(container.dataset.index, 10);
            const imageItems = getPreviewImageItems(node);
            if (imageItems.length === 1 && typeof openLightboxSingle === 'function') {
                const item = imageItems.find(entry => entry.index === resultIndex) || imageItems[0];
                const res = item && item.res;
                const url = getPreviewContainerFullUrl(res);
                if (url) {
                    const storedSketch = res && res.imageSketch;
                    let bytes = res && (res.sourceBytes || res.bytes) || 0;
                    if (res && !bytes && res.imageRef && typeof window.getWorkspaceImageResource === 'function') {
                        const resource = window.getWorkspaceImageResource(res.imageRef);
                        if (resource && resource.size) {
                            bytes = resource.size;
                        }
                    }
                    openLightboxSingle(url, {
                        name: typeof getPreviewResultFilename === 'function'
                            ? getPreviewResultFilename(res, item.index, node.title || '预览')
                            : (node.title || '预览'),
                        thumbUrl: res.thumb || (typeof getPreviewResultDisplayUrl === 'function' ? getPreviewResultDisplayUrl(res, node) : '') || '',
                        width: res && res.origW,
                        height: res && res.origH,
                        bytes: bytes,
                        nodeId: node.id,
                        kind: 'preview',
                        sourceType: 'preview-node',
                        resultIndex: item.index,
                        imageRef: (res && res.imageRef) || '',
                        baseImageUrl: (storedSketch && storedSketch.baseImageUrl) || url || (res && res.thumb) || '',
                        baseImageDataUrl: (storedSketch && storedSketch.baseImageDataUrl) || ''
                    });
                    return;
                }
            }
            openLightbox(node.id, resultIndex);
        };
        const schedulePreviewContainerLightbox = (e) => {
            if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
            if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
                if (e) { e.preventDefault(); e.stopPropagation(); }
                return;
            }
            if (shouldIgnorePreviewLightboxTarget(e.target)) return;
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            if (Date.now() - lastPreviewLightboxOpenAt < 280) return;
            openPreviewContainerLightbox(e);
        };
        container.addEventListener('mouseenter', () => setPreviewHoverMeta(container));
        container.addEventListener('mousedown', (e) => {
            if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            if (e.detail > 1) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            wasSelectedOnMouseDown = !!(state.selectedNodes && state.selectedNodes.has(node.id));
        });
        container.addEventListener('dblclick', (e) => {
            if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
            if (Date.now() - (window.lastLightboxCloseAt || 0) < 350) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                state.interaction.mode = 'idle';
            }
            openPreviewContainerLightbox(e);
        });
        container.addEventListener('click', (e) => {
            if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
            if (Date.now() - (window.lastLightboxCloseAt || 0) < 350) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            e.stopPropagation();
            if (e.detail > 1) return;
            const isFocusHotkeyOk = typeof isFocusHotkeyPressed === 'function' ? isFocusHotkeyPressed(e) : true;
            clickTimer = setTimeout(() => {
                clickTimer = null;
                const elLightbox = document.getElementById('lightbox');
                if (elLightbox && elLightbox.classList.contains('show')) return;
                if (Date.now() - (window.lastLightboxCloseAt || 0) < 350) return;
                if (state.interaction.moved || !wasSelectedOnMouseDown) return;
                const imageCount = (node.results || []).filter(res => res.type === 'image').length;
                if (imageCount > 1 && container.closest('.preview-focus-main')) {
                    node.previewMode = 'grid';
                    fitPreviewNodeToContent(node);
                } else if (imageCount > 1) {
                    if (!isFocusHotkeyOk) return;
                    node.previewMode = 'focus';
                    node.activePreviewIndex = parseInt(container.dataset.index);
                    fitPreviewNodeToContent(node);
                } else {
                    return;
                }
                markNodeDirty(node.id);
                renderNodes(); renderEdges();
            }, 250);
        });
        container.addEventListener('contextmenu', (e) => {
            e.preventDefault(); e.stopPropagation();
            showImgMenu(e.clientX, e.clientY, container.dataset.url, {
                nodeId: node.id,
                kind: 'preview',
                resultIndex: parseInt(container.dataset.index, 10)
            });
        });
    }
    window.bindSinglePreviewContainer = bindSinglePreviewContainer;

    if (node.type === 'preview') {
        const isPreviewActionHotkeyAllowed = () => typeof isPreviewRegenerateHotkeyPressed !== 'function' || isPreviewRegenerateHotkeyPressed();
        const regenerateButtons = el.querySelectorAll('.preview-regenerate-float-btn');
        regenerateButtons.forEach(regenerateBtn => {
            if (regenerateBtn.__bound) return;
            regenerateBtn.__bound = true;
            regenerateBtn.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();
            });
            regenerateBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                if (!isPreviewActionHotkeyAllowed()) return;
                const buttonIndex = regenerateBtn.dataset.index != null ? parseInt(regenerateBtn.dataset.index, 10) : null;
                const container = regenerateBtn.closest('.preview-img-container');
                const resultIndex = Number.isInteger(buttonIndex)
                    ? buttonIndex
                    : (container ? parseInt(container.dataset.index, 10) : null);
                if (Number.isInteger(resultIndex)) node.activePreviewIndex = resultIndex;
                if (typeof regeneratePreviewNode === 'function') regeneratePreviewNode(node.id, {
                    forceSingleImage: true,
                    replaceResultIndex: Number.isInteger(resultIndex) ? resultIndex : undefined
                });
            });
        });
        const stopButtons = el.querySelectorAll('.preview-stop-float-btn');
        stopButtons.forEach(stopBtn => {
            if (stopBtn.__bound) return;
            stopBtn.__bound = true;
            stopBtn.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();
            });
            stopBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                const buttonIndex = stopBtn.dataset.index != null ? parseInt(stopBtn.dataset.index, 10) : null;
                const container = stopBtn.closest('.preview-img-container, .preview-error-thumb');
                const resultIndex = Number.isInteger(buttonIndex)
                    ? buttonIndex
                    : (container && container.dataset.index != null ? parseInt(container.dataset.index, 10) : null);
                if (typeof window.cancelPreviewImageGeneration === 'function') {
                    window.cancelPreviewImageGeneration(node.id, Number.isInteger(resultIndex) ? resultIndex : null);
                }
            });
        });
        const retryAllBtn = el.querySelector('.preview-regenerate-all-btn');
        if (retryAllBtn) {
            retryAllBtn.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();
            });
            retryAllBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                if (!isPreviewActionHotkeyAllowed()) return;
                if (typeof regenerateAllPreviewNode === 'function') regenerateAllPreviewNode(node.id);
            });
        }
        const reconnectBtns = el.querySelectorAll('.preview-fetch-by-taskid-btn, .preview-reconnect-task-btn, .preview-error-main-btn');
        reconnectBtns.forEach(btn => {
            btn.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();
            });
            btn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                const targetIdx = (btn.dataset.index != null && btn.dataset.index !== '') ? parseInt(btn.dataset.index, 10) : null;
                if (typeof window.fetchImageByTaskId === 'function') {
                    window.fetchImageByTaskId(node.id, null, targetIdx);
                } else if (typeof window.reconnectPreviewPendingTask === 'function') {
                    window.reconnectPreviewPendingTask(node.id);
                }
            });
        });
        const toggleModeBtn = el.querySelector('.preview-toggle-mode-btn');
        if (toggleModeBtn) {
            toggleModeBtn.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();
            });
            toggleModeBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                if (!isPreviewActionHotkeyAllowed()) return;
                if (typeof togglePreviewNodeViewMode === 'function') togglePreviewNodeViewMode(node.id);
            });
        }
        const splitBtn = el.querySelector('.preview-split-btn');
        if (splitBtn) {
            splitBtn.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();
            });
            splitBtn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                if (!isPreviewActionHotkeyAllowed()) return;
                if (typeof splitPreviewNode === 'function') splitPreviewNode(node.id);
            });
        }
        const getPreviewHoverOverlay = () => el.querySelector(':scope > .preview-hover-overlay');
        let currentPreviewHoverSource = null;
        const setPreviewHoverMeta = (sourceEl) => {
            if (!sourceEl || sourceEl.classList.contains('preview-pending-container')) {
                currentPreviewHoverSource = null;
                delete el.dataset.previewHoverIndex;
                el.classList.remove('preview-meta-visible');
                return;
            }
            const previewHoverOverlay = getPreviewHoverOverlay();
            if (!previewHoverOverlay) return;
            if (currentPreviewHoverSource === sourceEl && el.classList.contains('preview-meta-visible')) return;
            currentPreviewHoverSource = sourceEl;
            el.dataset.previewHoverIndex = sourceEl.dataset.index || '';
            const nameText = sourceEl.dataset.previewName || '';
            const resText = sourceEl.dataset.previewRes || '';
            const nameEl = previewHoverOverlay.querySelector('.img-name-text');
            const resEl = previewHoverOverlay.querySelector('.img-res-tag');
            if (nameEl && nameEl.textContent !== nameText) nameEl.textContent = nameText;
            if (resEl && resEl.textContent !== resText) resEl.textContent = resText;
            if (!el.classList.contains('preview-meta-visible')) el.classList.add('preview-meta-visible');
        };
        const isInsidePreviewNode = (target) => {
            return target && typeof target.nodeType === 'number' && el.contains(target);
        };
        const clearPreviewHoverMeta = (event) => {
            if (event && isInsidePreviewNode(event.relatedTarget)) return;
            currentPreviewHoverSource = null;
            delete el.dataset.previewHoverIndex;
            el.classList.remove('preview-meta-visible');
        };
        const previewNameTag = getPreviewHoverOverlay()?.querySelector('.image-renamable-name');
        if (previewNameTag) {
            bindImageFilenameRename(previewNameTag, () => {
                const hoveredIndex = Number(currentPreviewHoverSource?.dataset.index ?? el.dataset.previewHoverIndex);
                if (Number.isInteger(hoveredIndex)) {
                    return { nodeId: node.id, kind: 'preview', resultIndex: hoveredIndex };
                }
                const activeIndex = Number(node.activePreviewIndex);
                if (Number.isInteger(activeIndex)) {
                    return { nodeId: node.id, kind: 'preview', resultIndex: activeIndex };
                }
                const firstItem = getPreviewImageItems(node)[0];
                return firstItem ? { nodeId: node.id, kind: 'preview', resultIndex: firstItem.index } : null;
            });
        }
        const containers = el.querySelectorAll('.preview-img-container');
        containers.forEach(container => {
            bindSinglePreviewContainer(container, node, el, setPreviewHoverMeta, isPreviewActionHotkeyAllowed);
            const previewImg = container.querySelector('.preview-img');
            if (previewImg && typeof window.applyImageTransparencyBackground === 'function') {
                window.applyImageTransparencyBackground(previewImg, container.querySelector('.preview-img-frame') || container);
            }
        });
        const thumbs = el.querySelectorAll('.preview-thumb');
        thumbs.forEach(thumb => {
            const thumbImg = thumb.querySelector('img');
            if (thumbImg && typeof window.applyImageTransparencyBackground === 'function') {
                window.applyImageTransparencyBackground(thumbImg, thumb);
            }
            thumb.addEventListener('mouseenter', () => setPreviewHoverMeta(thumb));
            thumb.addEventListener('mouseleave', clearPreviewHoverMeta);
            thumb.addEventListener('mousedown', e => e.stopPropagation());
            thumb.addEventListener('click', (e) => {
                e.stopPropagation();
                node.previewMode = 'focus';
                node.activePreviewIndex = parseInt(thumb.dataset.index);
                fitPreviewNodeToContent(node);
                markNodeDirty(node.id);
                renderNodes(); renderEdges();
            });
            thumb.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                openLightbox(node.id, parseInt(thumb.dataset.index));
            });
            thumb.addEventListener('contextmenu', (e) => {
                e.preventDefault(); e.stopPropagation();
                const idx = parseInt(thumb.dataset.index, 10);
                const res = Number.isInteger(idx) ? node.results?.[idx] : null;
                showImgMenu(e.clientX, e.clientY, thumb.dataset.url, {
                    nodeId: node.id,
                    imageRef: res?.imageRef || '',
                    kind: 'preview',
                    resultIndex: idx
                });
            });
        });
        const errorThumbs = el.querySelectorAll('.preview-error-thumb');
        errorThumbs.forEach(errThumb => {
            errThumb.addEventListener('click', (e) => {
                e.stopPropagation();
                const isFocusHotkeyOk = typeof isFocusHotkeyPressed === 'function' ? isFocusHotkeyPressed(e) : true;
                if (!isFocusHotkeyOk) return;
                node.previewMode = 'focus';
                node.activePreviewIndex = parseInt(errThumb.dataset.index);
                fitPreviewNodeToContent(node);
                markNodeDirty(node.id);
                renderNodes(); renderEdges();
            });
            errThumb.addEventListener('contextmenu', (e) => {
                e.preventDefault(); e.stopPropagation();
                const idx = parseInt(errThumb.dataset.index, 10);
                const res = Number.isInteger(idx) ? node.results?.[idx] : null;
                showImgMenu(e.clientX, e.clientY, '', {
                    nodeId: node.id,
                    imageRef: res?.imageRef || '',
                    kind: 'preview',
                    resultIndex: idx
                });
            });
        });
        const thumbPanel = el.querySelector('.preview-thumb-panel');
        if (thumbPanel) {
            thumbPanel.addEventListener('mousedown', e => e.stopPropagation());
            thumbPanel.addEventListener('contextmenu', e => e.stopPropagation());
            const thumbPanelList = thumbPanel.querySelector('.preview-thumb-panel-list');
            if (thumbPanelList) {
                thumbPanel.addEventListener('wheel', (e) => {
                    if (e.deltaY !== 0) {
                        e.preventDefault();
                        e.stopPropagation();
                        thumbPanelList.scrollLeft += e.deltaY;
                    }
                }, { passive: false });
            }
        }
        el.addEventListener('mouseleave', clearPreviewHoverMeta);
    }

    // 优先调用节点插件注册表 (实现节点事件完全沙箱隔离与解耦)
    let pluginHandled = false;
    if (window.NodeRegistry && typeof window.NodeRegistry.safeBindEvents === 'function') {
        pluginHandled = window.NodeRegistry.safeBindEvents(el, node);
    }

    if (!pluginHandled) {
        if (node.type === 'crop' && typeof bindCropNode === 'function') {
            bindCropNode(el, node);
        }
        if (node.type === 'imageProcessor' && typeof bindImageProcessorNode === 'function') {
            bindImageProcessorNode(el, node);
        }
        if (node.type === 'camera' && typeof bindCameraNodeEvents === 'function') {
            bindCameraNodeEvents(el, node);
        }
        if (node.type === 'stitch' && typeof bindStitchNode === 'function') {
            bindStitchNode(el, node);
            const stitchPreview = el.querySelector('.stitch-preview-container');
            if (stitchPreview && node.stitchResultUrl) {
                stitchPreview.addEventListener('click', e => e.stopPropagation());
                stitchPreview.addEventListener('dblclick', e => {
                    e.stopPropagation();
                    openLightboxSingle(getNodeOutputImageUrl(node), {
                        name: node.title || '拼回',
                        thumbUrl: node.stitchResultThumb || '',
                        nodeId: node.id,
                        kind: 'stitch',
                        width: node.stitchResultOrigW,
                        height: node.stitchResultOrigH,
                        bytes: node.stitchResultBytes || 0
                    });
                });
                stitchPreview.addEventListener('contextmenu', e => {
                    e.preventDefault();
                    e.stopPropagation();
                    showImgMenu(e.clientX, e.clientY, getNodeOutputImageUrl(node), { nodeId: node.id, kind: 'stitch' });
                });
            }
        }
        if (node.type === 'compare') {
            var cmpWrap = el.querySelector('.compare-wrapper');
            if (cmpWrap) {
                syncCompareImages(cmpWrap);
                cmpWrap.addEventListener('mousemove', function(e) {
                    syncCompareImages(cmpWrap);
                    var rect = cmpWrap.getBoundingClientRect();
                    var pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
                    var top = cmpWrap.querySelector('.compare-top');
                    var divider = cmpWrap.querySelector('.compare-divider');
                    if (top) top.style.clipPath = 'inset(0 ' + (100 - pct) + '% 0 0)';
                    if (divider) divider.style.left = pct + '%';
                });
                cmpWrap.addEventListener('mousedown', function(e) {
                    if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
                        e.preventDefault();
                        e.stopPropagation();
                        return;
                    }
                    if (e.detail > 1) {
                        e.preventDefault();
                        e.stopPropagation();
                    }
                });
                cmpWrap.addEventListener('dblclick', function(e) {
                    if (e.target.closest('button')) return;
                    if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
                        e.preventDefault();
                        e.stopPropagation();
                        return;
                    }
                    if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                        state.interaction.mode = 'idle';
                    }
                    if (typeof openLightboxCompare === 'function') {
                        openLightboxCompare(node.id);
                    }
                });
            }
        }
    }

    // 节点 Resize 手柄逻辑
    const resizeHandles = el.querySelectorAll('.node-resize-handle');
    resizeHandles.forEach(resizeHandle => {
        resizeHandle.addEventListener('mousedown', (e) => {
            e.stopPropagation(); e.preventDefault();
            const dir = resizeHandle.dataset.resizeDirection || 'se';
            if (typeof prepareResizeInteraction === 'function') {
                prepareResizeInteraction(node, el, dir, e.clientX, e.clientY);
                return;
            }
            state.interaction.mode = 'resizing';
            state.interaction.resizeNodeId = node.id;
            state.interaction.resizeDirection = dir;
            state.interaction.startX = e.clientX;
            state.interaction.startY = e.clientY;
            state.interaction.resizeStartW = el.offsetWidth;
            state.interaction.resizeStartH = el.offsetHeight;
            state.interaction.resizeStartNodeX = node.x;
            state.interaction.resizeStartNodeY = node.y;
            state.interaction.moved = false;
        });
    });

    const ports = el.querySelectorAll('.port');
    ports.forEach(portEl => {
        portEl.addEventListener('dblclick', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (state.interaction.mode === 'drawing_edge') {
                state.interaction.mode = 'idle';
                state.interaction.tempEdgeStartId = null;
                state.interaction.tempEdgeStartPort = null;
                renderEdges();
            }
            if (typeof clearNodePortEdgesAndRecord === 'function') {
                clearNodePortEdgesAndRecord(node.id, portEl.dataset.type || 'input');
            }
        });
    });

    el.addEventListener('mousedown', (e) => {
        if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        if (e.detail > 1 && !state.keys.shift && !state.keys.ctrl) {
            return;
        }
        hideMenu(); hideImgMenu();
        const cropCanvasTarget = node.type === 'crop' && e.target.closest('canvas');
        const isInteractiveTarget = e.target.closest('button')
            || e.target.closest('select')
            || e.target.closest('input')
            || e.target.closest('textarea')
            || e.target.closest('label')
            || e.target.closest('[contenteditable="true"]')
            || e.target.closest('.model-selector')
            || e.target.closest('.ai-param-options')
            || e.target.closest('.ms-dropdown')
            || e.target.closest('.node-resize-handle')
            || e.target.closest('.ref-img-item')
            || e.target.closest('.folder-preview-item')
            || e.target.classList.contains('port')
            || (e.target.closest('canvas') && !(cropCanvasTarget && !state.selectedNodes.has(node.id)))
            || (e.target.closest('img') && !e.target.closest('.node-type-img') && !e.target.closest('.node-type-preview') && !e.target.closest('.node-type-compare') && !e.target.closest('.node-type-stitch') && !e.target.closest('.node-type-sketch'));

        if (e.button !== 0 || isInteractiveTarget) return;
        const shiftStartPort = state.keys.shift ? 'output' : null;
        
        if (!state.keys.ctrl && !state.selectedNodes.has(node.id)) {
            state.selectedNodes.clear();
            state.selectedNodes.add(node.id);
            refreshNodeSelectionClasses();
            updateAlignPanelVisibility();
        } else if (state.keys.ctrl) {
            if (state.selectedNodes.has(node.id)) state.selectedNodes.delete(node.id);
            else state.selectedNodes.add(node.id);
            refreshNodeSelectionClasses();
            updateAlignPanelVisibility();
        }
        if (!state.selectedNodes.has(node.id)) { e.stopPropagation(); return; }

        if (state.keys.shift) {
            state.interaction.mode = 'drawing_edge';
            state.interaction.tempEdgeStartId = node.id;
            state.interaction.tempEdgeStartPort = shiftStartPort;
            e.stopPropagation();
            return;
        }

        if (state.keys.alt) {
            state.interaction.shouldCloneOnDrag = true;
        }

        state.interaction.mode = 'dragging_node';
        state.interaction.dragStartX = e.clientX; state.interaction.dragStartY = e.clientY;
        state.interaction.moved = false;
        prepareDraggedNodeItems();
        const selectedBounds = Array.from(state.selectedNodes).map(id => getNodeBounds(id));
        if (selectedBounds.length > 0) {
            const minX = Math.min(...selectedBounds.map(b => b.x));
            const minY = Math.min(...selectedBounds.map(b => b.y));
            const maxX = Math.max(...selectedBounds.map(b => b.right));
            const maxY = Math.max(...selectedBounds.map(b => b.bottom));
            state.interaction.dragSelectionBounds = buildBoundsRect(minX, minY, maxX - minX, maxY - minY);
        } else {
            state.interaction.dragSelectionBounds = null;
        }
        e.stopPropagation();
    });
}

function bindLightNodeEvents(el, node) {
    el.addEventListener('dblclick', (e) => {
        e.stopPropagation();
    });

    el.addEventListener('mousedown', (e) => {
        if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        if (e.detail > 1 && !state.keys.shift && !state.keys.ctrl) {
            return;
        }
        hideMenu();
        hideImgMenu();
        if (e.button !== 0) return;
        const shiftStartPort = state.keys.shift ? 'output' : null;

        if (!state.keys.ctrl && !state.selectedNodes.has(node.id)) {
            state.selectedNodes.clear();
            state.selectedNodes.add(node.id);
            refreshNodeSelectionClasses();
            updateAlignPanelVisibility();
        } else if (state.keys.ctrl) {
            if (state.selectedNodes.has(node.id)) state.selectedNodes.delete(node.id);
            else state.selectedNodes.add(node.id);
            refreshNodeSelectionClasses();
            updateAlignPanelVisibility();
        }
        if (!state.selectedNodes.has(node.id)) {
            e.stopPropagation();
            return;
        }

        if (state.keys.shift) {
            state.interaction.mode = 'drawing_edge';
            state.interaction.tempEdgeStartId = node.id;
            state.interaction.tempEdgeStartPort = shiftStartPort;
            e.stopPropagation();
            return;
        }

        if (state.keys.alt) {
            state.interaction.shouldCloneOnDrag = true;
        }

        state.interaction.mode = 'dragging_node';
        state.interaction.dragStartX = e.clientX;
        state.interaction.dragStartY = e.clientY;
        state.interaction.moved = false;
        prepareDraggedNodeItems();
        const selectedBounds = Array.from(state.selectedNodes).map(id => getNodeBounds(id));
        if (selectedBounds.length > 0) {
            const minX = Math.min(...selectedBounds.map(b => b.x));
            const minY = Math.min(...selectedBounds.map(b => b.y));
            const maxX = Math.max(...selectedBounds.map(b => b.right));
            const maxY = Math.max(...selectedBounds.map(b => b.bottom));
            state.interaction.dragSelectionBounds = buildBoundsRect(minX, minY, maxX - minX, maxY - minY);
        } else {
            state.interaction.dragSelectionBounds = null;
        }
        e.stopPropagation();
    });
}
function getMountedNodeElements() {
    if (!viewport) return [];
    return Array.from(viewport.children).filter(el => el.classList && el.classList.contains('node'));
}

function removeDeletedMountedNodeElements(nodeIds) {
    if (!viewport) return;
    getMountedNodeElements().forEach(el => {
        if (!nodeIds.has(el.id)) {
            if (typeof window.disconnectNodeAutoSize === 'function') {
                window.disconnectNodeAutoSize(el, el.id);
            }
            // 调用节点插件销毁生命周期钩子 (释放资源/定时器)
            if (window.NodeRegistry && typeof window.NodeRegistry.safeDestroy === 'function') {
                const deletedNode = el.__nodeRef
                    || ((window.state && Array.isArray(window.state.nodes))
                        ? window.state.nodes.find(n => n.id === el.id)
                        : null);
                if (deletedNode) window.NodeRegistry.safeDestroy(deletedNode);
            }
            el.__nodeRef = null;
            el.remove();
        }
    });
}

function getSelectionOffsets(editableEl) {
    if (!editableEl || !window.getSelection) return null;
    try {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return null;
        const range = sel.getRangeAt(0);
        if (!editableEl.contains(range.commonAncestorContainer)) return null;

        const preRange = range.cloneRange();
        preRange.selectNodeContents(editableEl);
        preRange.setEnd(range.startContainer, range.startOffset);
        const startOffset = preRange.toString().length;
        const endOffset = startOffset + range.toString().length;
        return { start: startOffset, end: endOffset };
    } catch (e) {
        return null;
    }
}

function restoreSelectionOffsets(editableEl, offsets) {
    if (!editableEl || !offsets || !window.getSelection) return;
    try {
        const sel = window.getSelection();
        sel.removeAllRanges();

        let currentOffset = 0;
        let startNode = null, startIdx = 0;
        let endNode = null, endIdx = 0;

        const walk = document.createTreeWalker(editableEl, NodeFilter.SHOW_TEXT, null);
        let node;
        while ((node = walk.nextNode())) {
            const len = node.nodeValue.length;
            if (!startNode && currentOffset + len >= offsets.start) {
                startNode = node;
                startIdx = offsets.start - currentOffset;
            }
            if (!endNode && currentOffset + len >= offsets.end) {
                endNode = node;
                endIdx = offsets.end - currentOffset;
                break;
            }
            currentOffset += len;
        }

        if (startNode) {
            const newRange = document.createRange();
            newRange.setStart(startNode, startIdx);
            if (endNode) {
                newRange.setEnd(endNode, endIdx);
            } else {
                newRange.setEnd(startNode, startIdx);
            }
            sel.addRange(newRange);
        }
    } catch (e) {
        // 静默处理选区还原
    }
}

function preserveNodeFocusAndSelection(existingEl) {
    if (!existingEl) return null;

    // 1. 捕捉焦点元素与选区/光标
    const activeEl = document.activeElement;
    const isFocusInside = activeEl && existingEl.contains(activeEl);

    let focusInfo = null;
    if (isFocusInside) {
        let selector = null;
        if (activeEl.id) {
            selector = `#${CSS.escape ? CSS.escape(activeEl.id) : activeEl.id}`;
        } else if (activeEl.className && typeof activeEl.className === 'string') {
            const classes = activeEl.className.trim().split(/\s+/).filter(c => c && !c.startsWith('is-')).join('.');
            if (classes) selector = `${activeEl.tagName.toLowerCase()}.${classes}`;
        }
        if (!selector) selector = activeEl.tagName.toLowerCase();

        const isContentEditable = activeEl.isContentEditable || activeEl.getAttribute('contenteditable') === 'true';
        const start = typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
        const end = typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;
        const offsets = isContentEditable ? getSelectionOffsets(activeEl) : null;
        const scrollTop = activeEl.scrollTop || 0;
        const scrollLeft = activeEl.scrollLeft || 0;

        focusInfo = { selector, isContentEditable, start, end, offsets, scrollTop, scrollLeft };
    }

    // 2. 捕捉下拉菜单与参数选择 UI 状态
    const openMsDropdown = existingEl.querySelector('.ms-dropdown.show');
    const isModelDropdownOpen = !!openMsDropdown || existingEl.classList.contains('model-dropdown-open');
    const msSearchInput = openMsDropdown ? openMsDropdown.querySelector('.ms-search') : null;
    const msSearchValue = msSearchInput ? msSearchInput.value : null;
    const msListScrollTop = openMsDropdown ? (openMsDropdown.querySelector('.ms-list')?.scrollTop || 0) : 0;

    const openParamMenus = Array.from(existingEl.querySelectorAll('.ai-param-menu.open, .ai-param-menu.show')).map(menu => {
        const classes = Array.from(menu.classList).filter(c => c !== 'open' && c !== 'show').join('.');
        const scrollTop = menu.scrollTop || 0;
        return { selector: classes ? `.${classes}` : '.ai-param-menu', scrollTop };
    });
    const isParamDropdownOpen = openParamMenus.length > 0 || existingEl.classList.contains('param-dropdown-open');

    return function restoreFocusAndState(nextEl) {
        if (!nextEl) return;
        try {
            // 还原下拉/菜单展开状态
            if (isModelDropdownOpen) {
                nextEl.classList.add('model-dropdown-open');
                const nextMsDropdown = nextEl.querySelector('.ms-dropdown');
                if (nextMsDropdown) {
                    nextMsDropdown.classList.add('show');
                    const nextMsSearch = nextMsDropdown.querySelector('.ms-search');
                    const nextMsList = nextMsDropdown.querySelector('.ms-list');
                    if (nextMsSearch && msSearchValue !== null) {
                        nextMsSearch.value = msSearchValue;
                        const nodeId = nextEl.id;
                        if (typeof window.renderDropdownList === 'function' && nextMsList) {
                            window.renderDropdownList(nextMsList, nodeId, msSearchValue);
                        }
                    }
                    if (nextMsList && msListScrollTop) {
                        nextMsList.scrollTop = msListScrollTop;
                    }
                }
            }

            if (isParamDropdownOpen) {
                nextEl.classList.add('param-dropdown-open');
            }

            openParamMenus.forEach(item => {
                const targetMenu = nextEl.querySelector(item.selector);
                if (targetMenu) {
                    targetMenu.classList.add('open');
                    targetMenu.classList.add('show');
                    if (item.scrollTop) targetMenu.scrollTop = item.scrollTop;
                }
            });

            // 还原焦点与光标/选区
            if (focusInfo) {
                const targetEl = (focusInfo.selector ? nextEl.querySelector(focusInfo.selector) : null) || nextEl.querySelector('textarea, input, [contenteditable="true"]');
                if (targetEl && typeof targetEl.focus === 'function') {
                    targetEl.focus({ preventScroll: true });
                    if (focusInfo.isContentEditable && focusInfo.offsets) {
                        restoreSelectionOffsets(targetEl, focusInfo.offsets);
                    } else if (focusInfo.start !== null && focusInfo.end !== null && typeof targetEl.setSelectionRange === 'function') {
                        targetEl.setSelectionRange(focusInfo.start, focusInfo.end);
                    }
                    if (focusInfo.scrollTop) targetEl.scrollTop = focusInfo.scrollTop;
                    if (focusInfo.scrollLeft) targetEl.scrollLeft = focusInfo.scrollLeft;
                }
            }
        } catch (e) {
            // 静默处理焦点与状态恢复
        }
    };
}

function buildAINodeGenerateActionHtml(node) {
    if (!node) return '';
    if (node.isGenerating) {
        const aiStartTime = typeof getLatestAINodeGenerationStartTime === 'function'
            ? getLatestAINodeGenerationStartTime(node)
            : node.activeGenerationStartTime;
        const aiElapsed = typeof formatGenerationElapsedSeconds === 'function'
            ? formatGenerationElapsedSeconds(aiStartTime)
            : '0';
        const stats = typeof getAINodeGenerationStats === 'function'
            ? getAINodeGenerationStats(node)
            : { success: 0, failed: 0, pending: 0, total: 0 };
        const phaseText = node.retryStatusText
            ? node.retryStatusText
            : (node.aiGenerationPhase === 'waiting'
                ? `等待中(${node.waitingRemainingSec ?? 3}s)`
                : (node.aiGenerationPhase === 'submitting' ? '提交中' : '生成中'));
        const badgesHtml = typeof renderAIGenerationBadgesHtml === 'function'
            ? renderAIGenerationBadgesHtml(stats)
            : '';
        return `
            <div class="ai-generate-actions">
                <button class="node-ai-timer-btn" type="button" disabled>
                    <span class="ai-timer-text"><span class="node-ai-phase-label">${phaseText}</span> <span id="ai-timer-${node.id}" class="node-ai-timer-value">${aiElapsed}</span>s</span>
                    <span id="ai-node-badges-${node.id}" class="ai-node-badges-slot">
                        ${badgesHtml}
                    </span>
                </button>
                <button class="node-ai-stop-btn" type="button" title="中止当前生成">
                    <svg class="svg-icon btn-icon" viewBox="0 0 24 24"><rect width="14" height="14" x="5" y="5" rx="2"/></svg>
                    <span class="btn-text">中止</span>
                </button>
                <button class="node-ai-btn ai-regenerate-btn" type="button" title="再次生成">
                    <svg class="svg-icon btn-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                    <span class="btn-text">再次生成</span>
                </button>
            </div>
        `;
    }
    return `
        <button class="node-ai-btn" type="button" title="发送生成">
            <span class="btn-text">发 送 生 成</span>
        </button>
    `;
}

function bindAINodeGenerateActionButtons(scopeEl, node) {
    if (!scopeEl || !node) return;
    const aiStopBtn = scopeEl.querySelector('.node-ai-stop-btn');
    if (aiStopBtn) {
        aiStopBtn.addEventListener('mousedown', e => e.stopPropagation());
        aiStopBtn.addEventListener('click', e => {
            e.stopPropagation();
            if (typeof cancelAIImageGeneration === 'function') cancelAIImageGeneration(node.id);
        });
    }
    const aiBtn = scopeEl.querySelector('.node-ai-btn');
    if (aiBtn) {
        aiBtn.addEventListener('mousedown', e => e.stopPropagation());
        aiBtn.addEventListener('click', () => generateAIImage(node.id, {
            forceNewPreviews: aiBtn.classList.contains('ai-regenerate-btn')
        }));
    }
}

function updateAINodeGenerationUIInPlace(node) {
    if (!node || node.type !== 'ai') return false;
    const nodeEl = document.getElementById(node.id);
    if (!nodeEl) return false;

    const hasActionsContainer = !!nodeEl.querySelector('.ai-generate-actions');
    const isGenerating = !!node.isGenerating;

    if (isGenerating !== hasActionsContainer) {
        const controlPanel = nodeEl.querySelector('.ai-control-panel');
        if (!controlPanel) return false;
        const currentActionEl = controlPanel.querySelector(':scope > .ai-generate-actions')
            || controlPanel.querySelector(':scope > .node-ai-btn');
        if (!currentActionEl) return false;
        const tempWrap = document.createElement('div');
        tempWrap.innerHTML = buildAINodeGenerateActionHtml(node).trim();
        const nextActionEl = tempWrap.firstElementChild;
        if (!nextActionEl) return false;
        currentActionEl.replaceWith(nextActionEl);
        bindAINodeGenerateActionButtons(controlPanel, node);
    } else {
        const btn = nodeEl.querySelector('.node-ai-btn');
        if (btn) {
            btn.classList.toggle('is-generating', isGenerating);
            const btnTextEl = btn.querySelector('.btn-text');
            const iconEl = btn.querySelector('.btn-icon, .svg-icon');
            if (isGenerating) {
                if (btnTextEl) btnTextEl.textContent = '再次生成';
                if (iconEl && typeof window.morphIcon === 'function') {
                    window.morphIcon(iconEl, '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>', 'snappy');
                }
            } else {
                if (btnTextEl) btnTextEl.textContent = '发 送 生 成';
                if (iconEl && typeof window.morphIcon === 'function') {
                    window.morphIcon(iconEl, '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>', 'snappy');
                }
            }
        }

        const stopBtn = nodeEl.querySelector('.node-ai-stop-btn');
        if (stopBtn) {
            stopBtn.style.display = isGenerating ? 'inline-flex' : 'none';
        }
    }

    nodeEl.classList.toggle('is-generating', isGenerating);

    if (isGenerating) {
        updateAINodeBadgesInPlace(node);
    }

    if (window.state && window.state.dirtyNodes) {
        window.state.dirtyNodes.delete(node.id);
    }
    return true;
}

function updateAINodeGenerationPhaseInPlace(node) {
    if (!node || node.type !== 'ai') return false;
    const nodeEl = document.getElementById(node.id);
    if (!nodeEl) return false;

    const phaseLabelEl = nodeEl.querySelector('.node-ai-phase-label');
    const phaseLabel = node.retryStatusText
        ? node.retryStatusText
        : (node.aiGenerationPhase === 'waiting'
            ? `等待中(${node.waitingRemainingSec ?? 3}s)`
            : (node.aiGenerationPhase === 'submitting' ? '提交中' : '生成中'));
    if (phaseLabelEl && phaseLabelEl.textContent !== phaseLabel) {
        phaseLabelEl.textContent = phaseLabel;
    }
    updateAINodeBadgesInPlace(node);
    if (window.state && window.state.dirtyNodes) {
        window.state.dirtyNodes.delete(node.id);
    }
    return true;
}

function updatePreviewNodeGenerationPhaseInPlace(node, phase = null) {
    if (!node || node.type !== 'preview') return false;
    const nodeEl = document.getElementById(node.id);
    if (!nodeEl) return false;

    if (phase) node.generationPhase = phase;
    const currentPhase = node.generationPhase || 'generating';
    const downloadProgress = node.downloadStatuses;

    // 1. 更新所有加载器容器的激活阶段与进度
    const loaders = nodeEl.querySelectorAll('.kaguya-preview-loader');
    loaders.forEach(loader => {
        const slotIndex = loader.dataset.slotIndex;
        let itemStage = 'generating';
        let pct = 0;
        // 关键防护：若 loader 显式归属于特定 slotIndex，则严格只获取该 slot 自身的下载进度，绝不回退借用其他 slot 的进度！
        const slotProg = (slotIndex != null && downloadProgress)
            ? (downloadProgress[slotIndex] ?? downloadProgress[Number(slotIndex)])
            : null;
        const activeProg = slotIndex != null
            ? slotProg
            : (downloadProgress ? Object.values(downloadProgress)[0] : null);

        if (activeProg) {
            if (typeof activeProg === 'string' && activeProg.endsWith('%')) {
                itemStage = 'downloading-progress';
                pct = parseInt(activeProg, 10) || 0;
            } else {
                itemStage = 'downloading-indeterminate';
            }
        } else if (currentPhase === 'waiting') {
            itemStage = 'waiting';
        } else if (currentPhase === 'submitting' || currentPhase === 'uploading') {
            itemStage = 'submitting';
        } else {
            itemStage = 'generating';
        }

        if (loader.dataset.phase !== itemStage) {
            loader.dataset.phase = itemStage;
        }
        const progStage = loader.querySelector('.stage-downloading-progress');
        if (progStage) {
            progStage.style.setProperty('--progress', `${pct}%`);
        }
    });

    // 2. 更新空状态文字
    const emptySpan = nodeEl.querySelector('.preview-empty-label-span');
    if (emptySpan) {
        let pendingText = '正在生成...';
        if (node.retryStatusText) {
            pendingText = node.retryStatusText;
        } else if (downloadProgress && Object.keys(downloadProgress).length > 0) {
            const progresses = Object.values(downloadProgress);
            pendingText = `图片下载中(${progresses.join(', ')})...`;
        } else if (currentPhase === 'waiting') {
            pendingText = `等待中(${node.waitingRemainingSec ?? 3}s)...`;
        } else if (currentPhase === 'uploading') {
            pendingText = '图片上传中...';
        } else if (currentPhase === 'submitting') {
            pendingText = '提交中...';
        }
        if (emptySpan.textContent !== pendingText) {
            emptySpan.textContent = pendingText;
        }
    }

    // 3. 更新 Pending 单元格文字
    const pendingCells = nodeEl.querySelectorAll('.preview-pending-container');
    pendingCells.forEach(cell => {
        const index = cell.dataset.index;
        const cellSpan = cell.querySelector('.preview-pending-label-span');
        if (cellSpan) {
            const itemDownload = downloadProgress && downloadProgress[index];
            const itemRetry = (node.retryStatuses && (node.retryStatuses[index] ?? node.retryStatuses[Number(index)])) || node.retryStatusText;
            const pendingLabel = itemRetry || (itemDownload
                ? `图片下载中(${itemDownload})`
                : (currentPhase === 'waiting'
                    ? `等待中(${node.waitingRemainingSec ?? 3}s)`
                    : (currentPhase === 'uploading'
                        ? '图片上传中'
                        : (currentPhase === 'submitting' ? '提交中' : '生成中'))));
            if (cellSpan.textContent !== pendingLabel) {
                cellSpan.textContent = pendingLabel;
            }
        }
    });

    // 4. 更新单图再生成悬浮胶囊状态
    const overlaySpans = nodeEl.querySelectorAll('.preview-regenerating-label-span');
    overlaySpans.forEach(span => {
        const slotIndex = span.closest('[data-index]')?.dataset.index;
        const slotProg = slotIndex != null && downloadProgress && downloadProgress[slotIndex];
        const slotRetry = slotIndex != null && node.retryStatuses && (node.retryStatuses[slotIndex] ?? node.retryStatuses[Number(slotIndex)]);
        const regeneratingLabel = slotRetry || (slotProg ? `下载中(${slotProg})` : (node.retryStatusText || '生成中'));
        if (span.textContent !== regeneratingLabel) {
            span.textContent = regeneratingLabel;
        }
    });

    if (window.state && window.state.dirtyNodes) {
        window.state.dirtyNodes.delete(node.id);
    }
    return true;
}

function updatePreviewNodeActionToolbarInPlace(node, nodeEl) {
    if (!node || !nodeEl) return;
    const canRegenerate = typeof canRegeneratePreviewNode === 'function' && canRegeneratePreviewNode(node);
    const requireRegenerateHotkey = !!(window.appSettings && window.appSettings.previewRegenerateRequireHotkey);
    const retryAllTitle = requireRegenerateHotkey ? '重新生成当前预览节点内的全部结果 (按住 Ctrl 或 Shift 直接全部重新生成)' : '重新生成当前预览节点内的全部结果';
    const splitTitle = requireRegenerateHotkey ? '打散为单图预览节点 (按住 Ctrl 或 Shift 直接打散)' : '打散为单图预览节点';

    const imageItems = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
    const imageTotal = imageItems.length;
    const isFocusMode = node.previewMode === 'focus' && imageTotal > 1;
    const toggleModeTitle = requireRegenerateHotkey
        ? `切换为${isFocusMode ? '网格查看' : '大图查看'} (按住 Ctrl 或 Shift 直接切换)`
        : `切换为${isFocusMode ? '网格查看' : '大图查看'}`;
    const toggleModeButton = imageTotal > 1 ? `
            <button class="preview-action-btn preview-toggle-mode-btn" type="button" data-preview-action="toggle-mode" title="${escapeHtml(toggleModeTitle)}">
                ${isFocusMode ? `
                <svg class="svg-icon" viewBox="0 0 24 24"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>
                <span>网格查看</span>` : `
                <svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
                <span>大图查看</span>`}
            </button>` : '';

    const retryableResultTotal = Array.isArray(node.results)
        ? node.results.filter(res => res && (res.type === 'image' || res.type === 'error')).length
        : 0;
    const retryAllButton = canRegenerate && retryableResultTotal > 0 ? `
            <button class="preview-action-btn preview-retry-all-btn" type="button" data-preview-action="retry-all" title="${escapeHtml(retryAllTitle)}">
                <svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                <span>全部重试</span>
            </button>` : '';

    const splitCandidateTotal = Array.isArray(node.results)
        ? node.results.filter(res => res && (res.type === 'image' || res.type === 'error')).length
        : 0;
    const splitButton = splitCandidateTotal > 1 && typeof canSplitPreviewNode === 'function' && canSplitPreviewNode(node) ? `
            <button class="preview-split-btn" type="button" title="${escapeHtml(splitTitle)}">
                <svg class="svg-icon" viewBox="0 0 24 24"><rect width="8" height="8" x="3" y="3" rx="2"/><rect width="8" height="8" x="13" y="3" rx="2"/><rect width="8" height="8" x="3" y="13" rx="2"/><rect width="8" height="8" x="13" y="13" rx="2"/></svg>
                <span>打散</span>
            </button>` : '';

    const actionButtons = `${toggleModeButton}${splitButton}${retryAllButton}`.trim();
    let toolbarEl = nodeEl.querySelector('.preview-action-toolbar');
    if (actionButtons) {
        if (toolbarEl) {
            toolbarEl.innerHTML = actionButtons;
        } else {
            const gridEl = nodeEl.querySelector('.preview-grid');
            if (gridEl) {
                toolbarEl = document.createElement('div');
                toolbarEl.className = 'preview-action-toolbar';
                toolbarEl.innerHTML = actionButtons;
                gridEl.before(toolbarEl);
            }
        }
        if (toolbarEl) {
            const isPreviewActionHotkeyAllowed = () => typeof isPreviewRegenerateHotkeyPressed !== 'function' || isPreviewRegenerateHotkeyPressed();
            const toggleModeBtn = toolbarEl.querySelector('.preview-toggle-mode-btn');
            if (toggleModeBtn && !toggleModeBtn.__bound) {
                toggleModeBtn.__bound = true;
                toggleModeBtn.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
                toggleModeBtn.addEventListener('click', e => {
                    e.preventDefault(); e.stopPropagation();
                    if (!isPreviewActionHotkeyAllowed()) return;
                    if (typeof togglePreviewNodeViewMode === 'function') togglePreviewNodeViewMode(node.id);
                });
            }
            const retryAllBtn = toolbarEl.querySelector('.preview-retry-all-btn, .preview-regenerate-all-btn');
            if (retryAllBtn && !retryAllBtn.__bound) {
                retryAllBtn.__bound = true;
                retryAllBtn.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
                retryAllBtn.addEventListener('click', e => {
                    e.preventDefault(); e.stopPropagation();
                    if (!isPreviewActionHotkeyAllowed()) return;
                    if (typeof regenerateAllPreviewNode === 'function') regenerateAllPreviewNode(node.id);
                });
            }
            const splitBtn = toolbarEl.querySelector('.preview-split-btn');
            if (splitBtn && !splitBtn.__bound) {
                splitBtn.__bound = true;
                splitBtn.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
                splitBtn.addEventListener('click', e => {
                    e.preventDefault(); e.stopPropagation();
                    if (!isPreviewActionHotkeyAllowed()) return;
                    if (typeof splitPreviewNode === 'function') splitPreviewNode(node.id);
                });
            }
        }
    } else if (toolbarEl) {
        toolbarEl.remove();
    }
}

function ensurePreviewHoverOverlayInPlace(node, nodeEl, item) {
    if (!node || !nodeEl) return null;
    const existing = nodeEl.querySelector(':scope > .preview-hover-overlay');
    if (existing) return existing;
    if (!item || !item.res || item.res.type !== 'image') return null;

    const overlayHtml = buildPreviewHoverOverlayHtml(node, item, false);
    if (!overlayHtml) return null;
    const temp = document.createElement('div');
    temp.innerHTML = overlayHtml.trim();
    const overlayEl = temp.firstElementChild;
    if (!overlayEl) return null;

    const anchorEl = nodeEl.querySelector(':scope > .preview-action-toolbar, :scope > .preview-grid, :scope > .preview-focus');
    if (anchorEl) {
        nodeEl.insertBefore(overlayEl, anchorEl);
    } else {
        nodeEl.prepend(overlayEl);
    }

    const previewNameTag = overlayEl.querySelector('.image-renamable-name');
    if (previewNameTag) {
        bindImageFilenameRename(previewNameTag, () => {
            const hoveredIndex = Number(nodeEl.dataset.previewHoverIndex);
            if (Number.isInteger(hoveredIndex)) {
                return { nodeId: node.id, kind: 'preview', resultIndex: hoveredIndex };
            }
            const activeIndex = Number(node.activePreviewIndex);
            if (Number.isInteger(activeIndex)) {
                return { nodeId: node.id, kind: 'preview', resultIndex: activeIndex };
            }
            const firstItem = getPreviewImageItems(node)[0];
            return firstItem ? { nodeId: node.id, kind: 'preview', resultIndex: firstItem.index } : null;
        });
    }
    return overlayEl;
}

function updatePreviewNodeSlotInPlace(node, slotIndex, earlyItem) {
    if (!node || node.type !== 'preview' || slotIndex == null) return false;
    const nodeEl = document.getElementById(node.id);
    if (!nodeEl || !nodeEl.isConnected) return false;
    const gridEl = nodeEl.querySelector('.preview-grid');
    if (!gridEl) return false;
    const cellEl = gridEl.querySelector(`.preview-img-container[data-index="${slotIndex}"]`);
    if (!cellEl) return false;

    const total = Array.isArray(node.results) ? node.results.length : 1;
    const gridMetrics = typeof getPreviewGridMetrics === 'function' ? getPreviewGridMetrics(total) : { cols: 2, rows: 2 };
    const cellClass = typeof getPreviewGridCellClassNames === 'function' ? getPreviewGridCellClassNames(slotIndex, gridMetrics) : 'preview-grid-cell';
    const ratioCSS = 'aspect-ratio: 1; height: auto;';

    const item = { res: earlyItem || (node.results && node.results[slotIndex]), index: slotIndex };
    const cellHtml = typeof buildPreviewGridImageCellHtml === 'function'
        ? buildPreviewGridImageCellHtml(node, item, cellClass, ratioCSS)
        : '';
    if (!cellHtml) return false;

    const temp = document.createElement('div');
    temp.innerHTML = cellHtml.trim();
    const newCellEl = temp.firstElementChild;
    if (!newCellEl) return false;

    cellEl.replaceWith(newCellEl);
    const newImg = newCellEl.querySelector('.preview-img');
    if (newImg && typeof window.applyImageTransparencyBackground === 'function') {
        window.applyImageTransparencyBackground(newImg, newCellEl.querySelector('.preview-img-frame') || newCellEl);
    }
    ensurePreviewHoverOverlayInPlace(node, nodeEl, item);
    if (typeof window.bindSinglePreviewContainer === 'function') {
        window.bindSinglePreviewContainer(newCellEl, node, nodeEl);
    }

    if (isPointerInsideElement(newCellEl)) {
        const overlayEl = nodeEl.querySelector(':scope > .preview-hover-overlay');
        if (overlayEl) {
            nodeEl.dataset.previewHoverIndex = newCellEl.dataset.index || '';
            const nameEl = overlayEl.querySelector('.img-name-text');
            const resEl = overlayEl.querySelector('.img-res-tag');
            if (nameEl) nameEl.textContent = newCellEl.dataset.previewName || '';
            if (resEl) resEl.textContent = newCellEl.dataset.previewRes || '';
            nodeEl.classList.add('preview-meta-visible');
        }
    }

    updatePreviewNodeActionToolbarInPlace(node, nodeEl);

    if (window.state && window.state.dirtyNodes) {
        window.state.dirtyNodes.delete(node.id);
    }
    return true;
}

window.renderAIGenerationBadgesHtml = renderAIGenerationBadgesHtml;
window.getAINodeGenerationStats = getAINodeGenerationStats;
window.updateAINodeBadgesInPlace = updateAINodeBadgesInPlace;
window.updateAINodeGenerationUIInPlace = updateAINodeGenerationUIInPlace;
window.updateAINodeGenerationPhaseInPlace = updateAINodeGenerationPhaseInPlace;
window.updatePreviewNodeGenerationPhaseInPlace = updatePreviewNodeGenerationPhaseInPlace;
window.updatePreviewNodeSlotInPlace = updatePreviewNodeSlotInPlace;

function renderDirtyNodesOnly(dirtySet, options = {}) {
    if (!viewport || options.forceAll || options.viewportOnly || shouldUseLightNodeRender()) return false;
    const dirtyIds = Array.from(dirtySet);
    if (dirtyIds.length === 0 || dirtyIds.length > 64) return false;

    // 1. 挂载节点与数据源一致性检查：
    // 如果 DOM 中挂载了多余节点（已被删除），必须退回完整 renderNodes 以清理 DOM
    const mountedEls = getMountedNodeElements();
    const currentNodeIds = new Set(state.nodes.map(node => node.id));
    if (mountedEls.some(el => !currentNodeIds.has(el.id))) {
        return false;
    }

    // 2. 脏标记中若有已被删除的节点 ID，将其清理出 dirtySet 并退回完整渲染
    let hasDeletedDirtyNode = false;
    dirtyIds.forEach(id => {
        if (!currentNodeIds.has(id)) {
            dirtySet.delete(id);
            hasDeletedDirtyNode = true;
        }
    });
    if (hasDeletedDirtyNode) return false;

    const dirtyItems = dirtyIds.map(id => {
        const node = state.nodes.find(item => item.id === id);
        const existingEl = node ? document.getElementById(id) : null;
        return { id, node, existingEl };
    });
    if (dirtyItems.some(item => !item.node || (item.existingEl && item.existingEl.dataset.renderMode === 'light'))) return false;

    const aiDirtyIds = dirtyItems.filter(item => item.node && (item.node.type === 'ai' || item.node.type === 'chat')).map(item => item.id);
    if (aiDirtyIds.length > 0 && typeof syncAllNodeOrderedReferenceImages === 'function') {
        syncAllNodeOrderedReferenceImages({ nodeIds: aiDirtyIds });
    }

    const fragment = document.createDocumentFragment();

    dirtyItems.forEach(({ id, node, existingEl }) => {
        if (!existingEl) {
            const newEl = safeCreateRenderedNodeElement(node);
            fragment.appendChild(newEl);
        } else {
            const restoreFocus = preserveNodeFocusAndSelection(existingEl);
            const oldImages = collectNodeImages(existingEl);
            if (typeof window.disconnectNodeAutoSize === 'function') {
                window.disconnectNodeAutoSize(existingEl, id);
            }
            const nextEl = safeCreateRenderedNodeElement(node, { oldImages, existingEl });
            preservePreviewHoverState(existingEl, nextEl, node);
            existingEl.replaceWith(nextEl);
            if (restoreFocus) restoreFocus(nextEl);
        }
        dirtySet.delete(id);
    });

    if (fragment.childNodes.length > 0) {
        viewport.appendChild(fragment);
    }

    if (!options.skipNavigator) requestRenderNavigatorUpdate();
    if (typeof window.updateNodesViewportVisibility === 'function') window.updateNodesViewportVisibility();
    if (typeof updateSelectionStatus === 'function') updateSelectionStatus();
    if (typeof syncEdgeHoverNodeClasses === 'function') syncEdgeHoverNodeClasses();
    return true;
}

function renderNodes(options = {}) {
    const viewportRect = getNodeRenderWorldRect();
    const visibleNodeIds = new Set();
    const fragment = document.createDocumentFragment();
    const viewportOnly = options.viewportOnly === true;
    const dirtySet = state.dirtyNodes;
    const forceAll = options.forceAll === true;
    const lightMode = shouldUseLightNodeRender();
    if (viewport) viewport.classList.remove('zoom-blocks');
    if (!viewportOnly && renderDirtyNodesOnly(dirtySet, options)) return;

    if (!viewportOnly && typeof syncAllNodeOrderedReferenceImages === 'function') {
        syncAllNodeOrderedReferenceImages();
    }
    const currentNodeIds = new Set(state.nodes.map(node => node.id));
    if (!viewportOnly) {
        removeDeletedMountedNodeElements(currentNodeIds);
    }

    state.nodes.forEach(node => {
        if (!shouldRenderNodeInViewport(node, viewportRect)) return;

        visibleNodeIds.add(node.id);
        const existingEl = document.getElementById(node.id);
        const existingRenderMode = existingEl?.dataset.renderMode || 'full';

        if (lightMode || node.isTemporaryClone) {
            if (!existingEl) {
                fragment.appendChild(createLightNodeElement(node));
                dirtySet.delete(node.id);
                return;
            }
            if (existingRenderMode !== 'light') {
                const restoreFocus = preserveNodeFocusAndSelection(existingEl);
                const nextEl = createLightNodeElement(node);
                existingEl.replaceWith(nextEl);
                if (restoreFocus) restoreFocus(nextEl);
                dirtySet.delete(node.id);
                return;
            }
            syncLightNodeElement(existingEl, node);
            dirtySet.delete(node.id);
            return;
        }

        if (!existingEl) {
            // 新节点：创建并加入 fragment
            fragment.appendChild(safeCreateRenderedNodeElement(node));
            dirtySet.delete(node.id);
            return;
        }

        if (existingRenderMode === 'light') {
            const restoreFocus = preserveNodeFocusAndSelection(existingEl);
            const nextEl = safeCreateRenderedNodeElement(node);
            preservePreviewHoverState(existingEl, nextEl, node);
            existingEl.replaceWith(nextEl);
            if (restoreFocus) restoreFocus(nextEl);
            dirtySet.delete(node.id);
            return;
        }

        if (viewportOnly) {
            if (options.forceUpdateLayout) applyNodeElementLayout(existingEl, node);
            return;
        }

        // 只有脏节点或 forceAll 才重建 DOM
        if (!forceAll && !dirtySet.has(node.id)) {
            // 非脏节点：只同步布局和选中状态，避免图片/复杂节点反复重建
            applyNodeElementLayout(existingEl, node);
            const shouldBeSelected = state.selectedNodes.has(node.id);
            if (existingEl.classList.contains('selected') !== shouldBeSelected) {
                existingEl.classList.toggle('selected', shouldBeSelected);
            }
            return;
        }

        // 脏节点：重建 DOM，但复用图片元素避免重新解码
        const restoreFocus = preserveNodeFocusAndSelection(existingEl);
        const oldImages = collectNodeImages(existingEl);
        // 旧元素即将脱离文档，先断开其 ResizeObserver / MutationObserver 与自适应监听，
        // 否则长时间反复重渲染会持续堆积观察者，白耗 CPU 并阻止旧 DOM 被回收。
        // 必须在创建新元素之前执行，避免误清掉新元素刚登记的自适应任务
        if (typeof window.disconnectNodeAutoSize === 'function') {
            window.disconnectNodeAutoSize(existingEl, node.id);
        }
        const nextEl = safeCreateRenderedNodeElement(node, { oldImages, existingEl });
        preservePreviewHoverState(existingEl, nextEl, node);
        existingEl.replaceWith(nextEl);
        if (restoreFocus) restoreFocus(nextEl);
        dirtySet.delete(node.id);
    });

    if (fragment.childNodes.length > 0) {
        viewport.appendChild(fragment);
    }

    getMountedNodeElements().forEach(el => {
        if (!currentNodeIds.has(el.id) || !visibleNodeIds.has(el.id)) {
            if (typeof window.disconnectNodeAutoSize === 'function') {
                window.disconnectNodeAutoSize(el, el.id);
            }
            el.remove();
        }
    });

    // 清除已处理的脏标记（清理不存在于 state.nodes 中的残留脏标记，以及视口内已更新的脏节点）
    dirtySet.forEach(id => {
        if (!currentNodeIds.has(id) || visibleNodeIds.has(id)) dirtySet.delete(id);
    });

    if (!options.skipNavigator) requestRenderNavigatorUpdate();
    if (typeof window.updateNodesViewportVisibility === 'function') window.updateNodesViewportVisibility();
    if (typeof updateSelectionStatus === 'function') updateSelectionStatus();
    if (typeof syncEdgeHoverNodeClasses === 'function') syncEdgeHoverNodeClasses();
}

// 收集节点内所有图片元素的 src 映射，用于复用
function collectNodeImages(el) {
    const imgs = el.querySelectorAll('img');
    const map = [];
    imgs.forEach(img => {
        if (img.src && img.complete && img.naturalWidth > 0) {
            map.push({ src: img.src, el: img });
        }
    });
    return map;
}

// 在新节点 DOM 中，将 src 相同的 img 替换为旧图像的无监听器克隆，复用浏览器图片缓存但不带回旧事件闭包。
function reuseMatchingImages(newEl, oldImages) {
    if (!oldImages.length) return;
    const oldMap = new Map();
    oldImages.forEach(item => {
        // 同一 src 可能有多个（如缩略图），用数组存储
        if (!oldMap.has(item.src)) oldMap.set(item.src, []);
        oldMap.get(item.src).push(item.el);
    });
    const newImgs = newEl.querySelectorAll('img');
    newImgs.forEach(newImg => {
        const src = newImg.getAttribute('src');
        if (!src) return;
        // 需要完整 URL 匹配
        const fullSrc = newImg.src;
        const candidates = oldMap.get(fullSrc) || oldMap.get(src);
        if (candidates && candidates.length > 0) {
            const oldImg = candidates.shift();
            const cleanImg = oldImg.cloneNode(false);
            Array.from(cleanImg.attributes).forEach(attr => {
                if (!newImg.hasAttribute(attr.name)) cleanImg.removeAttribute(attr.name);
            });
            Array.from(newImg.attributes).forEach(attr => {
                cleanImg.setAttribute(attr.name, attr.value);
            });
            newImg.replaceWith(cleanImg);
        }
    });
}

function reuseMatchingPendingLoaders(newEl, oldEl) {
    if (!oldEl || !newEl) return;
    const oldPendingCells = oldEl.querySelectorAll('.preview-pending-container[data-index]');
    oldPendingCells.forEach(oldCell => {
        const idx = oldCell.getAttribute('data-index');
        if (idx == null) return;
        const newCell = newEl.querySelector(`.preview-pending-container[data-index="${idx}"]`);
        if (newCell) {
            newCell.replaceWith(oldCell);
        }
    });
}

window.NODE_ICON_MAP = NODE_ICON_MAP;
window.getNodeTypeClass = getNodeTypeClass;
window.getNodePortByHalf = getNodePortByHalf;
window.getPreviewImageItems = getPreviewImageItems;
window.isSafeCanvasThumbnailUrl = isSafeCanvasThumbnailUrl;
window.getPreviewResultFullUrl = getPreviewResultFullUrl;
window.getPreviewResultDisplayUrl = getPreviewResultDisplayUrl;
window.handlePreviewImageLoad = handlePreviewImageLoad;
window.applyNodeElementLayout = applyNodeElementLayout;
window.buildNodeTitleContent = buildNodeTitleContent;
window.buildRefPanelHtml = buildRefPanelHtml;
window.buildChatNodeContent = buildChatNodeContent;
window.buildAINodeContent = buildAINodeContent;
window.buildPreviewNodeContent = buildPreviewNodeContent;
window.buildNodeInnerContent = buildNodeInnerContent;
window.buildResizeHandlesContent = buildResizeHandlesContent;
window.bindNodeEvents = bindNodeEvents;
window.getNodeRenderWorldRect = getNodeRenderWorldRect;
window.shouldRenderNodeInViewport = shouldRenderNodeInViewport;
window.getImageNodeDisplayUrl = getImageNodeDisplayUrl;
window.getNodeCanvasDisplayImageUrl = getNodeCanvasDisplayImageUrl;
window.getImageNodeFullUrl = getImageNodeFullUrl;
window.getWorkspaceImageFullUrl = getWorkspaceImageFullUrl;
window.getNodeImageDisplayName = getNodeImageDisplayName;
window.createRenderedNodeElement = createRenderedNodeElement;
window.scheduleRenderNodes = scheduleRenderNodes;
window.renderNodes = renderNodes;

window.startEditingGroupTitle = function(event, nodeId) {
    event.stopPropagation();
    const span = event.currentTarget;
    const currentTitle = span.textContent;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'group-title-input';
    input.value = currentTitle;
    span.replaceWith(input);
    input.focus();
    input.select();

    const finishEditing = () => {
        const newTitle = input.value.trim() || '新建分组';
        const node = state.nodes.find(n => n.id === nodeId);
        if (node && node.title !== newTitle) {
            node.title = newTitle;
            if (typeof recordHistory === 'function') recordHistory();
        }
        const newSpan = document.createElement('span');
        newSpan.className = 'group-title-text';
        newSpan.textContent = newTitle;
        newSpan.onclick = (e) => startEditingGroupTitle(e, nodeId);
        input.replaceWith(newSpan);
    };

    input.addEventListener('blur', finishEditing);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            input.blur();
        }
        if (e.key === 'Escape') {
            input.value = currentTitle;
            input.blur();
        }
    });
};

window.updateNodeDownloadProgressDOM = function(nodeId, slotIndex, progressText, nodeObj) {
    if (nodeObj && nodeObj.downloadStatuses) {
        nodeObj.downloadStatuses[slotIndex] = progressText;
    }
    const nodeEl = document.getElementById(nodeId);
    if (!nodeEl) return;
    const emptySpan = nodeEl.querySelector('.preview-empty-label-span');
    if (emptySpan) {
        if (nodeObj && nodeObj.downloadStatuses) {
            const progresses = Object.values(nodeObj.downloadStatuses);
            emptySpan.textContent = `图片下载中(${progresses.join(', ')})...`;
        }
    }
    const cellContainer = nodeEl.querySelector(`.preview-pending-container[data-index="${slotIndex}"]`);
    if (cellContainer) {
        const cellSpan = cellContainer.querySelector('.preview-pending-label-span');
        if (cellSpan) {
            cellSpan.textContent = `图片下载中(${progressText})`;
        }
    }
    const overlayParent = nodeEl.querySelector(`[data-index="${slotIndex}"]`);
    if (overlayParent) {
        const overlaySpan = overlayParent.querySelector('.preview-regenerating-label-span');
        if (overlaySpan) {
            overlaySpan.textContent = `下载中(${progressText})`;
        }
        const pendingSpan = overlayParent.querySelector('.preview-pending-label-span');
        if (pendingSpan) {
            pendingSpan.textContent = `下载中(${progressText})`;
        }
    }
    const isPct = typeof progressText === 'string' && progressText.endsWith('%');
    const stage = isPct ? 'downloading-progress' : 'downloading-indeterminate';
    const targetLoaders = nodeEl.querySelectorAll(`.preview-pending-container[data-index="${slotIndex}"] .kaguya-preview-loader, [data-index="${slotIndex}"] .kaguya-preview-loader, .preview-empty .kaguya-preview-loader`);
    targetLoaders.forEach(loader => {
        if (loader.dataset.slotIndex != null && String(loader.dataset.slotIndex) !== String(slotIndex)) {
            return;
        }
        if (loader.dataset.phase !== stage) loader.dataset.phase = stage;
        if (isPct) {
            const progStage = loader.querySelector('.stage-downloading-progress');
            if (progStage) progStage.style.setProperty('--progress', progressText);
        }
    });
};

