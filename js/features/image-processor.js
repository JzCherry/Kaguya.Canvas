// === 图片处理节点：格式转换 / 分辨率调整 / 压缩 ===
const IMAGE_PROCESSOR_FORMATS = {
    keep: { label: '保持', mime: '', ext: '' },
    png: { label: 'PNG', mime: 'image/png', ext: 'png' },
    jpeg: { label: 'JPEG', mime: 'image/jpeg', ext: 'jpg' },
    webp: { label: 'WebP', mime: 'image/webp', ext: 'webp' }
};

const IMAGE_PROCESSOR_ASPECTS = {
    original: { label: '原图比例', ratio: null },
    free: { label: '自由比例', ratio: null },
    '1:1': { label: '1:1', ratio: 1 },
    '4:3': { label: '4:3', ratio: 4 / 3 },
    '3:4': { label: '3:4', ratio: 3 / 4 },
    '16:9': { label: '16:9', ratio: 16 / 9 },
    '9:16': { label: '9:16', ratio: 9 / 16 },
    '3:2': { label: '3:2', ratio: 3 / 2 },
    '2:3': { label: '2:3', ratio: 2 / 3 }
};

const imageProcessorScheduledTasks = new WeakMap();
// 单条预设只用于首次读入旧数据。保存和删除只写列表，空列表也有效。
const IMAGE_PROCESSOR_PRESET_KEY = 'kaguya.imageProcessorPreset.v1';
const IMAGE_PROCESSOR_PRESET_LIST_KEY = 'kaguya.imageProcessorPresetList.v1';
const IMAGE_PROCESSOR_MAX_CANVAS_PIXELS = 80 * 1000 * 1000;

const IMAGE_PROCESSOR_MOZJPEG_OPTIONS = {
    baseline: false,
    arithmetic: false,
    progressive: true,
    optimize_coding: true,
    smoothing: 0,
    color_space: 3,
    quant_table: 3,
    trellis_multipass: false,
    trellis_opt_zero: false,
    trellis_opt_table: false,
    trellis_loops: 1,
    auto_subsample: true,
    chroma_subsample: 2,
    separate_chroma_quality: false,
    chroma_quality: 75
};
let imageProcessorMozJpegModulePromise = null;

function getImageProcessorInputNodes(node, graph = window.state) {
    if (!node || !graph) return [];
    const byId = indexCanvasNodes(graph.nodes);
    return graph.edges
        .filter(edge => edge.target === node.id)
        .map(edge => byId.get(edge.source))
        .filter(Boolean);
}

function normalizeImageProcessorMime(mime, fallback = 'image/png') {
    const value = String(mime || '').toLowerCase().trim();
    if (!value) return fallback;
    if (value.includes('jpeg') || value.includes('jpg')) return 'image/jpeg';
    if (value.includes('png')) return 'image/png';
    if (value.includes('webp')) return 'image/webp';
    if (value.includes('gif')) return 'image/gif';
    if (value.includes('bmp')) return 'image/bmp';
    if (value.includes('avif')) return 'image/avif';
    return value.startsWith('image/') ? value : fallback;
}

function getImageProcessorDataUrlMime(url) {
    return String(url || '').match(/^data:(image\/[^;,]+)[;,]/i)?.[1] || '';
}

function estimateImageProcessorDataUrlBytes(url) {
    const value = String(url || '');
    const match = value.match(/^data:[^,]+,([\s\S]*)$/i);
    if (!match) return 0;
    const payload = match[1] || '';
    if (/;base64,/i.test(value.slice(0, value.indexOf(',') + 1))) {
        const clean = payload.replace(/\s/g, '');
        const padding = clean.endsWith('==') ? 2 : (clean.endsWith('=') ? 1 : 0);
        return Math.max(0, Math.floor(clean.length * 3 / 4) - padding);
    }
    try {
        return new Blob([decodeURIComponent(payload)]).size;
    } catch (e) {
        return new Blob([payload]).size;
    }
}

function getImageProcessorCachedBlob(url) {
    const entry = window.imageBlobCache && window.imageBlobCache.get(String(url || ''));
    return entry && entry.value instanceof Blob ? entry.value : null;
}

function getImageProcessorPreviewActiveResult(node) {
    if (!node || node.type !== 'preview' || !Array.isArray(node.results)) return null;
    const imageItems = node.results
        .map((res, index) => ({ res, index }))
        .filter(item => item.res && item.res.type === 'image');
    if (imageItems.length === 0) return null;
    return (imageItems.find(item => item.index === node.activePreviewIndex) || imageItems[0]).res;
}

function getImageProcessorNodeResource(node) {
    if (!node || typeof getWorkspaceImageResource !== 'function') return null;
    let ref = node.imageRef || '';
    if (node.type === 'preview') ref = getImageProcessorPreviewActiveResult(node)?.imageRef || ref;
    if (!ref) return null;
    return getWorkspaceImageResource(ref) || null;
}

function getImageProcessorMimeFromFilename(filename, fallback = 'image/png') {
    if (typeof getMimeTypeFromFileName === 'function') return normalizeImageProcessorMime(getMimeTypeFromFileName(filename), fallback);
    const lower = String(filename || '').toLowerCase();
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.bmp')) return 'image/bmp';
    if (lower.endsWith('.avif')) return 'image/avif';
    return lower.endsWith('.png') ? 'image/png' : fallback;
}

function getImageProcessorSourceMime(sourceNode, url, filename) {
    if (!sourceNode) return normalizeImageProcessorMime(getImageProcessorDataUrlMime(url) || getImageProcessorMimeFromFilename(filename));
    const activePreview = getImageProcessorPreviewActiveResult(sourceNode);
    const resource = getImageProcessorNodeResource(sourceNode);
    const cachedBlob = getImageProcessorCachedBlob(url);
    return normalizeImageProcessorMime(
        sourceNode.type === 'imageProcessor' ? sourceNode.processorResultMime :
        activePreview?.mime || activePreview?.mimeType ||
        sourceNode.sourceMime || sourceNode.mimeType ||
        resource?.mime || resource?.blob?.type || resource?.data?.type ||
        cachedBlob?.type ||
        getImageProcessorDataUrlMime(url) ||
        getImageProcessorMimeFromFilename(filename),
        'image/png'
    );
}

function getImageProcessorSourceBytes(sourceNode, url) {
    if (!sourceNode && !url) return 0;
    const activePreview = getImageProcessorPreviewActiveResult(sourceNode);
    const resource = getImageProcessorNodeResource(sourceNode);
    const cachedBlob = getImageProcessorCachedBlob(url);
    return Number(
        (sourceNode?.type === 'imageProcessor' ? sourceNode.processorResultBytes : 0) ||
        activePreview?.bytes || activePreview?.sourceBytes ||
        sourceNode?.sourceBytes || sourceNode?.bytes ||
        resource?.size || resource?.blob?.size || resource?.data?.size ||
        cachedBlob?.size ||
        estimateImageProcessorDataUrlBytes(url)
    ) || 0;
}

function getImageProcessorSourceInfos(node) {
    return getImageProcessorInputNodes(node)
        .filter(inputNode => inputNode && inputNode.id !== node.id)
        .map(sourceNode => {
            const url = getNodeOutputImageUrl(sourceNode);
            if (!url) return null;
            const activePreview = getImageProcessorPreviewActiveResult(sourceNode);
            const filename = sourceNode.originalFilename || sourceNode.filename || sourceNode.processorResultFilename || activePreview?.filename || sourceNode.title || 'image';
            const sourceMime = getImageProcessorSourceMime(sourceNode, url, filename);
            const sourceBytes = getImageProcessorSourceBytes(sourceNode, url);
            return {
                node: sourceNode,
                url,
                title: sourceNode.title || '图片',
                width: Number(sourceNode.origW || sourceNode.cropResultOrigW || sourceNode.stitchResultOrigW || sourceNode.processorResultOrigW || activePreview?.origW) || null,
                height: Number(sourceNode.origH || sourceNode.cropResultOrigH || sourceNode.stitchResultOrigH || sourceNode.processorResultOrigH || activePreview?.origH) || null,
                filename,
                sourceMime,
                sourceBytes
            };
        })
        .filter(Boolean);
}

function getImageProcessorSourceInfo(node) {
    return getImageProcessorSourceInfos(node)[0] || null;
}

function getImageProcessorSignature(node, sourceInfo) {
    if (!node) return '';
    const sourceParts = (Array.isArray(sourceInfo) ? sourceInfo : (sourceInfo ? [sourceInfo] : []))
        .map(info => `${info.node?.id || ''}:${info.url ? `${info.url.slice(0, 48)}:${info.url.length}` : ''}:${info.sourceBytes || 0}:${info.sourceMime || ''}`)
        .join(',');
    if (!sourceParts) return '';
    const selectedPart = Array.isArray(node.processorSelectedIds) ? node.processorSelectedIds.join(',') : '*';
    return [
        sourceParts,
        JSON.stringify(getImageProcessorPresetFields(node)),
        node.processorMode || 'normal',
        node.processorTargetValue || '300',
        node.processorTargetUnit || 'KB',
        node.processorWidth || '',
        node.processorHeight || '',
        node.processorLockRatio !== false ? 'locked' : 'unlocked',
        selectedPart
    ].join('|');
}

function waitImageProcessorFrame() {
    return new Promise(resolve => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(resolve, 0));
        else setTimeout(resolve, 0);
    });
}

function loadImageProcessorImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('图片读取失败'));
        img.src = url;
    });
}

function getImageProcessorAspectRatio(mode, sourceW, sourceH) {
    if (mode === 'original') return sourceW / Math.max(sourceH, 1);
    const item = IMAGE_PROCESSOR_ASPECTS[mode || 'original'];
    return item && item.ratio ? item.ratio : null;
}

