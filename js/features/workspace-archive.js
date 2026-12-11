// === Fast .kagyv workspace archive layer ===
(function initWorkspaceArchiveLayer() {
    const ARCHIVE_MAGIC = 'KGYV';
    const ARCHIVE_VERSION = 1;
    const NATIVE_PATH_READ_AHEAD_BYTES = 4 * 1024 * 1024;
    const NATIVE_PATH_MAX_SLICE_BYTES = 4 * 1024 * 1024;
    const textEncoder = new TextEncoder();
    const textDecoder = new TextDecoder();

    function makeBytes(length) {
        return new Uint8Array(length);
    }

    function decodeBase64Range(base64, offset, length) {
        const clean = String(base64 || '').replace(/^data:[^,]+,/, '');
        const start = Math.max(0, Number(offset) || 0);
        const size = Math.max(0, Number(length) || 0);
        const end = start + size;
        if (!clean || size === 0) return new Uint8Array(0);
        const startGroup = Math.floor(start / 3);
        const endGroup = Math.ceil(end / 3);
        const charStart = startGroup * 4;
        const charEnd = Math.min(clean.length, endGroup * 4);
        const chunk = clean.slice(charStart, charEnd);
        if (!chunk) return new Uint8Array(0);
        const bin = atob(chunk);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const sliceStart = start - startGroup * 3;
        const sliceEnd = sliceStart + size;
        return bytes.slice(sliceStart, sliceEnd);
    }

    function createBase64ArchiveSource(base64, options = {}) {
        const clean = String(base64 || '').replace(/^data:[^,]+,/, '');
        // base64 每 4 字符对应 3 字节，但尾部 '=' 是填充位，必须扣除，否则会高估 1~2 字节
        const padding = (clean.match(/=+$/) || [''])[0].length;
        const size = Number(options.size || 0) || Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
        const source = {
            base64: clean,
            name: options.name || '',
            path: options.path || '',
            handle: options.handle || options.fileHandle || null,
            size,
            async readBytes(offset, length) {
                return decodeBase64Range(clean, offset, length);
            },
            slice(offset, length, mime) {
                return new Blob([decodeBase64Range(clean, offset, length)], { type: mime || 'application/octet-stream' });
            }
        };
        return source;
    }

    function concatByteParts(parts, totalLength) {
        if (parts.length === 1 && parts[0].byteLength === totalLength) return parts[0];
        const bytes = new Uint8Array(totalLength);
        let cursor = 0;
        parts.forEach(part => {
            bytes.set(part, cursor);
            cursor += part.byteLength;
        });
        return bytes;
    }

    function createNativePathArchiveSource(path, options = {}) {
        const normalizedPath = String(path || options.path || '').trim();
        if (!normalizedPath) throw new Error('画布文件路径为空');
        if (!window.nativeBridge || typeof window.nativeBridge.request !== 'function') throw new Error('当前环境不支持本地文件接口');
        
        let source = null;

        source = {
            nativePath: normalizedPath,
            name: options.name || '',
            path: normalizedPath,
            handle: null,
            size: Number(options.size || 0),
            signal: options.signal || null,
            asyncSlices: true,
            _readCache: null,
            async ensureSize() {
                if (this.size > 0) return this.size;
                try {
                    const fileUrl = `/local-file/read?path=${encodeURIComponent(normalizedPath)}`;
                    const response = await fetch(fileUrl, {
                        headers: { 'Range': 'bytes=0-0' },
                        signal: this.signal
                    });
                    if (response.ok || response.status === 206) {
                        const contentRange = response.headers.get('Content-Range');
                        const contentLength = response.headers.get('Content-Length');
                        if (contentRange) {
                            const totalMatch = contentRange.match(/\/(\d+)$/);
                            if (totalMatch) this.size = Number(totalMatch[1]);
                        } else if (contentLength && response.status === 200) {
                            this.size = Number(contentLength);
                        }
                    }
                } catch (err) {
                    console.warn('[ArchiveSource] 同源虚拟接口探测文件大小失败，尝试 RPC 通道:', err);
                }

                if (this.size <= 0) {
                    try {
                        const result = await window.nativeBridge.request('readWorkspaceFileSlice', {
                            path: normalizedPath,
                            offset: 0,
                            length: 1
                        }, { timeoutMs: 10000 });
                        if (Number(result.totalLength || result.size || 0) > 0) {
                            this.size = Number(result.totalLength || result.size || 0);
                        }
                    } catch (rpcErr) {
                        console.warn('[ArchiveSource] RPC 探测文件大小失败:', rpcErr);
                    }
                }
                // 两条通道都拿不到长度时必须显式失败：size 保持 0 会让后续解析误判为“文件损坏”
                if (this.size <= 0) {
                    throw new Error('无法读取画布文件大小，请确认文件存在且未被其他程序占用');
                }
                return this.size;
            },
            async _fetchBytes(offset, length) {
                const start = Math.max(0, Number(offset) || 0);
                const targetLength = Math.max(0, Number(length) || 0);
                if (targetLength === 0) return new Uint8Array(0);

                // 1. 优先尝试本地同源虚拟拦截接口 Range Header + Query 双保险分片请求（零内存全量开销）
                try {
                    const fileUrl = `/local-file/read?path=${encodeURIComponent(normalizedPath)}&offset=${start}&length=${targetLength}&_t=${Date.now()}`;
                    const response = await fetch(fileUrl, {
                        headers: {
                            'Range': `bytes=${start}-${start + targetLength - 1}`
                        },
                        signal: this.signal
                    });
                    if (response.status === 206 || (response.ok && response.status === 200)) {
                        const buffer = await response.arrayBuffer();
                        if (response.status === 200 && buffer.byteLength > targetLength + 512) {
                            console.warn('[ArchiveSource] 虚拟通道返回全文件而非分片，降级尝试 HTTP 端口');
                        } else {
                            const contentRange = response.headers.get('Content-Range');
                            const contentLength = response.headers.get('Content-Length');
                            if (contentRange) {
                                const totalMatch = contentRange.match(/\/(\d+)$/);
                                if (totalMatch) {
                                    this.size = Number(totalMatch[1]);
                                }
                            } else if (contentLength && response.status === 200 && this.size <= 0) {
                                this.size = Number(contentLength);
                            }
                            return new Uint8Array(buffer);
                        }
                    }
                } catch (err) {
                    console.warn('[ArchiveSource] 同源虚拟接口分片读取失败，降级使用本地 HTTP / RPC 通道:', err);
                }

                // 2. 尝试 127.0.0.1 独立 HTTP 端口 Range + Query 请求
                if (window.__KAGUYA_HTTP_PORT__) {
                    try {
                        const fileUrl = `http://127.0.0.1:${window.__KAGUYA_HTTP_PORT__}/local-file/read?path=${encodeURIComponent(normalizedPath)}&offset=${start}&length=${targetLength}&_t=${Date.now()}`;
                        const response = await fetch(fileUrl, {
                            headers: {
                                'X-Kaguya-Token': window.__KAGUYA_HTTP_TOKEN__ || '',
                                'Range': `bytes=${start}-${start + targetLength - 1}`
                            },
                            signal: this.signal
                        });
                        if (response.status === 206 || (response.ok && response.status === 200)) {
                            const buffer = await response.arrayBuffer();
                            if (response.status === 200 && buffer.byteLength > targetLength + 512) {
                                console.warn('[ArchiveSource] HTTP 端口返回全文件而非分片，降级尝试 RPC');
                            } else {
                                return new Uint8Array(buffer);
                            }
                        }
                    } catch (err) {
                        console.warn('[ArchiveSource] 本地 HTTP 分片读取失败，降级使用 RPC 接口:', err);
                    }
                }

                // 3. RPC 备用通道 readWorkspaceFileSlice 分块读取
                const parts = [];
                let readTotal = 0;
                while (readTotal < targetLength) {
                    throwIfArchiveAborted(this.signal);
                    const requestLength = Math.min(NATIVE_PATH_MAX_SLICE_BYTES, targetLength - readTotal);
                    const result = await window.nativeBridge.request('readWorkspaceFileSlice', {
                        path: normalizedPath,
                        offset: start + readTotal,
                        length: requestLength
                    }, { timeoutMs: 300000 });
                    throwIfArchiveAborted(this.signal);
                    const readBytes = Number(result.readBytes || 0);
                    if (Number(result.totalLength || result.size || 0) > 0) this.size = Number(result.totalLength || result.size || 0);
                    if (readBytes <= 0) break;
                    parts.push(decodeBase64Range(result.base64 || '', 0, readBytes));
                    readTotal += readBytes;
                    if (!result.hasMore) break;
                }
                return concatByteParts(parts, readTotal);
            },
            async readBytes(offset, length) {
                const start = Math.max(0, Number(offset) || 0);
                const size = Math.max(0, Number(length) || 0);
                if (size === 0) return new Uint8Array(0);
                if (this.size <= 0 && typeof this.ensureSize === 'function') {
                    await this.ensureSize();
                }
                const cache = this._readCache;
                if (cache && start >= cache.offset && start + size <= cache.offset + cache.bytes.byteLength) {
                    return cache.bytes.slice(start - cache.offset, start - cache.offset + size);
                }
                const remaining = this.size > 0 ? Math.max(0, this.size - start) : Math.max(size, NATIVE_PATH_READ_AHEAD_BYTES);
                const requestLength = Math.min(Math.max(size, NATIVE_PATH_READ_AHEAD_BYTES), remaining || size);
                const bytes = await this._fetchBytes(start, requestLength);
                this._readCache = { offset: start, bytes };
                return bytes.slice(0, size);
            },
            slice(offset, length, mime) {
                return {
                    __kagyvNativePathSlice: true,
                    source: this,
                    offset: Math.max(0, Number(offset) || 0),
                    length: Math.max(0, Number(length) || 0),
                    mime: mime || 'application/octet-stream',
                    size: Math.max(0, Number(length) || 0),
                    async getBlob(signal) {
                        const previousSignal = this.source.signal;
                        if (signal) this.source.signal = signal;
                        try {
                            const bytes = await this.source._fetchBytes(this.offset, this.length);
                            return new Blob([bytes], { type: this.mime });
                        } finally {
                            this.source.signal = previousSignal;
                        }
                    },
                    async arrayBuffer(signal) {
                        return await (await this.getBlob(signal)).arrayBuffer();
                    }
                };
            },
            async getSliceBlob(offset, length, mime) {
                const bytes = await this._fetchBytes(offset, length);
                return new Blob([bytes], { type: mime || 'application/octet-stream' });
            },
            asyncSlices: true
        };
        return source;
    }

    function writeUint16LE(target, offset, value) {
        target[offset] = value & 0xff;
        target[offset + 1] = (value >>> 8) & 0xff;
    }

    function writeUint32LE(target, offset, value) {
        target[offset] = value & 0xff;
        target[offset + 1] = (value >>> 8) & 0xff;
        target[offset + 2] = (value >>> 16) & 0xff;
        target[offset + 3] = (value >>> 24) & 0xff;
    }

    function readUint16LE(bytes, offset = 0) {
        return bytes[offset] | (bytes[offset + 1] << 8);
    }

    function readUint32LE(bytes, offset = 0) {
        return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
    }

    function normalizeArchiveSource(input, options = {}) {
        if (!input) throw new Error('画布文件为空');
        let blob = null;
        let name = options.name || '';
        let path = options.path || '';
        let handle = options.fileHandle || options.handle || null;

        if (typeof input.readBytes === 'function' && typeof input.slice === 'function') {
            const source = input;
            source.name = name || source.name || '';
            source.path = path || source.path || '';
            source.handle = handle || source.handle || null;
            source.size = Number(options.size || source.size || 0);
            return source;
        }

        if (typeof input.base64 === 'string' || typeof input.dataBase64 === 'string') {
            return createBase64ArchiveSource(input.base64 || input.dataBase64, {
                name: name || input.name || '',
                path: path || input.path || '',
                handle,
                size: Number(options.size || input.size || 0)
            });
        }

        if (input instanceof Blob) {
            blob = input;
            name = name || input.name || '';
            path = path || input.path || '';
        } else if (input instanceof ArrayBuffer) {
            blob = new Blob([input], { type: 'application/octet-stream' });
        } else if (ArrayBuffer.isView(input)) {
            blob = new Blob([input], { type: 'application/octet-stream' });
        } else if (input.blob instanceof Blob) {
            blob = input.blob;
            name = name || input.name || input.blob.name || '';
            path = path || input.path || input.blob.path || '';
            handle = handle || input.fileHandle || input.handle || null;
        } else if (input.file instanceof Blob) {
            blob = input.file;
            name = name || input.name || input.file.name || '';
            path = path || input.path || input.file.path || '';
            handle = handle || input.fileHandle || input.handle || null;
        } else if (input.buffer instanceof ArrayBuffer) {
            blob = new Blob([input.buffer], { type: 'application/octet-stream' });
            name = name || input.name || '';
            path = path || input.path || '';
            handle = handle || input.fileHandle || input.handle || null;
        }

        if (!blob) throw new Error('无法识别画布文件来源');
        return {
            blob,
            name,
            path,
            handle,
            size: Number(options.size || input.size || blob.size || 0),
            async readBytes(offset, length) {
                const start = Math.max(0, Number(offset) || 0);
                const end = Math.min(blob.size, start + Math.max(0, Number(length) || 0));
                return new Uint8Array(await blob.slice(start, end).arrayBuffer());
            },
            slice(offset, length, mime) {
                const start = Math.max(0, Number(offset) || 0);
                const end = Math.min(blob.size, start + Math.max(0, Number(length) || 0));
                return blob.slice(start, end, mime || 'application/octet-stream');
            }
        };
    }

    function createArchiveResource(id, mime, blob, extra = {}) {
        const isRealBlob = blob instanceof Blob;
        const isSlice = blob && typeof blob === 'object' && blob.__kagyvNativePathSlice;
        const resourceBlob = isRealBlob ? blob : null;
        return {
            id,
            mime: mime || (resourceBlob ? resourceBlob.type : 'image/png'),
            size: Number((resourceBlob ? resourceBlob.size : 0) || extra.size || 0),
            blob: resourceBlob,
            sliceSource: isSlice ? blob : null,
            url: '',
            ...extra
        };
    }

    function throwIfArchiveAborted(signal) {
        if (typeof window.throwIfWorkspaceImportAborted === 'function') {
            window.throwIfWorkspaceImportAborted(signal);
            return;
        }
        if (signal?.aborted) throw new DOMException('操作已中止', 'AbortError');
    }

    function throwIfWorkspaceSaveAborted(signal) {
        if (signal?.aborted) throw new DOMException('保存已中止', 'AbortError');
    }

    async function parseKagyvArchive(input, options = {}) {
        if (input && input.__kagyvPreindexedArchive && typeof input.metaJson === 'string' && Array.isArray(input.images)) {
            const report = typeof options.onProgress === 'function' ? options.onProgress : null;
            const signal = options.signal || null;
            throwIfArchiveAborted(signal);
            report?.({ stage: 'read-meta', detail: '读取画布元数据...', pct: 35 });
            const meta = JSON.parse(input.metaJson);
            const sourcePath = String(input.path || input.nativePath || options.path || '').trim();
            const sourceName = input.name || options.name || '';
            const sourceSize = Number(input.size || options.size || 0);
            const images = new Map();
            const total = input.images.length;
            for (let i = 0; i < total; i++) {
                const item = input.images[i];
                if (!item || !item.id) continue;
                const mime = item.mime || 'image/png';
                const dataLength = Number(item.length || 0);
                const dataOffset = Number(item.offset || 0);
                images.set(item.id, createArchiveResource(item.id, mime, null, {
                    archiveOffset: dataOffset,
                    archiveSourceName: sourceName,
                    archiveSourcePath: sourcePath,
                    size: dataLength
                }));
            }
            report?.({ stage: 'index-images', detail: `索引图片资源 ${images.size}/${total}`, pct: 75 });
            return {
                meta,
                images,
                source: {
                    name: sourceName,
                    path: sourcePath,
                    nativePath: sourcePath,
                    handle: null,
                    size: sourceSize
                }
            };
        }

        let actualInput = input;

        async function toMemoryBlob(fileObj) {
            // 原生 File/Blob 底层天然支持零拷贝分片读取，直接返回即可，切勿调用 arrayBuffer 开辟巨型堆内存副本
            return fileObj;
        }

        if (actualInput) {
            if (typeof window.File !== 'undefined' && actualInput instanceof File) {
                try {
                    actualInput = await toMemoryBlob(actualInput);
                } catch (err) {
                    console.warn('[Archive] 无法将 File 转换至内存 Blob:', err);
                }
            } else if (typeof actualInput === 'object') {
                if (actualInput.file && typeof window.File !== 'undefined' && actualInput.file instanceof File) {
                    try {
                        actualInput = {
                            ...actualInput,
                            file: await toMemoryBlob(actualInput.file)
                        };
                    } catch (err) {
                        console.warn('[Archive] 无法将 input.file 转换至内存 Blob:', err);
                    }
                }
                if (actualInput.blob && typeof window.File !== 'undefined' && actualInput.blob instanceof File) {
                    try {
                        actualInput = {
                            ...actualInput,
                            blob: await toMemoryBlob(actualInput.blob)
                        };
                    } catch (err) {
                        console.warn('[Archive] 无法将 input.blob 转换至内存 Blob:', err);
                    }
                }
            }
        }

        const source = normalizeArchiveSource(actualInput, options);
        if ((!source.size || source.size <= 0) && typeof source.ensureSize === 'function') {
            await source.ensureSize();
        }
        const report = typeof options.onProgress === 'function' ? options.onProgress : null;
        const signal = options.signal || null;
        if (signal && source && typeof source === 'object') source.signal = signal;
        throwIfArchiveAborted(signal);
        const header = await source.readBytes(0, 10);
        throwIfArchiveAborted(signal);
        if (header.byteLength < 10) throw new Error('不是有效的 .kagyv 文件');
        const magic = String.fromCharCode(header[0], header[1], header[2], header[3]);
        if (magic !== ARCHIVE_MAGIC) throw new Error('不是有效的 .kagyv 文件');
        const version = readUint16LE(header, 4);
        if (version !== ARCHIVE_VERSION) throw new Error('不支持的 .kagyv 版本：' + version);

        const metaLength = readUint32LE(header, 6);
        if (metaLength <= 0 || (source.size > 0 && metaLength > source.size - 10)) throw new Error('画布元数据长度异常');
        report?.({ stage: 'read-meta', detail: '读取画布元数据...', pct: 18 });
        const metaBytes = await source.readBytes(10, metaLength);
        throwIfArchiveAborted(signal);
        const meta = JSON.parse(textDecoder.decode(metaBytes));
        let offset = 10 + metaLength;
        const countBytes = await source.readBytes(offset, 2);
        if (countBytes.byteLength < 2) throw new Error('画布图片资源索引损坏');
        const imageCount = readUint16LE(countBytes, 0);
        offset += 2;

        const images = new Map();
        for (let index = 0; index < imageCount; index++) {
            throwIfArchiveAborted(signal);

            // 极速单次预读头部（1B idLen + id + 1B mimeLen + mime + 4B dataLen），从 5 次频繁 await 骤降至 1 次
            const maxHeaderPeek = Math.min(516, Math.max(16, source.size ? (source.size - offset) : 516));
            const headerBytes = await source.readBytes(offset, maxHeaderPeek);
            if (headerBytes.byteLength < 6) throw new Error('画布图片资源索引损坏');

            let p = 0;
            const idLength = headerBytes[p++];
            if (p + idLength > headerBytes.byteLength) throw new Error('画布图片资源索引损坏');
            const imageId = textDecoder.decode(headerBytes.subarray(p, p + idLength));
            p += idLength;

            const mimeLength = headerBytes[p++];
            if (p + mimeLength > headerBytes.byteLength) throw new Error('画布图片资源索引损坏');
            const mime = textDecoder.decode(headerBytes.subarray(p, p + mimeLength)) || 'image/png';
            p += mimeLength;

            if (p + 4 > headerBytes.byteLength) throw new Error('画布图片资源索引损坏');
            const dataLength = readUint32LE(headerBytes, p);
            p += 4;

            offset += p;
            if (source.size > 0 && offset + dataLength > source.size) throw new Error('画布图片资源数据损坏');

            const resourceData = source.asyncSlices && typeof source.getSliceBlob === 'function'
                ? await source.getSliceBlob(offset, dataLength, mime)
                : source.slice(offset, dataLength, mime);
            const sourcePath = String(source.nativePath || source.path || '').trim();
            images.set(imageId, createArchiveResource(imageId, mime, resourceData, {
                archiveOffset: offset,
                archiveSourceName: source.name || '',
                archiveSourcePath: sourcePath,
                size: dataLength
            }));
            offset += dataLength;

            if (imageCount > 0 && (index % 16 === 0 || index === imageCount - 1)) {
                throwIfArchiveAborted(signal);
                report?.({
                    stage: 'index-images',
                    detail: `索引图片资源 ${index + 1}/${imageCount}`,
                    pct: 20 + Math.floor(((index + 1) / imageCount) * 34)
                });
            }
        }

        return { meta, images, source };
    }

    function getWorkspaceImageResource(imageRef) {
        return imageRef && window.canvasImageResources ? window.canvasImageResources.get(imageRef) : null;
    }

    async function readWorkspaceTempPathBlob(path, mime = 'image/png') {
        const nativePath = String(path || '').trim();
        if (!nativePath) return null;

        // 1. 优先尝试本地 HTTP 流读取（同源拦截器或独立端口），零 Base64 损耗
        try {
            const fileUrl = `/local-file/read?path=${encodeURIComponent(nativePath)}`;
            const response = await fetch(fileUrl);
            if (response.ok) {
                const blob = await response.blob();
                if (blob && blob.size > 0) return blob;
            }
        } catch (err) {}

        if (window.__KAGUYA_HTTP_PORT__) {
            try {
                const fileUrl = `http://127.0.0.1:${window.__KAGUYA_HTTP_PORT__}/local-file/read?path=${encodeURIComponent(nativePath)}`;
                const response = await fetch(fileUrl, {
                    headers: { 'X-Kaguya-Token': window.__KAGUYA_HTTP_TOKEN__ || '' }
                });
                if (response.ok) {
                    const blob = await response.blob();
                    if (blob && blob.size > 0) return blob;
                }
            } catch (err) {}
        }

        // 2. 降级走原生 RPC 接口
        if (!window.nativeBridge || !window.nativeBridge.isAvailable()) return null;
        const result = await window.nativeBridge.request('readFolderImage', { path: nativePath }, { timeoutMs: 300000 });
        if (!result || !result.dataBase64) return null;
        const sourceMime = result.mimeType || mime || 'image/png';
        const response = await fetch(`data:${sourceMime};base64,${result.dataBase64}`);
        return await response.blob();
    }

    function isBinaryLikelyValidImage(bytes) {
        if (!bytes || bytes.byteLength < 4) return false;
        const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        // PNG: 89 50 4E 47
        if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true;
        // JPEG: FF D8 FF
        if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
        // WEBP / RIFF: 'RIFF' ... 'WEBP'
        if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) {
            if (b.byteLength >= 12 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return true;
        }
        // GIF: 'GIF8'
        if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return true;
        // BMP: 'BM'
        if (b[0] === 0x42 && b[1] === 0x4d) return true;
        // AVIF / MP4: ftyp
        if (b.byteLength >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return true;
        return false;
    }

    async function readArchiveSliceBlob(path, offset, length, mime) {
        const start = Math.max(0, Number(offset) || 0);
        const targetLength = Math.max(0, Number(length) || 0);
        if (targetLength === 0) return null;
        let normalizedPath = String(path || '').trim();
        if (!normalizedPath) {
            normalizedPath = String(window.currentCanvasFilePath || window.canvasTabs?.getActiveTab?.()?.filePath || '').trim();
        }
        if (!normalizedPath) return null;

        // 1. 本地同源虚拟拦截接口 Range Header + Query 双保险分片请求（零内存高速通道）
        try {
            const fileUrl = `/local-file/read?path=${encodeURIComponent(normalizedPath)}&offset=${start}&length=${targetLength}&_t=${Date.now()}`;
            const response = await fetch(fileUrl, {
                headers: { 'Range': `bytes=${start}-${start + targetLength - 1}` }
            });
            // 严格验证状态：若返回 206 必定是分片；若返回 200，则响应长度必须精准匹配 targetLength，绝不吞入整包或错误文本
            if (response.status === 206 || (response.ok && response.status === 200)) {
                const buffer = await response.arrayBuffer();
                if (buffer.byteLength > 0) {
                    // 若收到的是 200 OK 且体积明显超出 targetLength（整包回退），拒绝接收
                    if (response.status === 200 && buffer.byteLength > targetLength + 512) {
                        console.warn('[readArchiveSliceBlob] 虚拟通道返回全文件而非分片，降级尝试 HTTP 端口');
                    } else if (isBinaryLikelyValidImage(new Uint8Array(buffer.slice(0, 32)))) {
                        return new Blob([buffer], { type: mime || 'image/png' });
                    }
                }
            }
        } catch (e) {}

        // 2. 本地独立 HTTP 端口 Range + Query 请求
        if (window.__KAGUYA_HTTP_PORT__) {
            try {
                const fileUrl = `http://127.0.0.1:${window.__KAGUYA_HTTP_PORT__}/local-file/read?path=${encodeURIComponent(normalizedPath)}&offset=${start}&length=${targetLength}&_t=${Date.now()}`;
                const response = await fetch(fileUrl, {
                    headers: {
                        'X-Kaguya-Token': window.__KAGUYA_HTTP_TOKEN__ || '',
                        'Range': `bytes=${start}-${start + targetLength - 1}`
                    }
                });
                if (response.status === 206 || (response.ok && response.status === 200)) {
                    const buffer = await response.arrayBuffer();
                    if (buffer.byteLength > 0) {
                        if (response.status === 200 && buffer.byteLength > targetLength + 512) {
                            console.warn('[readArchiveSliceBlob] HTTP 端口返回全文件而非分片，降级尝试 RPC');
                        } else if (isBinaryLikelyValidImage(new Uint8Array(buffer.slice(0, 32)))) {
                            return new Blob([buffer], { type: mime || 'image/png' });
                        }
                    }
                }
            } catch (e) {}
        }

        // 3. 原生 RPC 通道 readWorkspaceFileSlice
        if (window.nativeBridge && window.nativeBridge.isAvailable()) {
            try {
                const parts = [];
                let readTotal = 0;
                while (readTotal < targetLength) {
                    const requestLength = Math.min(NATIVE_PATH_MAX_SLICE_BYTES || 2097152, targetLength - readTotal);
                    const result = await window.nativeBridge.request('readWorkspaceFileSlice', {
                        path: normalizedPath,
                        offset: start + readTotal,
                        length: requestLength
                    }, { timeoutMs: 300000 });
                    const readBytes = Number(result?.readBytes || 0);
                    if (readBytes <= 0) break;
                    parts.push(decodeBase64Range(result.base64 || '', 0, readBytes));
                    readTotal += readBytes;
                    if (!result.hasMore) break;
                }
                if (readTotal > 0) {
                    const bytes = concatByteParts(parts, readTotal);
                    if (isBinaryLikelyValidImage(bytes.subarray(0, 32))) {
                        return new Blob([bytes], { type: mime || 'image/png' });
                    }
                }
            } catch (e) {}
        }

        return null;
    }

    const workspaceBlobPendingPromises = new Map();

    async function getWorkspaceImageBlob(imageRef) {
        if (!imageRef) return null;
        if (workspaceBlobPendingPromises.has(imageRef)) {
            return await workspaceBlobPendingPromises.get(imageRef);
        }
        const promise = (async () => {
            const entry = getWorkspaceImageResource(imageRef);
            if (!entry) return null;
            if (entry.blob instanceof Blob && entry.blob.size > 32) return entry.blob;
            if (entry.data instanceof Blob && entry.data.size > 32) return entry.data;
            if (entry.sliceSource && typeof entry.sliceSource.getBlob === 'function') {
                try {
                    const b = await entry.sliceSource.getBlob();
                    if (b instanceof Blob && b.size > 32) {
                        entry.blob = b;
                        return b;
                    }
                } catch (err) {}
            }
            
            // 归档切片读取（支持路径自动兜底）
            const sourcePath = String(entry.archiveSourcePath || window.currentCanvasFilePath || window.canvasTabs?.getActiveTab?.()?.filePath || '').trim();
            if (sourcePath && Number(entry.archiveOffset) > 0 && Number(entry.size) > 0) {
                try {
                    const sliceBlob = await readArchiveSliceBlob(sourcePath, Number(entry.archiveOffset), Number(entry.size), entry.mime);
                    if (sliceBlob && sliceBlob.size > 32) {
                        entry.blob = sliceBlob;
                        if (!entry.archiveSourcePath) entry.archiveSourcePath = sourcePath;
                        return sliceBlob;
                    }
                } catch (err) {
                    console.warn(`[Archive] 从归档切片直接读取原图失败 (${sourcePath} @ ${entry.archiveOffset}):`, err);
                }
            }
            if (entry.tempPath) {
                try {
                    const tempBlob = await readWorkspaceTempPathBlob(entry.tempPath, entry.mime || entry.sourceMime || 'image/png');
                    if (tempBlob && tempBlob.size > 32) {
                        entry.blob = tempBlob; // 缓存到内存中，避免重复物理读盘
                        return tempBlob;
                    }
                } catch (err) {
                    console.warn(`[Archive] 物理 Temp 图片缓存已清理或无法读取 (${entry.tempPath}):`, err);
                }
            }
            if (entry.data instanceof ArrayBuffer || ArrayBuffer.isView(entry.data)) {
                const tempBlob = new Blob([entry.data], { type: entry.mime || 'image/png' });
                if (tempBlob.size > 32) {
                    entry.blob = tempBlob;
                    return tempBlob;
                }
            }
            if (entry.url && !entry.url.startsWith('blob:')) {
                try {
                    if (typeof fetchImageBlob === 'function') {
                        const tempBlob = await fetchImageBlob(entry.url);
                        if (tempBlob && tempBlob.size > 32) {
                            entry.blob = tempBlob;
                            return tempBlob;
                        }
                    }
                    const response = await fetch(entry.url);
                    if (response.ok) {
                        const tempBlob = await response.blob();
                        if (tempBlob && tempBlob.size > 32) {
                            entry.blob = tempBlob;
                            return tempBlob;
                        }
                    }
                } catch (e) {}
            }
            return null;
        })();

        workspaceBlobPendingPromises.set(imageRef, promise);
        try {
            return await promise;
        } finally {
            workspaceBlobPendingPromises.delete(imageRef);
        }
    }

    function getWorkspaceImageUrl(imageRef) {
        const entry = getWorkspaceImageResource(imageRef);
        if (!entry) return '';
        if (!entry.url) {
            const blob = (entry.blob instanceof Blob && entry.blob.size > 32)
                ? entry.blob
                : ((entry.data instanceof Blob && entry.data.size > 32) ? entry.data : null);
            const sourceBlob = blob || (entry.data && (entry.data instanceof ArrayBuffer || ArrayBuffer.isView(entry.data)) && entry.data.byteLength > 32 ? new Blob([entry.data], { type: entry.mime || 'image/png' }) : null);
            if (!sourceBlob && entry.tempPath && typeof entry.tempPath === 'string') {
                entry.url = `/local-file/read?path=${encodeURIComponent(entry.tempPath)}`;
                return entry.url;
            }
            // 核心自愈升级：若内存中尚无全量 Blob 但具备归档切片索引，直接生成零内存原生流式直读 URL
            const slicePath = String(entry.archiveSourcePath || window.currentCanvasFilePath || window.canvasTabs?.getActiveTab?.()?.filePath || '').trim();
            if (!sourceBlob && slicePath && Number(entry.archiveOffset) > 0 && Number(entry.size) > 0) {
                if (!entry.archiveSourcePath) entry.archiveSourcePath = slicePath;
                entry.url = `/local-file/read?path=${encodeURIComponent(slicePath)}&offset=${entry.archiveOffset}&length=${entry.size}&mime=${encodeURIComponent(entry.mime || 'image/png')}`;
                return entry.url;
            }
            if (!sourceBlob) return '';
            entry.url = URL.createObjectURL(sourceBlob);
            window.canvasBlobUrls = window.canvasBlobUrls || [];
            window.canvasBlobUrls.push(entry.url);
            window.workspaceImageUrlRefCache = window.workspaceImageUrlRefCache || new Map();
            window.workspaceImageUrlRefCache.set(entry.url, imageRef);
        }
        return entry.url;
    }

    function releaseWorkspaceImageUrls(resources = window.canvasImageResources) {
        if (typeof releaseImportedImageObjectUrls === 'function') releaseImportedImageObjectUrls();
        (window.canvasBlobUrls || []).forEach(url => {
            try { URL.revokeObjectURL(url); } catch (e) {}
            if (window.workspaceImageUrlRefCache && window.workspaceImageUrlRefCache.has(url)) {
                window.workspaceImageUrlRefCache.delete(url);
            }
        });
        window.canvasBlobUrls = [];
        if (resources && typeof resources.forEach === 'function') {
            resources.forEach(entry => {
                if (entry && entry.url) {
                    try { URL.revokeObjectURL(entry.url); } catch (e) {}
                    if (window.workspaceImageUrlRefCache && window.workspaceImageUrlRefCache.has(entry.url)) {
                        window.workspaceImageUrlRefCache.delete(entry.url);
                    }
                    entry.url = '';
                }
            });
        }
    }

    function createWorkspaceImageRef(prefix = 'img') {
        return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
    }

    function getWorkspaceImageExtensionFromBlob(blob, fallback = 'png') {
        if (typeof getImageExtensionFromBlob === 'function') return getImageExtensionFromBlob(blob, fallback);
        const type = String(blob?.type || '').toLowerCase();
        if (type.includes('jpeg') || type.includes('jpg')) return 'jpg';
        if (type.includes('webp')) return 'webp';
        if (type.includes('gif')) return 'gif';
        if (type.includes('bmp')) return 'bmp';
        if (type.includes('avif')) return 'avif';
        return fallback || 'png';
    }

    function createTempCacheFilename(ref, blob, filename = '') {
        const ext = getWorkspaceImageExtensionFromBlob(blob, 'png');
        const rawBase = String(filename || ref || 'image').replace(/\.[a-z0-9]{2,5}$/i, '');
        const asciiBase = rawBase
            .replace(/[^a-zA-Z0-9._-]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 64) || 'image';
        return `${asciiBase}_${Date.now().toString(36)}.${ext}`;
    }

    async function stageLocalImageResource(ref, filePath, options = {}) {
        const nativePath = String(filePath || '').trim();
        if (!nativePath || !window.nativeBridge || !window.nativeBridge.isAvailable()) return null;
        try {
            const result = await window.nativeBridge.request('stageLocalImageFile', {
                sourcePath: nativePath,
                filename: options.filename || '',
                ref: ref || ''
            }, { timeoutMs: 30000 });
            if (result && result.stagedPath) {
                return {
                    tempPath: result.stagedPath,
                    mime: result.mimeType || options.mime || 'image/png',
                    size: Number(result.size || 0)
                };
            }
        } catch (e) {
            console.warn('[WorkspaceArchive] stageLocalImageFile 暂存失败:', e);
        }
        return null;
    }

    function getWorkspaceTempStagingDirectory() {
        let base = '';
        if (typeof window.getConfiguredDirectoryPath === 'function') {
            base = window.getConfiguredDirectoryPath('tempDirectory');
        }
        if (!base) {
            base = String(window.storageConfig?.tempDirectory || window.__KAGUYA_TEMP_DIR__ || '').trim();
        }
        if (!base) return '';
        return base.replace(/[\\/]+$/, '') + '\\staging';
    }

    async function cacheWorkspaceImageBlobToTemp(ref, blob, options = {}) {
        let stagingDir = String(options.tempDirectory || '').trim();
        if (!stagingDir) {
            stagingDir = getWorkspaceTempStagingDirectory();
        } else if (!stagingDir.toLowerCase().endsWith('staging')) {
            stagingDir = stagingDir.replace(/[\\/]+$/, '') + '\\staging';
        }
        if (!stagingDir || !(blob instanceof Blob) || !window.nativeBridge || !window.nativeBridge.isAvailable() || typeof saveBlobToNativePath !== 'function') return null;
        const filename = createTempCacheFilename(ref, blob, options.filename || '');
        const result = await saveBlobToNativePath(blob, filename, stagingDir);
        const tempPath = result?.path || result?.filePath || result?.fullPath || '';
        return {
            tempPath,
            tempDirectory: stagingDir,
            tempFilename: result?.name || result?.filename || filename
        };
    }

    async function registerWorkspaceImageBlobFromUrl(url, options = {}) {
        const sourceUrl = String(url || '').trim();
        if (!sourceUrl) return '';
        window.canvasImageResources = window.canvasImageResources || new Map();
        const existingRef = String(options.imageRef || '').trim();
        if (existingRef && window.canvasImageResources.has(existingRef)) return existingRef;
        const blob = options.blob instanceof Blob
            ? options.blob
            : (typeof fetchImageBlob === 'function' ? await fetchImageBlob(sourceUrl, options.onProgress) : await fetch(sourceUrl).then(response => {
                if (!response.ok) throw new Error('无法缓存画布图片资源');
                return response.blob();
            }));
        const ref = existingRef || createWorkspaceImageRef(options.prefix || 'img');
        const entry = createArchiveResource(ref, blob.type || options.mime || 'image/png', blob, {
            originalUrl: sourceUrl,
            filename: options.filename || ''
        });
        window.canvasImageResources.set(ref, entry);
        window.workspaceImageUrlRefCache = window.workspaceImageUrlRefCache || new Map();
        window.workspaceImageUrlRefCache.set(sourceUrl, ref);

        // 异步后台暂存落盘，绝不阻塞主线程导入与 UI 渲染
        if (typeof cacheWorkspaceImageBlobToTemp === 'function' && window.nativeBridge && window.nativeBridge.isAvailable()) {
            cacheWorkspaceImageBlobToTemp(ref, blob, {
                filename: options.filename || '',
                tempDirectory: options.tempDirectory || ''
            }).then(tempInfo => {
                if (tempInfo && tempInfo.tempPath) {
                    entry.tempPath = tempInfo.tempPath;
                }
            }).catch(err => {
                console.warn('生成图片缓存到临时目录失败：', err);
            });
        }
        return ref;
    }

    function uniqueImageSourceUrls(values) {
        const seen = new Set();
        const urls = [];
        (values || []).forEach(value => {
            const url = String(value || '').trim();
            if (!url || seen.has(url)) return;
            seen.add(url);
            urls.push(url);
        });
        return urls;
    }

    function rawImageNodeUrls(node) {
        if (!node) return [];
        return uniqueImageSourceUrls([node.fullImage, node.original, node.content, node.thumb]);
    }

    function rawPreviewResultUrls(result) {
        if (!result) return [];
        return uniqueImageSourceUrls([result.originalUrl, result.fullImage, result.url, result.thumb]);
    }

    function rawNodeOutputUrls(node) {
        if (!node) return [];
        if (node.type === 'image' || node.type === 'sketch') return rawImageNodeUrls(node);
        if (node.type === 'crop') return uniqueImageSourceUrls([node.cropResultUrl, node.fullImage, node.content, node.thumb]);
        if (node.type === 'stitch') return uniqueImageSourceUrls([node.stitchResultUrl, node.fullImage, node.content, node.thumb]);
        if (node.type === 'imageProcessor') return uniqueImageSourceUrls([node.processorResultUrl, node.fullImage, node.content, node.thumb]);
        if (node.type === 'compare') return uniqueImageSourceUrls([node.fullImage, node.content, node.thumb]);
        if (node.type === 'preview' && Array.isArray(node.results)) {
            const imageItems = node.results.filter(result => result && result.type === 'image');
            const active = imageItems.find((_, index) => index === node.activePreviewIndex) || imageItems[0];
            return rawPreviewResultUrls(active);
        }
        return [];
    }

    function addWorkspaceImageJob(jobs, ref, source, nodeInfo = null) {
        if (!ref || !source) return;
        const urls = Array.isArray(source.urls)
            ? uniqueImageSourceUrls(source.urls)
            : uniqueImageSourceUrls([source.url]);
        const nextSource = { ...source, urls, url: urls[0] || '' };
        if (!nextSource.imageRef && urls.length === 0 && !nextSource.blob) return;
        jobs.push({ ref, source: nextSource, nodeInfo });
    }

    function collectWorkspaceImageJobs(nodes) {
        const jobs = [];
        (nodes || []).forEach(node => {
            if (!node) return;
            const isGeneratingNode = !!(node.isGenerating || node.cropResultPending);
            const nodeInfo = { title: node.title || '', type: node.type || '' };
            if (node.type === 'image' || node.type === 'sketch') {
                if (isGeneratingNode && !node.imageRef && !node.fullImage && !node.content) return;
                addWorkspaceImageJob(jobs, 'img_' + node.id, {
                    imageRef: node.imageRef || '',
                    urls: rawImageNodeUrls(node)
                }, nodeInfo);
                return;
            }
            if (node.type === 'preview' && Array.isArray(node.results)) {
                node.results.forEach((result, index) => {
                    if (!result || result.type !== 'image') return;
                    if (result.isGenerating) return;
                    addWorkspaceImageJob(jobs, 'img_' + node.id + '_' + index, {
                        imageRef: result.imageRef || '',
                        urls: rawPreviewResultUrls(result)
                    }, nodeInfo);
                });
                return;
            }
            if (node.type === 'crop' || node.type === 'stitch' || node.type === 'compare' || node.type === 'imageProcessor') {
                if (isGeneratingNode && !node.imageRef && !node.fullImage && !node.content && !node.cropResultUrl && !node.stitchResultUrl && !node.processorResultUrl) return;
                addWorkspaceImageJob(jobs, 'img_' + node.id + '_output', {
                    imageRef: node.imageRef || '',
                    urls: rawNodeOutputUrls(node)
                }, nodeInfo);
            }
        });
        return jobs;
    }

    function getWorkspaceJobKey(job) {
        const source = job && job.source;
        if (!source) return '';
        if (source.imageRef) return 'ref:' + source.imageRef;
        if (Array.isArray(source.urls) && source.urls.length > 0) {
            const realUrls = source.urls.filter(u => u && !u.startsWith('data:image/'));
            if (realUrls.length > 0) return 'url:' + realUrls.join('|');
            return 'url:' + source.urls.join('|') + ':' + (job.ref || '');
        }
        if (source.url) return 'url:' + source.url + (source.url.startsWith('data:') ? (':' + (job.ref || '')) : '');
        if (source.blob) return 'blob:' + (job.ref || Math.random());
        return 'job:' + (job.ref || Math.random());
    }

    async function materializeWorkspaceBlob(blob, mime) {
        if (!(blob instanceof Blob)) return null;
        if (blob.type || !mime) return blob;
        return blob.slice(0, blob.size, mime || 'image/png');
    }

    async function readWorkspaceJobBlobWithFallback(job, signal = null) {
        throwIfWorkspaceSaveAborted(signal);
        const source = job?.source || {};
        let lastError = null;
        if (source.blob instanceof Blob) {
            try {
                return await materializeWorkspaceBlob(source.blob, source.mime);
            } catch (err) {
                lastError = err;
            }
        }
        if (source.imageRef) {
            try {
                const blob = await getWorkspaceImageBlob(source.imageRef);
                throwIfWorkspaceSaveAborted(signal);
                const materialized = await materializeWorkspaceBlob(blob, source.mime);
                if (materialized) return materialized;
            } catch (err) {
                if (err?.name === 'AbortError') throw err;
                lastError = err;
            }
        }
        const urls = Array.isArray(source.urls) && source.urls.length > 0
            ? source.urls
            : uniqueImageSourceUrls([source.url]);
        for (const url of urls) {
            throwIfWorkspaceSaveAborted(signal);
            try {
                if (typeof fetchImageBlob === 'function') {
                    const blob = await fetchImageBlob(url, { signal });
                    throwIfWorkspaceSaveAborted(signal);
                    const materialized = await materializeWorkspaceBlob(blob, source.mime);
                    if (materialized) return materialized;
                    continue;
                }
                const response = await fetch(url, { signal });
                if (!response.ok) throw new Error('无法读取图片资源');
                const blob = await response.blob();
                throwIfWorkspaceSaveAborted(signal);
                const materialized = await materializeWorkspaceBlob(blob, source.mime);
                if (materialized) return materialized;
            } catch (err) {
                if (err?.name === 'AbortError') throw err;
                lastError = err;
            }
        }
        const label = job?.canonical || job?.ref || source.imageRef || '';
        const suffix = lastError?.message ? '：' + lastError.message : '';
        throw new Error('画布图片资源读取失败' + (label ? '（' + label + '）' : '') + suffix);
    }

    async function readWorkspaceJobBlob(job) {
        const source = job.source || {};
        if (source.blob instanceof Blob) return source.blob;
        if (source.imageRef) {
            const blob = await getWorkspaceImageBlob(source.imageRef);
            if (blob) return blob;
            throw new Error('画布图片资源缺失：' + source.imageRef);
        }
        if (source.url) {
            if (typeof fetchImageBlob === 'function') return await fetchImageBlob(source.url);
            const response = await fetch(source.url);
            if (!response.ok) throw new Error('无法读取图片资源');
            return await response.blob();
        }
        throw new Error('图片来源为空');
    }

    async function runLimited(items, limit, worker) {
        const workers = [];
        let nextIndex = 0;
        const count = Math.min(Math.max(1, limit || 1), items.length);
        for (let workerIndex = 0; workerIndex < count; workerIndex++) {
            workers.push((async () => {
                while (nextIndex < items.length) {
                    const currentIndex = nextIndex++;
                    await worker(items[currentIndex], currentIndex);
                }
            })());
        }
        await Promise.all(workers);
    }

    function isPersistableThumbnail(thumb) {
        if (!thumb || typeof thumb !== 'string') return false;
        if (thumb.startsWith('blob:') || thumb.startsWith('http://localhost/local-file/') || thumb.startsWith('http://') || thumb.startsWith('https://')) return false;
        // 允许保留轻量化 DataURL 缩略图（通常 <= 128KB），超大或非 DataURL 返回 false 触发重新压缩生成
        if (thumb.length > 131072) return false;
        return thumb.startsWith('data:image/');
    }

    function sanitizeSafeThumbnail(thumb) {
        if (!thumb || typeof thumb !== 'string') return '';
        if (thumb.startsWith('blob:') || thumb.startsWith('http://localhost/local-file/') || thumb.startsWith('http://') || thumb.startsWith('https://')) return '';
        // 允许保留轻量化缩略图 (< 128KB，WebP 420px 通常仅 10~28KB)，超大 Base64 清空，避免污染 metaJson 导致序列化溢出
        if (thumb.length > 131072) return '';
        if (thumb.startsWith('data:image/')) return thumb;
        return '';
    }

    function createWorkspaceJsonReplacer() {
        const seen = new WeakSet();
        return (key, value) => {
            if (typeof value === 'bigint') return String(value);
            if (typeof value === 'function' || typeof value === 'symbol') return undefined;
            if (value instanceof Error) {
                return {
                    name: value.name || 'Error',
                    message: value.message || '',
                    stack: value.stack || ''
                };
            }
            if (value instanceof Blob) return undefined;
            if (typeof value === 'string') {
                if (value.startsWith('blob:') || value.startsWith('http://localhost/local-file/')) return '';
                if (value.length > 131072 && value.startsWith('data:')) {
                    console.warn(`[WorkspaceArchive] 兜底过滤超大 Base64 数据防止序列化崩溃，key: ${key}, 长度: ${value.length}`);
                    return '';
                }
            }
            if (value && typeof value === 'object') {
                if (value === window || value.nodeType) return undefined;
                if (seen.has(value)) return undefined;
                seen.add(value);
                if (value instanceof Map) return Object.fromEntries(value.entries());
                if (value instanceof Set) return Array.from(value.values());
            }
            return value;
        };
    }

    function clonePlain(value, fallback) {
        try {
            const json = JSON.stringify(value, createWorkspaceJsonReplacer());
            return json ? JSON.parse(json) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    async function ensureNodesHaveThumbnails(nodes, signal) {
        if (!Array.isArray(nodes) || typeof window.buildCanvasPreviewImage !== 'function') return;
        const missingJobs = [];
        for (const node of nodes) {
            if (!node) continue;
            // 1. image / sketch 节点：只要现有缩略图不可安全持久化，就必须生成/重新压缩
            if ((node.type === 'image' || node.type === 'sketch') && !isPersistableThumbnail(node.thumb)) {
                const source = (node.imageRef && typeof getWorkspaceImageUrl === 'function' ? getWorkspaceImageUrl(node.imageRef) : '')
                    || node.fullImage
                    || node.original
                    || (node.content && !node.content.startsWith('blob:') ? node.content : '')
                    || node.imageRef;
                if (source && (typeof source === 'string' || source instanceof Blob)) {
                    missingJobs.push(async () => {
                        try {
                            const thumb = await window.buildCanvasPreviewImage(source, 420);
                            if (thumb && thumb.startsWith('data:image/')) {
                                node.thumb = thumb;
                                node.content = thumb;
                                node.canvasThumbMaxSize = 420;
                            }
                        } catch (e) {}
                    });
                }
            }
            // 2. preview 节点结果列表
            if (node.type === 'preview' && Array.isArray(node.results)) {
                for (let idx = 0; idx < node.results.length; idx++) {
                    const r = node.results[idx];
                    if (r && r.type === 'image' && !isPersistableThumbnail(r.thumb)) {
                        const source = (r.imageRef && typeof getWorkspaceImageUrl === 'function' ? getWorkspaceImageUrl(r.imageRef) : '')
                            || r.url
                            || r.originalUrl
                            || r.fullImage
                            || r.imageRef;
                        if (source && (typeof source === 'string' || source instanceof Blob)) {
                            missingJobs.push(async () => {
                                try {
                                    const thumb = await window.buildCanvasPreviewImage(source, 420);
                                    if (thumb && thumb.startsWith('data:image/')) {
                                        r.thumb = thumb;
                                        r.canvasThumbMaxSize = 420;
                                    }
                                } catch (e) {}
                            });
                        }
                    }
                }
            }
            // 3. crop / stitch / imageProcessor 等工具节点
            if (node.type === 'crop' && !isPersistableThumbnail(node.cropResultThumb)) {
                const source = node.cropResultUrl
                    || (node.imageRef && typeof getWorkspaceImageUrl === 'function' ? getWorkspaceImageUrl(node.imageRef) : '')
                    || node.imageRef;
                if (source) {
                    missingJobs.push(async () => {
                        try {
                            const thumb = await window.buildCanvasPreviewImage(source, 420);
                            if (thumb && thumb.startsWith('data:image/')) {
                                node.cropResultThumb = thumb;
                                node.cropResultThumbMaxSize = 420;
                            }
                        } catch (e) {}
                    });
                }
            }
            if (node.type === 'stitch' && !isPersistableThumbnail(node.stitchResultThumb)) {
                const source = node.stitchResultUrl
                    || (node.imageRef && typeof getWorkspaceImageUrl === 'function' ? getWorkspaceImageUrl(node.imageRef) : '')
                    || node.imageRef;
                if (source) {
                    missingJobs.push(async () => {
                        try {
                            const thumb = await window.buildCanvasPreviewImage(source, 420);
                            if (thumb && thumb.startsWith('data:image/')) {
                                node.stitchResultThumb = thumb;
                                node.stitchResultThumbMaxSize = 420;
                            }
                        } catch (e) {}
                    });
                }
            }
            if (node.type === 'imageProcessor' && !isPersistableThumbnail(node.processorResultThumb)) {
                const source = node.processorResultUrl
                    || (node.imageRef && typeof getWorkspaceImageUrl === 'function' ? getWorkspaceImageUrl(node.imageRef) : '')
                    || node.imageRef;
                if (source) {
                    missingJobs.push(async () => {
                        try {
                            const thumb = await window.buildCanvasPreviewImage(source, 420);
                            if (thumb && thumb.startsWith('data:image/')) {
                                node.processorResultThumb = thumb;
                                node.processorResultThumbMaxSize = 420;
                            }
                        } catch (e) {}
                    });
                }
            }
        }

        if (missingJobs.length > 0) {
            await runLimited(missingJobs, Math.min(8, missingJobs.length), async jobFn => {
                throwIfArchiveAborted(signal);
                await jobFn();
            });
        }
    }

    function sanitizeWorkspaceNodeForArchive(node, refToCanonical) {
        if (!node) return null;
        const meta = { ...node };
        delete meta.isGenerating;
        delete meta.orderedRefImages;
        delete meta.activeGenerationCount;
        delete meta.activeGenerationStartTime;
        delete meta.activeGenerationStarts;
        delete meta.activeGenerationTokens;
        delete meta.cropResultPending;
        delete meta.cropOutputRequested;

        if (meta.thumb) {
            meta.thumb = sanitizeSafeThumbnail(meta.thumb);
        } else if (meta.content && typeof meta.content === 'string' && meta.content.startsWith('data:image/')) {
            const safeContent = sanitizeSafeThumbnail(meta.content);
            if (safeContent) meta.thumb = safeContent;
        }

        if (meta.cropResultThumb) meta.cropResultThumb = sanitizeSafeThumbnail(meta.cropResultThumb);
        if (meta.stitchResultThumb) meta.stitchResultThumb = sanitizeSafeThumbnail(meta.stitchResultThumb);
        if (meta.processorResultThumb) meta.processorResultThumb = sanitizeSafeThumbnail(meta.processorResultThumb);

        if (meta.type === 'image' || meta.type === 'sketch') {
            const ref = refToCanonical['img_' + node.id] || meta.imageRef || '';
            if (ref) meta.imageRef = ref;
            meta.fullImage = '';
            meta.content = meta.thumb || '';
            meta.original = '';
            meta.sourceKind = meta.sourceKind || 'packed';
            meta.sourceQuality = meta.sourceQuality || 'packed';
        } else if (meta.type === 'preview' && Array.isArray(meta.results)) {
            meta.results = meta.results.map((result, index) => {
                if (!result || result.type !== 'image') return result;
                const next = { ...result };
                const ref = refToCanonical['img_' + node.id + '_' + index] || result.imageRef || '';
                if (ref) next.imageRef = ref;
                // 仅清空当前会话的临时 blob: URL 和超长 Base64，保留物理路径与原图 URL 作为双重保险
                if (typeof next.url === 'string' && (next.url.startsWith('blob:') || next.url.startsWith('data:'))) {
                    next.url = '';
                }
                if (typeof next.originalUrl === 'string' && (next.originalUrl.startsWith('blob:') || next.originalUrl.startsWith('data:'))) {
                    next.originalUrl = '';
                }
                if (typeof next.fullImage === 'string' && (next.fullImage.startsWith('blob:') || next.fullImage.startsWith('data:'))) {
                    next.fullImage = '';
                }
                if (next.thumb) next.thumb = sanitizeSafeThumbnail(next.thumb);
                return next;
            });
        } else if (meta.type === 'crop' || meta.type === 'stitch' || meta.type === 'compare' || meta.type === 'imageProcessor') {
            const ref = refToCanonical['img_' + node.id + '_output'] || meta.imageRef || '';
            if (ref) meta.imageRef = ref;
            meta.cropResultUrl = '';
            meta.stitchResultUrl = '';
            meta.processorResultUrl = '';
            meta.fullImage = '';
            meta.content = '';
            meta.original = '';
        }
        return meta;
    }

    function createArchiveHeader(metaBytes, imageCount) {
        const header = makeBytes(10);
        header[0] = 0x4b;
        header[1] = 0x47;
        header[2] = 0x59;
        header[3] = 0x56;
        writeUint16LE(header, 4, ARCHIVE_VERSION);
        writeUint32LE(header, 6, metaBytes.byteLength);
        const countBytes = makeBytes(2);
        writeUint16LE(countBytes, 0, imageCount);
        return [header, metaBytes, countBytes];
    }

    function createResourceHeader(id, mime, size) {
        const idBytes = textEncoder.encode(String(id || ''));
        const mimeBytes = textEncoder.encode(String(mime || 'image/png'));
        if (idBytes.byteLength > 255) throw new Error('图片资源 ID 过长：' + id);
        if (mimeBytes.byteLength > 255) throw new Error('图片 MIME 类型过长：' + mime);
        if (size > 0xffffffff) throw new Error('单个图片资源超过 .kagyv 当前兼容格式上限');
        const header = makeBytes(1 + idBytes.byteLength + 1 + mimeBytes.byteLength + 4);
        let offset = 0;
        header[offset++] = idBytes.byteLength;
        header.set(idBytes, offset);
        offset += idBytes.byteLength;
        header[offset++] = mimeBytes.byteLength;
        header.set(mimeBytes, offset);
        offset += mimeBytes.byteLength;
        writeUint32LE(header, offset, size >>> 0);
        return header;
    }

    function createKagyvArchiveBlob(metaJson, resources) {
        const entries = resources instanceof Map ? Array.from(resources.entries()) : Object.entries(resources || {});
        // 数量字段是 Uint16，可表示 0..65535；用 > 0xffff 判断会让恰好 65536 张的场景溢出归零
        if (entries.length > 0xffff - 1) throw new Error('图片资源数量超过 .kagyv 当前兼容格式上限');
        const metaBytes = textEncoder.encode(JSON.stringify(metaJson || {}, createWorkspaceJsonReplacer()));
        const parts = createArchiveHeader(metaBytes, entries.length);
        entries.forEach(([id, entry]) => {
            const blob = entry.blob instanceof Blob
                ? entry.blob
                : (entry.data instanceof Blob ? entry.data : new Blob([entry.data || new Uint8Array()], { type: entry.mime || 'image/png' }));
            const mime = entry.mime || blob.type || 'image/png';
            const size = blob.size || 0;
            if (size > 0xffffffff) throw new Error('单个图片资源超过 .kagyv 当前兼容格式上限');
            parts.push(createResourceHeader(id, mime, size), blob);
        });
        return new Blob(parts, { type: 'application/octet-stream' });
    }

    function defaultWorkspaceFileName() {
        return '辉夜姬画布_' + new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19) + '.kagyv';
    }

    /**
     * 批量检测本地物理文件是否存在；非原生环境返回 null 以便调用方走常规内存归档路径。
     */
    async function checkLocalFilesExist(paths) {
        const uniquePaths = [];
        const seen = new Set();
        (Array.isArray(paths) ? paths : []).forEach(p => {
            const normalized = typeof p === 'string' ? p.trim() : '';
            if (!normalized || seen.has(normalized)) return;
            seen.add(normalized);
            uniquePaths.push(normalized);
        });
        if (uniquePaths.length === 0) return new Map();
        if (!window.nativeBridge || typeof window.nativeBridge.isAvailable !== 'function' || !window.nativeBridge.isAvailable()) {
            return null;
        }
        try {
            const res = await window.nativeBridge.request('checkFilesExist', { paths: uniquePaths }, { timeoutMs: 15000 });
            if (res && res.exists && typeof res.exists === 'object') {
                const map = new Map();
                uniquePaths.forEach(p => {
                    if (Object.prototype.hasOwnProperty.call(res.exists, p)) {
                        map.set(p, !!res.exists[p]);
                    }
                });
                return map;
            }
        } catch (err) {
            if (!/Unknown native message type/i.test(String(err?.message || err || ''))) {
                console.warn('[WorkspaceArchive] checkFilesExist 调用失败，尝试虚拟文件探测:', err);
            }
        }

        const map = new Map();
        await Promise.all(uniquePaths.map(async p => {
            try {
                const res = await fetch(`/local-file/read?path=${encodeURIComponent(p)}&offset=0&length=1&_t=${Date.now()}`, {
                    headers: { 'Range': 'bytes=0-0' }
                });
                if (res.ok || res.status === 206) {
                    await res.arrayBuffer().catch(() => {});
                    map.set(p, true);
                } else {
                    map.set(p, false);
                }
            } catch (e) {
                map.set(p, false);
            }
        }));
        return map;
    }

    async function isBlobReadable(blob) {
        if (!(blob instanceof Blob)) return false;
        if (blob.size <= 0) return true;
        try {
            await blob.slice(0, 1).arrayBuffer();
            return true;
        } catch (e) {
            return false;
        }
    }

    function invalidateDeadEntryBlobCaches(entry) {
        if (!entry || !window.imageBlobCache) return;
        [entry.url, entry.originalUrl, entry.tempUrl].forEach(u => {
            if (u) window.imageBlobCache.delete(u);
        });
    }

    async function resolveReadableJobBlob(canonical, job, entry, signal) {
        if (entry && entry.blob instanceof Blob) {
            if (await isBlobReadable(entry.blob)) return entry.blob;
            console.warn(`[WorkspaceArchive] 缓存 Blob 已失效 (${canonical})，尝试兜底读取`);
            entry.blob = null;
            invalidateDeadEntryBlobCaches(entry);
        }
        if (entry && entry.data instanceof Blob) {
            if (await isBlobReadable(entry.data)) return entry.data;
            entry.data = null;
            invalidateDeadEntryBlobCaches(entry);
        }
        const fallbackBlob = await readWorkspaceJobBlobWithFallback(job, signal);
        if (fallbackBlob instanceof Blob && await isBlobReadable(fallbackBlob)) {
            return fallbackBlob;
        }
        return null;
    }

    async function buildCurrentWorkspaceArchive(options = {}) {
        const nodes = Array.isArray(window.state?.nodes) ? window.state.nodes : [];
        const edges = Array.isArray(window.state?.edges) ? window.state.edges : [];
        const report = typeof options.onProgress === 'function' ? options.onProgress : null;
        const imageJobs = collectWorkspaceImageJobs(nodes);
        const refToCanonical = {};
        const canonicalByKey = new Map();
        const uniqueJobs = [];

        imageJobs.forEach(job => {
            const key = getWorkspaceJobKey(job);
            if (!key) return;
            let canonical = canonicalByKey.get(key);
            if (!canonical) {
                canonical = job.ref;
                canonicalByKey.set(key, canonical);
                uniqueJobs.push({ ...job, canonical, key });
            }
            refToCanonical[job.ref] = canonical;
        });

        report?.({ stage: 'collect', detail: `扫描到 ${uniqueJobs.length} 项图片资源...`, pct: 8 });
        const resources = new Map();
        const skippedImages = [];
        const signal = options.signal || null;
        let packedBytes = 0;
        let completed = 0;
        await runLimited(uniqueJobs, options.concurrency || 12, async job => {
            throwIfWorkspaceSaveAborted(signal);
            let skipped = false;
            try {
                const entry = (job.source?.imageRef ? getWorkspaceImageResource(job.source.imageRef) : null)
                    || getWorkspaceImageResource(job.canonical)
                    || (job.ref ? getWorkspaceImageResource(job.ref) : null);
                const blob = await resolveReadableJobBlob(job.canonical, job, entry, signal);
                if (!blob) throw new Error('画布图片资源不可读（' + (job.canonical || job.ref || '') + '）');
                throwIfWorkspaceSaveAborted(signal);
                const mime = blob.type || job.source.mime || 'image/png';
                resources.set(job.canonical, createArchiveResource(job.canonical, mime, blob));
                packedBytes += Number(blob.size || 0);
            } catch (err) {
                if (err?.name === 'AbortError') throw err;
                skipped = true;
                skippedImages.push({ ref: job.canonical, reason: err?.message || String(err || '图片读取失败') });
            } finally {
                completed++;
                if (skipped) {
                    Object.keys(refToCanonical).forEach(ref => {
                        if (refToCanonical[ref] === job.canonical) delete refToCanonical[ref];
                    });
                }
                if (completed === uniqueJobs.length || completed % 3 === 0 || skipped) {
                    const skipText = skippedImages.length > 0 ? `，略过 ${skippedImages.length} 张` : '';
                    report?.({
                        stage: 'pack-images',
                        detail: `整理图片资源 ${completed}/${uniqueJobs.length}${skipText}`,
                        pct: 10 + Math.floor((completed / Math.max(uniqueJobs.length, 1)) * 68),
                        bytes: packedBytes,
                        skippedImages: skippedImages.length,
                        currentRef: job.canonical,
                        nodeInfo: job.nodeInfo
                    });
                }
            }
        });

        await ensureNodesHaveThumbnails(nodes, signal);
        const metaNodes = nodes.map(node => sanitizeWorkspaceNodeForArchive(node, refToCanonical));

        // 同步规范化 imageRef 回当前活动节点（单一真实源 SSOT），确保连续保存、撤回或后续大图查看时通道畅通
        nodes.forEach(node => {
            if (!node) return;
            if (node.type === 'image' || node.type === 'sketch') {
                const ref = refToCanonical['img_' + node.id];
                if (ref) node.imageRef = ref;
            } else if (node.type === 'preview' && Array.isArray(node.results)) {
                node.results.forEach((result, index) => {
                    if (result && result.type === 'image') {
                        const ref = refToCanonical['img_' + node.id + '_' + index];
                        if (ref) result.imageRef = ref;
                    }
                });
            } else if (node.type === 'crop' || node.type === 'stitch' || node.type === 'compare' || node.type === 'imageProcessor') {
                const ref = refToCanonical['img_' + node.id + '_output'];
                if (ref) node.imageRef = ref;
            }
        });

        const metaJson = {
            v: 1,
            app: '辉夜姬.Canvas',
            ts: new Date().toISOString(),
            canvas: {
                zoom: window.state?.zoom || 1,
                panX: window.state?.panX || 0,
                panY: window.state?.panY || 0
            },
            nodes: metaNodes,
            edges: edges.map(edge => ({ ...edge })),
            history: [],
            skippedImages: skippedImages.map(item => ({ ...item }))
        };
        report?.({ stage: 'write-blob', detail: '生成画布归档...', pct: 86, bytes: packedBytes });
        const blob = createKagyvArchiveBlob(metaJson, resources);
        return {
            blob,
            filename: options.filename || window.currentCanvasFileName || defaultWorkspaceFileName(),
            size: blob.size,
            meta: metaJson,
            resources,
            refToCanonical,
            skippedImages
        };
    }

    async function buildWorkspaceSaveManifest(options = {}) {
        const nodes = Array.isArray(window.state?.nodes) ? window.state.nodes : [];
        const edges = Array.isArray(window.state?.edges) ? window.state.edges : [];
        const report = typeof options.onProgress === 'function' ? options.onProgress : null;
        const signal = options.signal || null;
        const imageJobs = collectWorkspaceImageJobs(nodes);
        const refToCanonical = {};
        const canonicalByKey = new Map();
        const uniqueJobs = [];

        imageJobs.forEach(job => {
            const key = getWorkspaceJobKey(job);
            if (!key) return;
            let canonical = canonicalByKey.get(key);
            if (!canonical) {
                canonical = job.source?.imageRef || job.ref;
                canonicalByKey.set(key, canonical);
                uniqueJobs.push({ ...job, canonical, key });
            }
            refToCanonical[job.ref] = canonical;
        });

        report?.({ stage: 'collect', detail: `正在扫描 ${uniqueJobs.length} 项图片资源清单...`, pct: 10 });

        const jobMetaList = uniqueJobs.map(job => {
            const canonical = job.canonical;
            const entry = (job.source?.imageRef ? getWorkspaceImageResource(job.source.imageRef) : null)
                || getWorkspaceImageResource(canonical)
                || (job.ref ? getWorkspaceImageResource(job.ref) : null);
            const sliceSourcePath = (entry && typeof entry.archiveSourcePath === 'string' && Number(entry.archiveOffset) > 0 && Number(entry.size) > 0)
                ? entry.archiveSourcePath.trim()
                : '';
            const tempFilePath = (entry && typeof entry.tempPath === 'string') ? entry.tempPath.trim() : '';
            const rawLocalDirectPath = (typeof resolveImageItemLocalSourcePath === 'function')
                ? String(resolveImageItemLocalSourcePath(job?.source || job) || '').trim()
                : '';
            const localDirectPath = (rawLocalDirectPath && /^[a-zA-Z]:[\\/]/.test(rawLocalDirectPath)) ? rawLocalDirectPath : '';
            return { job, canonical, entry, sliceSourcePath, tempFilePath, localDirectPath };
        });

        const candidatePaths = [];
        jobMetaList.forEach(item => {
            if (item.sliceSourcePath) candidatePaths.push(item.sliceSourcePath);
            if (item.tempFilePath) candidatePaths.push(item.tempFilePath);
            if (item.localDirectPath) candidatePaths.push(item.localDirectPath);
        });
        const existsMap = await checkLocalFilesExist(candidatePaths);
        const pathExistsOnDisk = p => {
            if (!p) return false;
            if (!(existsMap instanceof Map)) return true;
            return existsMap.get(p) === true;
        };

        const resources = [];
        const skippedImages = [];
        let completed = 0;

        await runLimited(jobMetaList, options.concurrency || 16, async (metaItem) => {
            throwIfWorkspaceSaveAborted(signal);
            const { job, canonical, sliceSourcePath, tempFilePath, localDirectPath } = metaItem;
            let entry = metaItem.entry;
            let resourceItem = null;
            let skipped = false;

            try {
                const hasValidSlice = !!(sliceSourcePath && pathExistsOnDisk(sliceSourcePath));
                const hasValidTempFile = !!(tempFilePath && pathExistsOnDisk(tempFilePath));
                if (tempFilePath && !hasValidTempFile && entry && existsMap instanceof Map) {
                    entry.tempPath = '';
                }
                const validLocalDirectPath = (localDirectPath && pathExistsOnDisk(localDirectPath)) ? localDirectPath : '';

                // 1. 检查是否已有切片引用 (来自原打开的 .kagyv 文件且源文件仍在磁盘上)
                if (hasValidSlice) {
                    resourceItem = {
                        id: canonical,
                        mime: entry.mime || 'image/png',
                        sourceType: 'slice',
                        sourcePath: sliceSourcePath,
                        offset: Number(entry.archiveOffset),
                        length: Number(entry.size)
                    };
                }
                // 2. 检查是否有本地临时缓存路径 (物理文件存在)
                else if (hasValidTempFile) {
                    resourceItem = {
                        id: canonical,
                        mime: entry.mime || 'image/png',
                        sourceType: 'file',
                        sourcePath: tempFilePath
                    };
                    if (entry && canonical && window.canvasImageResources) {
                        window.canvasImageResources.set(canonical, entry);
                    }
                }
                // 3. 极速直通：检查是否原本就对应本地磁盘物理文件（如导入本地图片、下载目录原图等，免除无意义的 HTTP 读写与二次落盘）
                else if (validLocalDirectPath) {
                    resourceItem = {
                        id: canonical,
                        mime: entry?.mime || job?.source?.mime || 'image/png',
                        sourceType: 'file',
                        sourcePath: validLocalDirectPath
                    };
                    if (entry) {
                        entry.tempPath = validLocalDirectPath;
                        if (canonical && window.canvasImageResources) {
                            window.canvasImageResources.set(canonical, entry);
                        }
                    }
                }
                // 4. 原文件已被删除或内存 Blob / Data / URL 需要重新落盘或转 Base64
                else {
                    const blob = await resolveReadableJobBlob(canonical, job, entry, signal);

                    if (blob instanceof Blob) {
                        // 优先尝试落盘到临时目录以实现零内存占用直拷
                        let tempInfo = null;
                        if (typeof cacheWorkspaceImageBlobToTemp === 'function') {
                            try {
                                tempInfo = await cacheWorkspaceImageBlobToTemp(canonical, blob, {
                                    filename: job.source?.filename || ''
                                });
                            } catch (e) {
                                console.warn('[WorkspaceArchive] cacheWorkspaceImageBlobToTemp 失败:', e);
                            }
                        }

                        const validStagedPath = (tempInfo && typeof tempInfo.tempPath === 'string') ? tempInfo.tempPath.trim() : '';

                        if (validStagedPath) {
                            if (entry) {
                                entry.tempPath = validStagedPath;
                            } else {
                                entry = createArchiveResource(canonical, blob.type || 'image/png', blob, {
                                    tempPath: validStagedPath
                                });
                                window.canvasImageResources = window.canvasImageResources || new Map();
                                window.canvasImageResources.set(canonical, entry);
                            }
                            resourceItem = {
                                id: canonical,
                                mime: blob.type || entry?.mime || 'image/png',
                                sourceType: 'file',
                                sourcePath: validStagedPath,
                                isAppStagedTemp: true
                            };
                        } else {
                            // 在 Native 桌面客户端环境下，绝对严禁将超大 Base64 内联至 manifest 传给 postMessage，否则必报 Invalid string length
                            if (window.nativeBridge && window.nativeBridge.isAvailable()) {
                                throw new Error(`图片暂存落盘失败 (${canonical})，请检查磁盘空间或临时目录配置`);
                            }
                            // 纯 Web / 浏览器端环境（无 nativeBridge）才允许使用 Base64 内存流
                            const base64 = typeof blobToBase64 === 'function' ? await blobToBase64(blob) : await new Promise((res, rej) => {
                                const fr = new FileReader();
                                fr.onload = () => res(fr.result);
                                fr.onerror = rej;
                                fr.readAsDataURL(blob);
                            });
                            resourceItem = {
                                id: canonical,
                                mime: blob.type || entry?.mime || 'image/png',
                                sourceType: 'base64',
                                dataBase64: base64
                            };
                        }
                    }
                }

                if (resourceItem) {
                    if ((resourceItem.sourceType === 'file' || resourceItem.sourceType === 'slice') && (!resourceItem.sourcePath || typeof resourceItem.sourcePath !== 'string' || !resourceItem.sourcePath.trim())) {
                        throw new Error(`资源物理路径为空 (${canonical})`);
                    }
                    resources.push(resourceItem);
                    if (entry && window.canvasImageResources) {
                        window.canvasImageResources.set(canonical, entry);
                    }
                } else {
                    skipped = true;
                    skippedImages.push({ ref: canonical, reason: '未找到图片数据来源' });
                }
            } catch (err) {
                if (err?.name === 'AbortError') throw err;
                skipped = true;
                skippedImages.push({ ref: canonical, reason: err?.message || String(err || '图片资源准备失败') });
            } finally {
                completed++;
                if (skipped) {
                    Object.keys(refToCanonical).forEach(ref => {
                        if (refToCanonical[ref] === canonical) delete refToCanonical[ref];
                    });
                }
                if (completed === uniqueJobs.length || completed % 5 === 0 || skipped) {
                    const skipText = skippedImages.length > 0 ? `，略过 ${skippedImages.length} 张` : '';
                    report?.({
                        stage: 'pack-manifest',
                        detail: `整理资源清单 ${completed}/${uniqueJobs.length}${skipText}`,
                        pct: 10 + Math.floor((completed / Math.max(uniqueJobs.length, 1)) * 40),
                        skippedImages: skippedImages.length,
                        currentRef: canonical,
                        nodeInfo: job.nodeInfo
                    });
                }
            }
        });

        await ensureNodesHaveThumbnails(nodes, signal);
        const metaNodes = nodes.map(node => sanitizeWorkspaceNodeForArchive(node, refToCanonical));

        // 同步规范化 imageRef 回当前活动节点（单一真实源 SSOT），确保连续保存、撤回或后续大图查看时通道畅通
        nodes.forEach(node => {
            if (!node) return;
            if (node.type === 'image' || node.type === 'sketch') {
                const ref = refToCanonical['img_' + node.id];
                if (ref) node.imageRef = ref;
            } else if (node.type === 'preview' && Array.isArray(node.results)) {
                node.results.forEach((result, index) => {
                    if (result && result.type === 'image') {
                        const ref = refToCanonical['img_' + node.id + '_' + index];
                        if (ref) result.imageRef = ref;
                    }
                });
            } else if (node.type === 'crop' || node.type === 'stitch' || node.type === 'compare' || node.type === 'imageProcessor') {
                const ref = refToCanonical['img_' + node.id + '_output'];
                if (ref) node.imageRef = ref;
            }
        });

        const metaJson = {
            v: 1,
            app: '辉夜姬.Canvas',
            ts: new Date().toISOString(),
            canvas: {
                zoom: window.state?.zoom || 1,
                panX: window.state?.panX || 0,
                panY: window.state?.panY || 0
            },
            nodes: metaNodes,
            edges: edges.map(edge => ({ ...edge })),
            history: [],
            skippedImages: skippedImages.map(item => ({ ...item }))
        };

        const cleanStagedPaths = [];
        resources.forEach(res => {
            if (res.sourceType === 'file' && res.sourcePath && res.isAppStagedTemp === true) {
                cleanStagedPaths.push(res.sourcePath);
            }
        });

        return {
            filename: options.filename || window.currentCanvasFileName || defaultWorkspaceFileName(),
            metaJson,
            resources,
            cleanStagedPaths,
            skippedImages,
            refToCanonical
        };
    }

    function normalizeImportedWorkspaceNode(metaNode) {
        const node = { ...(metaNode || {}) };

        // 1. 基础身份与坐标保全
        if (!node.id || typeof node.id !== 'string') {
            node.id = 'node_' + Math.random().toString(36).slice(2, 11) + '_' + Date.now().toString(36).slice(4);
        }
        node.type = String(node.type || 'text').trim() || 'text';
        node.x = Number.isFinite(Number(node.x)) ? Number(node.x) : 0;
        node.y = Number.isFinite(Number(node.y)) ? Number(node.y) : 0;

        // 默认尺寸兜底保障，杜绝宽高为 0/NaN 导致布局坍塌与连线端点重叠
        const defaultSizes = {
            ai: { w: 560, h: 570 },
            preview: { w: 380, h: 300 },
            chat: { w: 500, h: 460 },
            parallel: { w: 200, h: 180 },
            folder: { w: 340, h: 200 },
            compare: { w: 400, h: 340 },
            crop: { w: 420, h: 390 },
            stitch: { w: 360, h: 310 },
            imageProcessor: { w: 760, h: 460 },
            sketch: { w: 320, h: 240 },
            camera: { w: 360, h: 730 },
            image: { w: 300, h: 300 },
            group: { w: 400, h: 300 },
            text: { w: 240, h: 120 }
        };
        const fallback = defaultSizes[node.type] || { w: 200, h: 150 };
        const parsedW = Number(node.width);
        const parsedH = Number(node.height);
        node.width = (Number.isFinite(parsedW) && parsedW > 0) ? parsedW : fallback.w;
        node.height = (Number.isFinite(parsedH) && parsedH > 0) ? parsedH : fallback.h;

        // 2. 清理所有运行态与临时锁定标记，防止导入后死锁在生成中
        node.isGenerating = false;
        node.isStitching = false;
        node.processorBusy = false;
        delete node.activeGenerationCount;
        delete node.activeGenerationStartTime;
        delete node.activeGenerationStarts;
        delete node.activeGenerationTokens;
        delete node.regeneratingSlots;
        delete node.downloadStatuses;

        const defaultThumbSize = Number(window.CANVAS_PREVIEW_IMAGE_SIZE) || 420;

        // 3. 针对不同节点类型的专属深度规范化
        if ((node.type === 'image' || node.type === 'sketch') && (node.imageRef || node.thumb || node.content)) {
            if (!node.thumb && typeof node.content === 'string' && node.content.startsWith('data:image/')) {
                node.thumb = node.content;
            }
            node.content = node.content || node.thumb || '';
            node.fullImage = node.fullImage || '';
            node.sourceKind = node.sourceKind || 'packed';
            node.sourceQuality = node.sourceQuality || 'packed';
            if ((node.thumb || node.content) && !node.canvasThumbMaxSize) {
                node.canvasThumbMaxSize = defaultThumbSize;
            }
        } else if (node.type === 'preview') {
            // 深度清洗 results 数组，彻底剔除 null/undefined 损坏项
            const rawResults = Array.isArray(node.results) ? node.results : [];
            node.results = rawResults.filter(Boolean).map(result => {
                if (typeof result !== 'object') return { type: 'text', content: String(result) };
                const resType = String(result.type || 'image').trim() || 'image';
                const nextRes = {
                    ...result,
                    type: resType,
                    url: result.url || '',
                    originalUrl: result.originalUrl || '',
                    fullImage: result.fullImage || ''
                };
                if ((nextRes.thumb || nextRes.url) && !nextRes.canvasThumbMaxSize) {
                    nextRes.canvasThumbMaxSize = defaultThumbSize;
                }
                return nextRes;
            });
            if (node.activePreviewIndex == null || node.activePreviewIndex < 0) {
                node.activePreviewIndex = 0;
            }
        } else if ((node.type === 'crop' || node.type === 'stitch') && (node.imageRef || node.thumb || node.content)) {
            node.fullImage = node.fullImage || '';
            node.content = node.content || node.thumb || '';
            if ((node.thumb || node.content) && !node.canvasThumbMaxSize) {
                node.canvasThumbMaxSize = defaultThumbSize;
            }
        }
        if (node.cropResultThumb && !node.cropResultThumbMaxSize) {
            node.cropResultThumbMaxSize = defaultThumbSize;
        }
        if (node.stitchResultThumb && !node.stitchResultThumbMaxSize) {
            node.stitchResultThumbMaxSize = defaultThumbSize;
        }
        if (node.processorResultThumb && !node.processorResultThumbMaxSize) {
            node.processorResultThumbMaxSize = defaultThumbSize;
        }
        if (node.type === 'ai') {
            node.prompt = typeof node.prompt === 'string' ? node.prompt : '';
            if (node.orderedRefImages && !Array.isArray(node.orderedRefImages)) {
                node.orderedRefImages = [];
            }
        } else if (node.type === 'chat') {
            node.messages = Array.isArray(node.messages) ? node.messages.filter(Boolean) : [];
        } else if (node.type === 'imageProcessor') {
            node.processorMode = node.processorMode || 'normal';
            node.processorTargetValue = Math.max(1, Number(node.processorTargetValue) || 300);
            node.processorTargetUnit = node.processorTargetUnit || 'KB';
            node.processorFolder = node.processorFolder || '压缩后';
        }

        return node;
    }

    function hydrateWorkspaceNodeResourceUrls(nodes) {
        (nodes || []).forEach(node => {
            if (!node || typeof getWorkspaceImageUrl !== 'function') return;
            if (node.imageRef) {
                const freshUrl = getWorkspaceImageUrl(node.imageRef);
                if (freshUrl) {
                    if (node.type === 'crop') {
                        node.cropResultUrl = freshUrl;
                    } else if (node.type === 'stitch') {
                        node.stitchResultUrl = freshUrl;
                    } else if (node.type === 'image' || node.type === 'sketch') {
                        node.fullImage = freshUrl;
                        if (!node.content || !node.content.startsWith('data:image/')) {
                            node.content = freshUrl;
                        }
                    }
                }
            }
            if (node.type === 'preview' && Array.isArray(node.results)) {
                node.results.forEach(result => {
                    if (result && result.type === 'image' && result.imageRef) {
                        const freshUrl = getWorkspaceImageUrl(result.imageRef);
                        if (freshUrl) {
                            result.url = freshUrl;
                            result.fullImage = freshUrl;
                            result.originalUrl = freshUrl;
                        }
                    }
                });
            }
        });
    }

    async function restorePhysicalImageResources() {
        if (!window.canvasImageResources || window.canvasImageResources.size === 0) return;
        const entriesToRestore = [];
        window.canvasImageResources.forEach((entry) => {
            if (!entry) return;
            const hasBlob = (entry.blob instanceof Blob && entry.blob.size > 0 && entry.blob.size !== 15);
            const hasData = (entry.data instanceof Blob && entry.data.size > 0 && entry.data.size !== 15);
            const hasDirectArchiveSlice = !!(entry.archiveSourcePath && Number(entry.archiveOffset) > 0 && Number(entry.size) > 0);
            if (!hasBlob && !hasData && !hasDirectArchiveSlice && (entry.tempPath || entry.sliceSource)) {
                entriesToRestore.push(entry);
            }
        });
        if (entriesToRestore.length === 0) return;
        
        console.log(`[Archive] 发现 ${entriesToRestore.length} 个未载入内存的归档/物理切片图片，开始后台异步加载并就地水合...`);
        for (const entry of entriesToRestore) {
            try {
                await getWorkspaceImageBlob(entry.id);
            } catch (err) {
                console.warn(`[Archive] 恢复归档/物理切片图片失败 ${entry.id}:`, err);
            }
        }
        
        let hasChanges = false;
        if (window.state && Array.isArray(window.state.nodes)) {
            window.state.nodes.forEach(node => {
                if (!node) return;
                if (node.imageRef) {
                    const freshUrl = getWorkspaceImageUrl(node.imageRef);
                    if (freshUrl) {
                        if (node.type === 'crop' && node.cropResultUrl !== freshUrl) {
                            node.cropResultUrl = freshUrl;
                            hasChanges = true;
                        } else if (node.type === 'stitch' && node.stitchResultUrl !== freshUrl) {
                            node.stitchResultUrl = freshUrl;
                            hasChanges = true;
                        } else if ((node.type === 'image' || node.type === 'sketch') && node.fullImage !== freshUrl) {
                            node.fullImage = freshUrl;
                            hasChanges = true;
                        }
                    }
                }
                if (node.type === 'preview' && Array.isArray(node.results)) {
                    node.results.forEach(result => {
                        if (result && result.type === 'image' && result.imageRef) {
                            const freshUrl = getWorkspaceImageUrl(result.imageRef);
                            if (freshUrl) {
                                if (result.url !== freshUrl) {
                                    result.url = freshUrl;
                                    hasChanges = true;
                                }
                                result.fullImage = freshUrl;
                                result.originalUrl = freshUrl;
                            }
                        }
                    });
                }
            });
        }
        if (hasChanges) {
            console.log(`[Archive] 归档/物理切片图片恢复完成，正在就地更新渲染节点`);
            window.markAllNodesDirty?.();
            window.renderNodes?.({ forceAll: true });
        }
    }
    window.restorePhysicalImageResources = restorePhysicalImageResources;
    window.restoreWorkspaceImageResources = restorePhysicalImageResources;

    function createWorkspaceSnapshotFromArchive(archive, options = {}) {
        const meta = archive?.meta || {};
        const source = archive?.source || {};
        const filePath = options.path || source.path || source.nativePath || '';
        const images = archive?.images || new Map();
        if (filePath && images && typeof images.forEach === 'function') {
            images.forEach(entry => {
                if (entry && !entry.archiveSourcePath) {
                    entry.archiveSourcePath = filePath;
                }
            });
        }
        return {
            nodes: (meta.nodes || []).map(normalizeImportedWorkspaceNode),
            edges: (meta.edges || []).map(edge => ({ ...edge })),
            selectedNodes: [],
            clipboard: { nodes: [], pasteCount: 0 },
            zoom: meta.canvas?.zoom || 1,
            panX: meta.canvas?.panX || 0,
            panY: meta.canvas?.panY || 0,
            imageResources: images,
            blobUrls: [],
            historyStates: [],
            historyIndex: -1,
            canvasHistoryReady: false,
            dirty: false,
            fileName: options.name || source.name || '',
            filePath: filePath,
            fileHandle: options.fileHandle || source.handle || null,
            lastFileSize: Number(options.size || source.size || 0)
        };
    }

    function applyWorkspaceSnapshot(snapshot, options = {}) {
        const data = snapshot || {};
        if (options.releaseCurrent) releaseWorkspaceImageUrls();
        window.state.nodes = data.nodes || [];
        window.state.edges = data.edges || [];
        window.state.selectedNodes = new Set(data.selectedNodes || []);
        window.state.clipboard = data.clipboard || { nodes: [], pasteCount: 0 };
        window.state.zoom = data.zoom || 1;
        window.state.panX = data.panX || 0;
        window.state.panY = data.panY || 0;
        window.canvasImageResources = data.imageResources || new Map();
        window.canvasBlobUrls = data.blobUrls || [];
        window.historyStates = data.historyStates || [];
        window.historyIndex = Number.isFinite(data.historyIndex) ? data.historyIndex : -1;
        window.canvasHistoryReady = !!data.canvasHistoryReady;
        window.canvasDirty = !!data.dirty;
        window.currentCanvasFileName = data.fileName || '';
        window.currentCanvasFilePath = data.filePath || '';
        window.currentCanvasFileHandle = data.fileHandle || null;
        window.currentCanvasFileSize = Number(data.lastFileSize || 0);
        if (data.filePath && window.canvasImageResources && typeof window.canvasImageResources.forEach === 'function') {
            window.canvasImageResources.forEach(entry => {
                if (entry && !entry.archiveSourcePath) {
                    entry.archiveSourcePath = data.filePath;
                }
            });
        }
        hydrateWorkspaceNodeResourceUrls(window.state.nodes);
        restorePhysicalImageResources();

        window.markAllNodesDirty?.();
        window.renderViewport?.({ skipNavigatorViewport: true });
        try {
            window.renderNodes?.({ forceAll: true });
        } catch (renderErr) {
            console.error('[applyWorkspaceSnapshot] 节点渲染异常，执行自愈降级:', renderErr);
            window.renderNodes?.({ forceAll: true });
        }
        window.renderEdges?.();
        window.updateAlignPanelVisibility?.();
        window.updateCanvasStatus?.();

        // 视口节点自愈看门狗：防止极端情况下 DOM 挂载脱节导致只剩线条
        if (window.state.nodes.length > 0) {
            requestAnimationFrame(() => {
                const mounted = (window.viewport ? window.viewport.querySelectorAll('.node').length : 0);
                if (mounted === 0 && window.state.nodes.length > 0) {
                    console.warn('[applyWorkspaceSnapshot] 检测到导入后节点挂载缺失，自动触发自愈重绘');
                    window.markAllNodesDirty?.();
                    window.renderNodes?.({ forceAll: true });
                    window.renderEdges?.();
                }
            });
        }
        if (options.recordInitialHistory) {
            window.historyStates = [];
            window.historyIndex = -1;
            window.canvasHistoryReady = false;
            window.recordHistory?.({ fullSnapshot: true, label: '导入画布' });
            window.markCanvasClean?.();
        }
    }

    async function createWorkspaceSnapshotFromSource(input, options = {}) {
        const archive = await parseKagyvArchive(input, options);
        return createWorkspaceSnapshotFromArchive(archive, {
            name: options.name,
            path: options.path,
            fileHandle: options.fileHandle,
            size: options.size || archive.source?.size
        });
    }

    window.KAGYV_ARCHIVE_VERSION = ARCHIVE_VERSION;
    window.normalizeWorkspaceArchiveSource = normalizeArchiveSource;
    window.createBase64ArchiveSource = createBase64ArchiveSource;
    window.createNativePathArchiveSource = createNativePathArchiveSource;
    window.parseKagyvArchive = parseKagyvArchive;
    window.createKagyvArchiveBlob = createKagyvArchiveBlob;
    window.buildCurrentWorkspaceArchive = buildCurrentWorkspaceArchive;
    window.buildWorkspaceSaveManifest = buildWorkspaceSaveManifest;
    window.checkLocalFilesExist = checkLocalFilesExist;
    window.stageLocalImageResource = stageLocalImageResource;
    window.createWorkspaceSnapshotFromArchive = createWorkspaceSnapshotFromArchive;
    window.createWorkspaceSnapshotFromSource = createWorkspaceSnapshotFromSource;
    window.hydrateWorkspaceNodeResourceUrls = hydrateWorkspaceNodeResourceUrls;
    window.applyWorkspaceSnapshot = applyWorkspaceSnapshot;
    window.getWorkspaceImageResource = getWorkspaceImageResource;
    window.getWorkspaceImageBlob = getWorkspaceImageBlob;
    window.getWorkspaceImageUrl = getWorkspaceImageUrl;
    window.registerWorkspaceImageBlobFromUrl = registerWorkspaceImageBlobFromUrl;
    window.releaseWorkspaceImageUrls = releaseWorkspaceImageUrls;
    window.defaultWorkspaceFileName = defaultWorkspaceFileName;
})();
