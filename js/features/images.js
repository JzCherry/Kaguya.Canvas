// === 图片处理、强制抓取及专属右键菜单系统 ===
        window.globalSelectedImage = null; 
        window.rightClickedImgUrl = null;
        window.rightClickedImageItems = [];
        window.rightClickedImageTarget = null;
        const pendingFolderSelections = new WeakMap();
        const pendingFolderRefreshes = new WeakMap();
        let folderListingVersion = 0;
        // 每轮枚举产生新条目。预览只跟随本轮条目，不以路径或文件大小作为图片身份。
        const folderPreviewEntry = Symbol('folderPreviewEntry');
        const folderPreviewJobs = new WeakMap();
        const folderOriginalJobs = new WeakMap();
        const pendingFolderRenders = new WeakSet();

        const FOLDER_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'];
        const IMPORTED_IMAGE_PREVIEW_SIZE = 600;
        const IMAGE_SAFE_DECODE_MAX_PIXELS = 80 * 1000 * 1000;
        const IMAGE_SAFE_LARGE_FILE_BYTES = 48 * 1024 * 1024;
        const IMAGE_SAFE_PREVIEW_MAX_PIXELS = 720 * 720;
        const IMAGE_BLOB_CACHE_MAX_BYTES = 160 * 1024 * 1024;
        const IMAGE_BLOB_CACHE_MAX_ITEMS = 12;
        const IMAGE_PNG_CACHE_MAX_BYTES = 120 * 1024 * 1024;
        const IMAGE_PNG_CACHE_MAX_ITEMS = 6;
        window.importedImageObjectUrls = window.importedImageObjectUrls || new Set();
        window.imageBlobCache = window.imageBlobCache || new Map();
        window.imageClipboardPngCache = window.imageClipboardPngCache || new Map();
        window.workspaceImageUrlRefCache = window.workspaceImageUrlRefCache || new Map();

        function getImageAutoFitSignature(sourceKey, w, h) {
            let key = sourceKey || '';
            if (typeof key === 'string' && key.startsWith('data:image/')) {
                key = key.slice(0, 32) + ':' + key.length;
            }
            return key + ':' + (Number(w) || 0) + 'x' + (Number(h) || 0);
        }

        function computeImageNodeFastSize(w, h) {
            const safeW = Math.max(1, Number(w) || 1);
            const safeH = Math.max(1, Number(h) || 1);
            const ratio = safeW / safeH;
            const targetLong = 320;
            const minShort = 120;
            let width = ratio >= 1 ? targetLong : targetLong * ratio;
            let height = ratio >= 1 ? targetLong / ratio : targetLong;
            const shortEdge = Math.min(width, height);
            if (shortEdge < minShort) {
                const scale = minShort / Math.max(shortEdge, 1);
                width *= scale;
                height *= scale;
            }
            return {
                width: Math.round(Math.max(120, width)),
                height: Math.round(Math.max(100, height))
            };
        }

        function throwIfImageImportAborted(signal) {
            if (signal?.aborted) throw new DOMException('Image import aborted', 'AbortError');
        }

        function registerImportedImageObjectUrl(url) {
            if (url && url.startsWith('blob:')) window.importedImageObjectUrls.add(url);
        }

        function releaseImportedImageObjectUrls() {
            if (!window.importedImageObjectUrls) return;
            window.importedImageObjectUrls.forEach(url => {
                try { URL.revokeObjectURL(url); } catch (e) {}
            });
            window.importedImageObjectUrls.clear();
            if (window.imageBlobCache) window.imageBlobCache.clear();
            if (window.imageClipboardPngCache) window.imageClipboardPngCache.clear();
        }

        function putLimitedCache(cache, key, value, maxBytes, maxItems) {
            // File 依赖导入时的磁盘快照。保留在所属资源中，每次使用时仍能检测变更并补读。
            if (!cache || !key || !value || value instanceof File || window.canvasImageResources?.has(key)) return value;
            const bytes = Number(value.size || value.byteLength || 0) || 0;
            cache.set(key, { value, bytes, time: Date.now() });
            let total = 0;
            cache.forEach(entry => { total += Number(entry.bytes || 0); });
            while (cache.size > maxItems || total > maxBytes) {
                let oldestKey = '';
                let oldestTime = Infinity;
                cache.forEach((entry, entryKey) => {
                    if ((entry.time || 0) < oldestTime) {
                        oldestTime = entry.time || 0;
                        oldestKey = entryKey;
                    }
                });
                if (!oldestKey) break;
                const removed = cache.get(oldestKey);
                total -= Number(removed?.bytes || 0);
                cache.delete(oldestKey);
            }
            return value;
        }

        async function getCachedWorkspaceImageBlobByUrl(url) {
            const key = String(url || '').trim();
            const images = window.canvasImageResources;
            if (!key || !images?.size || key.startsWith('data:')) return null;
            // 只根据原图地址定位。不同图片可以共用缩略图，历史画布也可能有同名编号。
            const matches = entry => entry && (entry.url === key || entry.originalUrl === key || entry.tempUrl === key);
            let ref = images.has(key) ? key : window.workspaceImageUrlRefCache?.get(key);
            if (!images.has(key) && !matches(images.get(ref))) {
                ref = null;
                for (const [id, entry] of images) {
                    if (matches(entry)) { ref = id; break; }
                }
            }
            const entry = images.get(ref);
            if (!entry || !(entry.blob || entry.data || entry.tempPath || entry.sliceSource || entry.archiveOffset)) return null;
            return window.readWorkspaceOriginal(ref);
        }

        function formatImageBytes(bytes) {
            const size = Number(bytes) || 0;
            if (size >= 1024 * 1024 * 1024) return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`;
            if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
            if (size >= 1024) return `${Math.round(size / 1024)} KB`;
            return `${size} B`;
        }

        function formatImagePixels(width, height) {
            const pixels = Math.max(0, (Number(width) || 0) * (Number(height) || 0));
            if (pixels >= 1000 * 1000) return `${(pixels / 1000 / 1000).toFixed(1)} MP`;
            if (pixels >= 1000) return `${Math.round(pixels / 1000)} KP`;
            return `${pixels} px`;
        }

        function isLargeImageInfo(info = {}) {
            const width = Number(info.width || info.origW || 0) || 0;
            const height = Number(info.height || info.origH || 0) || 0;
            const bytes = Number(info.bytes || info.size || 0) || 0;
            return !!(
                (width && height && width * height > IMAGE_SAFE_DECODE_MAX_PIXELS) ||
                bytes > IMAGE_SAFE_LARGE_FILE_BYTES
            );
        }

        function createImageImportPlaceholder(info = {}) {
            const width = Number(info.width || info.origW || 0) || 0;
            const height = Number(info.height || info.origH || 0) || 0;
            const sizeText = width && height ? `${width}×${height} · ${formatImagePixels(width, height)}` : '预览已跳过';
            const bytesText = info.bytes || info.size ? ` · ${formatImageBytes(info.bytes || info.size)}` : '';
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
                <rect width="640" height="420" rx="28" fill="#f8fafc"/>
                <rect x="28" y="28" width="584" height="364" rx="24" fill="#ffffff" stroke="#cbd5e1" stroke-width="2"/>
                <text x="320" y="188" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" font-weight="700" fill="#334155">大图低内存预览</text>
                <text x="320" y="232" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" fill="#64748b">${sizeText}${bytesText}</text>
                <text x="320" y="266" text-anchor="middle" font-family="Arial, sans-serif" font-size="18" fill="#94a3b8">原图已保留，可保存、下载或传入后续节点</text>
            </svg>`;
            return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        }

        function isSupportedImageFileName(name) {
            const lower = String(name || '').toLowerCase();
            return FOLDER_IMAGE_EXTENSIONS.some(ext => lower.endsWith(ext));
        }

        function getMimeTypeFromFileName(name) {
            const lower = String(name || '').toLowerCase();
            if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
            if (lower.endsWith('.webp')) return 'image/webp';
            if (lower.endsWith('.gif')) return 'image/gif';
            if (lower.endsWith('.bmp')) return 'image/bmp';
            if (lower.endsWith('.avif')) return 'image/avif';
            return 'image/png';
        }

        function sanitizeFolderFilename(filename) {
            const safeName = String(filename || '').replace(/[\\/:*?"<>|]+/g, '_').trim();
            return safeName || `AI_Gen_${Date.now()}.png`;
        }

        function getPathLikeBasename(value) {
            const raw = String(value || '').trim();
            if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) return '';
            const path = raw.split(/[?#]/)[0].replace(/\\/g, '/');
            const name = path.split('/').filter(Boolean).pop() || path;
            try {
                return decodeURIComponent(name);
            } catch (e) {
                return name;
            }
        }

        function sanitizeImageFilename(filename, fallback = `AI_Gen_${Date.now()}.png`) {
            const rawName = getPathLikeBasename(filename) || String(filename || '').trim();
            const safeName = rawName.replace(/[\\/:*?"<>|]+/g, '_').trim();
            return safeName || fallback;
        }

        function normalizeImageExtension(extension, fallback = 'png') {
            const clean = String(extension || fallback || 'png').replace(/^\./, '').toLowerCase();
            if (clean === 'jpeg') return 'jpg';
            return clean || 'png';
        }

        function splitImageFilename(filename, fallbackBase = 'AI_Gen', fallbackExt = 'png') {
            const safeName = sanitizeImageFilename(filename, `${fallbackBase}.${fallbackExt}`);
            const match = safeName.match(/^(.*)\.([a-z0-9]{2,5})$/i);
            if (!match) {
                return {
                    base: safeName.replace(/\.+$/g, '').trim() || fallbackBase,
                    ext: normalizeImageExtension(fallbackExt)
                };
            }
            return {
                base: (match[1] || fallbackBase).trim() || fallbackBase,
                ext: normalizeImageExtension(match[2], fallbackExt)
            };
        }

        function getImageExtensionFromBlob(blob, fallback = 'png') {
            const type = String(blob?.type || '').toLowerCase();
            if (type.includes('svg')) return 'svg';
            if (type.includes('jpeg') || type.includes('jpg')) return 'jpg';
            if (type.includes('webp')) return 'webp';
            if (type.includes('gif')) return 'gif';
            if (type.includes('bmp')) return 'bmp';
            if (type.includes('avif')) return 'avif';
            return normalizeImageExtension(fallback);
        }

        function getImageExtensionFromUrl(url, fallback = 'png') {
            const value = String(url || '').trim();
            if (value.startsWith('data:image/')) {
                const mime = value.slice(5, value.indexOf(';') > 0 ? value.indexOf(';') : value.length).toLowerCase();
                if (mime.includes('svg')) return 'svg';
                if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
                if (mime.includes('webp')) return 'webp';
                if (mime.includes('gif')) return 'gif';
                if (mime.includes('bmp')) return 'bmp';
                if (mime.includes('avif')) return 'avif';
                return 'png';
            }
            const basename = getPathLikeBasename(value);
            const match = basename.match(/\.([a-z0-9]{2,5})$/i);
            return normalizeImageExtension(match ? match[1] : fallback);
        }

        function ensureImageFilenameExtension(filename, fallbackExt = 'png') {
            const parsed = splitImageFilename(filename, 'AI_Gen', fallbackExt);
            return `${parsed.base}.${parsed.ext || normalizeImageExtension(fallbackExt)}`;
        }

        function getReferenceImageFilename(ref, fallback = '') {
            if (!ref) return fallback;
            if (typeof ref === 'string') return getPathLikeBasename(ref) || fallback;
            return sanitizeImageFilename(
                ref.customFilename || ref.originalFilename || ref.filename || ref.name || ref.title || ref.relativePath || ref.path || '',
                fallback
            );
        }

        function buildGeneratedImageFilenameFromReference(reference, index = 0, options = {}) {
            const fallbackPrefix = options.usePrefix === false ? '' : getDownloadFilenamePrefix();
            const fallbackBase = `${fallbackPrefix}${options.fallbackBase || `AI_Gen_${Date.now()}`}`;
            const referenceFilename = getReferenceImageFilename(reference, '');
            const parsed = splitImageFilename(referenceFilename || fallbackBase, fallbackBase, options.fallbackExt || 'png');
            const ext = normalizeImageExtension(options.extension || options.fallbackExt || parsed.ext || 'png');
            const suffix = Number(index) > 0 ? `_${Number(index)}` : '';
            return `${parsed.base}${suffix}.${ext}`;
        }

        function createUniqueFilenameResolver() {
            const used = new Set();
            return function resolveUniqueFilename(filename, options = {}) {
                const parsed = splitImageFilename(filename, options.fallbackBase || 'AI_Gen', options.fallbackExt || 'png');
                const ext = normalizeImageExtension(options.extension || parsed.ext || options.fallbackExt || 'png');
                let index = 0;
                let candidate = `${parsed.base}.${ext}`;
                while (used.has(candidate.toLowerCase())) {
                    candidate = `${parsed.base}_${index + 1}.${ext}`;
                    index++;
                }
                used.add(candidate.toLowerCase());
                return candidate;
            };
        }

        async function getUniqueFolderFileName(handle, filename) {
            const parsed = splitImageFilename(filename, 'AI_Gen', 'png');
            let index = 0;
            while (index < 10000) {
                const candidate = index === 0 ? `${parsed.base}.${parsed.ext}` : `${parsed.base}_${index}.${parsed.ext}`;
                try {
                    await handle.getFileHandle(candidate, { create: false });
                    index++;
                } catch (e) {
                    if (e && e.name === 'NotFoundError') return candidate;
                    if (e && e.name === 'TypeMismatchError') {
                        index++;
                        continue;
                    }
                    throw e;
                }
            }
            throw new Error('同名文件过多，无法确定可用名称');
        }

        // 文件夹授权可能由多个节点共用。直至关闭写入流并核实结果后，下一张才能选名。
        let folderWriteQueue = Promise.resolve();
        function writeFolderImage(handle, filename, blob) {
            const directory = 'kaguya:folder:' + handle.name.toLowerCase();
            const save = async () => {
                const occupied = new Error('同名文件正在被写入，请稍后重试');
                if (!blob.size) throw new Error('图片内容为空');
                const expected = await window.workspaceFileVersion(blob);
                for (let attempt = 0; attempt < 8; attempt++) {
                    const name = await getUniqueFolderFileName(handle, filename);
                    const file = await handle.getFileHandle(name, { create: true });
                    let stream;
                    try {
                        stream = await file.createWritable({ mode: 'exclusive' });
                        const checkEmpty = async () => {
                            if ((await file.getFile()).size) throw occupied;
                        };
                        const write = async renew => {
                            await checkEmpty();
                            await stream.write(blob);
                            if (renew) await renew(checkEmpty);
                            else await checkEmpty();
                            await stream.close();
                        };
                        // 旧浏览器可能忽略独占参数。即使只有一页能拿网页锁，也要共享同一份文件登记。
                        if (stream.mode === 'exclusive') await write();
                        else await commitWithDatabaseLock(directory + ':' + name.toLowerCase(), write, () => occupied);
                    } catch (error) {
                        try { await stream?.abort(); } catch {}
                        if (error === occupied || (!stream && error.name === 'NoModificationAllowedError')) continue;
                        throw error;
                    }
                    const saved = await file.getFile();
                    if (saved.size !== blob.size || (await window.workspaceFileVersion(saved)).split(':')[2] !== expected.split(':')[2]) {
                        throw new Error('图片写入后内容不符，请检查输出文件');
                    }
                    return { path: name };
                }
                throw occupied;
            };
            return requestCanvasLock(directory, {}, save, () => {
                folderWriteQueue = folderWriteQueue.then(save, save);
                return folderWriteQueue;
            });
        }

        function blobToDataUrl(blob) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => reject(new Error('读取图片数据失败'));
                reader.readAsDataURL(blob);
            });
        }

        function buildFolderImageEntry(options = {}) {
            const url = (options.url && options.url !== options.thumb) ? options.url : '';
            const bytes = Number(options.bytes || options.size || 0);
            return {
                type: 'folder-image',
                folderNodeId: options.folderNodeId || '',
                [folderBinding]: options[folderBinding],
                name: options.name || options.relativePath || '文件夹图片',
                path: options.path || '',
                relativePath: options.relativePath || options.name || '',
                url,
                originalUrl: options.originalUrl || url,
                thumb: options.thumb || '',
                mimeType: options.mimeType || '',
                size: bytes,
                bytes: bytes,
                index: options.index || 0
            };
        }

        function getFolderImageRef(node, index) {
            const item = node.folderImages?.[index];
            if (!item) return null;
            const ref = buildFolderImageEntry({ ...item, folderNodeId: node.id, index });
            ref[folderPreviewEntry] = item;
            return ref;
        }

        function getFolderNodeImageRefs(node) {
            if (!node || node.type !== 'folder' || !Array.isArray(node.folderImages)) return [];
            return node.folderImages.map((item, index) => getFolderImageRef(node, index));
        }

        function getThumbnailSize(width, height, maxSize = 400) {
            const sourceW = Math.max(1, Number(width) || 1);
            const sourceH = Math.max(1, Number(height) || 1);
            const limit = Math.max(1, Number(maxSize) || 400);
            if (sourceW <= limit && sourceH <= limit) return { width: sourceW, height: sourceH };
            if (sourceW > sourceH) return { width: limit, height: Math.max(1, Math.round((limit / sourceW) * sourceH)) };
            return { width: Math.max(1, Math.round((limit / sourceH) * sourceW)), height: limit };
        }

        async function canvasToPngDataUrl(canvas) {
            if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
                const blob = await canvas.convertToBlob({ type: 'image/png' });
                return await blobToDataUrl(blob);
            }
            return canvas.toDataURL('image/png');
        }

        async function canvasToOptimizedThumbDataUrl(canvas, quality = 0.82) {
            if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
                try {
                    const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
                    return await blobToDataUrl(blob);
                } catch (e) {
                    try {
                        const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
                        return await blobToDataUrl(blob);
                    } catch (e2) {
                        const blob = await canvas.convertToBlob({ type: 'image/png' });
                        return await blobToDataUrl(blob);
                    }
                }
            }
            return canvasToOptimizedDataUrlSync(canvas, quality);
        }

        function canvasToOptimizedDataUrlSync(canvas, quality = 0.82) {
            if (!canvas) return '';
            try {
                const url = canvas.toDataURL('image/webp', quality);
                if (url && url.startsWith('data:image/webp')) return url;
            } catch (e) {}
            try {
                const url = canvas.toDataURL('image/jpeg', quality);
                if (url && url.startsWith('data:image/jpeg')) return url;
            } catch (e) {}
            return canvas.toDataURL('image/png');
        }

        async function getThumbnailFromBlob(blob, maxSize = 400, options = {}) {
            if (!(blob instanceof Blob)) throw new Error('缩略图来源不是 Blob');
            if (typeof createImageBitmap !== 'function') throw new Error('当前环境不支持低内存解码');
            const sourceW = Number(options.width || options.origW || 0) || 0;
            const sourceH = Number(options.height || options.origH || 0) || 0;
            const hintedTarget = sourceW && sourceH ? getThumbnailSize(sourceW, sourceH, maxSize) : null;
            const bitmapOptions = hintedTarget ? {
                resizeWidth: hintedTarget.width,
                resizeHeight: hintedTarget.height,
                resizeQuality: 'high'
            } : undefined;
            const bitmap = await createImageBitmap(blob, bitmapOptions);
            try {
                if (options) {
                    options.width = options.width || bitmap.width;
                    options.height = options.height || bitmap.height;
                    options.origW = options.origW || bitmap.width;
                    options.origH = options.origH || bitmap.height;
                }
                const target = getThumbnailSize(bitmap.width, bitmap.height, maxSize);
                const canvas = typeof OffscreenCanvas !== 'undefined'
                    ? new OffscreenCanvas(target.width, target.height)
                    : document.createElement('canvas');
                canvas.width = target.width;
                canvas.height = target.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(bitmap, 0, 0, target.width, target.height);
                return await canvasToOptimizedThumbDataUrl(canvas, 0.82);
            } finally {
                if (typeof bitmap.close === 'function') bitmap.close();
            }
        }

        function getThumbnail(src, maxSize = 400, options = {}) {
            return new Promise(resolve => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                    try {
                        if (options) {
                            options.width = options.width || img.naturalWidth || img.width;
                            options.height = options.height || img.naturalHeight || img.height;
                            options.origW = options.origW || img.naturalWidth || img.width;
                            options.origH = options.origH || img.naturalHeight || img.height;
                        }
                        const target = getThumbnailSize(img.naturalWidth || img.width, img.naturalHeight || img.height, maxSize);
                        if (target.width === (img.naturalWidth || img.width) && target.height === (img.naturalHeight || img.height) && src.startsWith('data:image')) { resolve(src); return; }
                        if (target.width * target.height > IMAGE_SAFE_PREVIEW_MAX_PIXELS) {
                            resolve(createImageImportPlaceholder({ width: img.naturalWidth || img.width, height: img.naturalHeight || img.height }));
                            return;
                        }
                        const canvas = document.createElement('canvas');
                        canvas.width = target.width; canvas.height = target.height;
                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(img, 0, 0, target.width, target.height);
                        resolve(canvasToOptimizedDataUrlSync(canvas, 0.82));
                    } catch (e) {
                        resolve(src);
                    }
                };
                img.onerror = () => resolve(src);
                img.src = src;
            });
        }

        async function buildCanvasPreviewImage(src, maxSize = null, outMeta = null) {
            if (!src) return '';
            const limit = maxSize ?? (getCanvasPreviewImageSizeLimit());
            let objectUrl = '';
            const meta = outMeta || {};
            try {
                // 1. 如果直接传入 Blob 对象（零转换极速路径）
                if (src instanceof Blob) {
                    try { return await getThumbnailFromBlob(src, limit, meta); }
                    catch (e) {
                        objectUrl = URL.createObjectURL(src);
                        return await getThumbnail(objectUrl, limit, meta);
                    }
                }
                // 2. 如果传入的是 imageRef 标识，优先从内存资源池直接提取 Blob
                if (typeof src === 'string' && !src.startsWith('data:') && !src.startsWith('blob:') && !src.startsWith('http') && window.canvasImageResources?.has(src)) {
                    const entry = window.canvasImageResources.get(src);
                    const directBlob = (entry?.blob instanceof Blob && entry.blob.size > 0) ? entry.blob : (entry?.data instanceof Blob ? entry.data : null);
                    if (directBlob) {
                        try { return await getThumbnailFromBlob(directBlob, limit, meta); }
                        catch (e) {}
                    }
                }
                // 3. Data URL 格式
                if (typeof src === 'string' && src.startsWith('data:image/')) {
                    const blob = await fetchImageBlob(src);
                    try { return await getThumbnailFromBlob(blob, limit, meta); }
                    catch (e) { return await getThumbnail(src, limit, meta); }
                }
                // 4. Blob URL 格式：优先通过反查直接定位原始内存 Blob，免除 Chromium 网络层 fetch(blobUrl) 的排队与竞争
                if (typeof src === 'string' && src.startsWith('blob:')) {
                    const foundBlob = await getCachedWorkspaceImageBlobByUrl(src);
                    if (foundBlob instanceof Blob && foundBlob.size > 0) {
                        try { return await getThumbnailFromBlob(foundBlob, limit, meta); }
                        catch (e) { return await getThumbnail(src, limit, meta); }
                    }
                    const blob = await fetchImageBlob(src);
                    try { return await getThumbnailFromBlob(blob, limit, meta); }
                    catch (e) { return await getThumbnail(src, limit, meta); }
                }
                // 5. 普通网络或本地虚拟流 URL
                const blob = await fetchImageBlob(src);
                try { return await getThumbnailFromBlob(blob, limit, meta); }
                catch (e) {
                    objectUrl = URL.createObjectURL(blob);
                    return await getThumbnail(objectUrl, limit, meta);
                }
            } catch (e) {
                console.warn('[buildCanvasPreviewImage] 缩略图生成异常:', e);
                return '';
            } finally {
                if (objectUrl) URL.revokeObjectURL(objectUrl);
            }
        }

        function loadImageInfo(src) {
            return new Promise((resolve, reject) => {
                const img = new Image();
                img.onload = () => resolve({ width: img.naturalWidth || img.width, height: img.naturalHeight || img.height });
                img.onerror = reject;
                img.src = src;
            });
        }

        function getImageInfoFromObjectUrl(src, signal) {
            return new Promise((resolve, reject) => {
                try {
                    throwIfImageImportAborted(signal);
                    const img = new Image();
                    img.onload = () => resolve({ width: img.naturalWidth || img.width, height: img.naturalHeight || img.height });
                    img.onerror = () => reject(new Error('Image decode failed'));
                    if (signal) {
                        signal.addEventListener('abort', () => {
                            img.onload = null;
                            img.onerror = null;
                            reject(new DOMException('Image import aborted', 'AbortError'));
                        }, { once: true });
                    }
                    img.src = src;
                } catch (err) {
                    reject(err);
                }
            });
        }

        async function prepareImageFileForCanvas(file, signal, options = {}) {
            if (!file) throw new Error('Image file is empty');
            throwIfImageImportAborted(signal);
            const resources = options.resources || window.getImageImportResources?.(signal) || window.canvasImageResources;
            
            // File 和它的 object URL 可能同时依赖外部原件。先流式读成独立副本，再允许导入成功。
            const method = ({ file: '拖入', manual: '选择文件', paste: '粘贴', 'lightbox-drop': '拖入' })[options.sourceKind] || '外部导入';
            if (file instanceof File && options.sourceKind !== 'external-path') {
                try {
                    const copy = await new Response(file.stream()).blob();
                    if (!copy.size || copy.size !== file.size) throw new Error('导入图片不完整');
                    file = new File([copy], file.name, { type: file.type, lastModified: file.lastModified });
                } catch (error) {
                    window.operationLog?.record('导入图片', '失败', { method, reason: '原图读取失败' });
                    throw error;
                }
                throwIfImageImportAborted(signal);
            }
            const objectUrl = URL.createObjectURL(file);
            registerImportedImageObjectUrl(objectUrl);
            try {
                const info = await getImageInfoFromObjectUrl(objectUrl, signal);
                throwIfImageImportAborted(signal);
                const isLarge = isLargeImageInfo({ width: info.width, height: info.height, size: file.size });
                let thumbBase64 = '';
                try {
                    thumbBase64 = await getThumbnailFromBlob(file, options.maxSize || IMPORTED_IMAGE_PREVIEW_SIZE, info);
                } catch (previewErr) {
                    if (isLarge) {
                        thumbBase64 = createImageImportPlaceholder({ width: info.width, height: info.height, size: file.size });
                        if (typeof showToast === 'function') showToast(`大图已用低内存占位预览：${file.name || '图片'}（${formatImagePixels(info.width, info.height)}）`);
                    } else {
                        thumbBase64 = await getThumbnail(objectUrl, options.maxSize || IMPORTED_IMAGE_PREVIEW_SIZE);
                    }
                }
                throwIfImageImportAborted(signal);

                const imageRef = typeof window.createWorkspaceImageRef === 'function'
                    ? window.createWorkspaceImageRef(options.prefix || 'img_import')
                    : `img_import_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

                options.assertActive?.();
                const resourceEntry = (typeof createArchiveResource === 'function')
                    ? createArchiveResource(imageRef, file.type || 'image/png', file, {
                        originalUrl: objectUrl,
                        filename: file.name || options.filename || options.title || '图片',
                        size: Number(file.size) || 0
                    })
                    : {
                        id: imageRef,
                        mime: file.type || 'image/png',
                        size: Number(file.size) || 0,
                        blob: file,
                        originalUrl: objectUrl,
                        filename: file.name || options.filename || options.title || '图片'
                    };

                resources.set(imageRef, resourceEntry);
                if (resources === window.canvasImageResources) {
                    window.workspaceImageUrlRefCache = window.workspaceImageUrlRefCache || new Map();
                    window.workspaceImageUrlRefCache.set(objectUrl, imageRef);
                }

                window.operationLog?.record('导入图片', '完成', { method }, resourceEntry);
                window.stageWorkspaceImage(resourceEntry, file, { filename: resourceEntry.filename });

                putLimitedCache(window.imageBlobCache, objectUrl, file, IMAGE_BLOB_CACHE_MAX_BYTES, IMAGE_BLOB_CACHE_MAX_ITEMS);

                return {
                    src: objectUrl,
                    displaySrc: thumbBase64 && thumbBase64 !== objectUrl ? thumbBase64 : '',
                    origW: Number(info.width) || 0,
                    origH: Number(info.height) || 0,
                    sourceKind: options.sourceKind || 'file',
                    sourceQuality: isLarge ? 'object-url-large-preview' : 'object-url',
                    title: file.name || options.title || '图片',
                    filename: file.name || options.filename || options.title || '',
                    originalFilename: file.name || options.originalFilename || options.filename || options.title || '',
                    blob: file,
                    mimeType: file.type || getMimeTypeFromFileName(file.name || ''),
                    sourceMime: file.type || getMimeTypeFromFileName(file.name || ''),
                    sourceBytes: Number(file.size) || 0,
                    imageRef: imageRef
                };
            } catch (err) {
                try { URL.revokeObjectURL(objectUrl); } catch (e) {}
                window.importedImageObjectUrls.delete(objectUrl);
                window.operationLog?.record('导入图片', err?.name === 'AbortError' ? '已中止' : '失败', { method, reason: '导入失败' });
                throw err;
            }
        }

        function readFileAsDataURL(file, signal) {
            return new Promise((resolve, reject) => {
                if (signal?.aborted) {
                    reject(new DOMException('导入已中止', 'AbortError'));
                    return;
                }
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = reject;
                reader.onabort = () => reject(new DOMException('导入已中止', 'AbortError'));
                if (signal) {
                    signal.addEventListener('abort', () => {
                        try { reader.abort(); } catch (e) {}
                    }, { once: true });
                }
                reader.readAsDataURL(file);
            });
        }

        async function readDirectoryHandleImages(handle, recursive, access, prefix = '') {
            const images = [];
            for await (const [name, entry] of handle.entries()) {
                if (entry.kind === 'file') {
                    if (!isSupportedImageFileName(name)) continue;
                    const relativePath = prefix ? `${prefix}/${name}` : name;
                    access.files.set(relativePath, entry);
                    images.push(buildFolderImageEntry({
                        folderNodeId: access.id,
                        [folderBinding]: access,
                        name,
                        relativePath,
                        path: relativePath,
                        index: images.length
                    }));
                } else if (recursive && entry.kind === 'directory') {
                    const nextPrefix = prefix ? `${prefix}/${name}` : name;
                    images.push(...await readDirectoryHandleImages(entry, recursive, access, nextPrefix));
                }
            }
            return images;
        }

        async function requestDirectoryHandlePermission(handle, mode = 'read') {
            if (!handle || typeof handle.queryPermission !== 'function') return true;
            const options = { mode };
            let permission = await handle.queryPermission(options);
            if (permission === 'granted') return true;
            if (typeof handle.requestPermission !== 'function') return false;
            permission = await handle.requestPermission(options);
            return permission === 'granted';
        }

        function folderAccess(node) {
            const access = node?.[folderBinding];
            return access && access.id === node.id && access.path === node.folderPath ? access : null;
        }

        // 先在局部列表中完成枚举。读取失败或后发选择已生效时，保持原来的目录与文件配对。
        async function loadFolderListing(node, path, handle) {
            const recursive = !!node.includeSubfolders;
            let images = [], skipped = 0, access = null;
            if (path && window.nativeBridge?.isAvailable()) {
                const result = await window.nativeBridge.request('listFolderImages', {
                    directory: path, recursive
                }, { timeoutMs: 300000 });
                if (!Array.isArray(result?.files)) throw new Error('无法确认文件夹内容');
                images = result.files.map((file, index) => buildFolderImageEntry({
                    folderNodeId: node.id,
                    name: file.name || file.relativePath || '图片 ' + (index + 1),
                    path: file.path || '',
                    relativePath: file.relativePath || file.name || '',
                    url: file.dataBase64 ? 'data:' + (file.mimeType || getMimeTypeFromFileName(file.name)) + ';base64,' + file.dataBase64 : '',
                    mimeType: file.mimeType || getMimeTypeFromFileName(file.name),
                    index
                }));
                skipped = result.skipped || 0;
            } else if (path) {
                if (!handle) throw new Error('请使用选择按钮重新授权文件夹');
                if (!await requestDirectoryHandlePermission(handle, 'read')) throw new Error('没有文件夹读取权限');
                access = { id: node.id, path, handle, files: new Map(), version: ++folderListingVersion };
                images = await readDirectoryHandleImages(handle, recursive, access);
            }
            return {
                [folderBinding]: access,
                folderPath: path, folderImages: images, folderImageCount: images.length,
                folderSkippedCount: skipped, folderError: '',
                folderStatus: !path ? '等待选择' : images.length ? images.length + ' 张图片' : '未找到图片',
                folderRefreshedAt: path ? new Date().toLocaleTimeString('zh-CN', { hour12: false }) : ''
            };
        }

        function renderFolderListing(node) {
            markCanvasOutputsChanged([node.id]);
            if (typeof syncAllNodeOrderedReferenceImages === 'function') syncAllNodeOrderedReferenceImages();
            renderNodes();
            renderEdges();
        }

        async function selectFolderForNode(nodeId, typedPath) {
            const owner = CanvasDocument.active;
            const node = owner?.findNode(nodeId);
            if (!node || node.type !== 'folder') return;
            const request = {};
            pendingFolderSelections.set(node, request);
            const current = () => pendingFolderSelections.get(node) === request && owner.isCurrent(node);
            try {
                let path = typedPath, handle = null;
                if (path === undefined) {
                    if (window.nativeBridge?.isAvailable()) {
                        const currentPath = node.folderPath || window.lastSelectedFolderPath || '';
                        const result = await window.nativeBridge.request('chooseFolder', { currentPath }, { timeoutMs: 0 });
                        if (!result.path) return;
                        path = result.path;
                    } else if (window.showDirectoryPicker) {
                        handle = await window.showDirectoryPicker({ mode: 'readwrite' });
                        path = handle.name || '浏览器文件夹';
                    } else {
                        showToast('当前网页环境不支持选择文件夹，请在打包后的 exe 中使用');
                        return;
                    }
                }
                if (!current()) return;
                const listing = await loadFolderListing(node, path, handle);
                if (!current()) return;
                pendingFolderRefreshes.delete(node);
                Object.assign(node, listing);
                delete node.folderManualSize;
                if (path && !handle) window.lastSelectedFolderPath = path;
                canvasTabs.recordChange(owner);
                renderFolderListing(node);
                if (path) showToast('已载入 ' + listing.folderImageCount + ' 张文件夹图片');
            } catch (e) {
                if (current() && e.message !== 'cancelled' && e.name !== 'AbortError') {
                    showToast('选择文件夹失败：' + (e.message || e));
                }
            }
        }

        function changeFolderScope(node, recursive) {
            // 在记录撤销快照前使旧范围失效。保留已授权的目录句柄，下一次读取会重新枚举。
            pendingFolderSelections.delete(node);
            pendingFolderRefreshes.delete(node);
            const access = folderAccess(node);
            if (access) node[folderBinding] = { ...access, files: new Map() };
            Object.assign(node, {
                includeSubfolders: recursive, orderedRefImages: null, folderImages: [],
                folderImageCount: 0, folderSkippedCount: 0, folderRefreshedAt: '', folderError: '',
                folderStatus: node.folderPath ? '读取中...' : '等待选择'
            });
            syncAllNodeOrderedReferenceImages();
        }

        // 空数组表示目录确实为空。失败或已过期的读取返回 null，不能拿上次的列表发请求。
        function scheduleFolderListingRender(owner, node) {
            if (!owner.isCurrent(node)) return;
            markCanvasOutputsChanged([node.id]);
            if (pendingFolderRenders.has(owner)) return;
            pendingFolderRenders.add(owner);
            requestAnimationFrame(() => {
                pendingFolderRenders.delete(owner);
                if (owner !== CanvasDocument.active) return;
                syncAllNodeOrderedReferenceImages();
                renderNodes();
            });
        }

        async function refreshFolderNodeImages(node, options = {}) {
            if (!node || node.type !== 'folder') return null;
            const owner = options.owner || CanvasDocument.active;
            const path = node.folderPath || '';
            const handle = folderAccess(node)?.handle;
            const recursive = !!node.includeSubfolders;
            const pending = pendingFolderRefreshes.get(node);
            if (options.silent && pending?.current()) return pending.done;
            const request = { current };
            function current() {
                return pendingFolderRefreshes.get(node) === request && owner.owns(node) && canvasTabs.isOpen(owner)
                    && (node.folderPath || '') === path && folderAccess(node)?.handle === handle
                    && !!node.includeSubfolders === recursive;
            }
            pendingFolderRefreshes.set(node, request);
            request.done = read();
            try {
                return await request.done;
            } finally {
                if (pendingFolderRefreshes.get(node) === request) pendingFolderRefreshes.delete(node);
            }

            async function read() {
                if (!options.silent) {
                    node.folderStatus = '读取中...';
                    markNodeDirty(node.id);
                    renderNodes();
                }
                try {
                    const listing = await loadFolderListing(node, path, handle);
                    if (!current()) return null;
                    Object.assign(node, listing);
                    if (options.silent) scheduleFolderListingRender(owner, node);
                    if (options.recordHistory) canvasTabs.recordChange(owner, { historyGroup: options.historyGroup, changedNodeIds: [node.id] });
                    return getFolderNodeImageRefs(node);
                } catch (error) {
                    if (current()) {
                        node.folderStatus = '读取失败';
                        node.folderError = error.message || String(error);
                        if (!options.silent) showToast('读取文件夹失败：' + node.folderError);
                    }
                    return null;
                } finally {
                    if (current() && !options.silent && owner.isCurrent(node)) renderFolderListing(node);
                }
            }
        }

        async function readFolderImageAsDataUrl(ref) {
            const isFolderRef = ref && (
                ref.type === 'folder-image' || 
                (ref.type === 'parallel-ref' && ref.refType === 'folder-image')
            );
            if (!ref || !isFolderRef) return getReferenceImageUrl(ref);
            if (ref.originalUrl && ref.originalUrl.startsWith('data:image/')) return ref.originalUrl;
            if (ref.url && ref.url.startsWith('data:image/') && ref.url !== ref.thumb) return ref.url;
            const entry = ref[folderPreviewEntry] || ref;
            const pending = folderOriginalJobs.get(entry);
            if (pending) return pending;
            const job = readFolderOriginal(ref);
            folderOriginalJobs.set(entry, job);
            try { return await job; }
            finally { if (folderOriginalJobs.get(entry) === job) folderOriginalJobs.delete(entry); }
        }

        async function readFolderOriginal(ref) {
            if (window.nativeBridge && window.nativeBridge.isAvailable() && ref.path) {
                const result = await window.nativeBridge.request('readFolderImage', {
                    path: ref.path
                }, { timeoutMs: 300000 });
                if (!result || !result.dataBase64) throw new Error('文件夹图片读取失败');
                const origUrl = `data:${result.mimeType || ref.mimeType || getMimeTypeFromFileName(ref.name)};base64,${result.dataBase64}`;

                return origUrl;
            }
            const access = ref[folderBinding];
            const handle = access?.id === ref.folderNodeId && access?.files.get(ref.relativePath || ref.path || ref.name || '');
            if (!handle) throw new Error('文件夹图片权限已失效，请重新选择文件夹');
            const file = await handle.getFile();
            const origUrl = await readFileAsDataURL(file);

            return origUrl;
        }

        async function loadFolderReferenceThumbnail(ref, maxSize = 180) {
            const isFolderRef = ref && (
                ref.type === 'folder-image' || 
                (ref.type === 'parallel-ref' && ref.refType === 'folder-image')
            );
            if (!ref || !isFolderRef) return getReferenceImageUrl(ref);
            const entry = ref[folderPreviewEntry];
            if (entry?.thumb || ref.thumb) return entry?.thumb || ref.thumb;
            if (ref.url && (ref.url.startsWith('data:image/') || ref.url.startsWith('blob:'))) return ref.url;

            // 文件夹节点和多个参考栏可共享读取。原图只保留在这次异步操作里。
            const key = entry || ref;
            let job = folderPreviewJobs.get(key);
            if (!job || job.maxSize !== maxSize) {
                const done = readFolderImageAsDataUrl({ ...ref }).then(src => getThumbnail(src, maxSize));
                job = { maxSize, done };
                folderPreviewJobs.set(key, job);
            }
            try {
                const thumb = await job.done;
                if (!thumb) return '';
                ref.thumb = thumb;
                if (entry && folderPreviewJobs.get(key) === job) entry.thumb = thumb;
                return thumb;
            } finally {
                if (folderPreviewJobs.get(key) === job) folderPreviewJobs.delete(key);
            }
        }

        function hasWritableFolderTarget(node) {
            if (!node || node.type !== 'folder') return false;
            if (window.nativeBridge && window.nativeBridge.isAvailable()) return !!(node.folderPath && node.folderPath.trim());
            return !!folderAccess(node)?.handle;
        }

        async function saveBlobToFolderNode(blob, filename, node) {
            if (!node || node.type !== 'folder') throw new Error('输出目标不是文件夹节点');
            const safeName = ensureImageFilenameExtension(sanitizeFolderFilename(filename), getImageExtensionFromBlob(blob));
            if (window.nativeBridge && window.nativeBridge.isAvailable() && node.folderPath) {
                return saveBlobToNativePath(blob, safeName, node.folderPath);
            }

            const handle = folderAccess(node)?.handle;
            if (!handle) throw new Error('文件夹节点还没有可写目录');
            const canWrite = await requestDirectoryHandlePermission(handle, 'readwrite');
            if (!canWrite) throw new Error('没有文件夹写入权限');
            return writeFolderImage(handle, safeName, blob);
        }

        async function saveImageResultsToFolderNode(imageResults, folderNode, options = {}) {
            // 本批输出固定使用开始时的目录，避免下载进行中改选后写入其他位置。
            if (folderNode) folderNode = { ...folderNode };
            const stats = { saved: 0, failed: 0, errors: [], unsaved: [] };
            const owner = options.owner || CanvasDocument.active;
            const outputs = imageResults.map(item => bindImageAction(item, owner));
            const folderPrefix = options.prefix || getDownloadFilenamePrefix();
            const targetDirectory = (folderNode?.folderPath || '').trim();
            const isNative = !!(targetDirectory && window.nativeBridge && window.nativeBridge.isAvailable());

            for (let idx = 0; idx < imageResults.length; idx++) {
                const res = outputs[idx];
                try {
                    const fallbackExt = options.fallbackFormat || 'png';
                    let ext = typeof getImageExtensionFromUrl === 'function'
                        ? getImageExtensionFromUrl(res.url, fallbackExt)
                        : fallbackExt;
                    const filename = res.filename || buildGeneratedImageFilenameFromReference(res.referenceFilename || '', idx, {
                        fallbackBase: `${folderPrefix}AI_Gen_T${options.taskIndex || 0}_${Date.now()}`,
                        fallbackExt: ext,
                        extension: ext,
                        usePrefix: false
                    });

                    let copied = false;
                    if (isNative) {
                        const localSourcePath = res[actionOriginal] || owner === CanvasDocument.active
                            ? resolveImageItemLocalSourcePath(res) : res.tempPath;
                        if (localSourcePath) {
                            try {
                                const copyRes = await window.nativeBridge.request('copyLocalFile', {
                                    sourcePath: localSourcePath,
                                    targetDirectory,
                                    filename,
                                    overwrite: false
                                }, { timeoutMs: 30000 });
                                if (copyRes && copyRes.ok) {
                                    copied = true;
                                    stats.saved++;
                                }
                            } catch (copyErr) {
                                console.warn('[saveImageResultsToFolderNode] 暂存直拷失败，降级走 Blob 保存:', copyErr);
                            }
                        }
                    }

                    if (!copied) {
                        const blob = await readImageActionBlob(res);
                        await saveBlobToFolderNode(blob, filename, folderNode);
                        stats.saved++;
                    }
                } catch (e) {
                    stats.failed++;
                    stats.unsaved.push(imageResults[idx]);
                    stats.errors.push(e.message || String(e));
                }
            }
            window.debugMonitor?.addLog?.('image', '文件夹输出', { total: outputs.length, count: stats.saved });
            return stats;
        }

        function isLikelyFullResolutionImageUrl(url, thumbUrl = '', sizeOpt = {}) {
            if (!url || typeof url !== 'string') return false;
            const cleanUrl = url.trim();
            if (!cleanUrl) return false;
            if (thumbUrl && cleanUrl === String(thumbUrl).trim()) return false;
            if (cleanUrl.startsWith('data:image/') && cleanUrl.length < 250000) {
                if (sizeOpt && Number(sizeOpt.origW) > 512 && Number(sizeOpt.origH) > 512) {
                    return false;
                }
            }
            return true;
        }

        function getImageNodeBestUrl(node) {
            if (!node) return '';
            const thumb = node.thumb || node.content || '';
            const sizeOpt = { origW: node.origW, origH: node.origH };
            // 若节点已经过草图编辑或画板裁切（具有 imageSketch 或 sourceQuality 为 image-sketch），必须优先使用裁剪/编辑后的最新全分辨率图，绝不能取用旧的未裁剪底图 imageRef
            if (node.imageSketch || node.sourceQuality === 'image-sketch') {
                if (node.fullImage && isLikelyFullResolutionImageUrl(node.fullImage, thumb, sizeOpt)) {
                    return node.fullImage;
                }
                if (node.content && node.content.startsWith('data:image/')) {
                    return node.content;
                }
            }
            if (node.imageRef && typeof getWorkspaceImageUrl === 'function') {
                const packedUrl = getWorkspaceImageUrl(node.imageRef);
                if (packedUrl) return packedUrl;
            }
            if (node.fullImage && isLikelyFullResolutionImageUrl(node.fullImage, thumb, sizeOpt)) {
                return node.fullImage;
            }
            if (node.original && isLikelyFullResolutionImageUrl(node.original, thumb, sizeOpt)) {
                return node.original;
            }
            return node.fullImage || node.original || node.content || node.thumb || '';
        }

        function getImageNodeSourceUrl(node) {
            if (!node) return '';
            const thumb = node.thumb || node.content || '';
            const sizeOpt = { origW: node.origW, origH: node.origH };
            if (node.imageSketch || node.sourceQuality === 'image-sketch') {
                if (node.fullImage && isLikelyFullResolutionImageUrl(node.fullImage, thumb, sizeOpt)) {
                    return node.fullImage;
                }
                if (node.content && node.content.startsWith('data:image/')) {
                    return node.content;
                }
            }
            if (node.imageRef && typeof getWorkspaceImageUrl === 'function') {
                const packedUrl = getWorkspaceImageUrl(node.imageRef);
                if (packedUrl) return packedUrl;
            }
            if (node.fullImage && isLikelyFullResolutionImageUrl(node.fullImage, thumb, sizeOpt)) {
                return node.fullImage;
            }
            if (node.original && isLikelyFullResolutionImageUrl(node.original, thumb, sizeOpt)) {
                return node.original;
            }
            return node.fullImage || node.original || node.content || node.thumb || '';
        }

        function getPreviewImageItems(node) {
            if (!Array.isArray(node?.results)) return [];
            return node.results
                .map((res, index) => ({ res, index }))
                .filter(item => item.res?.type === 'image');
        }

        // 所有交互入口先确认文档，再一次性提交一组实际输出变化。单纯查看不产生撤销步骤。
        function selectPreviewOutputs(selections, { focus = true, refresh = true } = {}) {
            const owner = CanvasDocument.active;
            const changed = [];
            let handled = false;
            for (const { node, index } of selections) {
                if (!owner?.owns(node) || node.type !== 'preview' || !node.results?.[index]) continue;
                const before = getPreviewActiveImage(node);
                if (focus) node.previewMode = 'focus';
                node.activePreviewIndex = index;
                if (focus) fitPreviewNodeToContent(node);
                if (getPreviewActiveImage(node) !== before) changed.push(node.id);
                else markNodesDirtyByIds([node.id]);
                handled = true;
            }
            if (!handled) return false;
            if (changed.length) markCanvasOutputsChanged(changed);
            commitCanvasEdit({}, { owner, record: !!changed.length, nodes: refresh, edges: refresh });
            return true;
        }

        function getPreviewActiveImage(node) {
            const items = getPreviewImageItems(node);
            if (items.length === 0) return null;
            const active = items.find(item => item.index === node.activePreviewIndex) || items[0];
            return active.res;
        }

        function getPreviewResultBestUrl(res) {
            if (!res) return '';
            if (res.imageRef && typeof getWorkspaceImageUrl === 'function') {
                const packedUrl = getWorkspaceImageUrl(res.imageRef);
                if (packedUrl) return packedUrl;
            }
            return res.originalUrl || res.fullImage || res.url || res.thumb || '';
        }

        function getPreviewResultFilename(res, index = 0, fallbackBase = '预览') {
            if (!res) return buildGeneratedImageFilenameFromReference('', index, { fallbackBase });
            return ensureImageFilenameExtension(
                res.customFilename || res.filename || buildGeneratedImageFilenameFromReference(res.referenceFilename || '', index, {
                    fallbackBase,
                    fallbackExt: getImageExtensionFromUrl(getPreviewResultBestUrl(res), 'png'),
                    extension: getImageExtensionFromUrl(getPreviewResultBestUrl(res), 'png'),
                    usePrefix: false
                }),
                getImageExtensionFromUrl(getPreviewResultBestUrl(res), 'png')
            );
        }

        function getNodeOutputImageUrl(node) {
            if (!node) return '';
            if (node.type === 'image' || node.type === 'sketch') return getImageNodeBestUrl(node);
            if (node.type === 'preview') {
                const active = getPreviewActiveImage(node);
                if (!active) return '';
                return getPreviewResultBestUrl(active);
            }
            const output = NodeRegistry.outputFor(node);
            if (output) {
                if (node.type === 'crop' && !hasCropSelection(node)) return '';
                if (!node[output.url] && node.imageRef) node[output.url] = getWorkspaceImageUrl(node.imageRef) || '';
                if (node[output.url]) return node[output.url];
                if (node.type === 'crop' && !node.cropResultPending) node.cropOutputRequested = true;
                if (node.type === 'imageProcessor' && !node.processorBusy && typeof scheduleImageProcessorNode === 'function') {
                    scheduleImageProcessorNode(node, { delayMs: 0, previewOnly: true, showToast: false });
                }
                return '';
            }
            if (node.type === 'folder') {
                const firstImage = getFolderNodeImageRefs(node)[0];
                if (!firstImage) return '';
                if (firstImage.originalUrl) return firstImage.originalUrl;
                if (firstImage.url && firstImage.url !== firstImage.thumb) return firstImage.url;
                return '';
            }
            if (node.type === 'camera') {
                if (node.passthroughReferenceImage === false) return '';
                if (typeof getCameraNodeInputImage === 'function') return getCameraNodeInputImage(node) || '';
                return '';
            }
            return '';
        }

        async function getNodeOutputImageUrlAsync(node, outputOwner = null) {
            if (!node) return '';
            if (node.type === 'folder') {
                const firstImage = getFolderNodeImageRefs(node)[0];
                if (!firstImage) return '';
                if (firstImage.originalUrl) return firstImage.originalUrl;
                if (firstImage.url && firstImage.url !== firstImage.thumb) return firstImage.url;
                if (typeof readFolderImageAsDataUrl === 'function') {
                    try {
                        const dataUrl = await readFolderImageAsDataUrl(firstImage);
                        if (dataUrl) return dataUrl;
                    } catch (e) {
                        console.warn('读取文件夹原图失败:', e);
                    }
                }
                return '';
            }
            if (node.type === 'image' || node.type === 'sketch') {
                const thumb = node.thumb || node.content || '';
                const sizeOpt = { origW: node.origW, origH: node.origH };
                if (node.imageSketch || node.sourceQuality === 'image-sketch') {
                    if (node.fullImage && isLikelyFullResolutionImageUrl(node.fullImage, thumb, sizeOpt)) {
                        return node.fullImage;
                    }
                    if (node.content && node.content.startsWith('data:image/')) {
                        return node.content;
                    }
                }
                if (node.imageRef && getWorkspaceImageResource(node.imageRef)) {
                    const ref = node.imageRef;
                    return window.resolveWorkspaceOriginalUrl(ref, () => node.imageRef === ref, outputOwner);
                }
                if (node.fullImage && isLikelyFullResolutionImageUrl(node.fullImage, thumb, sizeOpt)) {
                    return node.fullImage;
                }
                if (node.original && isLikelyFullResolutionImageUrl(node.original, thumb, sizeOpt)) {
                    return node.original;
                }
                if (node.filePath && typeof readWorkspaceTempPathBlob === 'function') {
                    try {
                        const blob = await readWorkspaceTempPathBlob(node.filePath, node.sourceMime || 'image/png');
                        if (blob && blob.size > 0) {
                            const blobUrl = URL.createObjectURL(blob);
                            window.canvasBlobUrls = window.canvasBlobUrls || [];
                            window.canvasBlobUrls.push(blobUrl);
                            node.fullImage = blobUrl;
                            return blobUrl;
                        }
                    } catch (_) {}
                }
                return getImageNodeBestUrl(node);
            }
            if (node.type === 'preview') {
                const active = getPreviewActiveImage(node);
                if (!active) return '';
                if (active.imageRef && getWorkspaceImageResource(active.imageRef)) {
                    const ref = active.imageRef;
                    return window.resolveWorkspaceOriginalUrl(ref, () => active.imageRef === ref && getPreviewActiveImage(node) === active, outputOwner);
                }
                if (active.originalUrl) return active.originalUrl;
                if (active.fullImage) return active.fullImage;
                if (active.url && active.url !== active.thumb) return active.url;
                return getPreviewResultBestUrl(active);
            }
            if (node.type === 'crop') {
                if (!hasCropSelection(node)) return '';
                if (node.cropResultUrl) return node.cropResultUrl;
                if (node.imageRef && getWorkspaceImageResource(node.imageRef)) {
                    const ref = node.imageRef;
                    return window.resolveWorkspaceOriginalUrl(ref, () => node.imageRef === ref, outputOwner);
                }
                if (!node.cropResultUrl && !node.cropResultPending && typeof runCropNodeOutput === 'function') {
                    try {
                        return await runCropNodeOutput(node);
                    } catch (_) {}
                }
                return node.cropResultUrl || '';
            }
            if (node.type === 'stitch') {
                if (node.stitchResultUrl) return node.stitchResultUrl;
                if (node.imageRef && getWorkspaceImageResource(node.imageRef)) {
                    const ref = node.imageRef;
                    return window.resolveWorkspaceOriginalUrl(ref, () => node.imageRef === ref, outputOwner);
                }
                return node.stitchResultUrl || '';
            }
            return getNodeOutputImageUrl(node);
        }

        function getNodeOutputImageReference(node, visitedCameras) {
            if (!node) return null;
            if (node.type === 'camera') {
                if (node.passthroughReferenceImage === false) return null;
                // 旧工程可能包含机位回路。一次查找只展开每个机位一次，仍检查其它输入。
                const visited = visitedCameras || new Set();
                if (visited.has(node.id)) return null;
                visited.add(node.id);
                const inEdges = state.edges.filter(e => e.target === node.id);
                for (const edge of inEdges) {
                    const src = state.nodes.find(n => n.id === edge.source);
                    if (src) {
                        const ref = getNodeOutputImageReference(src, visited);
                        if (ref) return ref;
                    }
                }
                return null;
            }
            const url = getNodeOutputImageUrl(node);
            if (!url) return null;
            if (node.type === 'preview') {
                const activeItem = getPreviewImageItems(node).find(item => item.index === node.activePreviewIndex) || getPreviewImageItems(node)[0];
                const res = activeItem?.res || null;
                const activeUrl = (res?.imageSketch && (res?.fullImage || res?.url)) ? (res.fullImage || res.url) : url;
                return {
                    type: 'preview-image',
                    nodeId: node.id,
                    resultIndex: activeItem?.index || 0,
                    url: activeUrl,
                    imageRef: (res?.imageSketch ? '' : (res?.imageRef || '')),
                    thumb: res?.thumb || '',
                    title: node.title || '预览',
                    customFilename: res?.customFilename || '',
                    filename: getPreviewResultFilename(res, activeItem?.index || 0, node.title || '预览'),
                    originalFilename: res?.referenceFilename || res?.filename || '',
                    sourceMime: res?.sourceMime || res?.mime || res?.mimeType || '',
                    sourceBytes: Number(res?.sourceBytes || res?.bytes || 0) || 0
                };
            }
            if (node.type === 'imageProcessor') {
                const processorThumb = node.processorResultThumb || '';
                return {
                    type: 'imageProcessor-image',
                    nodeId: node.id,
                    url,
                    imageRef: node.imageRef || '',
                    thumb: processorThumb,
                    title: node.title || '图片处理',
                    customFilename: node.customFilename || '',
                    filename: node.customFilename || node.processorResultFilename || node.filename || 'processed-image.png',
                    originalFilename: node.originalFilename || node.filename || '',
                    sourceMime: node.processorResultMime || '',
                    sourceBytes: Number(node.processorResultBytes || 0) || 0
                };
            }
            if (node.type === 'crop') {
                const cropThumb = node.cropResultThumb || '';
                const cropUrl = node.cropResultUrl || url;
                return {
                    type: 'crop-image',
                    nodeId: node.id,
                    url: cropUrl,
                    imageRef: node.imageRef || '',
                    thumb: cropThumb,
                    title: node.title || '裁剪',
                    customFilename: node.customFilename || '',
                    filename: node.customFilename || node.cropResultFilename || node.filename || 'cropped-image.png',
                    originalFilename: node.originalFilename || node.filename || '',
                    sourceMime: node.cropResultMime || '',
                    sourceBytes: Number(node.cropResultBytes || 0) || 0
                };
            }
            if (node.type === 'stitch') {
                const stitchThumb = node.stitchResultThumb || '';
                const stitchUrl = node.stitchResultUrl || url;
                return {
                    type: 'stitch-image',
                    nodeId: node.id,
                    url: stitchUrl,
                    imageRef: node.imageRef || '',
                    thumb: stitchThumb,
                    title: node.title || '拼回',
                    customFilename: node.customFilename || '',
                    filename: node.customFilename || node.stitchResultFilename || node.filename || 'stitched-image.png',
                    originalFilename: node.originalFilename || node.filename || '',
                    sourceMime: node.stitchResultMime || '',
                    sourceBytes: Number(node.stitchResultBytes || 0) || 0
                };
            }
            const isEditedSketch = !!(node.imageSketch || node.sourceQuality === 'image-sketch');
            return {
                type: `${node.type || 'node'}-image`,
                nodeId: node.id,
                url,
                imageRef: isEditedSketch ? '' : (node.imageRef || ''),
                thumb: node.thumb || node.content || '',
                title: node.title || '图片',
                customFilename: node.customFilename || '',
                filename: node.customFilename || node.originalFilename || node.filename || node.title || '',
                originalFilename: node.originalFilename || node.filename || node.title || '',
                sourceMime: node.sourceMime || node.mimeType || '',
                sourceBytes: Number(node.sourceBytes || 0) || 0
            };
        }

        function getReferenceImageUrl(ref) {
            if (!ref) return '';
            if (typeof ref === 'string') return ref;
            if (ref.type === 'folder-image') return ref.url || ref.thumb || '';
            return ref.url || ref.thumb || '';
        }

        function getReferenceImageIdentity(ref) {
            if (!ref) return '';
            if (typeof ref === 'string') return ref;
            if (ref.type === 'parallel-ref') {
                if (ref.refType === 'folder-image') {
                    return `parallel-ref:${ref.parallelNodeId || ''}:folder-image:${ref.folderNodeId || ''}:${ref.relativePath || ref.path || ref.name || ''}`;
                }
                return `parallel-ref:${ref.parallelNodeId || ''}:${ref.thumb || ref.url || ''}`;
            }
            if (ref.type === 'folder-image') return `folder-image:${ref.folderNodeId || ''}:${ref.relativePath || ref.path || ref.name || ''}`;
            if (ref.nodeId) return `${ref.type || 'node-image'}:${ref.nodeId}:${ref.resultIndex ?? ''}:${ref.url || ref.thumb || ''}`;
            return ref.url || ref.thumb || JSON.stringify(ref);
        }

        function getReferenceImageSourceKey(ref) {
            if (!ref) return '';
            if (typeof ref === 'string') return ref;
            if (ref.type === 'parallel-ref') return `parallel-ref:${ref.parallelNodeId || ''}`;
            if (ref.type === 'folder-image') return `folder-image:${ref.folderNodeId || ''}:${ref.relativePath || ref.path || ref.name || ''}`;
            if (ref.nodeId) return `${ref.type || 'node-image'}:${ref.nodeId}:${ref.resultIndex ?? ''}`;
            return ref.url || ref.thumb || JSON.stringify(ref);
        }

        function getNodeReferenceImageUrls(node, options = {}) {
            if (!node) return [];
            const includeParallelInputs = !!options.includeParallelInputs;
            const reference = options.inputs?.reference || getNodeOutputImageReference;
            const sources = options.inputs?.sources || (id => getCanvasEdgeSources(state.edges.filter(e => e.target === id)));
            const children = options.inputs?.children || (id => state.nodes.filter(n => n.groupId === id));
            const refs = [];

            sources(node.id).forEach(src => {

                if (src.type === 'folder') {
                    refs.push(...getFolderNodeImageRefs(src));
                } else if (src.type === 'group') {
                    children(src.id).forEach(child => {
                        if (child.type === 'folder') {
                            refs.push(...getFolderNodeImageRefs(child));
                        } else {
                            const groupRef = reference(child);
                            if (groupRef) refs.push(groupRef);
                        }
                    });
                } else {
                    const directRef = reference(src);
                    if (directRef) refs.push(directRef);
                }

                if (!includeParallelInputs || src.type !== 'parallel') return;

                for (const parallelSrc of sources(src.id)) {

                    if (parallelSrc.type === 'folder') {
                        const folderRefs = getFolderNodeImageRefs(parallelSrc);
                        if (folderRefs.length > 0) {
                            const firstRef = folderRefs[0];
                            refs.push({
                                type: 'parallel-ref',
                                parallelNodeId: src.id,
                                url: firstRef.url || '',
                                thumb: firstRef.thumb || '',
                                filename: getReferenceImageFilename(firstRef, ''),
                                originalFilename: getReferenceImageFilename(firstRef, ''),
                                folderNodeId: firstRef.folderNodeId,
                                [folderBinding]: firstRef[folderBinding],
                                [folderPreviewEntry]: firstRef[folderPreviewEntry],
                                path: firstRef.path,
                                relativePath: firstRef.relativePath,
                                name: firstRef.name,
                                refType: 'folder-image'
                            });
                            break;
                        }
                    } else if (parallelSrc.type === 'group') {
                        const groupChildren = children(parallelSrc.id);
                        let foundRef = null;
                        for (const gChild of groupChildren) {
                            if (gChild.type === 'folder') {
                                const fRefs = getFolderNodeImageRefs(gChild);
                                if (fRefs.length > 0) {
                                    foundRef = fRefs[0];
                                    break;
                                }
                            } else {
                                const gRef = reference(gChild);
                                if (gRef) {
                                    foundRef = gRef;
                                    break;
                                }
                            }
                        }
                        if (foundRef) {
                            const isFolder = foundRef && typeof foundRef === 'object' && foundRef.type === 'folder-image';
                            const parallelUrl = isFolder ? (foundRef.url || '') : getReferenceImageUrl(foundRef);
                            const parallelThumb = foundRef && typeof foundRef === 'object' && foundRef.thumb && foundRef.thumb !== parallelUrl ? foundRef.thumb : '';
                            refs.push({
                                type: 'parallel-ref',
                                parallelNodeId: src.id,
                                url: parallelUrl,
                                thumb: parallelThumb,
                                filename: getReferenceImageFilename(foundRef, ''),
                                originalFilename: getReferenceImageFilename(foundRef, ''),
                                folderNodeId: foundRef.folderNodeId,
                                [folderBinding]: foundRef[folderBinding],
                                [folderPreviewEntry]: foundRef[folderPreviewEntry],
                                path: foundRef.path,
                                relativePath: foundRef.relativePath,
                                name: foundRef.name,
                                refType: isFolder ? 'folder-image' : undefined
                            });
                            break;
                        }
                    } else {
                        const parallelRef = reference(parallelSrc);
                        if (!parallelRef) continue;
                        const parallelUrl = parallelRef && typeof parallelRef === 'object' ? (parallelRef.url || getReferenceImageUrl(parallelRef)) : getReferenceImageUrl(parallelRef);
                        const parallelThumb = parallelRef && typeof parallelRef === 'object' && parallelRef.thumb && parallelRef.thumb !== parallelUrl ? parallelRef.thumb : '';
                        refs.push({
                            type: 'parallel-ref',
                            parallelNodeId: src.id,
                            url: parallelUrl,
                            thumb: parallelThumb,
                            filename: getReferenceImageFilename(parallelRef, ''),
                            originalFilename: getReferenceImageFilename(parallelRef, '')
                        });
                        break;
                    }
                }
            });

            return refs;
        }

        function getImageTargetUrl(target = {}, options = {}) {
            const node = state.nodes.find(n => n.id === target.nodeId);
            if (!node) return '';
            if (target.kind === 'preview') {
                const res = node.results && node.results[Number(target.resultIndex)];
                if (!res) return '';
                return getPreviewResultBestUrl(res);
            }
            if (target.kind === 'stitch') {
                return node.stitchResultUrl || '';
            }
            return getImageNodeSourceUrl(node);
        }

        function resolveImageItemLocalSourcePath(item = {}) {
            if (item[actionOriginal]) return item.localSourcePath || '';
            if (item.localSourcePath && typeof item.localSourcePath === 'string' && item.localSourcePath.trim()) {
                return item.localSourcePath.trim();
            }
            const key = String(item.url || '').trim();
            const ref = String(item.imageRef || '').trim();

            // 1. 直接由 imageRef 查找 window.canvasImageResources
            if (ref && window.canvasImageResources && window.canvasImageResources.has(ref)) {
                const entry = window.canvasImageResources.get(ref);
                if (entry && entry.tempPath && typeof entry.tempPath === 'string' && entry.tempPath.trim()) {
                    return entry.tempPath.trim();
                }
            }

            // 2. 从 item.res / item.node 直接提取
            if (item.res && item.res.tempPath && typeof item.res.tempPath === 'string' && item.res.tempPath.trim()) {
                return item.res.tempPath.trim();
            }
            if (item.res && item.res.imageRef && window.canvasImageResources && window.canvasImageResources.has(item.res.imageRef)) {
                const entry = window.canvasImageResources.get(item.res.imageRef);
                if (entry && entry.tempPath && typeof entry.tempPath === 'string' && entry.tempPath.trim()) {
                    return entry.tempPath.trim();
                }
            }

            // 3. 从 workspaceImageUrlRefCache 映射反查
            if (key && window.workspaceImageUrlRefCache && window.workspaceImageUrlRefCache.has(key)) {
                const cachedRef = window.workspaceImageUrlRefCache.get(key);
                if (cachedRef && window.canvasImageResources && window.canvasImageResources.has(cachedRef)) {
                    const entry = window.canvasImageResources.get(cachedRef);
                    if (entry && [entry.url, entry.originalUrl, entry.tempUrl].includes(key) && entry.tempPath && typeof entry.tempPath === 'string' && entry.tempPath.trim()) {
                        return entry.tempPath.trim();
                    }
                }
            }

            // 4. 从 canvasImageResources 遍历反查原始 URL
            if (key && window.canvasImageResources) {
                for (const [, entry] of window.canvasImageResources.entries()) {
                    if (entry && (entry.originalUrl === key || entry.url === key || entry.tempUrl === key)) {
                        if (entry.tempPath && typeof entry.tempPath === 'string' && entry.tempPath.trim()) {
                            return entry.tempPath.trim();
                        }
                    }
                }
            }

            // 5. 从 nodeId 反查关联的画布节点
            if (item.nodeId && window.state && Array.isArray(window.state.nodes)) {
                const node = window.state.nodes.find(n => n.id === item.nodeId);
                if (node) {
                    if (node.type === 'preview' && Array.isArray(node.results)) {
                        const targetRes = (item.resultIndex != null)
                            ? node.results[item.resultIndex]
                            : node.results.find(r => r && (r.url === key || r.originalUrl === key || r.thumb === key));
                        if (targetRes) {
                            if (targetRes.tempPath && typeof targetRes.tempPath === 'string' && targetRes.tempPath.trim()) {
                                return targetRes.tempPath.trim();
                            }
                            if (targetRes.imageRef && window.canvasImageResources && window.canvasImageResources.has(targetRes.imageRef)) {
                                const entry = window.canvasImageResources.get(targetRes.imageRef);
                                if (entry && entry.tempPath && typeof entry.tempPath === 'string' && entry.tempPath.trim()) {
                                    return entry.tempPath.trim();
                                }
                            }
                        }
                    }
                    if (node.imageRef && window.canvasImageResources && window.canvasImageResources.has(node.imageRef)) {
                        const entry = window.canvasImageResources.get(node.imageRef);
                        if (entry && entry.tempPath && typeof entry.tempPath === 'string' && entry.tempPath.trim()) {
                            return entry.tempPath.trim();
                        }
                    }
                    const nodeLocal = node.localPath || node.filePath || node.originalFilePath || '';
                    if (nodeLocal && typeof nodeLocal === 'string' && /^[a-zA-Z]:[\\/]/.test(nodeLocal.trim())) {
                        return nodeLocal.trim();
                    }
                }
            }
            return '';
        }

        function getImageTargetItem(target = {}, fallbackUrl = '') {
            const url = getImageTargetUrl(target) || fallbackUrl || '';
            if (!url) return null;
            const node = state.nodes.find(n => n.id === target.nodeId);
            let imageRef = '';
            let targetRes = null;
            if (target.kind === 'preview' && node && Array.isArray(node.results)) {
                targetRes = node.results[Number(target.resultIndex || 0)];
                if (targetRes && targetRes.imageRef) imageRef = targetRes.imageRef;
            } else if (node && node.imageRef) {
                imageRef = node.imageRef;
            }
            const item = {
                url,
                filename: getImageTargetFilename(target),
                nodeId: target.nodeId || '',
                kind: target.kind || 'image',
                resultIndex: target.resultIndex,
                imageRef,
                res: targetRes
            };
            item.localSourcePath = resolveImageItemLocalSourcePath(item);
            return item;
        }

        function getImageTargetFilename(target = {}) {
            if (target.filename) return ensureImageFilenameExtension(target.filename);
            const node = state.nodes.find(n => n.id === target.nodeId);
            if (!node) return `AI_Gen_${Date.now()}.png`;
            if (target.kind === 'preview') {
                const resultIndex = Number(target.resultIndex || 0);
                const res = node.results && node.results[resultIndex];
                return getPreviewResultFilename(res, resultIndex, node.title || '预览');
            }
            if (target.kind === 'stitch') return ensureImageFilenameExtension(node.customFilename || node.filename || node.title || `AI_Gen_stitch_${node.id}.png`);
            if (target.kind === 'crop') return ensureImageFilenameExtension(node.customFilename || node.filename || node.title || `AI_Gen_crop_${node.id}.png`);
            if (target.kind === 'sketch') return ensureImageFilenameExtension(node.customFilename || node.originalFilename || node.filename || node.title || `AI_Gen_Sketch_${node.id}.png`);
            if (target.kind === 'imageProcessor') return ensureImageFilenameExtension(node.customFilename || node.processorResultFilename || node.filename || node.title || `AI_Gen_ImageProcessor_${node.id}.png`);
            return ensureImageFilenameExtension(node.customFilename || node.originalFilename || node.filename || node.title || `AI_Gen_ImageNode_${node.id}.png`);
        }

        function normalizeCustomImageFilename(filename, currentFilename = '', target = {}) {
            const rawName = String(filename || '').trim();
            if (!rawName) return '';
            const safeName = rawName.replace(/[\\/:*?"<>|]+/g, '_').trim();
            if (!safeName) return '';
            const currentParsed = splitImageFilename(currentFilename || '', 'image', 'png');
            const extension = getImageExtensionFromUrl(getImageTargetUrl(target), currentParsed.ext || 'png');
            const lowerName = safeName.toLowerCase();
            const knownExtension = FOLDER_IMAGE_EXTENSIONS.find(ext => lowerName.endsWith(ext));
            const baseName = (knownExtension ? safeName.slice(0, -knownExtension.length) : safeName)
                .replace(/\.+$/g, '')
                .trim();
            return baseName ? `${baseName}.${extension}` : '';
        }

        function getImageTargetRenameSource(target = {}) {
            const node = state.nodes.find(n => n.id === target.nodeId);
            if (!node) return null;
            if (target.kind === 'preview') {
                const resultIndex = Number(target.resultIndex);
                const res = node.results && node.results[resultIndex];
                if (!res || res.type !== 'image') return null;
                return {
                    node,
                    source: res,
                    resultIndex,
                    isResult: true,
                    url: getImageTargetUrl({ nodeId: node.id, kind: 'preview', resultIndex }),
                    currentFilename: getPreviewResultFilename(res, resultIndex, node.title || '预览')
                };
            }
            const kind = target.kind || node.type || 'image';
            return {
                node,
                source: node,
                resultIndex: null,
                isResult: false,
                url: getImageTargetUrl({ nodeId: node.id, kind }),
                currentFilename: getImageTargetFilename({ nodeId: node.id, kind })
            };
        }

        function renameImageTarget(target = {}, filename = '') {
            const context = getImageTargetRenameSource(target);
            if (!context) return { ok: false, reason: 'missing' };
            const nextFilename = normalizeCustomImageFilename(filename, context.currentFilename, {
                nodeId: context.node.id,
                kind: target.kind || context.node.type || 'image',
                resultIndex: context.resultIndex
            });
            if (!nextFilename) {
                return { ok: false, reason: 'empty', filename: context.currentFilename };
            }
            const previousCustomFilename = context.source.customFilename || '';
            const shouldUpdateTitle = !context.isResult && (context.node.type === 'image' || context.node.type === 'sketch');
            const titleChanged = shouldUpdateTitle && context.node.title !== nextFilename;
            const changed = previousCustomFilename !== nextFilename || titleChanged;
            if (!changed) return { ok: true, changed: false, filename: nextFilename };

            context.source.customFilename = nextFilename;
            if (shouldUpdateTitle) context.node.title = nextFilename;
            const linkedNodeIds = typeof syncAllNodeOrderedReferenceImages === 'function'
                ? syncAllNodeOrderedReferenceImages()
                : [];
            if (typeof markNodeDirty === 'function') markNodeDirty(context.node.id);
            const changedNodeIds = [context.node.id, ...(linkedNodeIds || [])];
            commitCanvasEdit({ changedNodeIds, label: '重命名图片' }, { node: context.node, edges: true });
            if (typeof showToast === 'function') showToast(`图片已重命名为 ${nextFilename}`);
            return { ok: true, changed: true, filename: nextFilename };
        }

        function resolveReferenceImageUrls(refs = [], context = {}) {
            return refs.map(ref => {
                if (!ref || typeof ref === 'string') return ref || '';
                if (ref.type === 'parallel-ref') {
                    if (context.parallelNodeId && ref.parallelNodeId && context.parallelNodeId !== ref.parallelNodeId) return '';
                    if (context.parallelInputRef) {
                        return context.parallelInputRef;
                    }
                    return getNodeOutputImageReference(context.parallelInputNode) || ref;
                }
                if (ref.type === 'folder-image') return ref;
                return ref;
            }).filter(Boolean);
        }

        function getLatestChatAssistantMessage(node) {
            if (!node || node.type !== 'chat' || !Array.isArray(node.messages)) return null;
            for (let i = node.messages.length - 1; i >= 0; i--) {
                if (node.messages[i] && node.messages[i].role === 'ai') return node.messages[i];
            }
            return null;
        }

        function getNodeOutputText(node) {
            if (!node) return '';
            if (node.type === 'text') return (node.content || '').trim();
            if (node.type === 'camera') {
                return (node.generatedPrompt || (typeof generateCameraPrompt === 'function' ? generateCameraPrompt(node) : '') || node.content || '').trim();
            }
            if (node.type === 'chat') {
                const latestAi = getLatestChatAssistantMessage(node);
                if (!latestAi) return '';
                return getPromptDisplayText(normalizeLegacyPromptRefs(latestAi.content || '')).replace(/!\[[^\]]*\]\(([^)]+)\)/g, '').trim();
            }
            return '';
        }

        function sameImageSet(a = [], b = []) {
            if (a.length !== b.length) return false;
            const counts = new Map();
            a.forEach(item => {
                const key = getReferenceImageIdentity(item);
                counts.set(key, (counts.get(key) || 0) + 1);
            });
            for (const item of b) {
                const key = getReferenceImageIdentity(item);
                const count = counts.get(key) || 0;
                if (!count) return false;
                count === 1 ? counts.delete(key) : counts.set(key, count - 1);
            }
            return counts.size === 0;
        }

        function syncNodeOrderedReferenceImagesWithReport(node, options = {}) {
            if (!node || (node.type !== 'ai' && node.type !== 'chat')) return { refs: [], changed: false };
            const rawDirectImages = getNodeReferenceImageUrls(node, {
                inputs: options.inputs,
                includeParallelInputs: options.includeParallelInputs != null ? !!options.includeParallelInputs : node.type === 'ai'
            });
            if (!node.orderedRefImages) {
                node.orderedRefImages = [...rawDirectImages];
                if (node.type === 'ai') {
                    const parallels = node.orderedRefImages.filter(item => item && item.type === 'parallel-ref');
                    const others = node.orderedRefImages.filter(item => !(item && item.type === 'parallel-ref'));
                    node.orderedRefImages = [...parallels, ...others];
                }
                return { refs: node.orderedRefImages, changed: rawDirectImages.length > 0 };
            }

            let changed = false;
            const rawMap = new Map();
            rawDirectImages.forEach(item => {
                const key = getReferenceImageSourceKey(item);
                rawMap.set(key, item);
            });

            const nextOrdered = [];
            const seenKeys = new Set();

            node.orderedRefImages.forEach(oldItem => {
                const key = getReferenceImageSourceKey(oldItem);
                if (rawMap.has(key) && !seenKeys.has(key)) {
                    const newItem = rawMap.get(key);
                    if (
                        oldItem.url !== newItem.url
                        || oldItem.thumb !== newItem.thumb
                        || oldItem[folderPreviewEntry] !== newItem[folderPreviewEntry]
                        || getReferenceImageFilename(oldItem, '') !== getReferenceImageFilename(newItem, '')
                    ) {
                        changed = true;
                    }
                    nextOrdered.push(newItem);
                    seenKeys.add(key);
                } else {
                    changed = true;
                }
            });

            let hasNewImports = false;
            rawDirectImages.forEach(newItem => {
                const key = getReferenceImageSourceKey(newItem);
                if (!seenKeys.has(key)) {
                    nextOrdered.push(newItem);
                    seenKeys.add(key);
                    changed = true;
                    hasNewImports = true;
                }
            });

            if (node.orderedRefImages.length !== nextOrdered.length) {
                changed = true;
            }

            if (hasNewImports && node.type === 'ai') {
                const parallels = nextOrdered.filter(item => item && item.type === 'parallel-ref');
                const others = nextOrdered.filter(item => !(item && item.type === 'parallel-ref'));
                const rearranged = [...parallels, ...others];
                
                let orderChanged = false;
                for (let i = 0; i < rearranged.length; i++) {
                    if (rearranged[i] !== nextOrdered[i]) {
                        orderChanged = true;
                        break;
                    }
                }
                if (orderChanged) {
                    nextOrdered.splice(0, nextOrdered.length, ...rearranged);
                    changed = true;
                }
            }

            node.orderedRefImages = nextOrdered;
            return { refs: node.orderedRefImages, changed: changed };
        }

        function syncNodeOrderedReferenceImages(node, options = {}) {
            return syncNodeOrderedReferenceImagesWithReport(node, options).refs || [];
        }

        function syncAllNodeOrderedReferenceImages(options = {}) {
            if (!window.state || !Array.isArray(state.nodes)) return [];
            const changedIds = [];
            const nodeIdFilter = options.nodeIds ? new Set(options.nodeIds) : null;
            const targets = state.nodes.filter(node => node && (node.type === 'ai' || node.type === 'chat') &&
                (!nodeIdFilter || nodeIdFilter.has(node.id)));
            const inputs = targets.length > 1 ? indexCanvasInputs() : null;
            for (const node of targets) {
                const result = syncNodeOrderedReferenceImagesWithReport(node, {
                    inputs,
                    includeParallelInputs: options.includeParallelInputs != null ? !!options.includeParallelInputs : node.type === 'ai'
                });
                if (result.changed) changedIds.push(node.id);
            }
            if (changedIds.length) markCanvasDependenciesDirty(changedIds);
            return changedIds;
        }

        async function setupImageNodeFromSource(node, src, displaySrc, options = {}) {
            const widthHint = Number(options.origW) || 0;
            const heightHint = Number(options.origH) || 0;
            const info = (widthHint && heightHint)
                ? { width: widthHint, height: heightHint }
                : await loadImageInfo(src);
            const rawThumbBase64 = displaySrc && displaySrc !== src ? displaySrc : await buildCanvasPreviewImage(src);
            const thumbBase64 = rawThumbBase64 && rawThumbBase64 !== src ? rawThumbBase64 : '';
            const w = info.width;
            const h = info.height;
            const size = (options.width && options.height)
                ? { width: options.width, height: options.height }
                : computeImageNodeFastSize(w, h);
            options.assertActive?.();
            Object.assign(node, {
                content: thumbBase64,
                thumb: thumbBase64,
                fullImage: src,
                imageSketch: null,
                imageRef: options.imageRef || '',
                workspaceId: options.workspaceId || '',
                origW: w,
                origH: h,
                width: size.width,
                height: size.height,
                sourceKind: options.sourceKind || node.sourceKind || '',
                sourceQuality: options.sourceQuality || node.sourceQuality || '',
                sourceMime: options.sourceMime || options.mimeType || node.sourceMime || '',
                sourceBytes: Number(options.sourceBytes || options.bytes || node.sourceBytes || 0) || 0,
                cost: options.cost !== undefined ? options.cost : (node.cost || null),
                filename: options.filename || options.originalFilename || node.filename || node.title || '',
                originalFilename: options.originalFilename || options.filename || node.originalFilename || node.title || '',
                customFilename: Object.prototype.hasOwnProperty.call(options, 'customFilename') ? (options.customFilename || '') : '',
                imageAutoFitSignature: getImageAutoFitSignature(thumbBase64 || src, w, h),
                canvasThumbMaxSize: thumbBase64 ? (getCanvasPreviewImageSizeLimit()) : 0,
                fromAutoChain: !!options.fromAutoChain,
                deferRender: !!options.deferRender
            });
        }

        async function createImageNodeFromSource(options) {
            const owner = window.canvasTabs.getActiveTab();
            const prepared = await prepareImageNodeOptions(options);
            if (window.canvasTabs.getActiveTab() !== owner || (options.canInsert && !options.canInsert())) return '';
            return createNode(prepared);
        }

        async function prepareImageNodeOptions(options) {
            const src = options.src;
            const displaySrc = options.displaySrc || '';
            const widthHint = Number(options.origW) || 0;
            const heightHint = Number(options.origH) || 0;
            const info = (widthHint && heightHint)
                ? { width: widthHint, height: heightHint }
                : await loadImageInfo(src);
            const w = info.width;
            const h = info.height;
            const limit = getCanvasPreviewImageSizeLimit();
            const isSmallSource = (w > 0 && w <= limit && h > 0 && h <= limit);
            const rawThumbBase64 = displaySrc && displaySrc !== src ? displaySrc : await buildCanvasPreviewImage(src);
            const thumbBase64 = rawThumbBase64 && (rawThumbBase64 !== src || isSmallSource || (displaySrc && displaySrc !== src)) ? rawThumbBase64 : '';
            const size = (options.width && options.height)
                ? { width: options.width, height: options.height }
                : computeImageNodeFastSize(w, h);
            return {
                x: options.x,
                y: options.y,
                title: options.title || '图片',
                type: 'image',
                content: thumbBase64,
                thumb: thumbBase64,
                fullImage: src,
                origW: w,
                origH: h,
                width: size.width,
                height: size.height,
                imageRef: options.imageRef || '',
                workspaceId: options.workspaceId || '',
                sourceKind: options.sourceKind || '',
                sourceQuality: options.sourceQuality || '',
                sourceMime: options.sourceMime || options.mimeType || '',
                sourceBytes: Number(options.sourceBytes || options.bytes || 0) || 0,
                cost: options.cost != null ? options.cost : null,
                filename: options.filename || options.originalFilename || options.title || '',
                originalFilename: options.originalFilename || options.filename || options.title || '',
                customFilename: options.customFilename || '',
                imageAutoFitSignature: getImageAutoFitSignature(thumbBase64 || src, w, h),
                canvasThumbMaxSize: thumbBase64 ? (getCanvasPreviewImageSizeLimit()) : 0,
                fromAutoChain: !!options.fromAutoChain,
                deferRender: !!options.deferRender
            };
        }

        async function readBodyWithProgress(response, onProgress) {
            if (!response.body) {
                return response.blob();
            }
            const contentLength = response.headers.get('content-length');
            const total = contentLength ? parseInt(contentLength, 10) : 0;
            let reader;
            try {
                reader = response.body.getReader();
            } catch (e) {
                return response.blob();
            }
            
            let loaded = 0;
            const chunks = [];
            while (true) {
                const { done, value } = await reader.read();
                if (done) {
                    break;
                }
                if (value) {
                    chunks.push(value);
                    loaded += value.length;
                    if (typeof onProgress === 'function') {
                        onProgress(loaded, total);
                    }
                }
            }
            return new Blob(chunks, { type: response.headers.get('content-type') || 'image/png' });
        }

        // --- 图片抓取核心：多策略竞速，取最先成功的 ---
        async function fetchImageBlob(url, onProgress = null, skipWorkspace = false) {
            const key = String(url || '');
            if (!key) throw new Error("图片地址为空");
            const cached = window.imageBlobCache.get(key);
            if (cached && cached.value) {
                cached.time = Date.now();
                if (typeof onProgress === 'function') {
                    try {
                        const size = cached.value.size || 0;
                        onProgress(size, size);
                    } catch (e) {}
                }
                return cached.value;
            }
            const workspaceCachedBlob = skipWorkspace ? null : await getCachedWorkspaceImageBlobByUrl(key);
            if (workspaceCachedBlob) {
                if (typeof onProgress === 'function') {
                    try {
                        const size = workspaceCachedBlob.size || 0;
                        onProgress(size, size);
                    } catch (e) {}
                }
                return putLimitedCache(window.imageBlobCache, key, workspaceCachedBlob, IMAGE_BLOB_CACHE_MAX_BYTES, IMAGE_BLOB_CACHE_MAX_ITEMS);
            }
            if (key.startsWith('data:')) {
                try {
                    const res = await fetch(key);
                    if (res.ok) {
                        const blob = await res.blob();
                        if (typeof onProgress === 'function') {
                            onProgress(blob.size, blob.size);
                        }
                        return putLimitedCache(window.imageBlobCache, key, blob, IMAGE_BLOB_CACHE_MAX_BYTES, IMAGE_BLOB_CACHE_MAX_ITEMS);
                    }
                } catch (fetchErr) {}

                // 原生 fetch 遇特殊异常时的极速兜底
                const arr = key.split(',');
                if (arr.length < 2) throw new Error('图片数据格式异常，无法解析');
                const mime = arr[0].match(/:(.*?);/)?.[1] || 'image/png';
                const bstr = atob(arr[1]);
                let n = bstr.length;
                const u8arr = new Uint8Array(n);
                for (let i = 0; i < n; i++) { u8arr[i] = bstr.charCodeAt(i); }
                const blob = new Blob([u8arr], { type: mime });
                if (typeof onProgress === 'function') {
                    onProgress(blob.size, blob.size);
                }
                return putLimitedCache(window.imageBlobCache, key, blob, IMAGE_BLOB_CACHE_MAX_BYTES, IMAGE_BLOB_CACHE_MAX_ITEMS);
            }

            if (key.startsWith('blob:')) {
                try {
                    const res = await fetch(key);
                    if (res.ok) {
                        const blob = await res.blob();
                        if (typeof onProgress === 'function') {
                            onProgress(blob.size, blob.size);
                        }
                        return putLimitedCache(window.imageBlobCache, key, blob, IMAGE_BLOB_CACHE_MAX_BYTES, IMAGE_BLOB_CACHE_MAX_ITEMS);
                    }
                } catch (error) {
                    throw new Error('无法读取原图，请检查图片来源后重试', { cause: error });
                }
                throw new Error('无法读取原图，请检查图片来源后重试');
            }

            const timedFetch = (fetchUrl, timeoutMs) => {
                const ctrl = new AbortController();
                const timer = setTimeout(() => ctrl.abort(), timeoutMs);
                return fetch(fetchUrl, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
            };

            let maxLoaded = 0;
            const handleProgress = (loaded, total) => {
                if (loaded > maxLoaded) {
                    maxLoaded = loaded;
                    if (typeof onProgress === 'function') {
                        onProgress(loaded, total);
                    }
                }
            };

            // 优先直连下载，放宽单次超时至 30s，遇偶发网络抖动自动进行 1 次重试
            let blob = null;
            let lastErr = null;
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    const timeout = attempt === 0 ? 30000 : 45000;
                    const res = await timedFetch(key, timeout);
                    if (res && res.ok) {
                        blob = await readBodyWithProgress(res, handleProgress);
                        if (blob && blob.size > 0) break;
                    } else if (res) {
                        lastErr = new Error(`HTTP ${res.status} ${res.statusText || ''}`);
                    }
                } catch (e) {
                    lastErr = e?.name === 'AbortError' ? new Error('网络下载超时 (30s)') : e;
                }
            }

            if (blob && blob.size > 0) {
                blob = await window.verifiedImageBlob(blob);
                if (!blob) throw new Error('返回内容不是可读取的图片，请重新下载');
                return putLimitedCache(window.imageBlobCache, key, blob, IMAGE_BLOB_CACHE_MAX_BYTES, IMAGE_BLOB_CACHE_MAX_ITEMS);
            }

            // 图片地址可能包含临时授权。仅向原站重试，不把地址交给公共代理。
            const desktop = window.nativeBridge?.isAvailable?.();
            if (desktop) throw (lastErr || new Error('无法获取图片'));
            throw new Error('无法直接读取图片，请打开原图手动保存', { cause: lastErr });
        }

        // 在操作发起时固定原图。缩略图相同也不能合并不同原件，切页后不再反查新画布。
        const actionOriginal = Symbol('actionOriginal');
        function bindImageAction(item, owner = CanvasDocument.active) {
            if (actionOriginal in item) return item;
            const ref = item.imageRef || item.res?.imageRef;
            const entry = ref && owner?.imageResources?.get(ref);
            if (!entry) return item;
            const source = { images: new Map([[ref, entry]]), filePath: owner.filePath || '' };
            const localSourcePath = item.localSourcePath || entry.tempPath || '';
            return { ...item, localSourcePath, [actionOriginal]: { ref, source, entry } };
        }

        async function readImageActionBlob(item) {
            const bound = item[actionOriginal];
            if (!bound) return fetchImageBlob(item.url);
            const blob = await window.readWorkspaceOriginal(bound.ref, bound.source);
            if (!blob) throw new Error('无法读取原图，请检查图片来源后重试');
            return blob;
        }

        function dedupeImageActionItems(items) {
            const seen = new Set();
            const result = [];
            const resolveUniqueFilename = createUniqueFilenameResolver();
            (items || []).forEach((item, index) => {
                if (!item || !item.url) return;
                item = bindImageAction(item);
                const key = item[actionOriginal]?.entry || item.url;
                if (seen.has(key)) return;
                seen.add(key);
                const ext = getImageExtensionFromUrl(item.url, 'png');
                const rawFilename = item.filename || `AI_Gen_${Date.now()}_${index}.${ext}`;
                result.push({
                    ...item,
                    filename: resolveUniqueFilename(rawFilename, item.filename ? { fallbackExt: ext } : { extension: ext })
                });
            });
            return result;
        }

        function getPreviewNodeImageActionItems(target = {}, fallbackUrl = '') {
            const node = state.nodes.find(n => n.id === target.nodeId && n.type === 'preview');
            if (!node || !Array.isArray(node.results)) return [];
            const targetIndex = Number(target.resultIndex);
            if (target.forceSingleImage || node.previewMode === 'focus') {
                const targetItem = getImageTargetItem(target, fallbackUrl);
                return targetItem ? [targetItem] : [];
            }
            return node.results.map((res, index) => {
                if (!res || res.type !== 'image') return null;
                const url = getPreviewResultBestUrl(res);
                if (!url) return null;
                const item = {
                    url,
                    filename: getPreviewResultFilename(res, index, node.title || '预览'),
                    nodeId: node.id,
                    kind: 'preview',
                    resultIndex: index,
                    imageRef: res.imageRef || '',
                    res
                };
                item.localSourcePath = resolveImageItemLocalSourcePath(item);
                return item;
            }).filter(Boolean);
        }

        function getImageMenuItemsForTarget(target = {}, fallbackUrl = '') {
            const shouldUseSelection = !!(
                !target.forceSingleImage &&
                target.kind !== 'lightbox' &&
                target.nodeId &&
                state.selectedNodes &&
                state.selectedNodes.size > 0 &&
                state.selectedNodes.has(target.nodeId)
            );
            if (shouldUseSelection) {
                const selectedItems = getSelectedImageDownloadItems();
                if (selectedItems.length > 0) return selectedItems;
            }
            if (target.kind === 'preview') {
                const previewItems = getPreviewNodeImageActionItems(target, fallbackUrl);
                if (previewItems.length > 0) return previewItems;
            }
            const targetItem = getImageTargetItem(target, fallbackUrl);
            if (targetItem) return [targetItem];
            return fallbackUrl ? [{ url: fallbackUrl, filename: `AI_Gen_${Date.now()}.png` }] : [];
        }

        function getClipboardStagingDirectory() {
            const baseTempDir = (typeof window.getConfiguredDirectoryPath === 'function' ? window.getConfiguredDirectoryPath('tempDirectory') : '')
                || (window.storageConfig && window.storageConfig.tempDirectory)
                || window.__KAGUYA_TEMP_DIR__
                || '';
            return baseTempDir ? `${baseTempDir.replace(/[\\/]+$/, '')}\\staging` : '';
        }

        async function ensureImageItemLocalFilePath(item, index, exists) {
            if (!item) return null;
            let localPath = item.localSourcePath || (typeof resolveImageItemLocalSourcePath === 'function' ? resolveImageItemLocalSourcePath(item) : '');
            if (typeof localPath === 'string' && localPath.trim() && exists?.get(localPath.trim()) !== false) {
                return localPath.trim();
            }
            if (window.nativeBridge && window.nativeBridge.isAvailable() && typeof window.writeBlobToNativePath === 'function') {
                try {
                    const blob = await readImageActionBlob(item);
                    const ext = getImageExtensionFromBlob(blob, 'png');
                    const safeName = ensureImageFilenameExtension(item.filename || `AI_Gen_${Date.now()}_${index}.${ext}`, ext);
                    const stagingDir = getClipboardStagingDirectory();
                    const res = await window.writeBlobToNativePath(blob, safeName, stagingDir, { timeoutMs: 60000, cacheKind: 'clipboard' });
                    if (res && res.path) {
                        item.localSourcePath = res.path;
                        return res.path;
                    }
                } catch (e) {
                    console.warn('[ensureImageItemLocalFilePath] 写入暂存文件失败:', e);
                }
            }
            return null;
        }

        async function copyImagesToClipboard(items, isCurrent) {
            const imageItems = dedupeImageActionItems(items);
            const total = imageItems.length;
            if (!total) {
                showToast('未检测到有效图片');
                return false;
            }
            isCurrent ||= canvasCopySession.begin(false);
            const started = performance.now();
            const finish = (method, count, message) => {
                if (!isCurrent()) return false;
                showToast(message);
                window.debugMonitor?.addLog?.('image', '复制图片', {
                    method, total, count, costMs: Math.round(performance.now() - started)
                });
                return count === total;
            };
            const native = window.nativeBridge?.isAvailable?.();
            showToast(native ? `正在准备 ${total} 张图片并写入剪贴板...` : '正在处理图片并复制...');
            if (native) {
                try {
                    // 宿主会跳过缺失的文件。先整批核对有原件可回读的缓存，避免只复制其中几张。
                    const cached = imageItems.filter(item => item[actionOriginal]?.entry.tempPath).map(item => item.localSourcePath);
                    const exists = cached.length ? await window.checkLocalFilesExist(cached) : null;
                    if (!isCurrent()) return false;
                    const prepared = await Promise.all(imageItems.map((item, index) => ensureImageItemLocalFilePath(item, index, exists)));
                    const paths = prepared.filter(Boolean);
                    if (paths.length) {
                        let bitmapPath = '';
                        if (paths.length === 1 && !/\.(png|jpe?g|bmp)$/i.test(paths[0])) {
                            try {
                                const item = imageItems[prepared.indexOf(paths[0])];
                                const png = await getClipboardPngBlob(item);
                                const result = await window.writeBlobToNativePath(png, `clipboard_bitmap_${Date.now()}.png`, getClipboardStagingDirectory(), { timeoutMs: 30000, cacheKind: 'clipboard' });
                                bitmapPath = result?.path || '';
                            } catch { /* 位图转换失败时仍可以粘贴文件。 */ }
                        }
                        if (!isCurrent()) return false;
                        const result = await window.nativeBridge.request('copyFilesToClipboard', { paths, bitmapPath }, { timeoutMs: 30000 });
                        if (result?.ok) {
                            const count = Number(result.count);
                            if (!Number.isInteger(count) || count < 0 || count > paths.length) {
                                return finish('回执异常', 0, '无法确认复制数量，请检查粘贴结果');
                            }
                            if (count !== total) return finish('系统剪贴板', count, `已复制 ${count}/${total} 张图片，请检查未复制的原图`);
                            return finish('系统剪贴板', count, total === 1 ? '✅ 已成功复制图片到剪贴板' : `✅ 已复制 ${count} 个图片文件到剪贴板`);
                        }
                    }
                } catch {
                    // 系统剪贴板不可用时仍尝试浏览器位图。
                }
            }
            if (!isCurrent()) return false;
            if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
                return finish('不可用', 0, native ? '复制失败，请检查原图和系统剪贴板' : '当前环境不支持复制图片，请下载后使用');
            }
            // 在用户手势内交给浏览器。读图失败与剪贴板拒绝写入要分开提示。
            const blobs = imageItems.map(item => getClipboardPngBlob(item));
            const ready = Promise.allSettled(blobs);
            const write = values => navigator.clipboard.write(values.map(value => new ClipboardItem({ 'image/png': value })));
            try {
                await write(blobs);
            } catch (firstError) {
                const settled = await ready;
                if (!isCurrent()) return false;
                const missing = settled.filter(result => result.status === 'rejected').length;
                if (missing) return finish('读取失败', 0, total === 1 ? '复制失败，无法读取原图，请检查图片来源' : `有 ${missing} 张原图无法读取，本次未复制`);
                try {
                    if (firstError.name === 'NotAllowedError') throw firstError;
                    await write(settled.map(result => result.value));
                } catch (error) {
                    if (error.name === 'NotAllowedError') return finish('权限受限', 0, '剪贴板写入被拒绝，请检查窗口焦点和剪贴板权限');
                    return finish('写入失败', 0, total > 1 ? '未能复制多张图片，请单张复制或下载' : '剪贴板写入失败，请重试或下载图片');
                }
            }
            return finish('浏览器剪贴板', total, total === 1 ? '✅ 已成功复制图片到剪贴板' : `✅ 已复制 ${total} 张图片位图到剪贴板`);
        }

        async function copySelectedNodesFirstImage() {
            const imageItems = getSelectedImageDownloadItems();
            if (imageItems.length > 0) {
                if (!await copyImagesToClipboard(imageItems)) return;
                const copyBtn = document.querySelector('.dock-btn[onclick="copySelectedNodesFirstImage()"]');
                if (copyBtn && window.morphIcon) {
                    window.morphIcon(copyBtn, '<polyline points="20 6 9 17 4 12"/>', 'snappy');
                    setTimeout(() => {
                        window.morphIcon(copyBtn, '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', 'snappy');
                    }, 1500);
                }
            } else {
                showToast("未检测到有效图片");
            }
        }

        function convertBlobToPng(blob) {
            return new Promise((resolve, reject) => {
                if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function') {
                    createImageBitmap(blob).then(bitmap => {
                        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
                        canvas.getContext('2d').drawImage(bitmap, 0, 0);
                        if (typeof bitmap.close === 'function') bitmap.close();
                        return canvas.convertToBlob({ type: 'image/png' });
                    }).then(resolve).catch(() => {
                        convertBlobToPngViaImage(blob).then(resolve, reject);
                    });
                    return;
                }
                convertBlobToPngViaImage(blob).then(resolve, reject);
            });
        }

        function convertBlobToPngViaImage(blob) {
            return new Promise((resolve, reject) => {
                const img = new Image();
                const objUrl = URL.createObjectURL(blob);
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.naturalWidth;
                    canvas.height = img.naturalHeight;
                    canvas.getContext('2d').drawImage(img, 0, 0);
                    canvas.toBlob((pngBlob) => {
                        URL.revokeObjectURL(objUrl);
                        if (pngBlob) resolve(pngBlob);
                        else reject(new Error("Canvas 杞爜澶辫触"));
                    }, 'image/png');
                };
                img.onerror = () => {
                    URL.revokeObjectURL(objUrl);
                    reject(new Error("鍥剧墖娓叉煋澶辫触"));
                };
                img.src = objUrl;
            });
        }

        async function getClipboardPngBlob(item) {
            const key = item.url;
            const cached = !item[actionOriginal] && window.imageClipboardPngCache.get(key);
            if (cached && cached.value) {
                cached.time = Date.now();
                return cached.value;
            }
            const blob = await readImageActionBlob(item);
            const pngBlob = blob.type === 'image/png' ? blob : await convertBlobToPng(blob);
            return item[actionOriginal] ? pngBlob : putLimitedCache(window.imageClipboardPngCache, key, pngBlob, IMAGE_PNG_CACHE_MAX_BYTES, IMAGE_PNG_CACHE_MAX_ITEMS);
        }

        function getDownloadFilenamePrefix() {
            let prefix = storageConfig.cachePath && storageConfig.cachePath.trim() !== ''
                ? storageConfig.cachePath.trim()
                : '';
            if (!prefix) return '';
            prefix = prefix.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');
            return prefix ? `${prefix}_` : '';
        }

        function browserDownloadBlob(blob, filename) {
            const blobUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = sanitizeImageFilename(filename, `AI_Gen_${Date.now()}.png`);
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        }

        async function saveBlobWithConfiguredPath(blob, filename, directory) {
            const safeFilename = ensureImageFilenameExtension(filename, getImageExtensionFromBlob(blob));
            const targetDirectory = (directory || '').trim();
            if (targetDirectory && window.nativeBridge && window.nativeBridge.isAvailable()) {
                return saveBlobToNativePath(blob, safeFilename, targetDirectory);
            }
            browserDownloadBlob(blob, safeFilename);
            return { path: '', browserFallback: true };
        }

        function waitDownloadInterval(ms) {
            return new Promise(resolve => setTimeout(resolve, ms));
        }

        function getSelectedImageDownloadItems({ forClipboard = false } = {}) {
            const urlsToDownload = [];
            const selected = forClipboard ? getNodesToCopyList() : Array.from(state.selectedNodes, id => state.nodes.find(n => n.id === id));
            selected.forEach(node => {
                if (!node) return;
                const id = node.id;
                const processorReady = forClipboard && node.type === 'imageProcessor' &&
                    !node.processorBusy && (node.processorResultUrl || node.imageRef);
                if (['image', 'sketch', 'crop', 'stitch'].includes(node.type) || processorReady) {
                    const url = getNodeOutputImageUrl(node);
                    if (!url) return;
                    const filename = getImageTargetFilename({ nodeId: id, kind: node.type });
                    const imageRef = node.imageRef || '';
                    const item = { url, filename, nodeId: id, kind: node.type, imageRef };
                    item.localSourcePath = resolveImageItemLocalSourcePath(item);
                    urlsToDownload.push(item);
                } else if (node.type === 'preview' && node.results) {
                    if (node.previewMode === 'focus') {
                        // 大图查看模式：仅收集当前正在查看的那 1 张大图
                        const imageItems = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
                        const activeIdx = imageItems.some(item => item.index === node.activePreviewIndex)
                            ? node.activePreviewIndex
                            : (imageItems[0] ? imageItems[0].index : 0);
                        const activeItem = imageItems.find(item => item.index === activeIdx) || imageItems[0];
                        if (activeItem && activeItem.res) {
                            const r = activeItem.res;
                            const url = r.type === 'image' ? getPreviewResultBestUrl(r) : '';
                            if (url) {
                                const filename = getPreviewResultFilename(r, activeItem.index, node.title || '预览');
                                const imageRef = r.imageRef || '';
                                const item = { url, filename, nodeId: id, kind: 'preview', resultIndex: activeItem.index, imageRef, res: r };
                                item.localSourcePath = resolveImageItemLocalSourcePath(item);
                                urlsToDownload.push(item);
                            }
                        }
                    } else {
                        // 网格模式：收集节点内的全部有效图片
                        node.results.forEach((r, i) => {
                            const url = r.type === 'image' ? getPreviewResultBestUrl(r) : '';
                            if (url) {
                                const filename = getPreviewResultFilename(r, i, node.title || '预览');
                                const imageRef = r.imageRef || '';
                                const item = { url, filename, nodeId: id, kind: 'preview', resultIndex: i, imageRef, res: r };
                                item.localSourcePath = resolveImageItemLocalSourcePath(item);
                                urlsToDownload.push(item);
                            }
                        });
                    }
                }
            });
            return urlsToDownload;
        }

        async function downloadImageItems(items, btn = null) {
            let urlsToDownload = dedupeImageActionItems(items);

            if (urlsToDownload.length === 0) {
                showToast("选中的节点中没有可下载的图片");
                return;
            }

            if (btn) { btn.style.opacity = '0.5'; btn.style.pointerEvents = 'none'; }

            const targetDirectory = typeof window.getEffectiveManualDownloadPath === 'function'
                ? window.getEffectiveManualDownloadPath()
                : (storageConfig.manualDownloadPath || '').trim();
            const isNative = !!(targetDirectory && window.nativeBridge && window.nativeBridge.isAvailable());

            // --- 原生极速下载双轨制 ---
            if (isNative) {
                let downloaded = 0;
                let failCount = 0;
                const fallbackItems = [];

                // 1. 尝试对已有本地缓存/原图的文件进行瞬时系统级直拷
                const fastCopyItems = [];
                urlsToDownload.forEach(item => {
                    const localPath = item.localSourcePath || resolveImageItemLocalSourcePath(item);
                    if (localPath) {
                        fastCopyItems.push({ ...item, localSourcePath: localPath });
                    } else {
                        fallbackItems.push(item);
                    }
                });

                if (fastCopyItems.length > 0) {
                    showToast(`正在保存 ${urlsToDownload.length} 张图片...`);
                    try {
                        const copyTasks = fastCopyItems.map(item => ({
                            sourcePath: item.localSourcePath,
                            targetDirectory,
                            filename: item.filename,
                            overwrite: false
                        }));
                        const batchRes = await window.nativeBridge.request('batchCopyLocalFiles', {
                            tasks: copyTasks,
                            targetDirectory,
                            overwrite: false
                        }, { timeoutMs: 60000 });

                        if (batchRes && Array.isArray(batchRes.results)) {
                        fastCopyItems.forEach((item, idx) => {
                            const res = batchRes.results[idx];
                            if (res && res.ok) {
                                    downloaded++;
                                } else {
                                    // 物理文件若被系统清理，回退至通过网络/内存 Blob 重新拉取
                                    fallbackItems.push(fastCopyItems[idx]);
                                }
                            });
                        } else {
                            // 整体批量调用异常，全量回退
                            fallbackItems.push(...fastCopyItems);
                        }
                    } catch (batchErr) {
                        console.warn('[downloadImageItems] 原生批量直拷失败，降级走网络拉取:', batchErr);
                        fallbackItems.push(...fastCopyItems);
                    }
                }

                // 2. 对未命中本地物理缓存的项进行并发写盘（零人为延时）
                if (fallbackItems.length > 0) {
                    const concurrency = Math.min(4, fallbackItems.length);
                    let currentIndex = 0;
                    async function worker() {
                        while (currentIndex < fallbackItems.length) {
                            const item = fallbackItems[currentIndex++];
                            try {
                                const blob = await readImageActionBlob(item);
                                await saveBlobWithConfiguredPath(blob, item.filename, targetDirectory);
                                downloaded++;
                            } catch (err) {
                                console.warn('[downloadImageItems] 原图保存失败', err?.name);
                                failCount++;
                            }
                        }
                    }
                    const workers = Array.from({ length: concurrency }, () => worker());
                    await Promise.all(workers);
                }

                if (btn) { btn.style.opacity = '1'; btn.style.pointerEvents = 'auto'; }
                window.debugMonitor?.addLog?.('image', '保存图片', { total: urlsToDownload.length, count: downloaded });
                showToast(failCount ? `已保存 ${downloaded} 张，${failCount} 张保存失败` : `已保存 ${downloaded} 张图片`,
                    failCount ? 'warning' : 'success');
                return;
            }

            // --- 纯浏览器/无原生路径环境兼容兜底 ---
            showToast(`正在拉取 ${urlsToDownload.length} 张图片...`);
            const results = await Promise.all(urlsToDownload.map(async item => {
                try {
                    return { blob: await readImageActionBlob(item), filename: item.filename };
                } catch {
                    return null;
                }
            }));
            await triggerAllDownloads(results, btn);
        }

        function downloadSelectedNodesImages() {
            return downloadImageItems(getSelectedImageDownloadItems(), document.getElementById('btn-download'));
        }

        async function triggerAllDownloads(results, btn) {
            let downloaded = 0;
            let failCount = results.filter(r => !r).length;
            const targetDirectory = typeof window.getEffectiveManualDownloadPath === 'function'
                ? window.getEffectiveManualDownloadPath()
                : (storageConfig.manualDownloadPath || '').trim();
            const usedNativePath = !!(targetDirectory && window.nativeBridge && window.nativeBridge.isAvailable());

            for (let i = 0; i < results.length; i++) {
                const result = results[i];
                if (!result) continue;
                try {
                    await saveBlobWithConfiguredPath(result.blob, result.filename, targetDirectory);
                    downloaded++;
                } catch (e) {
                    console.warn('下载失败:', e);
                    failCount++;
                }
                // 原生客户端下不需要为了避开浏览器连续下载拦截而人为死等；仅在纯 Web 浏览器模式保留轻微缓冲
                if (!usedNativePath) {
                    await waitDownloadInterval(150);
                }
            }
            if (btn) { btn.style.opacity = '1'; btn.style.pointerEvents = 'auto'; }
            window.debugMonitor?.addLog?.('image', usedNativePath ? '保存图片' : '提交浏览器下载', { total: results.length, count: downloaded });
            const progress = usedNativePath ? `已保存 ${downloaded} 张` : `已向浏览器提交 ${downloaded} 张下载请求`;
            showToast(failCount ? `${progress}，${failCount} 张失败` : progress, failCount ? 'warning' : 'success');
        }

        async function triggerDownload(url, filename, directory) {
            const targetDirectory = (directory || '').trim() || (typeof window.getEffectiveManualDownloadPath === 'function'
                ? window.getEffectiveManualDownloadPath()
                : (storageConfig.manualDownloadPath || '').trim());
            const isNative = !!(targetDirectory && window.nativeBridge && window.nativeBridge.isAvailable());

            // 原生环境优先尝试本地缓存直拷
            if (isNative) {
                const localSourcePath = resolveImageItemLocalSourcePath({ url });
                if (localSourcePath) {
                    try {
                        const copyRes = await window.nativeBridge.request('copyLocalFile', {
                            sourcePath: localSourcePath,
                            targetDirectory,
                            filename,
                            overwrite: false
                        }, { timeoutMs: 30000 });
                        if (copyRes && copyRes.ok) return true;
                    } catch (copyErr) {
                        console.warn('[triggerDownload] 原生直拷失败，降级走 Blob 保存:', copyErr);
                    }
                }
            }

            try {
                const blob = await fetchImageBlob(url);
                await saveBlobWithConfiguredPath(blob, filename, targetDirectory);
                return true;
            } catch (e) {
                console.warn('下载失败，尝试打开原图链接:', e);
                if (!url.startsWith('data:')) {
                    const a = document.createElement('a');
                    a.href = url;
                    a.target = '_blank';
                    a.rel = 'noopener noreferrer';
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                }
                return false;
            }
        }

        async function doDownloadTask(url, filename) {
            const directory = typeof window.getEffectiveManualDownloadPath === 'function'
                ? window.getEffectiveManualDownloadPath()
                : (storageConfig.manualDownloadPath || '').trim();
            const native = directory && window.nativeBridge?.isAvailable();
            const ok = await triggerDownload(url, filename || `AI_Gen_${Date.now()}.png`, directory);
            showToast(ok ? (native ? '图片已保存' : '已向浏览器提交下载请求') : '下载失败，请手动保存原图', ok ? 'success' : 'warning');
        }

        function showImgMenu(screenX, screenY, url, target = {}) {
            rightClickedImgUrl = url;
            rightClickedImageTarget = target || null;
            rightClickedImageItems = dedupeImageActionItems(getImageMenuItemsForTarget(target, url));
            hideMenu(); 
            const menu = document.getElementById('img-context-menu');
            if (!menu) return;
            menu.dataset.imageCount = String(rightClickedImageItems.length || 1);
            
            if (typeof window.renderImageContextMenu === 'function') {
                window.renderImageContextMenu(false, rightClickedImageItems, url, target);
            } else {
                const regenerateItem = menu.querySelector('[data-action="regenerate-img"]');
                if (regenerateItem) {
                    const canShowRegenerate = target && target.kind === 'preview' && typeof canRegeneratePreviewNode === 'function' && canRegeneratePreviewNode(target.nodeId);
                    regenerateItem.style.display = canShowRegenerate ? '' : 'none';
                }

                const hasUrl = !!(url && String(url).trim());
                ['copy-img', 'download-img', 'decompose-layers', 'import-ps-img', 'import-ps-to-doc'].forEach(action => {
                    const item = menu.querySelector(`[data-action="${action}"]`);
                    if (item) {
                        item.style.display = hasUrl ? '' : 'none';
                    }
                });
            }

            menu.style.display = 'block';
            const menuW = menu.offsetWidth || 180;
            const menuH = menu.offsetHeight || 160;
            const x = Math.min(screenX, window.innerWidth - menuW - 8);
            const y = Math.min(screenY, window.innerHeight - menuH - 8);
            menu.style.left = Math.max(8, x) + 'px';
            menu.style.top = Math.max(8, y) + 'px';
        }
        function hideImgMenu() {
            const menu = document.getElementById('img-context-menu');
            if(menu) menu.style.display = 'none';
        }

        document.getElementById('img-context-menu').addEventListener('click', async (e) => {
            const item = e.target.closest('.menu-item');
            if (!item) return;

            if (item.dataset.action === 'expand-img-menu') {
                e.stopPropagation();
                if (typeof window.renderImageContextMenu === 'function') {
                    window.renderImageContextMenu(true, rightClickedImageItems, rightClickedImgUrl, rightClickedImageTarget);
                    const menu = document.getElementById('img-context-menu');
                    if (menu) {
                        const menuH = menu.offsetHeight || 220;
                        const curTop = parseFloat(menu.style.top) || 0;
                        if (curTop + menuH > window.innerHeight - 8) {
                            menu.style.top = Math.max(8, window.innerHeight - menuH - 8) + 'px';
                        }
                    }
                }
                return;
            }

            hideImgMenu();
            
            const action = item.dataset.action;
            const imageItems = rightClickedImageItems.length > 0
                ? rightClickedImageItems
                : dedupeImageActionItems([{ url: rightClickedImgUrl, filename: `AI_Gen_${new Date().getTime()}.png` }]);
            if (action === 'regenerate-img') {
                const target = rightClickedImageTarget || {};
                const targetNodeId = target.nodeId;
                const hasSelected = state.selectedNodes && state.selectedNodes.size > 0;
                const targetIsSelected = targetNodeId && state.selectedNodes && state.selectedNodes.has(targetNodeId);

                // 统一确定目标预览节点列表：若当前右键节点位于多选中且未强制单图，则针对所有选中的预览节点；否则仅针对当前右键节点
                const targetPreviewNodes = (!target.forceSingleImage && hasSelected && targetIsSelected)
                    ? Array.from(state.selectedNodes)
                        .map(id => state.nodes.find(n => n.id === id && n.type === 'preview'))
                        .filter(Boolean)
                    : [state.nodes.find(n => n.id === targetNodeId && n.type === 'preview')].filter(Boolean);

                if (targetPreviewNodes.length === 0) {
                    showToast('当前没有可再次生成的预览节点');
                    return;
                }

                const attempts = targetPreviewNodes.map(node => {
                    const starts = [];
                    const isSingleRegen = node.previewMode === 'focus' || !!target.forceSingleImage;
                    if (isSingleRegen) {
                        // 1. 大图查看模式或灯箱强制单图：仅对当前查看的单图生效 (单图重试，历史记录独立展示)
                        let resultIndex;
                        if (node.id === targetNodeId && target.resultIndex != null && Number.isInteger(Number(target.resultIndex))) {
                            resultIndex = Number(target.resultIndex);
                        } else {
                            const imageItems = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
                            const activeIdx = imageItems.some(item => item.index === node.activePreviewIndex)
                                ? node.activePreviewIndex
                                : (imageItems[0] ? imageItems[0].index : 0);
                            resultIndex = activeIdx;
                        }
                        const finalIndex = (Number.isInteger(resultIndex) && resultIndex >= 0) ? resultIndex : 0;

                        if (typeof regeneratePreviewNode === 'function') {
                            regeneratePreviewNode(node.id, { starts, forceSingleImage: true, replaceResultIndex: finalIndex });
                        }
                    } else {
                        // 2. 网格模式：对节点内的全部图片都生效 (全部重试，历史记录合并展示)
                        regenerateAllPreviewNode(node.id, starts);
                    }
                    return Promise.all(starts).then(results => results.filter(Boolean).length);
                });
                Promise.all(attempts).then(counts => {
                    const total = counts.reduce((a, b) => a + b, 0);
                    if (total) showToast(`已开始再次生成 ${total} 个结果（来自 ${counts.filter(Boolean).length} 个预览节点）`);
                });
            } else if (action === 'copy-img') {
                copyImagesToClipboard(imageItems);
            } else if (action === 'download-img') {
                downloadImageItems(imageItems);
            } else if (action === 'decompose-layers') {
                triggerDecomposeImageLayers(imageItems, rightClickedImageTarget);
            } else if (action === 'import-ps-img') {
                importImagesToPhotoshop(imageItems);
            } else if (action === 'import-ps-to-doc') {
                importImagesToPhotoshopDocument(imageItems);
            }
        });

        function findBanana3DecomposeModel() {
            const all = typeof getAllModels === 'function' ? getAllModels() : [];
            const isGemini = m => String(m?.apiType || '').toLowerCase() === 'gemini';
            if (window.yanzuAdapter?.isYanzuBaseUrl?.(aiConfig?.baseUrl)) {
                const yanzuMatch = all.find(m => String(m?.modelId || m?.id || '').toLowerCase() === 'nano-banana-3' && isGemini(m))
                    || all.find(m => String(m?.modelId || m?.id || '').toLowerCase() === 'nano-banana-3');
                if (yanzuMatch) return yanzuMatch;
            }
            return all.find(m => String(m?.modelId || m?.id || '').toLowerCase() === 'gemini-nano-banana-3' && isGemini(m))
                || all.find(m => String(m?.modelId || m?.id || '').toLowerCase() === 'gemini-nano-banana-3')
                || all.find(m => String(m?.modelId || m?.id || '').toLowerCase().includes('banana-3') && isGemini(m))
                || all.find(m => String(m?.modelId || m?.id || '').toLowerCase().includes('banana-3'))
                || null;
        }

        function triggerDecomposeImageLayers(imageItems = [], target = {}) {
            const banana3 = findBanana3DecomposeModel();
            if (!banana3) {
                showToast('请先在设置 → 模型管理中添加 gemini-nano-banana-3（Gemini 协议）');
                return;
            }
            const firstItem = Array.isArray(imageItems) && imageItems[0] ? imageItems[0] : null;
            const rawNode = target?.nodeId && Array.isArray(state?.nodes)
                ? state.nodes.find(n => n.id === target.nodeId)
                : null;

            let sourceNode = null;
            const newNodes = [];
            if (rawNode && rawNode.type === 'image') {
                sourceNode = rawNode;
            } else if (rawNode && rawNode.type === 'preview') {
                const validImgs = (rawNode.results || []).filter(r => r && r.type === 'image');
                if (validImgs.length <= 1) {
                    sourceNode = rawNode;
                }
            }

            if (!sourceNode) {
                const imgUrl = firstItem?.url || firstItem?.originalUrl || firstItem?.fullImage || '';
                if (!imgUrl && !firstItem?.imageRef) {
                    showToast('未找到可用于拆分图层的图片');
                    return;
                }
                const baseX = rawNode ? (Number(rawNode.x) || 0) + (Number(rawNode.width) || 360) + 72 : 200;
                const baseY = rawNode ? (Number(rawNode.y) || 0) : 200;
                sourceNode = buildCanvasNode({
                    x: baseX,
                    y: baseY,
                    type: 'image',
                    title: firstItem?.filename || '待拆分原图',
                    content: imgUrl,
                    imageRef: firstItem?.imageRef || '',
                    origW: firstItem?.origW || 0,
                    origH: firstItem?.origH || 0,
                    width: 280,
                    height: 280,
                });
                newNodes.push(sourceNode);
            }

            if (!sourceNode) {
                showToast('创建图层拆分源节点失败');
                return;
            }

            const lastParams = typeof getLastAIParams === 'function' ? (getLastAIParams() || {}) : {};
            const preferredSize = ['1K', '2K', '4K'].includes(String(lastParams.imageSize || '').toUpperCase())
                ? String(lastParams.imageSize).toUpperCase()
                : '2K';

            const aiX = (Number(sourceNode.x) || 0) + (Number(sourceNode.width) || Number(sourceNode.w) || 320) + 90;
            const aiY = Number(sourceNode.y) || 0;
            const aiNode = buildCanvasNode({
                x: aiX,
                y: aiY,
                type: 'ai',
                title: '拆分图层',
                model: banana3.id,
                prompt: 'Decompose this image into separate full-canvas aligned layers: Layer 0 as the clean inpainted background, and subsequent transparent RGBA layers for each distinct foreground object.',
                aspectRatio: 'Auto',
                imageSize: preferredSize,
                imageCount: '1',
                imageFormat: 'png',
                imageBackground: 'auto',
                thinking: 'medium',
                grounding: 'off',
                reverseRefEnabled: false,
                compressRefEnabled: false,
            });
            newNodes.push(aiNode);
            insertCanvasGraph(newNodes, [{
                source: sourceNode.id, target: aiNode.id, sourcePort: 'output', targetPort: 'input'
            }]);
            saveLastAIParams(aiNode);
            if (typeof syncNodeOrderedReferenceImages === 'function') {
                syncNodeOrderedReferenceImages(aiNode, { includeParallelInputs: true });
            }
            if (document.getElementById('lightbox')?.classList.contains('show') && typeof window.closeLightbox === 'function') {
                window.closeLightbox();
            }
            markNodeDirty(sourceNode.id);
            markNodeDirty(aiNode.id);
            commitCanvasEdit({}, { edges: true });

            if (typeof generateAIImage === 'function') {
                startCanvasNodeTask(aiNode.id).started.then(ok => {
                    if (ok) showToast('已开始 AI 拆分图层（Nano Banana 3）');
                });
            }
        }

        function copyImageToClipboard(url) {
            return copyImagesToClipboard([{ url, filename: `AI_Gen_${Date.now()}.png` }]);
        }

        function requestImageNavigatorUpdate() {
            if (typeof scheduleNavigatorUpdate === 'function') scheduleNavigatorUpdate();
            else if (typeof updateNavigator === 'function') updateNavigator();
        }

        function requestImageNodeRenderRefresh() {
            if (typeof scheduleRenderNodes === 'function') scheduleRenderNodes({ skipNavigator: true });
            else if (typeof renderNodes === 'function') renderNodes();
            if (typeof scheduleRenderEdgesThrottled === 'function') scheduleRenderEdgesThrottled();
            else if (typeof renderEdges === 'function') renderEdges();
            requestImageNavigatorUpdate();
        }

        function onNodeImageLoad(img) {
            if (img.dataset.loaded) return;
            img.dataset.loaded = "1";
            var c = img.parentElement;
            if (!c) return;
            if (typeof applyImageTransparencyBackground === 'function') {
                applyImageTransparencyBackground(img, c);
            }
            var r = c.querySelector(".img-res-tag");
            var nid = img.dataset.nodeid;
            if (nid) {
                var sn = state.nodes.find(function(x) { return x.id === nid; });
                if (sn && img.naturalWidth && img.naturalHeight) {
                    if (sn.origW && sn.origH) {
                        if (r) {
                            var text = formatResolution(sn.origW, sn.origH, sn.sourceBytes);
                            if (sn.cost != null) text += ' · ￥' + sn.cost;
                            r.textContent = text;
                        }
                    } else {
                        sn.origW = img.naturalWidth;
                        sn.origH = img.naturalHeight;
                        if (r) {
                            var text = formatResolution(sn.origW, sn.origH, sn.sourceBytes);
                            if (sn.cost != null) text += ' · ￥' + sn.cost;
                            r.textContent = text;
                        }
                    }
                    var sourceKey = sn.content || sn.thumb || img.src || '';
                    if (typeof sourceKey === 'string' && sourceKey.startsWith('data:image/')) {
                        sourceKey = sourceKey.slice(0, 32) + ':' + sourceKey.length;
                    }
                    var signature = sourceKey + ':' + sn.origW + 'x' + sn.origH;
                    if (sn.type === 'image' && !sn.imageManualSize && sn.imageAutoFitSignature !== signature) {
                        var ratio = sn.origW / Math.max(sn.origH, 1);
                        var targetLong = 320;
                        var minShort = 120;
                        var nextW = ratio >= 1 ? targetLong : targetLong * ratio;
                        var nextH = ratio >= 1 ? targetLong / ratio : targetLong;
                        var shortEdge = Math.min(nextW, nextH);
                        if (shortEdge < minShort) {
                            var scale = minShort / Math.max(shortEdge, 1);
                            nextW *= scale;
                            nextH *= scale;
                        }
                        sn.width = Math.round(nextW);
                        sn.height = Math.round(nextH);
                        sn.imageAutoFitSignature = signature;
                        markNodeDirty(sn.id);
                        requestImageNodeRenderRefresh();
                        return;
                    }
                    requestImageNavigatorUpdate();
                } else if (sn && r) {
                    var text = formatResolution(sn.origW, sn.origH, sn.sourceBytes);
                    if (sn.cost != null) text += ' · ￥' + sn.cost;
                    r.textContent = text;
                }
            } else if (r && img.naturalWidth) {
                r.textContent = formatResolution(img.naturalWidth, img.naturalHeight);
            }
        }

        const _transparencyCache = new Map();

        function checkImageTransparency(img) {
            if (!img || !img.naturalWidth || !img.naturalHeight) return false;
            const src = img.currentSrc || img.src || '';
            if (src.includes('.jpg') || src.includes('.jpeg') || src.startsWith('data:image/jpeg')) {
                return false;
            }
            const cacheKey = src.length > 256 ? (src.slice(0, 64) + ':' + src.length + ':' + img.naturalWidth + 'x' + img.naturalHeight) : src;
            if (cacheKey && _transparencyCache.has(cacheKey)) {
                return _transparencyCache.get(cacheKey);
            }
            try {
                if (!checkImageTransparency._canvas) {
                    checkImageTransparency._canvas = document.createElement('canvas');
                }
                const canvas = checkImageTransparency._canvas;
                const sampleW = Math.min(32, img.naturalWidth);
                const sampleH = Math.min(32, img.naturalHeight);
                canvas.width = sampleW;
                canvas.height = sampleH;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (!ctx) return false;

                ctx.clearRect(0, 0, sampleW, sampleH);
                ctx.drawImage(img, 0, 0, sampleW, sampleH);

                const imgData = ctx.getImageData(0, 0, sampleW, sampleH);
                const data = imgData.data;
                const len = data.length;
                let hasAlpha = false;
                for (let i = 3; i < len; i += 16) {
                    if (data[i] < 250) {
                        hasAlpha = true;
                        break;
                    }
                }
                if (cacheKey) {
                    if (_transparencyCache.size > 600) _transparencyCache.clear();
                    _transparencyCache.set(cacheKey, hasAlpha);
                }
                return hasAlpha;
            } catch (e) {
                // 跨域受污染时智能容错：对于明确为 PNG/WebP 格式或抠图特征图，优先判定为透明图
                const isLikelyTransparent = src.includes('.png') || src.includes('.webp') || src.startsWith('data:image/png') || src.startsWith('data:image/webp') || /transparent|rembg|segment|cutout/i.test(src);
                if (isLikelyTransparent) {
                    if (cacheKey) _transparencyCache.set(cacheKey, true);
                    return true;
                }
                return false;
            }
        }

        function applyImageTransparencyBackground(img, container) {
            if (!img) return;
            if (img.dataset.transparencyScanned && img.dataset.scannedSrc === img.src) return;
            const target = container || img.closest('.preview-img-frame') || img.closest('.preview-thumb') || img.closest('.full-img-area') || img;
            const nodeEl = img.closest('.node');
            if (!img.complete || !img.naturalWidth) {
                img.addEventListener('load', function onReady() {
                    applyImageTransparencyBackground(img, container);
                }, { once: true });
                return;
            }
            img.dataset.transparencyScanned = "1";
            img.dataset.scannedSrc = img.src || '';
            const hasAlpha = checkImageTransparency(img);
            if (hasAlpha) {
                target.classList.add('kaguya-checkerboard', 'kaguya-has-transparency');
                img.classList.add('kaguya-has-transparency');
                if (nodeEl) nodeEl.classList.add('kaguya-node-has-transparency');
            } else {
                target.classList.remove('kaguya-checkerboard', 'kaguya-has-transparency');
                img.classList.remove('kaguya-has-transparency');
                if (nodeEl && !nodeEl.querySelector('.kaguya-has-transparency')) {
                    nodeEl.classList.remove('kaguya-node-has-transparency');
                }
            }
        }

        function scanAndApplyTransparency(root) {
            const scope = root || document;
            const imgs = scope.querySelectorAll('.node-content-image, .preview-img, .preview-thumb img, #lb-img, #lb-img-bottom');
            imgs.forEach(img => applyImageTransparencyBackground(img));
        }

        function syncCompareImages(wrapper) {
            if (!wrapper) return;
            var imgs = wrapper.querySelectorAll('.compare-layer img');
            if (imgs.length < 2 || !imgs[0].naturalWidth || !imgs[1].naturalWidth) return;
            var boxWidth = wrapper.clientWidth;
            var boxHeight = wrapper.clientHeight;
            if (!boxWidth || !boxHeight) return;

            var ratios = Array.from(imgs).map(function(img) {
                return img.naturalWidth / Math.max(img.naturalHeight, 1);
            });
            var sameHeight = Math.min(boxHeight, boxWidth / ratios[0], boxWidth / ratios[1]);
            var sameWidth = Math.min(boxWidth, boxHeight * ratios[0], boxHeight * ratios[1]);
            var heightArea = sameHeight * sameHeight * (ratios[0] + ratios[1]);
            var widthArea = sameWidth * sameWidth * (1 / ratios[0] + 1 / ratios[1]);
            var useSameWidth = widthArea > heightArea;

            imgs.forEach(function(img, index) {
                if (useSameWidth) {
                    img.style.width = sameWidth + 'px';
                    img.style.height = (sameWidth / ratios[index]) + 'px';
                } else {
                    img.style.height = sameHeight + 'px';
                    img.style.width = (sameHeight * ratios[index]) + 'px';
                }
            });
        }

window.getThumbnail = getThumbnail;
window.buildCanvasPreviewImage = buildCanvasPreviewImage;
window.loadImageInfo = loadImageInfo;
window.computeImageNodeFastSize = computeImageNodeFastSize;
window.prepareImageFileForCanvas = prepareImageFileForCanvas;
window.releaseImportedImageObjectUrls = releaseImportedImageObjectUrls;
window.readFileAsDataURL = readFileAsDataURL;
window.isSupportedImageFileName = isSupportedImageFileName;
window.getMimeTypeFromFileName = getMimeTypeFromFileName;
window.sanitizeFolderFilename = sanitizeFolderFilename;
window.sanitizeImageFilename = sanitizeImageFilename;
window.ensureImageFilenameExtension = ensureImageFilenameExtension;
window.buildFolderImageEntry = buildFolderImageEntry;
window.getFolderNodeImageRefs = getFolderNodeImageRefs;
window.selectFolderForNode = selectFolderForNode;
window.refreshFolderNodeImages = refreshFolderNodeImages;
window.readFolderImageAsDataUrl = readFolderImageAsDataUrl;
window.loadFolderReferenceThumbnail = loadFolderReferenceThumbnail;
window.hasWritableFolderTarget = hasWritableFolderTarget;
window.saveBlobToFolderNode = saveBlobToFolderNode;
window.saveImageResultsToFolderNode = saveImageResultsToFolderNode;
window.isLikelyFullResolutionImageUrl = isLikelyFullResolutionImageUrl;
window.getImageNodeBestUrl = getImageNodeBestUrl;
window.getImageNodeSourceUrl = getImageNodeSourceUrl;
window.getPreviewImageItems = getPreviewImageItems;
window.getPreviewActiveImage = getPreviewActiveImage;
window.getPreviewResultBestUrl = getPreviewResultBestUrl;
window.getPreviewResultFilename = getPreviewResultFilename;
window.getNodeOutputImageUrl = getNodeOutputImageUrl;
window.getNodeOutputImageUrlAsync = getNodeOutputImageUrlAsync;
window.getNodeOutputImageReference = getNodeOutputImageReference;
window.getImageTargetUrl = getImageTargetUrl;
window.getImageTargetFilename = getImageTargetFilename;
window.getImageTargetItem = getImageTargetItem;
window.getReferenceImageUrl = getReferenceImageUrl;
window.getReferenceImageFilename = getReferenceImageFilename;
window.renameImageTarget = renameImageTarget;
window.getReferenceImageIdentity = getReferenceImageIdentity;
window.getImageExtensionFromBlob = getImageExtensionFromBlob;
window.getImageExtensionFromUrl = getImageExtensionFromUrl;
window.buildGeneratedImageFilenameFromReference = buildGeneratedImageFilenameFromReference;
window.createUniqueFilenameResolver = createUniqueFilenameResolver;
window.getNodeReferenceImageUrls = getNodeReferenceImageUrls;
window.syncNodeOrderedReferenceImages = syncNodeOrderedReferenceImages;
window.syncAllNodeOrderedReferenceImages = syncAllNodeOrderedReferenceImages;
window.resolveReferenceImageUrls = resolveReferenceImageUrls;
window.getLatestChatAssistantMessage = getLatestChatAssistantMessage;
window.getNodeOutputText = getNodeOutputText;
window.sameImageSet = sameImageSet;
window.setupImageNodeFromSource = setupImageNodeFromSource;
window.createImageNodeFromSource = createImageNodeFromSource;
window.fetchImageBlob = fetchImageBlob;
window.copyImagesToClipboard = copyImagesToClipboard;
window.copySelectedNodesFirstImage = copySelectedNodesFirstImage;
window.getDownloadFilenamePrefix = getDownloadFilenamePrefix;
window.browserDownloadBlob = browserDownloadBlob;
window.saveBlobWithConfiguredPath = saveBlobWithConfiguredPath;
window.downloadImageItems = downloadImageItems;
window.downloadSelectedNodesImages = downloadSelectedNodesImages;
window.getSelectedImageDownloadItems = getSelectedImageDownloadItems;
window.triggerAllDownloads = triggerAllDownloads;
window.triggerDownload = triggerDownload;
window.doDownloadTask = doDownloadTask;
window.showImgMenu = showImgMenu;
window.hideImgMenu = hideImgMenu;
window.copyImageToClipboard = copyImageToClipboard;
window.onNodeImageLoad = onNodeImageLoad;
window.checkImageTransparency = checkImageTransparency;
window.applyImageTransparencyBackground = applyImageTransparencyBackground;
window.scanAndApplyTransparency = scanAndApplyTransparency;
window.syncCompareImages = syncCompareImages;