function resolveImageProcessorSize(node, sourceW, sourceH) {
    const sw = Math.max(1, Number(sourceW) || 1);
    const sh = Math.max(1, Number(sourceH) || 1);
    const inputW = Math.max(0, parseInt(node?.processorWidth, 10) || 0);
    const inputH = Math.max(0, parseInt(node?.processorHeight, 10) || 0);
    const lockRatio = node?.processorLockRatio !== false;

    // 两者都为 0，保持原尺寸
    if (!inputW && !inputH) {
        return { width: sw, height: sh };
    }

    const ratio = sw / sh;

    // 只有宽输入
    if (inputW && !inputH) {
        return {
            width: inputW,
            height: lockRatio ? Math.max(1, Math.round(inputW / ratio)) : sh
        };
    }

    // 只有高输入
    if (!inputW && inputH) {
        return {
            width: lockRatio ? Math.max(1, Math.round(inputH * ratio)) : sw,
            height: inputH
        };
    }

    // 宽高都有输入且未锁定比例：自由缩放
    if (!lockRatio) {
        return { width: inputW, height: inputH };
    }

    // 宽高都有输入且锁定比例：适应尺寸 (contain fit)
    const scale = Math.min(inputW / sw, inputH / sh);
    return {
        width: Math.max(1, Math.round(sw * scale)),
        height: Math.max(1, Math.round(sh * scale))
    };
}

function normalizeImageProcessorFormat(format) {
    const value = String(format || '').toLowerCase();
    if (value === 'keep' || value === 'original' || value === 'preserve') return 'keep';
    if (value === 'jpg' || value === 'jpeg') return 'jpeg';
    if (value === 'webp') return 'webp';
    return value === 'png' ? 'png' : 'keep';
}

function getMimeTypeFromProcessorFormat(format, sourceInfo = null) {
    const normalized = normalizeImageProcessorFormat(format);
    if (normalized === 'keep') return normalizeImageProcessorMime(sourceInfo?.sourceMime || getImageProcessorDataUrlMime(sourceInfo?.url), 'image/png');
    const selected = IMAGE_PROCESSOR_FORMATS[normalized];
    return selected?.mime || 'image/png';
}

function getProcessorExtensionFromMime(mime) {
    const normalized = normalizeImageProcessorMime(mime, 'image/png');
    if (normalized === 'image/jpeg') return 'jpg';
    if (normalized === 'image/webp') return 'webp';
    if (normalized === 'image/gif') return 'gif';
    if (normalized === 'image/bmp') return 'bmp';
    if (normalized === 'image/avif') return 'avif';
    return 'png';
}

function canvasToBlob(canvas, mime, quality) {
    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
            if (!blob) reject(new Error('图片编码失败'));
            else resolve(blob);
        }, mime, quality);
    });
}

function uint8ArrayToBlob(bytes, mime) {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return new Blob([view], { type: mime });
}

function base64ToBlob(base64, mime) {
    const clean = String(base64 || '').replace(/^data:[^,]+,/, '');
    if (!clean) throw new Error('PNG原生压缩结果为空');
    const binary = atob(clean);
    const parts = [];
    const chunkSize = 8192;
    for (let offset = 0; offset < binary.length; offset += chunkSize) {
        const slice = binary.slice(offset, offset + chunkSize);
        const bytes = new Uint8Array(slice.length);
        for (let i = 0; i < slice.length; i++) bytes[i] = slice.charCodeAt(i);
        parts.push(bytes);
    }
    return new Blob(parts, { type: mime });
}

function getImageProcessorCanvasImageData(canvas) {
    return canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
}

function setupImageProcessorSmoothing(ctx) {
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
}

async function loadImageProcessorMozJpegModule() {
    if (!imageProcessorMozJpegModulePromise) {
        imageProcessorMozJpegModulePromise = import('../vendor/squoosh/mozjpeg_enc.js')
            .then(mod => mod.default({ noInitialRun: true }));
    }
    return imageProcessorMozJpegModulePromise;
}

async function encodeImageProcessorMozJpeg(canvas, qualityPercent) {
    const module = await loadImageProcessorMozJpegModule();
    const imageData = getImageProcessorCanvasImageData(canvas);
    const quality = Math.max(1, Math.min(100, Number(qualityPercent) || 100));
    const bytes = module.encode(imageData.data, imageData.width, imageData.height, {
        ...IMAGE_PROCESSOR_MOZJPEG_OPTIONS,
        quality,
        chroma_quality: quality
    });
    return { blob: uint8ArrayToBlob(bytes, 'image/jpeg'), codec: 'MozJPEG', quality: quality / 100 };
}

function canUseImageProcessorNativePng() {
    return !!(window.nativeBridge && typeof window.nativeBridge.isAvailable === 'function' && window.nativeBridge.isAvailable());
}

function getImageProcessorPngQualityCandidates(preferredQuality, targetBytes) {
    const preferred = Math.max(1, Math.min(100, Math.round(Number(preferredQuality) || 100)));
    if (!(Number(targetBytes) > 0)) return [preferred];
    const candidates = [preferred];
    for (let value = preferred - 8; value > 1; value -= 8) candidates.push(value);
    candidates.push(1);
    return [...new Set(candidates)];
}

async function encodeImageProcessorNativePngBlob(sourceBlob, qualityPercent) {
    if (!canUseImageProcessorNativePng()) throw new Error('当前环境不支持原生PNG压缩');
    const quality = Math.max(1, Math.min(100, Math.round(Number(qualityPercent) || 100)));
    const dataBase64 = await blobToDataUrl(sourceBlob);
    const payload = await window.nativeBridge.request('compressPng', { dataBase64, quality }, { timeoutMs: 120000 });
    const blob = base64ToBlob(payload.dataBase64 || '', 'image/png');
    return {
        blob,
        width: Number(payload.width) || null,
        height: Number(payload.height) || null,
        quality: quality / 100,
        reached: true,
        codec: payload.codec || 'pngcompress-lib',
        native: true
    };
}

async function encodeImageProcessorPngAtCurrentSize(canvas, targetBytes, preferredQuality) {
    const sourceBlob = await canvasToBlob(canvas, 'image/png');
    const hasTarget = Number(targetBytes) > 0;
    const preferred = Math.max(1, Math.min(100, Math.round(Number(preferredQuality) || 100)));
    const builtin = {
        blob: sourceBlob,
        width: canvas.width,
        height: canvas.height,
        quality: null,
        reached: !hasTarget || sourceBlob.size <= targetBytes,
        codec: '内置无损PNG',
        native: false
    };
    if (!canUseImageProcessorNativePng()) return builtin;

    let smallest = null;
    try {
        for (const quality of getImageProcessorPngQualityCandidates(preferred, hasTarget ? targetBytes : 0)) {
            await waitImageProcessorFrame();
            const compressed = await encodeImageProcessorNativePngBlob(sourceBlob, quality);
            const result = {
                ...compressed,
                width: compressed.width || canvas.width,
                height: compressed.height || canvas.height,
                reached: !hasTarget || compressed.blob.size <= targetBytes,
                codec: `${compressed.codec} Q${quality}`
            };
            if (!smallest || result.blob.size < smallest.blob.size) smallest = result;
            if (hasTarget && result.reached) return result;
            if (!hasTarget) return result;
        }
    } catch (e) {
        console.warn('原生PNG压缩失败，已回退到内置PNG编码', e);
    }
    if (smallest) return { ...smallest, reached: !hasTarget || smallest.blob.size <= targetBytes };
    return builtin;
}

async function encodeImageProcessorCanvas(canvas, mime, qualityPercent) {
    const requestedMime = normalizeImageProcessorMime(mime, 'image/png');
    if (requestedMime === 'image/png') {
        return await encodeImageProcessorPngAtCurrentSize(canvas, 0, qualityPercent);
    }
    if (requestedMime === 'image/jpeg') {
        try {
            return await encodeImageProcessorMozJpeg(canvas, qualityPercent);
        } catch (e) {
            const q = Math.max(1, Math.min(100, Number(qualityPercent) || 100)) / 100;
            const blob = await canvasToBlob(canvas, requestedMime, q);
            return { blob, codec: '内置编码', quality: q };
        }
    }
    if (requestedMime === 'image/webp') {
        const q = Math.max(1, Math.min(100, Number(qualityPercent) || 100)) / 100;
        const blob = await canvasToBlob(canvas, requestedMime, q);
        return { blob, codec: blob.type === requestedMime ? '内置WebP' : '内置编码回退', quality: q };
    }
    const blob = await canvasToBlob(canvas, requestedMime);
    return { blob, codec: blob.type === requestedMime ? '内置编码' : '内置编码回退', quality: null };
}

