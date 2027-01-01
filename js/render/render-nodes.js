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
const imageCanvasThumbLoading = new Map();
const previewCanvasThumbLoading = new Map();
const stitchCanvasThumbLoading = new Map();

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

// 节点自己持有内联图片。共享缓存只接受短地址和有限大小的预览，不保留原图字符串。
const thumbnailCache = new Map();
let thumbnailCacheBytes = 0;
function cachedCanvasThumbnail(key) {
    if (!key || key.length > 1024 || key.startsWith('data:')) return '';
    const hit = thumbnailCache.get(key);
    return hit?.limit === getCanvasPreviewImageSizeLimit() ? hit.value : '';
}

function addToThumbnailCache(key, value) {
    if (!key || key.length > 1024 || key.startsWith('data:') || !value?.startsWith('data:image/') || key === value) return;
    const bytes = 2 * (key.length + value.length);
    if (bytes > 4 * 1024 * 1024) return;
    function remove(id) {
        thumbnailCacheBytes -= thumbnailCache.get(id).bytes;
        thumbnailCache.delete(id);
    }
    if (thumbnailCache.has(key)) remove(key);
    while (thumbnailCache.size >= 300 || thumbnailCacheBytes + bytes > 32 * 1024 * 1024) {
        remove(thumbnailCache.keys().next().value);
    }
    thumbnailCache.set(key, { value, limit: getCanvasPreviewImageSizeLimit(), bytes });
    thumbnailCacheBytes += bytes;
}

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