async function encodeImageProcessorCanvasToMaxSize(canvas, mime, targetBytes, preferredQuality) {
    const requestedMime = normalizeImageProcessorMime(mime, 'image/png');
    if (requestedMime === 'image/png') {
        const res = await encodeImageProcessorPngAtCurrentSize(canvas, targetBytes, preferredQuality);
        if (res.reached || res.blob.size <= targetBytes) return res;
        // 若PNG无法单纯通过画质压缩至目标大小，进行等比缩小重试
        const scales = [0.8, 0.6, 0.45, 0.3];
        for (const s of scales) {
            const scaledCanvas = document.createElement('canvas');
            scaledCanvas.width = Math.max(1, Math.round(canvas.width * s));
            scaledCanvas.height = Math.max(1, Math.round(canvas.height * s));
            const sCtx = scaledCanvas.getContext('2d');
            setupImageProcessorSmoothing(sCtx);
            sCtx.drawImage(canvas, 0, 0, scaledCanvas.width, scaledCanvas.height);
            const scaledRes = await encodeImageProcessorPngAtCurrentSize(scaledCanvas, targetBytes, preferredQuality);
            if (scaledRes.reached || scaledRes.blob.size <= targetBytes) {
                return { ...scaledRes, width: scaledCanvas.width, height: scaledCanvas.height };
            }
        }
        return res;
    }

    if (requestedMime !== 'image/jpeg' && requestedMime !== 'image/webp') {
        const encoded = await encodeImageProcessorCanvas(canvas, requestedMime, preferredQuality);
        return { ...encoded, reached: encoded.blob.size <= targetBytes };
    }

    let low = 0.01;
    let high = Math.max(0.01, Math.min(1, (Number(preferredQuality) || 100) / 100));
    let best = null;
    let bestQuality = low;
    for (let i = 0; i < 10; i++) {
        await waitImageProcessorFrame();
        const q = (low + high) / 2;
        const encoded = await encodeImageProcessorCanvas(canvas, requestedMime, Math.round(q * 100));
        if (encoded.blob.size <= targetBytes) {
            best = encoded;
            bestQuality = q;
            low = q;
        } else {
            high = q;
        }
    }
    if (best) return { ...best, quality: best.quality ?? bestQuality, reached: true };

    const minQualityFallback = await encodeImageProcessorCanvas(canvas, requestedMime, 1);
    if (minQualityFallback.blob.size <= targetBytes) {
        return { ...minQualityFallback, quality: 0.01, reached: true };
    }

    // 若最低质量仍超出目标体积，使用阶梯缩小分辨率逼近目标
    const scales = [0.8, 0.6, 0.45, 0.3];
    for (const s of scales) {
        await waitImageProcessorFrame();
        const scaledCanvas = document.createElement('canvas');
        scaledCanvas.width = Math.max(1, Math.round(canvas.width * s));
        scaledCanvas.height = Math.max(1, Math.round(canvas.height * s));
        const sCtx = scaledCanvas.getContext('2d');
        setupImageProcessorSmoothing(sCtx);
        if (requestedMime === 'image/jpeg') {
            sCtx.fillStyle = '#ffffff';
            sCtx.fillRect(0, 0, scaledCanvas.width, scaledCanvas.height);
        }
        sCtx.drawImage(canvas, 0, 0, scaledCanvas.width, scaledCanvas.height);

        const scaledRes = await encodeImageProcessorCanvas(scaledCanvas, requestedMime, 50);
        if (scaledRes.blob.size <= targetBytes) {
            return { ...scaledRes, width: scaledCanvas.width, height: scaledCanvas.height, quality: 0.5, reached: true };
        }
        const scaledResLow = await encodeImageProcessorCanvas(scaledCanvas, requestedMime, 10);
        if (scaledResLow.blob.size <= targetBytes) {
            return { ...scaledResLow, width: scaledCanvas.width, height: scaledCanvas.height, quality: 0.1, reached: true };
        }
    }

    return { ...minQualityFallback, quality: 0.01, reached: false };
}

async function getImageProcessorSourceBlob(sourceInfo) {
    const cached = getImageProcessorCachedBlob(sourceInfo?.url);
    if (cached) return cached;
    if (typeof fetchImageBlob === 'function') return await fetchImageBlob(sourceInfo?.url);
    const response = await fetch(sourceInfo?.url || '');
    if (!response.ok) throw new Error('原图数据读取失败');
    return await response.blob();
}

function formatImageProcessorBytes(bytes) {
    const size = Number(bytes) || 0;
    if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(2)} MB`;
    if (size >= 1024) return `${Math.round(size / 1024)} KB`;
    return `${size} B`;
}

function formatImageProcessorPixels(width, height) {
    const pixels = Math.max(0, (Number(width) || 0) * (Number(height) || 0));
    return pixels >= 1000 * 1000 ? `${(pixels / 1000 / 1000).toFixed(1)} MP` : `${pixels} px`;
}

function assertImageProcessorCanvasSafe(width, height) {
    const w = Math.max(0, Number(width) || 0);
    const h = Math.max(0, Number(height) || 0);
    if (!w || !h) throw new Error('目标分辨率无效');
    if (w * h > IMAGE_PROCESSOR_MAX_CANVAS_PIXELS) {
        throw new Error(`目标分辨率过大（${w}×${h}，${formatImageProcessorPixels(w, h)}），请先降低宽高再处理`);
    }
}

function formatImageProcessorMimeLabel(mime) {
    const normalized = normalizeImageProcessorMime(mime, 'image/png');
    if (normalized === 'image/jpeg') return 'JPEG';
    return getProcessorExtensionFromMime(normalized).toUpperCase();
}

function buildImageProcessorFilename(sourceInfo, mime) {
    const ext = getProcessorExtensionFromMime(mime);
    const base = String(sourceInfo?.filename || sourceInfo?.title || 'processed-image')
        .replace(/\.[a-z0-9]+$/i, '')
        .replace(/[\\/:*?"<>|]+/g, '_') || 'processed-image';
    return `${base}_processed.${ext}`;
}

function getImageProcessorMaxSizeUnit(node) {
    if (node?.processorMaxSizeUnit) return String(node.processorMaxSizeUnit).toUpperCase() === 'KB' ? 'KB' : 'MB';
    return node?.processorMaxSizeValue == null && node?.processorMaxSizeKb ? 'KB' : 'MB';
}

function getImageProcessorMaxSizeBytes(node) {
    const value = Math.max(0, Number(node?.processorMaxSizeValue ?? node?.processorMaxSizeKb) || 0);
    const unit = getImageProcessorMaxSizeUnit(node);
    return Math.max(1, Math.round(value * (unit === 'KB' ? 1024 : 1024 * 1024)));
}

function getImageProcessorCompressionSettings(node) {
    const mode = node?.processorMode || 'normal';
    let quality = 80;
    let targetBytes = 0;

    if (mode === 'normal') {
        quality = 80;
        targetBytes = 0;
    } else if (mode === 'high') {
        quality = 92;
        targetBytes = 0;
    } else if (mode === 'target') {
        const val = Math.max(1, Number(node?.processorTargetValue) || 300);
        const unit = (node?.processorTargetUnit || 'KB').toUpperCase();
        targetBytes = val * (unit === 'MB' ? 1024 * 1024 : 1024);
        quality = 90;
    }

    return { mode, quality, targetBytes };
}

function getImageProcessorPresetFields(node) {
    const maxSizeValue = Math.max(1, Number(node?.processorMaxSizeValue ?? node?.processorMaxSizeKb) || 1);
    return {
        processorFormat: normalizeImageProcessorFormat(node?.processorFormat),
        processorResizeEnabled: !!node?.processorResizeEnabled,
        processorAspectMode: node?.processorAspectMode || 'original',
        processorWidth: node?.processorWidth || '',
        processorHeight: node?.processorHeight || '',
        processorQualityEnabled: !!node?.processorQualityEnabled,
        processorQuality: Math.max(1, Math.min(100, Number(node?.processorQuality) || 100)),
        processorMaxSizeEnabled: !!node?.processorMaxSizeEnabled,
        processorMaxSizeValue: maxSizeValue,
        processorMaxSizeKb: maxSizeValue,
        processorMaxSizeUnit: getImageProcessorMaxSizeUnit(node)
    };
}

function getImageProcessorPresetList() {
    try {
        const rawList = localStorage.getItem(IMAGE_PROCESSOR_PRESET_LIST_KEY);
        const list = rawList ? JSON.parse(rawList) : null;
        if (Array.isArray(list)) return list.map((item, index) => ({
            id: item.id || `processor_preset_${index}`,
            name: item.name || '图片参数',
            params: getImageProcessorPresetFields(item.params || item)
        }));
        const raw = localStorage.getItem(IMAGE_PROCESSOR_PRESET_KEY);
        const preset = raw ? JSON.parse(raw) : null;
        return preset && typeof preset === 'object' ? [{ id: 'legacy', name: '常用参数', params: getImageProcessorPresetFields(preset) }] : [];
    } catch (e) {
        return []; // 无法读取时不推断旧列表的内容。
    }
}

function getImageProcessorPresetKey(params) {
    return JSON.stringify(getImageProcessorPresetFields(params));
}

function findImageProcessorPresetMatch(node) {
    const currentKey = getImageProcessorPresetKey(node);
    return getImageProcessorPresetList().find(item => getImageProcessorPresetKey(item.params) === currentKey) || null;
}

function deleteImageProcessorPreset(presetId) {
    const list = getImageProcessorPresetList().filter(item => item.id !== presetId);
    localStorage.setItem(IMAGE_PROCESSOR_PRESET_LIST_KEY, JSON.stringify(list));
    window.scheduleGDriveAutoBackup?.();
}

function toggleImageProcessorPreset(node) {
    const matched = findImageProcessorPresetMatch(node);
    if (matched) {
        try { deleteImageProcessorPreset(matched.id); }
        catch { showToast('参数删除失败'); return; }
        showToast('图片处理参数已删除');
        markNodeDirty(node.id);
        renderNodes();
        return;
    }
    saveImageProcessorPreset(node);
    markNodeDirty(node.id);
    renderNodes();
}

function getImageProcessorPreset() {
    const first = getImageProcessorPresetList()[0];
    return first ? first.params : null;
}

function formatImageProcessorPresetLabel(params) {
    const fields = getImageProcessorPresetFields(params);
    const format = (window.IMAGE_PROCESSOR_FORMATS?.[fields.processorFormat]?.label || fields.processorFormat || '保持').toUpperCase();
    const size = fields.processorResizeEnabled
        ? `${fields.processorAspectMode || '比例'} ${fields.processorWidth || '原'}×${fields.processorHeight || '原'}`
        : '原尺寸';
    const maxSize = fields.processorMaxSizeEnabled ? `${fields.processorMaxSizeValue}${fields.processorMaxSizeUnit}` : '不限大小';
    return `${format} · ${size} · Q${fields.processorQuality} · ${maxSize}`;
}

function saveImageProcessorPreset(node) {
    try {
        const params = getImageProcessorPresetFields(node);
        const currentKey = getImageProcessorPresetKey(params);
        const list = getImageProcessorPresetList().filter(item => getImageProcessorPresetKey(item.params) !== currentKey);
        list.unshift({
            id: `processor_preset_${Date.now()}`,
            name: formatImageProcessorPresetLabel(params),
            params
        });
        const nextList = list.slice(0, 8);
        localStorage.setItem(IMAGE_PROCESSOR_PRESET_LIST_KEY, JSON.stringify(nextList));
        window.scheduleGDriveAutoBackup?.();

        showToast('图片处理参数已收藏');
    } catch (e) {
        showToast('参数保存失败');
    }
}

function applyImageProcessorPreset(node, presetId) {
    const preset = getImageProcessorPresetList().find(item => item.id === presetId) || getImageProcessorPresetList()[0];
    if (!node || !preset) {
        showToast('暂无已保存参数');
        return false;
    }
    Object.assign(node, preset.params);
    node.processorSourceSignature = '';
    markNodeDirty(node.id);
    commitCanvasEdit();
    showToast('已套用图片处理参数');
    return true;
}

function getImageProcessorSafeThumb(item) {
    const thumb = String(item?.thumb || '').trim();
    const url = String(item?.url || '').trim();
    return thumb && thumb !== url ? thumb : '';
}

function cloneImageProcessorPreviewResult(item) {
    const safeThumb = getImageProcessorSafeThumb(item);
    return {
        type: 'image',
        url: item.url,
        imageRef: item.imageRef || '',
        thumb: safeThumb,
        canvasThumbMaxSize: safeThumb ? (Number(item.canvasThumbMaxSize) || getCanvasPreviewImageSizeLimit()) : 0,
        originalUrl: item.url,
        fullImage: item.url,
        filename: item.filename || 'processed-image.png',
        origW: item.origW || null,
        origH: item.origH || null,
        bytes: Number(item.bytes) || 0,
        mime: item.mime || '',
        mimeType: item.mime || '',
        sourceBytes: Number(item.bytes) || 0,
        sourceMime: item.mime || ''
    };
}

function getImageProcessorPreviewNodes(node, graph = state) {
    if (!node || !window.state) return [];
    return graph.edges
        .filter(edge => edge.source === node.id)
        .map(edge => graph.nodes.find(target => target.id === edge.target && target.type === 'preview'))
        .filter(Boolean);
}

function ensureImageProcessorPreviewNodes(node, count, options = {}) {
    if (!node || !window.state || count <= 0) return [];
    const graph = options.graph || state;
    const previews = getImageProcessorPreviewNodes(node, graph)
        .sort((a, b) => {
            const ay = Number(a.y) || 0;
            const by = Number(b.y) || 0;
            if (ay !== by) return ay - by;
            return (Number(a.x) || 0) - (Number(b.x) || 0);
        });
    const hasConnectedFolder = graph.edges.some(edge => {
        if (edge.source !== node.id) return false;
        const targetNode = graph.nodes.find(n => n.id === edge.target);
        return targetNode && targetNode.type === 'folder';
    });
    if (!options.createIfMissing || (hasConnectedFolder && !options.forceCreatePreview) || !graph.nodes.includes(node)) {
        return previews.slice(0, count);
    }

    const itemW = 380;
    const itemH = 300;
    const gap = 8;
    const created = [];
    const startX = (Number(node.x) || 0) + (Number(node.width) || 420) + 60;
    const sourceH = Number(node.height) || 430;
    const totalH = count * itemH + (count - 1) * gap;
    const centeredStartY = (Number(node.y) || 0) + (sourceH - totalH) / 2;
    const startY = previews.length > 0
        ? (Number(previews[previews.length - 1].y) || 0) + (Number(previews[previews.length - 1].height) || itemH) + gap
        : centeredStartY;

    const initialExistingCount = previews.length;
    for (let i = initialExistingCount; i < count; i++) {
        const createIndex = i - initialExistingCount;
        const currentY = initialExistingCount === 0
            ? centeredStartY + createIndex * (itemH + gap)
            : startY + createIndex * (itemH + gap);
        const previewNode = buildCanvasNode({
            x: startX,
            y: currentY,
            title: count > 1 ? `预览 ${i + 1}` : '预览',
            type: 'preview',
            previewMode: 'grid',
            width: itemW,
            height: itemH
        });
        previews.push(previewNode);
        created.push(previewNode);
    }
    if (created.length) {
        const edges = created.map(preview => ({ source: node.id, target: preview.id, sourcePort: 'output', targetPort: 'input' }));
        insertCanvasGraph(created, edges, { graph, selection: created.map(preview => preview.id) });
    }

    return previews.slice(0, count);
}

function updateConnectedPreviewNodesFromImageProcessor(node, options = {}) {
    if (!node || !window.state || !node.processorResultUrl) return;
    const resultItems = Array.isArray(node.processorResults) && node.processorResults.length > 0
        ? node.processorResults
        : [{
            url: node.processorResultUrl,
            thumb: node.processorResultThumb || '',
            filename: node.processorResultFilename || 'processed-image.png',
            origW: node.processorResultOrigW || null,
            origH: node.processorResultOrigH || null,
            bytes: node.processorResultBytes || 0,
            mime: node.processorResultMime || ''
        }];
    const previewNodes = ensureImageProcessorPreviewNodes(node, resultItems.length, options);
    const foreground = !options.graph || options.graph === CanvasDocument.active;
    const allConnectedPreviews = getImageProcessorPreviewNodes(node, options.graph)
        .sort((a, b) => {
            const ay = Number(a.y) || 0;
            const by = Number(b.y) || 0;
            if (ay !== by) return ay - by;
            return (Number(a.x) || 0) - (Number(b.x) || 0);
        });
    const changedIds = [];
    previewNodes.forEach((previewNode, index) => {
        const resultItem = resultItems[index];
        if (!resultItem) return;
        previewNode.results = [cloneImageProcessorPreviewResult(resultItem)];
        previewNode.title = resultItems.length > 1 ? `预览 ${index + 1}` : (previewNode.title || '预览');
        previewNode.isGenerating = false;
        previewNode.errorMessages = [];
        previewNode.previewMode = 'grid';
        previewNode.activePreviewIndex = 0;
        if (foreground) markNodeDirty(previewNode.id);
        changedIds.push(previewNode.id);
    });
    allConnectedPreviews.slice(resultItems.length).forEach(previewNode => {
        previewNode.results = [];
        previewNode.isGenerating = false;
        previewNode.errorMessages = [];
        previewNode.activePreviewIndex = 0;
        if (foreground) markNodeDirty(previewNode.id);
        changedIds.push(previewNode.id);
    });
    if (foreground && changedIds.length) renderNodes();
}

function shouldImageProcessorPassThrough(format, requestedMime, sourceInfo, targetSize, sourceW, sourceH, quality, targetBytes, mode) {
    const conversionNeeded = normalizeImageProcessorMime(requestedMime) !== normalizeImageProcessorMime(sourceInfo.sourceMime);
    const resizeNeeded = !!(targetSize.width !== sourceW || targetSize.height !== sourceH);
    if (conversionNeeded || resizeNeeded) return false;

    // 限制体积模式：原图本已在目标体积内，不需要压缩
    if (mode === 'target' && targetBytes > 0) {
        return Number(sourceInfo.sourceBytes) > 0 && Number(sourceInfo.sourceBytes) <= targetBytes;
    }

    // 普通与高品质压缩模式：只要质量小于 100 就绝不透传
    if (Number(quality) < 100) return false;

    return !(Number(targetBytes) > 0);
}

async function buildImageProcessorPassThroughResult(sourceInfo, sourceW, sourceH, requestedMime, targetBytes) {
    let sourceBytes = Number(sourceInfo.sourceBytes) || 0;
    if (targetBytes > 0 && !sourceBytes) {
        const blob = await getImageProcessorSourceBlob(sourceInfo);
        sourceBytes = blob.size;
        sourceInfo.sourceMime = normalizeImageProcessorMime(blob.type || sourceInfo.sourceMime || requestedMime);
    }
    const reached = !(targetBytes > 0) || (sourceBytes > 0 && sourceBytes <= targetBytes);
    const thumb = typeof buildCanvasPreviewImage === 'function'
        ? await buildCanvasPreviewImage(sourceInfo.url)
        : '';
    return {
        sourceId: sourceInfo.id || sourceInfo.node?.id || '',
        url: sourceInfo.url,
        thumb,
        canvasThumbMaxSize: thumb ? (getCanvasPreviewImageSizeLimit()) : 0,
        origW: sourceInfo.width || sourceW,
        origH: sourceInfo.height || sourceH,
        bytes: sourceBytes,
        mime: normalizeImageProcessorMime(sourceInfo.sourceMime || requestedMime),
        filename: buildImageProcessorFilename(sourceInfo, sourceInfo.sourceMime || requestedMime),
        codec: '原图保持',
        quality: null,
        reached,
        native: false
    };
}

async function processImageProcessorSource(node, sourceInfo) {
    let img = null;
    let sourceW = Number(sourceInfo.width) || 0;
    let sourceH = Number(sourceInfo.height) || 0;
    if (!sourceW || !sourceH) {
        img = await loadImageProcessorImage(sourceInfo.url);
        sourceW = img.naturalWidth || img.width || 1;
        sourceH = img.naturalHeight || img.height || 1;
    }
    const targetSize = resolveImageProcessorSize(node, sourceW, sourceH);
    const { mode, quality, targetBytes } = getImageProcessorCompressionSettings(node);
    const requestedMime = getMimeTypeFromProcessorFormat(node.processorFormat, sourceInfo);

    if (shouldImageProcessorPassThrough(normalizeImageProcessorFormat(node.processorFormat), requestedMime, sourceInfo, targetSize, sourceW, sourceH, quality, targetBytes, mode)) {
        return await buildImageProcessorPassThroughResult(sourceInfo, sourceW, sourceH, requestedMime, targetBytes);
    }

    assertImageProcessorCanvasSafe(targetSize.width, targetSize.height);
    if (!img) img = await loadImageProcessorImage(sourceInfo.url);
    await waitImageProcessorFrame();
    const canvas = document.createElement('canvas');
    canvas.width = targetSize.width;
    canvas.height = targetSize.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    setupImageProcessorSmoothing(ctx);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (requestedMime === 'image/jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let mime = requestedMime;
    let encodeResult;
    await waitImageProcessorFrame();
    if (targetBytes > 0) {
        encodeResult = await encodeImageProcessorCanvasToMaxSize(canvas, mime, targetBytes, quality);
    } else {
        encodeResult = await encodeImageProcessorCanvas(canvas, mime, quality);
        encodeResult = { ...encodeResult, reached: true };
    }
    const actualMime = normalizeImageProcessorMime(encodeResult.blob?.type || mime);
    const codecSuffix = actualMime !== normalizeImageProcessorMime(mime) ? ` 转${formatImageProcessorMimeLabel(actualMime)}` : '';
    mime = actualMime;

    const resultUrl = await blobToDataUrl(encodeResult.blob);
    const thumb = typeof buildCanvasPreviewImage === 'function'
        ? await buildCanvasPreviewImage(resultUrl)
        : '';
    return {
        sourceId: sourceInfo.id || sourceInfo.node?.id || '',
        url: resultUrl,
        thumb,
        canvasThumbMaxSize: thumb ? (getCanvasPreviewImageSizeLimit()) : 0,
        origW: encodeResult.width || canvas.width,
        origH: encodeResult.height || canvas.height,
        bytes: encodeResult.blob.size,
        mime,
        filename: buildImageProcessorFilename(sourceInfo, mime),
        codec: `${encodeResult.codec || '内置编码'}${codecSuffix}`,
        quality: encodeResult.quality,
        reached: encodeResult.reached,
        native: !!encodeResult.native
    };
}

function estimateImageProcessorRow(sourceInfo, node) {
    if (!sourceInfo) {
        return { origDim: '—', outDim: '—', sourceBytes: 0, afterBytes: 0, afterText: '—', ratioText: '—', real: false };
    }
    const mode = node?.processorMode || 'normal';
    const hasSourceDim = !!(sourceInfo.width && sourceInfo.height);
    const sourceW = Number(sourceInfo.width) || 1;
    const sourceH = Number(sourceInfo.height) || 1;
    const targetSize = typeof resolveImageProcessorSize === 'function'
        ? resolveImageProcessorSize(node, sourceW, sourceH)
        : { width: sourceW, height: sourceH };
    const sourceBytes = Number(sourceInfo.sourceBytes) || 0;

    const origDim = hasSourceDim ? `${sourceW}*${sourceH}` : '—';
    const outDim = hasSourceDim ? `${targetSize.width}*${targetSize.height}` : '—';

    // 优先匹配实际已经处理出来的真实结果
    const realResult = processorRuns.get(node)?.get(sourceInfo.id || sourceInfo.node?.id) ||
        (node?.processorResults || []).find(r =>
        (r.sourceId && r.sourceId === (sourceInfo.id || sourceInfo.node?.id)) ||
        (r.filename && r.filename === sourceInfo.filename) ||
        (sourceInfo.filename && r.filename && r.filename.replace(/\.[^.]+$/, '') === sourceInfo.filename.replace(/\.[^.]+$/, ''))
    );
    if (realResult && Number(realResult.bytes) > 0) {
        const afterBytes = Number(realResult.bytes);
        const ratio = sourceBytes > 0 ? Math.max(0, ((1 - afterBytes / sourceBytes) * 100)).toFixed(1) : '0.0';
        return {
            origDim: `${realResult.origW || sourceW}*${realResult.origH || sourceH}`,
            outDim: `${realResult.origW || targetSize.width}*${realResult.origH || targetSize.height}`,
            sourceBytes,
            afterBytes,
            afterText: formatImageProcessorBytes(afterBytes),
            ratioText: `↓${ratio}%`,
            real: true
        };
    }

    // 尚未处理时：根据压缩模式与分辨率进行科学预估
    let afterBytes = 0;
    let afterText = '—';
    let ratioText = '—';
    const scaleFactor = (targetSize.width * targetSize.height) / (sourceW * sourceH);

    if (mode === 'normal') {
        afterBytes = Math.round(sourceBytes * 0.52 * Math.min(1, scaleFactor));
        if (afterBytes > 0 && sourceBytes > 0) {
            afterText = formatImageProcessorBytes(afterBytes);
            const ratio = Math.max(0, ((1 - afterBytes / sourceBytes) * 100)).toFixed(1);
            ratioText = `↓${ratio}%`;
        }
    } else if (mode === 'high') {
        afterBytes = Math.round(sourceBytes * 0.72 * Math.min(1, scaleFactor));
        if (afterBytes > 0 && sourceBytes > 0) {
            afterText = formatImageProcessorBytes(afterBytes);
            const ratio = Math.max(0, ((1 - afterBytes / sourceBytes) * 100)).toFixed(1);
            ratioText = `↓${ratio}%`;
        }
    } else if (mode === 'target') {
        const val = Math.max(1, Number(node?.processorTargetValue) || 300);
        const unit = (node?.processorTargetUnit || 'KB').toUpperCase();
        const targetBytes = val * (unit === 'MB' ? 1024 * 1024 : 1024);
        afterText = `≤${val}${unit}`;
        if (sourceBytes > 0) {
            const ratio = Math.max(0, ((1 - Math.min(targetBytes, sourceBytes) / sourceBytes) * 100)).toFixed(1);
            ratioText = `↓${ratio}%`;
        }
    }

    return {
        origDim,
        outDim,
        sourceBytes,
        afterBytes,
        afterText,
        ratioText,
        real: false
    };
}

// 处理中的逐张预览只给当前节点绘制使用，存档、撤销和下游只读取完整批次。
const processorRuns = new WeakMap();

async function runImageProcessorNode(node, options = {}) {
    if (!node || node.type !== 'imageProcessor') return '';
    const owner = CanvasDocument.active;
    if (!owner?.nodes.includes(node) || processorRuns.has(node)) return '';
    const live = () => canvasTabs.isOpen(owner) && owner.nodes.includes(node);
    const foreground = () => live() && owner === CanvasDocument.active;
    const allSourceInfos = getImageProcessorSourceInfos(node);
    if (allSourceInfos.length === 0) {
        node.processorStatus = '请从左侧连接图片';
        node.imageRef = '';
        node.processorResultUrl = '';
        node.processorResultThumb = '';
        node.processorResultOrigW = null;
        node.processorResultOrigH = null;
        node.processorResults = [];
        return '';
    }

    const selectedIds = Array.isArray(node.processorSelectedIds) ? new Set(node.processorSelectedIds) : null;
    const sourceInfos = selectedIds ? allSourceInfos.filter(s => selectedIds.has(s.node.id)) : allSourceInfos;

    if (sourceInfos.length === 0) {
        node.processorStatus = '请勾选需要处理的图片';
        if (options.showToast !== false && typeof showToast === 'function') {
            showToast('请至少勾选一张图片');
        }
        markNodeDirty(node.id);
        renderNodes();
        return '';
    }

    const signature = getImageProcessorSignature(node, sourceInfos);
    if (!options.force && node.processorSourceSignature === signature && node.processorResultUrl) return node.processorResultUrl;

    // 原图补读使用独立地址，保留输入签名。后台批次只能使用启动时的原件。
    const source = { filePath: window.captureImageSource().filePath, images: new Map() };
    for (const info of sourceInfos) {
        const input = info.node;
        const original = input.type === 'preview' ? getImageProcessorPreviewActiveResult(input) : input;
        if (!input.imageSketch && input.sourceQuality !== 'image-sketch' && original?.imageRef && owner.imageResources.has(original.imageRef)) {
            info.inputRef = original.imageRef;
            source.images.set(info.inputRef, owner.imageResources.get(info.inputRef));
        }
    }

    const connectedFolderNodes = owner.edges
        .filter(edge => edge.source === node.id)
        .map(edge => owner.findNode(edge.target))
        .filter(target => target?.type === 'folder')
        .map(folder => ({ folder, target: { ...folder } }));
    // 只跟踪本批勾选的分支。合并旧结果时仍按提交时实际连着的输入排序。
    const selected = input => !selectedIds || selectedIds.has(input.id);
    const inputs = getImageProcessorInputNodes(node, owner).filter(selected);
    let currentInputs;
    const stillCurrent = (info, finishing = false) => {
        if (!live() || signature !== getImageProcessorSignature(node, sourceInfos)) return false;
        currentInputs = getImageProcessorInputNodes(node, owner);
        const now = currentInputs.filter(selected);
        if (now.length !== inputs.length || now.some((source, i) => source !== inputs[i])) return false;
        // 解析输出地址会读取活动画布的资源表，不能对后台任务使用另一页的地址。
        if (!foreground()) return true;
        // 逐张处理只解析当前图片，整批提交前再核对全部已选原图。
        const unchanged = item => getNodeOutputImageUrl(item.node) === item.url;
        return finishing ? sourceInfos.every(unchanged) : unchanged(info);
    };
    const staged = new Map();
    processorRuns.set(node, staged);
    const settings = { ...node };
    node.processorBusy = true;
    node.processorProgress = {
        current: 0,
        total: sourceInfos.length,
        percent: 0,
        stage: 'starting',
        stageText: `准备处理 (共 ${sourceInfos.length} 张)`,
        currentId: null,
        buttonText: `处理中 0/${sourceInfos.length} (0%)`
    };
    node.processorStatus = node.processorProgress.stageText;
    try {
        if (options.render !== false && foreground()) {
            markNodeDirty(node.id);
            renderNodes();
        }
        const results = [];
        for (let i = 0; i < sourceInfos.length; i++) {
            const currentInfo = sourceInfos[i];
            const currentId = currentInfo.id || currentInfo.node?.id;
            const currentFilename = currentInfo.filename || currentInfo.title || '图片';
            const startPercent = Math.round((i / sourceInfos.length) * 100);

            node.processorProgress = {
                current: i + 1,
                total: sourceInfos.length,
                percent: startPercent,
                stage: 'compressing',
                stageText: `压缩优化 (${i + 1}/${sourceInfos.length}) · ${currentFilename}`,
                currentId: currentId,
                buttonText: `处理中 ${i + 1}/${sourceInfos.length} (${startPercent}%)`
            };
            node.processorStatus = node.processorProgress.stageText;

            if (options.render !== false && foreground()) {
                markNodeDirty(node.id);
                renderNodes();
            }
            await waitImageProcessorFrame();

            if (!stillCurrent(currentInfo)) return '';
            let input = currentInfo;
            let temporaryUrl = '';
            if (currentInfo.inputRef) {
                const blob = await window.readWorkspaceOriginal(currentInfo.inputRef, source);
                if (!stillCurrent(currentInfo)) return '';
                if (!blob) throw new Error('图片处理需要原图，请检查图片来源后重试');
                temporaryUrl = URL.createObjectURL(blob);
                input = { ...currentInfo, url: temporaryUrl };
            }
            let result;
            try {
                result = await processImageProcessorSource(settings, input);
                if (temporaryUrl && result.url === temporaryUrl && live()) {
                    owner.blobUrls.push(temporaryUrl);
                    temporaryUrl = '';
                }
            } finally {
                if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
            }
            if (!stillCurrent(currentInfo, i === sourceInfos.length - 1)) return '';
            results.push(result);

            // 每张图片处理完毕，立即将当前项成果合并并推送，实现逐行即时反馈
            const donePercent = Math.round(((i + 1) / sourceInfos.length) * 100);
            node.processorProgress.percent = donePercent;
            node.processorProgress.buttonText = `处理中 ${i + 1}/${sourceInfos.length} (${donePercent}%)`;

            staged.set(currentId, result);

            if (options.render !== false && foreground()) {
                markNodeDirty(node.id);
                renderNodes();
            }
        }
        const first = results[0];

        // 保留未勾选的旧结果，按输入连线顺序一次性提交。
        const merged = new Map((node.processorResults || []).map(item => [item.sourceId, item]));
        for (const [id, result] of staged) merged.set(id, result);
        const available = new Set(allSourceInfos.map(info => info.node));
        node.processorResults = currentInputs.filter(input => available.has(input)).map(input => merged.get(input.id)).filter(Boolean);
        NodeRegistry.replaceOutput(node, first.url, first.origW, first.origH, first.thumb);
        node.processorResultBytes = first.bytes;
        node.processorResultMime = first.mime;
        node.processorResultFilename = first.filename;
        node.processorResultCodec = first.codec;
        node.processorSourceSignature = signature;
        node.processorProgress = null;

        const totalBytes = results.reduce((sum, item) => sum + (Number(item.bytes) || 0), 0);
        const { quality } = getImageProcessorCompressionSettings(node);
        const qualityValue = first.quality ? Math.round(first.quality * 100) : quality;
        const codecText = first.codec ? ` · ${first.codec}` : '';
        node.processorStatus = `${results.length}张 · ${formatImageProcessorMimeLabel(first.mime)} · ${formatImageProcessorBytes(totalBytes)} · Q${qualityValue}${codecText}`;
        if (results.some(item => item.reached === false)) node.processorStatus += ' · 部分未达目标大小';

        if (options.previewOnly) {
            if (!foreground()) return first.url;
            markNodeDirty(node.id);
            renderNodes();
            return first.url;
        }
        let savedToFolderCount = 0, failedToFolderCount = 0;
        // 只有主动点击处理才允许写目录。读图、接预览和恢复工程也会通过这里计算。
        if (options.outputToFolder && connectedFolderNodes.length > 0 && results.length > 0) {
            node.processorProgress = {
                current: sourceInfos.length,
                total: sourceInfos.length,
                percent: 99,
                stage: 'saving',
                stageText: `正在保存至文件夹 (${results.length} 张)...`,
                currentId: null,
                buttonText: '正在保存...'
            };
            if (foreground()) { markNodeDirty(node.id); renderNodes(); }
            for (const { folder: folderNode, target } of connectedFolderNodes) {
                const sameTarget = () => owner.isCurrent(folderNode) &&
                    target.folderPath === folderNode.folderPath && target[folderBinding] === folderNode[folderBinding];
                if (!live()) return first.url;
                if (typeof hasWritableFolderTarget === 'function' && !hasWritableFolderTarget(target)) {
                    failedToFolderCount += results.length;
                    if (!sameTarget()) continue;
                    folderNode.folderStatus = '请先选择文件夹目录';
                    markNodeDirty(folderNode.id);
                    continue;
                }
                if (typeof saveImageResultsToFolderNode === 'function') {
                    let saveStats;
                    try {
                        saveStats = await saveImageResultsToFolderNode(results, target, {
                            owner,
                            fallbackFormat: normalizeImageProcessorFormat(node.processorFormat) || 'png'
                        });
                    } catch { saveStats = { saved: 0, failed: results.length, errors: ['文件夹写入失败'] }; }
                    savedToFolderCount += saveStats.saved;
                    failedToFolderCount += saveStats.failed;
                    if (!sameTarget()) continue;
                    folderNode.folderStatus = saveStats.failed > 0
                        ? `已保存 ${saveStats.saved} 张，失败 ${saveStats.failed} 张`
                        : `已保存 ${saveStats.saved} 张图片`;
                    if (saveStats.saved && typeof refreshFolderNodeImages === 'function') {
                        try { await refreshFolderNodeImages(folderNode, { silent: true }); }
                        catch { console.warn('[output] 文件已写入，目录未刷新'); }
                    }
                    if (sameTarget()) {
                        folderNode.folderError = saveStats.errors?.[0] || '';
                        if (saveStats.failed) folderNode.folderStatus = '已保存 ' + saveStats.saved + ' 张，失败 ' + saveStats.failed + ' 张';
                        markNodeDirty(folderNode.id);
                    }
                }
            }
            node.processorProgress = null;
        }

        if (!live()) return first.url;


        // 若提前连接了文件夹节点，则直接输出到目标文件夹，不再在画布中创建多余的预览节点
        const hasConnectedFolder = connectedFolderNodes.length > 0;
        const shouldCreatePreview = !hasConnectedFolder && !!options.createPreview;
        updateConnectedPreviewNodesFromImageProcessor(node, { graph: owner, createIfMissing: shouldCreatePreview });
        if (options.recordHistory) canvasTabs.recordChange(owner);
        if (!foreground()) return first.url;
        renderEdges();

        if (options.showToast !== false && typeof showToast === 'function') {
            if (failedToFolderCount) {
                showToast(`已处理 ${results.length} 张，文件夹保存成功 ${savedToFolderCount} 张，失败 ${failedToFolderCount} 张`, 'warning');
            } else if (savedToFolderCount > 0) {
                showToast(`已完成 ${results.length} 张图片处理，已输出至文件夹`);
            } else if (options.createPreview) {
                showToast(`已完成 ${results.length} 张图片处理`);
            }
        }
        return first.url;
    } catch (error) {
        if (!live()) return '';
        node.processorStatus = error.message || '处理失败';
        if (foreground() && options.showErrors !== false) showToast(node.processorStatus);
        throw error;
    } finally {
        if (node.processorStatus === node.processorProgress?.stageText) node.processorStatus = settings.processorStatus || '';
        processorRuns.delete(node);
        node.processorBusy = false;
        node.processorProgress = null;
        if (foreground() && options.render !== false) {
            markNodeDirty(node.id);
            renderNodes();
        }
    }
}

function scheduleImageProcessorNode(node, options = {}) {
    if (!node || !node.id) return;
    const current = imageProcessorScheduledTasks.get(node);
    if (current) clearTimeout(current);
    const timeoutId = setTimeout(() => {
        imageProcessorScheduledTasks.delete(node);
        if (!state.nodes.includes(node) || node.processorBusy || (options.previewOnly && node.processorResultUrl)) return;
        runImageProcessorNode(node, { showErrors: false, render: false, ...options }).catch(() => {});
    }, options.delayMs ?? 350);
    imageProcessorScheduledTasks.set(node, timeoutId);
}

function syncImageProcessorDimensionInputs(node, changedField) {
    if (!node || node.processorLockRatio === false) return;
    const sourceInfo = getImageProcessorSourceInfo(node);
    const sourceW = Number(sourceInfo?.width) || Number(node.processorResultOrigW) || 1;
    const sourceH = Number(sourceInfo?.height) || Number(node.processorResultOrigH) || 1;
    const ratio = sourceW / Math.max(sourceH, 1);
    const width = parseInt(node.processorWidth, 10) || 0;
    const height = parseInt(node.processorHeight, 10) || 0;
    if (changedField === 'width') {
        if (width > 0) node.processorHeight = String(Math.max(1, Math.round(width / ratio)));
        else node.processorHeight = '0';
    } else if (changedField === 'height') {
        if (height > 0) node.processorWidth = String(Math.max(1, Math.round(height * ratio)));
        else node.processorWidth = '0';
    }
}

function bindImageProcessorNode(el, node) {
    if (!el || !node) return;
    const markProcessorChanged = (options = {}) => {
        node.processorSourceSignature = '';
        if (options.render) markNodeDirty(node.id);
        commitCanvasEdit({}, { node, record: options.recordHistory !== false, nodes: !!options.render });
    };
    const cleanIntegerInput = input => {
        const value = Math.max(0, parseInt(input.value, 10) || 0);
        return value ? String(value) : '';
    };
    const bindProcessorParamMenu = (menu, onSelect) => {
        const trigger = menu.querySelector('.ai-param-trigger');
        const options = menu.querySelectorAll('.ai-param-option');
        const isMenuDisabled = () => menu.classList.contains('disabled') || !!menu.closest('.processor-grid-controls.disabled') || !!trigger?.disabled;
        if (trigger) {
            const openProcessorMenu = () => {
                document.querySelectorAll('.ms-dropdown.show').forEach(dropdownEl => {
                    dropdownEl.classList.remove('show');
                    dropdownEl.closest('.node')?.classList.remove('model-dropdown-open');
                });
                document.querySelectorAll('.ai-param-menu.open').forEach(openMenu => {
                    if (openMenu !== menu) {
                        openMenu.classList.remove('open');
                        openMenu.closest('.node')?.classList.remove('param-dropdown-open');
                    }
                });
                menu.classList.add('open');
                el.classList.add('param-dropdown-open');
                requestAnimationFrame(() => window.KaguyaMotion?.enhanceDropdown?.(menu.querySelector('.ai-param-options'), '.ai-param-option'));
            };
            const closeProcessorMenu = () => {
                menu.classList.remove('open');
                el.classList.remove('param-dropdown-open');
            };
            if (window.KaguyaDropdownHold?.bindTrigger) {
                window.KaguyaDropdownHold.bindTrigger({
                    trigger,
                    menuRoot: menu,
                    getPanel: () => menu.querySelector('.ai-param-options'),
                    itemSelector: '.ai-param-option',
                    isDisabled: isMenuDisabled,
                    isOpen: () => menu.classList.contains('open'),
                    onBeforeMouseDown: () => {
                        if (typeof focusNodeSelection === 'function') focusNodeSelection(node.id);
                    },
                    open: openProcessorMenu,
                    close: closeProcessorMenu
                });
            } else {
                trigger.addEventListener('mousedown', () => {
                    if (typeof focusNodeSelection === 'function') focusNodeSelection(node.id);
                });
                trigger.addEventListener('click', e => {
                    e.stopPropagation();
                    if (isMenuDisabled()) {
                        closeProcessorMenu();
                        return;
                    }
                    if (menu.classList.contains('open')) closeProcessorMenu();
                    else openProcessorMenu();
                });
            }
        }
        options.forEach(option => option.addEventListener('click', e => {
            e.stopPropagation();
            if (isMenuDisabled()) return;
            if (typeof onSelect === 'function') onSelect(option.dataset.value);
            menu.classList.remove('open');
            el.classList.remove('param-dropdown-open');
        }));
    };

    el.querySelectorAll('input, select, button').forEach(control => {
        control.addEventListener('mousedown', e => e.stopPropagation());
    });

    el.querySelectorAll('[data-processor-format]').forEach(btn => {
        btn.addEventListener('click', e => {
            e.stopPropagation();
            node.processorFormat = normalizeImageProcessorFormat(btn.dataset.processorFormat);
            markProcessorChanged({ render: true });
        });
    });

    const resizeToggle = el.querySelector('.processor-resize-enabled');
    if (resizeToggle) resizeToggle.addEventListener('change', e => {
        node.processorResizeEnabled = !!e.target.checked;
        markProcessorChanged({ render: true });
    });

    const aspectMenu = el.querySelector('.processor-aspect-mode');
    if (aspectMenu) bindProcessorParamMenu(aspectMenu, value => {
        node.processorAspectMode = value || 'original';
        syncImageProcessorDimensionInputs(node, node.processorWidth ? 'width' : 'height');
        markProcessorChanged({ render: true });
    });

    const widthInput = el.querySelector('.processor-width-input');
    const heightInput = el.querySelector('.processor-height-input');
    if (widthInput) {
        widthInput.addEventListener('input', e => {
            window.updateCanvasTextEdit(e.target, node.id, 'processorWidth', cleanIntegerInput(e.target),
                current => syncImageProcessorDimensionInputs(current, 'width'));
            node.processorSourceSignature = '';
        });
        widthInput.addEventListener('change', e => {
            node.processorWidth = cleanIntegerInput(e.target);
            syncImageProcessorDimensionInputs(node, 'width');
            markProcessorChanged({ render: true });
        });
    }
    if (heightInput) {
        heightInput.addEventListener('input', e => {
            window.updateCanvasTextEdit(e.target, node.id, 'processorHeight', cleanIntegerInput(e.target),
                current => syncImageProcessorDimensionInputs(current, 'height'));
            node.processorSourceSignature = '';
        });
        heightInput.addEventListener('change', e => {
            node.processorHeight = cleanIntegerInput(e.target);
            syncImageProcessorDimensionInputs(node, 'height');
            markProcessorChanged({ render: true });
        });
    }

    const qualityToggle = el.querySelector('.processor-quality-enabled');
    const qualityInput = el.querySelector('.processor-quality-input');
    if (qualityToggle) qualityToggle.addEventListener('change', e => {
        node.processorQualityEnabled = !!e.target.checked;
        markProcessorChanged({ render: true });
    });
    if (qualityInput) {
        qualityInput.addEventListener('input', e => {
            window.updateCanvasTextEdit(e.target, node.id, 'processorQuality', Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 100)));
            node.processorSourceSignature = '';
        });
        qualityInput.addEventListener('change', e => {
            node.processorQuality = Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 100));
            e.target.value = node.processorQuality;
            markProcessorChanged();
        });
    }

    const maxSizeToggle = el.querySelector('.processor-max-size-enabled');
    const maxSizeInput = el.querySelector('.processor-max-size-input');
    const maxSizeUnitMenu = el.querySelector('.processor-max-size-unit');
    if (maxSizeToggle) maxSizeToggle.addEventListener('change', e => {
        node.processorMaxSizeEnabled = !!e.target.checked;
        markProcessorChanged({ render: true });
    });
    if (maxSizeInput) {
        maxSizeInput.addEventListener('input', e => {
            window.updateCanvasTextEdit(e.target, node.id, 'processorMaxSizeValue', Math.max(1, Number(e.target.value) || 1));
            node.processorMaxSizeKb = node.processorMaxSizeValue;
            node.processorSourceSignature = '';
        });
        maxSizeInput.addEventListener('change', e => {
            node.processorMaxSizeValue = Math.max(1, Number(e.target.value) || 1);
            node.processorMaxSizeKb = node.processorMaxSizeValue;
            e.target.value = node.processorMaxSizeValue;
            markProcessorChanged();
        });
    }
    if (maxSizeUnitMenu) bindProcessorParamMenu(maxSizeUnitMenu, value => {
        node.processorMaxSizeUnit = value === 'KB' ? 'KB' : 'MB';
        markProcessorChanged({ render: true });
    });

    const saveBtn = el.querySelector('.processor-save-preset-btn');
    if (saveBtn) saveBtn.addEventListener('click', e => {
        e.stopPropagation();
        toggleImageProcessorPreset(node);
    });
    el.querySelectorAll('.processor-preset-chip').forEach(chip => {
        chip.addEventListener('click', e => {
            e.stopPropagation();
            applyImageProcessorPreset(node, chip.dataset.presetId);
        });
    });

    // 压缩模式切换 (normal / high / target)
    el.querySelectorAll('input[type="radio"]').forEach(radio => {
        radio.addEventListener('change', e => {
            if (e.target.checked) {
                node.processorMode = e.target.value;
                markProcessorChanged({ render: true });
            }
        });
    });

    // 目标体积数值与单位
    const targetInput = el.querySelector('.processor-target-input');
    if (targetInput) {
        targetInput.addEventListener('input', e => {
            window.updateCanvasTextEdit(e.target, node.id, 'processorTargetValue', Math.max(1, Number(e.target.value) || 300));
            node.processorSourceSignature = '';
        });
        targetInput.addEventListener('change', e => {
            node.processorTargetValue = Math.max(1, Number(e.target.value) || 300);
            markProcessorChanged({ render: true });
        });
    }
    const targetUnitSelect = el.querySelector('.processor-target-unit-select');
    if (targetUnitSelect) {
        targetUnitSelect.addEventListener('change', e => {
            node.processorTargetUnit = e.target.value === 'MB' ? 'MB' : 'KB';
            markProcessorChanged({ render: true });
        });
    }

    // 宽高锁定比例复选框
    const lockRatioCb = el.querySelector('.processor-lock-ratio-checkbox');
    if (lockRatioCb) {
        lockRatioCb.addEventListener('change', e => {
            node.processorLockRatio = !!e.target.checked;
            if (node.processorLockRatio && (node.processorWidth || node.processorHeight)) {
                syncImageProcessorDimensionInputs(node, node.processorWidth ? 'width' : 'height');
            }
            markProcessorChanged({ render: true });
        });
    }

    // 表格全选与反选/清空
    const selectAllCb = el.querySelector('.processor-select-all-checkbox');
    if (selectAllCb) {
        selectAllCb.addEventListener('change', e => {
            const sourceInfos = getImageProcessorSourceInfos(node);
            const allIds = sourceInfos.map(s => s.id || s.node?.id).filter(Boolean);
            node.processorSelectedIds = e.target.checked ? allIds.slice() : [];
            markProcessorChanged({ render: true });
        });
    }
    const toggleAllBtn = el.querySelector('.processor-toggle-all-btn');
    if (toggleAllBtn) {
        toggleAllBtn.addEventListener('click', e => {
            e.stopPropagation();
            const sourceInfos = getImageProcessorSourceInfos(node);
            const allIds = sourceInfos.map(s => s.id || s.node?.id).filter(Boolean);
            const currentSelected = Array.isArray(node.processorSelectedIds) ? node.processorSelectedIds : allIds;
            if (currentSelected.length === allIds.length) {
                node.processorSelectedIds = [];
            } else {
                node.processorSelectedIds = allIds.slice();
            }
            markProcessorChanged({ render: true });
        });
    }
    const clearSelBtn = el.querySelector('.processor-clear-selection-btn');
    if (clearSelBtn) {
        clearSelBtn.addEventListener('click', e => {
            e.stopPropagation();
            node.processorSelectedIds = [];
            markProcessorChanged({ render: true });
        });
    }

    // 表格单行勾选
    el.querySelectorAll('.processor-item-checkbox').forEach(cb => {
        cb.addEventListener('change', e => {
            const sid = cb.dataset.sourceId;
            if (!sid) return;
            const sourceInfos = getImageProcessorSourceInfos(node);
            const allIds = sourceInfos.map(s => s.id || s.node?.id).filter(Boolean);
            let list = Array.isArray(node.processorSelectedIds) ? node.processorSelectedIds.slice() : allIds.slice();
            if (e.target.checked) {
                if (!list.includes(sid)) list.push(sid);
            } else {
                list = list.filter(id => id !== sid);
            }
            node.processorSelectedIds = list;
            markProcessorChanged({ render: true });
        });
    });

    const runBtn = el.querySelector('.processor-run-btn') || el.querySelector('.processor-export-btn');
    if (runBtn) runBtn.addEventListener('click', e => {
        e.stopPropagation();
        delete node.userManualSize;
        runImageProcessorNode(node, { force: true, recordHistory: true, showErrors: true, createPreview: true, showToast: true, outputToFolder: true }).catch(() => {});
    });
}

const _compressedRefBlobCache = new WeakMap();

function detectImageHasAlphaFast(sourceDrawable, sourceMimeHint, targetW, targetH) {
    // JPEG 源码绝无透明通道，零开销直接跳过像素回读
    if (typeof sourceMimeHint === 'string' && (/^data:image\/jpe?g;/i.test(sourceMimeHint) || /^image\/jpe?g$/i.test(sourceMimeHint))) {
        return false;
    }
    try {
        // 使用 64x64 极小离屏探针画布检测透明度，避免 1000x1000 4MB 同步 GPU->CPU 回读卡顿主线程
        const probeW = Math.max(1, Math.min(64, targetW));
        const probeH = Math.max(1, Math.min(64, targetH));
        const probeCanvas = document.createElement('canvas');
        probeCanvas.width = probeW;
        probeCanvas.height = probeH;
        const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
        if (!probeCtx) return false;
        probeCtx.drawImage(sourceDrawable, 0, 0, probeW, probeH);
        const data = probeCtx.getImageData(0, 0, probeW, probeH).data;
        for (let i = 3, len = data.length; i < len; i += 4) {
            if (data[i] < 250) return true;
        }
    } catch (e) {
        return false;
    }
    return false;
}

function encodeCanvasToDataUrlAsync(canvas, mime, quality) {
    return new Promise((resolve) => {
        if (typeof canvas.toBlob === 'function') {
            try {
                // canvas.toBlob 在 Chromium 后台线程池异步编码，避免 canvas.toDataURL 同步卡死主线程动画
                canvas.toBlob((blob) => {
                    if (!blob) {
                        try { resolve(canvas.toDataURL(mime, quality)); } catch (_) { resolve(''); }
                        return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
                    reader.onerror = () => resolve('');
                    reader.readAsDataURL(blob);
                }, mime, quality);
                return;
            } catch (_) {}
        }
        try {
            resolve(canvas.toDataURL(mime, quality));
        } catch (_) {
            resolve('');
        }
    });
}

function readBlobToDataUrlAsync(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('read blob failed'));
        reader.readAsDataURL(blob);
    });
}

async function compressRefImageForDrawing(input) {
    const isBlobInput = input instanceof Blob;
    if (!isBlobInput && (!input || typeof input !== 'string' || !input.startsWith('data:image/'))) {
        return input;
    }
    if (isBlobInput && _compressedRefBlobCache.has(input)) {
        return _compressedRefBlobCache.get(input);
    }

    let bitmap = null;
    try {
        const maxSize = 1000;
        let sourceBlob = isBlobInput ? input : null;
        let originalDataUrl = isBlobInput ? null : input;
        const mimeHint = isBlobInput ? (input.type || '') : input;

        // 优先使用 createImageBitmap 在 Chromium 后台解码线程完成 4K PNG/JPEG 解码，彻底避免 new Image() + drawImage 同步卡死主线程
        let drawable = null;
        let sourceW = 1;
        let sourceH = 1;
        if (typeof createImageBitmap === 'function') {
            try {
                if (!sourceBlob) {
                    const res = await fetch(originalDataUrl);
                    if (res.ok) sourceBlob = await res.blob();
                }
                if (sourceBlob) {
                    bitmap = await createImageBitmap(sourceBlob);
                    drawable = bitmap;
                    sourceW = bitmap.width || 1;
                    sourceH = bitmap.height || 1;
                }
            } catch (_) {
                if (bitmap) { try { bitmap.close(); } catch (__) {} bitmap = null; }
            }
        }
        if (!drawable) {
            if (!originalDataUrl && sourceBlob) {
                originalDataUrl = await readBlobToDataUrlAsync(sourceBlob);
            }
            const img = await loadImageProcessorImage(originalDataUrl);
            drawable = img;
            sourceW = img.naturalWidth || img.width || 1;
            sourceH = img.naturalHeight || img.height || 1;
        }

        // 如果文件体积本来就很小（约小于 200KB），且分辨率未超出最大限制，则无需重压缩
        const approxByteSize = sourceBlob ? sourceBlob.size : Math.floor((originalDataUrl?.length || 0) * 0.75);
        if (sourceW <= maxSize && sourceH <= maxSize && approxByteSize < 200000) {
            const directUrl = originalDataUrl || await readBlobToDataUrlAsync(sourceBlob);
            if (isBlobInput && directUrl) _compressedRefBlobCache.set(input, directUrl);
            return directUrl;
        }

        let targetW = sourceW;
        let targetH = sourceH;
        if (sourceW > sourceH) {
            if (sourceW > maxSize) {
                targetW = maxSize;
                targetH = Math.round((maxSize / sourceW) * sourceH);
            }
        } else {
            if (sourceH > maxSize) {
                targetH = maxSize;
                targetW = Math.round((maxSize / sourceH) * sourceW);
            }
        }

        const hasAlpha = detectImageHasAlphaFast(drawable, mimeHint, targetW, targetH);

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            if (!hasAlpha) {
                // 不含透明通道直接垫白底单次绘制，避免二次重绘
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, targetW, targetH);
            }
            ctx.drawImage(drawable, 0, 0, targetW, targetH);
        }

        let compressedDataUrl;
        if (hasAlpha) {
            compressedDataUrl = await encodeCanvasToDataUrlAsync(canvas, 'image/webp', 0.8);
            if (!compressedDataUrl || !compressedDataUrl.startsWith('data:image/webp')) {
                compressedDataUrl = '';
            }
        } else {
            compressedDataUrl = await encodeCanvasToDataUrlAsync(canvas, 'image/jpeg', 0.8);
        }

        // 确保压缩后的数据确实更小，否则回退原图
        const origDataUrlLen = originalDataUrl ? originalDataUrl.length : Math.ceil((sourceBlob?.size || 0) * 1.34) + 32;
        if (compressedDataUrl && compressedDataUrl.length < origDataUrlLen) {
            if (isBlobInput) _compressedRefBlobCache.set(input, compressedDataUrl);
            return compressedDataUrl;
        }
        const fallbackUrl = originalDataUrl || await readBlobToDataUrlAsync(sourceBlob);
        if (isBlobInput && fallbackUrl) _compressedRefBlobCache.set(input, fallbackUrl);
        return fallbackUrl;
    } catch (e) {
        console.error('Failed to compress reference image using image processor:', e);
        if (isBlobInput) {
            try { return await readBlobToDataUrlAsync(input); } catch (_) { return ''; }
        }
        return input;
    } finally {
        if (bitmap) {
            try { bitmap.close(); } catch (_) {}
        }
    }
}

window.getImageProcessorSourceInfos = getImageProcessorSourceInfos;
window.getImageProcessorSourceInfo = getImageProcessorSourceInfo;
window.runImageProcessorNode = runImageProcessorNode;
window.scheduleImageProcessorNode = scheduleImageProcessorNode;
window.bindImageProcessorNode = bindImageProcessorNode;
window.formatImageProcessorBytes = formatImageProcessorBytes;
window.formatImageProcessorMimeLabel = formatImageProcessorMimeLabel;
window.normalizeImageProcessorFormat = normalizeImageProcessorFormat;
window.getImageProcessorPreset = getImageProcessorPreset;
window.getImageProcessorPresetList = getImageProcessorPresetList;
window.formatImageProcessorPresetLabel = formatImageProcessorPresetLabel;
window.applyImageProcessorPreset = applyImageProcessorPreset;
window.findImageProcessorPresetMatch = findImageProcessorPresetMatch;
window.toggleImageProcessorPreset = toggleImageProcessorPreset;
window.compressRefImageForDrawing = compressRefImageForDrawing;
window.IMAGE_PROCESSOR_FORMATS = IMAGE_PROCESSOR_FORMATS;
window.IMAGE_PROCESSOR_ASPECTS = IMAGE_PROCESSOR_ASPECTS;
window.estimateImageProcessorRow = estimateImageProcessorRow;