// 普通节点保持挂载，离屏时由 updateNodesViewportVisibility 切换样式。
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
        if (fullUrl) {
            const cached = cachedCanvasThumbnail(fullUrl);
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
        if (fullUrl) {
            const cached = cachedCanvasThumbnail(fullUrl);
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

// 按实际节点或结果对象排队。同编号的画布、同一结果槽的新图片可独立加载。
function queueCanvasThumbnail(node, target, fullUrl, loading, currentUrl, apply, fail) {
    const owner = CanvasDocument.active;
    const limit = getCanvasPreviewImageSizeLimit();
    if (loading.get(target)?.url === fullUrl && loading.get(target).limit === limit) return;
    const job = { url: fullUrl, limit };
    const current = () => loading.get(target) === job && owner.owns(node)
        && canvasTabs.isOpen(owner) && currentUrl() === fullUrl && limit === getCanvasPreviewImageSizeLimit();
    loading.set(target, job);
    window.updateCanvasStatus?.();
    runCanvasThumbnailJob(async () => {
        if (!current()) return;
        const thumb = normalizeCanvasImageUrl(await buildCanvasPreviewImage(fullUrl));
        if (!current() || !thumb) return;
        if (!thumb.startsWith('data:image/') && !thumb.startsWith('blob:')
            && !isSafeCanvasThumbnailUrl(thumb, [fullUrl], target)) return;
        apply(thumb);
        addToThumbnailCache(fullUrl, thumb);
        if (owner === CanvasDocument.active) {
            markNodeDirty(node.id);
            renderNodes();
            requestRenderNavigatorUpdate();
        }
    }).catch(() => {
        if (fail && current()) fail();
    }).finally(() => {
        if (loading.get(target) === job) loading.delete(target);
        window.updateCanvasStatus?.();
    });
}

function scheduleImageNodeCanvasThumbnail(node) {
    if (!node || !node.id || typeof buildCanvasPreviewImage !== 'function') return;
    const fullUrl = getImageNodeFullUrl(node);
    const sizeOpt = { origW: node.origW, origH: node.origH };
    if (!fullUrl || isSafeCanvasThumbnailUrl(node.thumb, getImageNodeFullCandidates(node), sizeOpt)) return;
    const cached = cachedCanvasThumbnail(fullUrl);
    if (cached) {
        node.content = cached;
        node.thumb = cached;
        node.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
        return;
    }
    queueCanvasThumbnail(node, node, fullUrl, imageCanvasThumbLoading, () => getImageNodeFullUrl(node), thumb => {
        node.content = node.thumb = thumb;
        node.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
        if (!node.imageAutoFitSignature && typeof getImageAutoFitSignature === 'function') {
            node.imageAutoFitSignature = getImageAutoFitSignature(thumb, node.origW, node.origH);
        }
    }, () => {
        if (node.thumb || node.content) node.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
    });
}

function schedulePreviewResultCanvasThumbnail(node, resultIndex) {
    if (!node || !node.id || typeof buildCanvasPreviewImage !== 'function') return;
    const res = node.results?.[resultIndex];
    if (node.downloadStatuses?.[resultIndex] || res?.type !== 'image') return;
    const sizeOpt = { origW: res.origW || res.width, origH: res.origH || res.height };
    if (isSafeCanvasThumbnailUrl(res.thumb, getPreviewResultFullCandidates(res), sizeOpt)) return;
    const currentUrl = () => node.results?.[resultIndex] === res && res.type === 'image'
        && (getPreviewResultFullUrl(res) || res.url || res.originalUrl);
    const fullUrl = currentUrl();
    if (!fullUrl) return;
    queueCanvasThumbnail(node, res, fullUrl, previewCanvasThumbLoading, currentUrl, thumb => {
        res.thumb = thumb;
        res.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
    }, () => {
        if (res.thumb || res.url) res.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
    });
}

function scheduleNodeResultCanvasThumbnail(node, fullUrl, thumbField, loadingSet) {
    if (!node || !node.id || !fullUrl || !thumbField || typeof buildCanvasPreviewImage !== 'function') return;
    const urlField = thumbField.replace(/Thumb$/, 'Url');
    queueCanvasThumbnail(node, node, fullUrl, loadingSet, () => node[urlField], thumb => {
        node[thumbField] = thumb;
        node[thumbField + 'MaxSize'] = getCanvasPreviewImageSizeLimit();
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
    const output = NodeRegistry.outputFor(node);
    if (output) {
        const url = node[output.url];
        const size = { origW: node[output.width], origH: node[output.height] };
        const thumb = isSafeCanvasThumbnailUrl(node[output.thumb], [url], size);
        if (thumb) return thumb;
        const cached = url && cachedCanvasThumbnail(url);
        if (cached) {
            node[output.thumb] = cached;
            node[output.limit] = getCanvasPreviewImageSizeLimit();
        }
        return cached || url || '';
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
    const output = NodeRegistry.outputFor(node);
    if (output && node[output.url] && !node[output.thumb]) {
        scheduleNodeResultCanvasThumbnail(node, node[output.url], output.thumb, stitchCanvasThumbLoading);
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
    const base = node.type === "image" ? " node-type-image node-type-img" : ((node.type === "preview" || node.type === "compare" || node.type === "ai" || node.type === "chat" || node.type === "folder" || node.type === "crop" || node.type === "stitch" || node.type === "sketch" || node.type === "imageProcessor" || node.type === "camera" || node.type === "group" || node.type === "text") ? " node-type-" + node.type : "");
    return node.isRelay ? base + " node-type-relay" : base;
}

function getNodePortByHalf(nodeEl, clientX) {
    const rect = nodeEl.getBoundingClientRect();
    return clientX < rect.left + rect.width / 2 ? 'input' : 'output';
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
        // 未显式选图时所有消费者都读取首张有效图片。切换显示模式不更改输出。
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
    // 布局刷新会遍历整张画布。保留离屏标记交给视口检查更新，避免每帧移除再加回。
    const classes = 'node' + getNodeTypeClass(node) + (state.selectedNodes.has(node.id) ? ' selected' : '')
        + (node.imageMissing ? ' node-image-missing' : '') + (keepPreviewMetaVisible ? ' preview-meta-visible' : '')
        + (el.classList.contains('node-offscreen') ? ' node-offscreen' : '');
    if (el.className !== classes) el.className = classes;
    if (el.id !== node.id) el.id = node.id;
    const type = node.type || 'default';
    if (el.dataset.nodeType !== type) el.dataset.nodeType = type;
    const style = el.style;
    if (style.left !== node.x + 'px') style.left = node.x + 'px';
    if (style.top !== node.y + 'px') style.top = node.y + 'px';
    if (node.width && style.width !== node.width + 'px') style.width = node.width + 'px';
    if (node.height && style.height !== node.height + 'px') style.height = node.height + 'px';
}

function buildNodeTitleContent(node) {
    if (node.type === 'image' || node.type === 'preview' || node.type === 'compare') return '';
    if (node.type === 'ai') {
        const aiInEdges = state.edges.filter(e => e.target === node.id);
        const aiSources = getCanvasEdgeSources(aiInEdges);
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
    if (ref.type === 'folder-image' || ref.type === 'folder-collapsed-ref' || ref.type === 'parallel-collapsed-ref'
        || (ref.type === 'parallel-ref' && ref.refType === 'folder-image')) {
        return ref[folderPreviewEntry]?.thumb || ref.thumb || ref.url || '';
    }
    const fullCandidates = [ref.url, ref.originalUrl, ref.fullImage].filter(Boolean);
    let safeThumb = isSafeCanvasThumbnailUrl(ref.thumb, fullCandidates);
    if (!safeThumb) {
        const fullUrl = ref.originalUrl || ref.fullImage || ref.url || '';
        if (fullUrl) {
            const cached = cachedCanvasThumbnail(fullUrl);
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
    const owner = CanvasDocument.active;
    const node = owner?.findNode(nodeId);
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
    item.dataset.thumbLoading = 'true';
    item.classList.add('ref-img-loading');
    window.updateCanvasStatus?.();

    try {
        const thumb = await loadFolderReferenceThumbnail(ref, 180);
        if (!thumb || !item.isConnected || !owner.isCurrent(node)) return;
        const currentRef = node.orderedRefImages?.[index];
        const currentIdentity = currentRef && typeof getReferenceImageIdentity === 'function'
            ? getReferenceImageIdentity(currentRef)
            : identity;
        if (currentIdentity !== identity
            || currentRef?.[folderPreviewEntry] !== ref[folderPreviewEntry]) return;
        const placeholder = item.querySelector('.folder-ref-thumb-pending');
        if (placeholder) {
            placeholder.outerHTML = `<img src="${escapeHtml(thumb)}" draggable="false" decoding="async" />`;
        }
    } catch (e) {
        item.classList.add('ref-img-load-failed');
    } finally {
        item.dataset.thumbLoading = 'false';
        item.classList.remove('ref-img-loading');
        window.updateCanvasStatus?.();
    }
}

function buildChatNodeContent(node, refPanelHtml) {
    const currentModel = getAllModels().find(m => m.id === node.model);
    const currentModelName = localAgent.isLocal(node.model) ? localAgent.label(node.model) : currentModel ? getModelDisplayName(currentModel) : (node.model || '选择对话模型');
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
                <div class="node-ai-prompt chat-rich-input rich-ref-editor" id="chat-input-${node.id}" contenteditable="true" spellcheck="false" autocorrect="off" autocapitalize="off" translate="no" title="未发送的草稿会随工程保存，收件人可见" data-placeholder="输入消息，Enter 发送，Shift+Enter 换行">${renderPromptRichText(node.chatDraft || '')}</div>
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
    if (node && !state.nodes.includes(node)) return false;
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
        let currentModelName = localAgent.isLocal(node.model) ? localAgent.label(node.model, node) : currentModel ? getModelDisplayName(currentModel) : node.model;
        const lovart = lovartDrawing.controls(node);
        const drawingParams = lovart ? lovart.params : typeof getModelDrawingParams === 'function'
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
        const reverseModelValue = node.reverseModel || (localAgent.isLocal(node.model) ? lovartDrawing.reverse(node.model) : chatModels[0]?.id || aiConfig.defaultModel);
        const reverseModelOptions = localAgent.models(chatModels.length ? chatModels : getAllModels(), reverseModelValue, 'reverse').map(model => `
            <option value="${escapeHtml(model.id)}" ${reverseModelValue === model.id ? 'selected' : ''}>${escapeHtml(localAgent.isLocal(model.id) ? localAgent.label(model.id) : getModelDisplayName(model))}</option>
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
            paramItemsHtml += buildAIParamMenu('node-ai-ratio', '比例', node.aspectRatio || 'Auto', lovart?.ratios || ratioOptions);
            totalParamCols++;
        }
        if (hasSize) {
            paramItemsHtml += buildAIParamMenu('node-ai-size', lovart ? '分辨率' : '尺寸', node.imageSize || 'Auto', lovart?.sizes || sizeOptions);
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
            paramItemsHtml += buildAIParamMenu('node-ai-quality', '质量', node.imageQuality || 'auto', lovart?.qualities || [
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
            paramItemsHtml += buildAIParamMenu('node-ai-background', '背景', node.imageBackground || 'auto', lovart?.backgrounds || [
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

        const relayPanelHtml = node.isRelay && typeof window.buildComfyRelayPanelHtml === 'function'
            ? window.buildComfyRelayPanelHtml(node)
            : '';
        const promptPlaceholder = node.isRelay
            ? '可选：附加固定前置提示词（外部调用时会自动拼入）'
            : '描述想要生成的画面内容...';

        return `
            ${relayPanelHtml}
            <div class="node-ai-prompt rich-ref-editor" contenteditable="true" spellcheck="false" autocorrect="off" autocapitalize="off" translate="no" data-placeholder="${promptPlaceholder}">${renderPromptRichText(node.prompt)}</div>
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
                        <div class="ms-trigger" title="${escapeHtml(node.model || '')}"><span class="ms-trigger-text">${escapeHtml(currentModelName || '')}</span>${lovart ? '<span class="ms-source-badge">使用 Lovart 积分</span>' : ''}</div>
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
    const isThumbPreparing = previewCanvasThumbLoading.get(res)?.url === outputUrl;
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
    // 单格重新生成时原图仍可用，取回入口不应覆盖或丢弃原图。
    let recovery = '';
    if (!isSlotRegenerating && res.pendingTaskInfo?.taskId) {
        recovery = `<button type="button" class="preview-recovery preview-fetch-by-taskid-btn preview-error-main-btn" data-index="${item.index}">取回新图</button>`;
    } else if (!isSlotRegenerating && res.recoveryUnavailable) {
        recovery = '<span class="preview-recovery" title="无任务编号，无法取回新图">无<span class="preview-recovery-detail">任务</span>编号<span class="preview-recovery-detail">，无法取回新图</span></span>';
    } else if (!isSlotRegenerating && typeof res.lovartProject === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(res.lovartProject)) {
        recovery = `<a class="preview-recovery" href="https://www.lovart.ai/canvas?projectId=${res.lovartProject}" target="_blank" rel="noopener noreferrer" onmousedown="event.stopPropagation()" onclick="event.stopPropagation()">在 Lovart 中打开</a>`;
    }
    const cellAction = isSlotRegenerating ? buildPreviewCellStopButton(item.index) : buildPreviewCellRegenerateButton(node, item.index);
    const controls = recovery ? `<div class="preview-recovery-actions">${recovery}${cellAction}</div>` : cellAction;

    return `
        <div class="preview-img-container ${extraClass}${pendingStateClass}" data-index="${item.index}" data-url="${escapeHtml(outputUrl)}" data-preview-name="${escapeHtml(meta.nameText)}" data-preview-res="${escapeHtml(meta.infoText)}" style="${styleText}">
            <div class="preview-img-frame">
                ${imageBody}
            </div>
            ${controls}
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
        
        const taskId = generationRuntime.recoveryTask(node, resultIndex)?.taskId || '';
        const shortTaskId = taskId ? (taskId.length > 12 ? taskId.substring(0, 10) + '...' : taskId) : '';
        const actionBtnText = taskId ? `根据 ID (${shortTaskId}) 重新获取` : '输入 Task ID 重新获取';
        const actionBtnTitle = taskId ? `使用已保存的任务 ID [${taskId}] 重新向服务器拉取生成的图片` : '手动输入服务端的 Task ID 重新拉取图片，避免重复发起请求';

        const lovart = generationRuntime.recoveryTask(node, resultIndex)?.lovart;
        const actionBtnHtml = lovart ? `<button class="preview-error-main-btn preview-fetch-by-taskid-btn" type="button" data-index="${resultIndex}" title="只查询原任务，不会重新生成">取回 Lovart 原图</button>` : node.results?.[resultIndex]?.localAgent ? '' : `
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
                        const isPreparing = previewCanvasThumbLoading.get(item.res)?.url === rawFullUrl;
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
            if (node.type === 'group') return NodeRegistry.safeRenderContent(node) || '';
            const title = buildNodeTitleContent(node);
            const refPanelHtml = buildRefPanelHtml(node);
            return title + (NodeRegistry.safeRenderContent(node, { refPanelHtml }) ?? '');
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
            if (node.type === 'text') window.updateCanvasTextEdit(textContent, node.id, 'content', target.innerText);
            else node.content = target.innerText;
            scheduleRenderEdgesThrottled();
        };
        textContent.addEventListener('compositionstart', () => { textContent._isComposing = true; });
        textContent.addEventListener('compositionend', () => {
            textContent._isComposing = false;
            syncTextContent(textContent);
        });
        textContent.addEventListener('input', e => {
            if (!textContent._isComposing && !e.isComposing) syncTextContent(textContent);
        });
        textContent.addEventListener('blur', () => {
            // 撤销或换页拆除编辑器时，旧 DOM 的内容不能写回刚恢复的版本。
            if (!textContent._isComposing && textContent.isConnected && state.nodes.includes(node)) syncTextContent(textContent);
            window.flushCanvasTextEdit(textContent);
        });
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
    
    if (node.type === 'ai' || node.type === 'chat') bindGenerationEditor(el, node);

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
            const owner = CanvasDocument.active;
            const view = owner.viewToken;
            const index = Number(container.dataset.index);
            const clicked = node.results?.[index];
            clickTimer = setTimeout(() => {
                clickTimer = null;
                if (!owner.isCurrent(node) || owner.viewToken !== view || !container.isConnected || node.results?.[index] !== clicked) return;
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
                    selectPreviewOutputs([{ node, index }]);
                    return;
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
                selectPreviewOutputs([{ node, index: Number(thumb.dataset.index) }]);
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
                selectPreviewOutputs([{ node, index: Number(errThumb.dataset.index) }]);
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

// 只有节点离开画布才销毁插件和尺寸观察器。单纯重绘不走此路径。
function unmountCanvasNode(el, node = el?.__nodeRef) {
    if (el?.classList.contains('node')) {
        window.disconnectNodeAutoSize?.(el, el.id);
        el.__nodeRef = null;
        el.remove();
    }
    if (node) window.NodeRegistry?.safeDestroy?.(node);
}

function removeDeletedMountedNodeElements(nodeIds) {
    for (const el of getMountedNodeElements()) {
        if (!nodeIds.has(el.id)) unmountCanvasNode(el);
    }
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

    const openParamMenus = Array.from(existingEl.querySelectorAll('.ai-param-menu.open')).map(menu => {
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
                            nextMsList.dataset.page = openMsDropdown?.querySelector('.ms-list')?.dataset.page || '';
                            nextMsSearch.placeholder = msSearchInput?.placeholder || '搜索模型...';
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
    if (node && !state.nodes.includes(node)) return false;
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
    if (node && !state.nodes.includes(node)) return false;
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
    if (node && !state.nodes.includes(node)) return false;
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
    if (node && !state.nodes.includes(node)) return false;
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
    const currentNodes = indexCanvasNodes(state.nodes);
    if (mountedEls.some(el => !currentNodes.has(el.id))) {
        return false;
    }

    // 2. 脏标记中若有已被删除的节点 ID，将其清理出 dirtySet 并退回完整渲染
    let hasDeletedDirtyNode = false;
    dirtyIds.forEach(id => {
        if (!currentNodes.has(id)) {
            dirtySet.delete(id);
            hasDeletedDirtyNode = true;
        }
    });
    if (hasDeletedDirtyNode) return false;

    const dirtyItems = dirtyIds.map(id => {
        const node = currentNodes.get(id);
        const existingEl = node ? document.getElementById(id) : null;
        return { id, node, existingEl };
    });
    if (dirtyItems.some(item => !item.node || (item.existingEl && item.existingEl.dataset.renderMode === 'light'))) return false;

    const aiDirtyIds = dirtyItems.filter(item => item.node && (item.node.type === 'ai' || item.node.type === 'chat')).map(item => item.id);
    if (aiDirtyIds.length > 0 && typeof syncAllNodeOrderedReferenceImages === 'function') {
        syncAllNodeOrderedReferenceImages({ nodeIds: aiDirtyIds });
    }

    const fragment = document.createDocumentFragment();
    const newlyCreatedEls = [];

    dirtyItems.forEach(({ id, node, existingEl }) => {
        if (!existingEl) {
            const newEl = safeCreateRenderedNodeElement(node);
            fragment.appendChild(newEl);
            newlyCreatedEls.push({ el: newEl, id });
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
        if (window.KaguyaMotion?.animateNodeIfNew) {
            newlyCreatedEls.forEach(item => window.KaguyaMotion.animateNodeIfNew(item.el, item.id));
        }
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
    const newlyCreatedEls = [];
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
            const newEl = safeCreateRenderedNodeElement(node);
            fragment.appendChild(newEl);
            newlyCreatedEls.push({ el: newEl, id: node.id });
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
        if (window.KaguyaMotion?.animateNodeIfNew) {
            newlyCreatedEls.forEach(item => window.KaguyaMotion.animateNodeIfNew(item.el, item.id));
        }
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
    const owner = CanvasDocument.active;
    const node = owner?.findNode(nodeId);
    if (!node) return;
    const currentTitle = span.textContent;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'group-title-input';
    input.value = currentTitle;
    span.replaceWith(input);
    input.focus();
    input.select();

    const titleValue = () => input.value.trim() || '新建分组';
    const update = () => {
        if (owner.isCurrent(node)) window.updateCanvasTextEdit(input, nodeId, 'title', titleValue());
    };
    input.addEventListener('input', update);
    const finishEditing = () => {
        if (!owner.isCurrent(node)) return;
        update();
        window.flushCanvasTextEdit(input);
        const newTitle = titleValue();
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
    if (nodeObj && !state.nodes.includes(nodeObj)) return false;
    // 进度由所属任务维护，绘制过程不回写节点。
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

