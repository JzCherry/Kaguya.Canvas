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
                    archiveVersion: input.fileVersion || '',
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

    function imageMimeFromHeader(bytes) {
        if (!bytes || bytes.byteLength < 4) return '';
        const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        // PNG: 89 50 4E 47
        if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
        // JPEG: FF D8 FF
        if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
        // WEBP / RIFF: 'RIFF' ... 'WEBP'
        if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) {
            if (b.byteLength >= 12 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
        }
        // GIF: 'GIF8'
        if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
        // BMP: 'BM'
        if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
        // AVIF 与其他容器共用 ftyp，只识别明确的图片品牌。
        if (b.byteLength >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
            const brand = String.fromCharCode(...b.subarray(8, 12));
            if (brand === 'avif' || brand === 'avis') return 'image/avif';
            if (brand === 'heic' || brand === 'heix') return 'image/heic';
        }
        return '';
    }

    async function readArchiveSliceBlob(path, offset, length, mime, archiveVersion = '') {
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
            const fileUrl = `/local-file/read?path=${encodeURIComponent(normalizedPath)}&offset=${start}&length=${targetLength}&archiveVersion=${encodeURIComponent(archiveVersion)}&_t=${Date.now()}`;
            const response = await fetch(fileUrl, {
                headers: { 'Range': `bytes=${start}-${start + targetLength - 1}` }
            });
            // 严格验证状态：若返回 206 必定是分片；若返回 200，则响应长度必须精准匹配 targetLength，绝不吞入整包或错误文本
            if (response.status === 206 || (response.ok && response.status === 200)) {
                const buffer = await response.arrayBuffer();
                if (buffer.byteLength === targetLength && (imageMimeFromHeader(new Uint8Array(buffer.slice(0, 32))) || mime === 'image/svg+xml')) {
                    return new Blob([buffer], { type: mime || 'image/png' });
                }
            }
        } catch (e) {}

        // 2. 本地独立 HTTP 端口 Range + Query 请求
        if (window.__KAGUYA_HTTP_PORT__) {
            try {
                const fileUrl = `http://127.0.0.1:${window.__KAGUYA_HTTP_PORT__}/local-file/read?path=${encodeURIComponent(normalizedPath)}&offset=${start}&length=${targetLength}&archiveVersion=${encodeURIComponent(archiveVersion)}&_t=${Date.now()}`;
                const response = await fetch(fileUrl, {
                    headers: {
                        'X-Kaguya-Token': window.__KAGUYA_HTTP_TOKEN__ || '',
                        'Range': `bytes=${start}-${start + targetLength - 1}`
                    }
                });
                if (response.status === 206 || (response.ok && response.status === 200)) {
                    const buffer = await response.arrayBuffer();
                    if (buffer.byteLength === targetLength && (imageMimeFromHeader(new Uint8Array(buffer.slice(0, 32))) || mime === 'image/svg+xml')) {
                        return new Blob([buffer], { type: mime || 'image/png' });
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
                        path: normalizedPath, archiveVersion,
                        offset: start + readTotal,
                        length: requestLength
                    }, { timeoutMs: 300000 });
                    const readBytes = Number(result?.readBytes || 0);
                    if (readBytes <= 0) break;
                    parts.push(decodeBase64Range(result.base64 || '', 0, readBytes));
                    readTotal += readBytes;
                    if (!result.hasMore) break;
                }
                if (readTotal === targetLength) {
                    const bytes = concatByteParts(parts, readTotal);
                    if (imageMimeFromHeader(bytes.subarray(0, 32)) || mime === 'image/svg+xml') {
                        return new Blob([bytes], { type: mime || 'image/png' });
                    }
                }
            } catch (e) {}
        }

        return null;
    }

    // 同一编号可以出现在不同工程中，只合并同一资源对象的并发读取。
    const workspaceBlobPendingPromises = new WeakMap();

    async function getWorkspaceImageBlob(imageRef, source = null) {
        const entry = source ? source.images.get(imageRef) : getWorkspaceImageResource(imageRef);
        if (!entry) return null;
        if (workspaceBlobPendingPromises.has(entry)) return workspaceBlobPendingPromises.get(entry);
        const sourcePath = String(entry.archiveSourcePath || (source ? source.filePath :
            window.currentCanvasFilePath || window.canvasTabs?.getActiveTab?.()?.filePath) || '').trim();
        const promise = (async () => {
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
            if (sourcePath && Number(entry.archiveOffset) > 0 && Number(entry.size) > 0) {
                try {
                    const sliceBlob = await readArchiveSliceBlob(sourcePath, Number(entry.archiveOffset), Number(entry.size), entry.mime, entry.archiveVersion);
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
                    if (tempBlob && tempBlob.size > 32 && (!entry.size || entry.size === tempBlob.size)) {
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
                        // 这里已在读取这份资源，不能再反查资源表等待自身。
                        const tempBlob = await fetchImageBlob(entry.url, null, true);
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

        workspaceBlobPendingPromises.set(entry, promise);
        try {
            return await promise;
        } finally {
            workspaceBlobPendingPromises.delete(entry);
        }
    }

    // 在发起读图时绑定资源表和文件路径。调用方可以传入已经固定的任务快照。
    function captureImageSource(owner = CanvasDocument.active) {
        if (owner) return { images: owner.imageResources, filePath: owner.filePath || '' };
        return { images: window.canvasImageResources, filePath: window.currentCanvasFilePath || '' };
    }

    function reportOriginalRecovery(result) {
        window.debugMonitor?.addLog?.('image', '原图补读', { result });
    }

    // Alt 副本和原节点共用资源。文件被移动后 File 仍有大小，但读取会失败。
    // 只试发起时绑定的同一原件，不改资源表，不借用当前标签或缩略图。
    async function readWorkspaceOriginal(imageRef, source = null, read = verifiedImageBlob) {
        source ??= captureImageSource();
        const entry = source.images.get(imageRef);
        if (!entry) return null;
        const cached = entry?.blob;
        const attempt = async blob => {
            if (!(blob instanceof Blob) || !blob.size) return null;
            try { return await read(blob); } catch { return null; }
        };
        const first = await getWorkspaceImageBlob(imageRef, source);
        const result = await attempt(first);
        if (result) return result;
        if (first && (first === cached || first === entry.data) &&
            (entry.tempPath || entry.sliceSource || entry.archiveOffset || (entry.data && entry.data !== first))) {
            const copy = { ...entry, blob: null, url: '' };
            if (copy.data === first) copy.data = null;
            const other = await getWorkspaceImageBlob(imageRef, {
                filePath: source.filePath, images: new Map([[imageRef, copy]])
            });
            const recovered = await attempt(other);
            if (recovered) { reportOriginalRecovery('工程或缓存副本'); return recovered; }
        }
        for (const url of new Set([entry.originalUrl, entry.url])) {
            if (!url?.startsWith('blob:')) continue;
            try {
                const response = await fetch(url);
                const recovered = response.ok && await attempt(await response.blob());
                if (recovered) { reportOriginalRecovery('内存副本'); return recovered; }
            } catch {}
        }
        reportOriginalRecovery('原图不可用');
        return null;
    }

    // 异步读取完成时，画布、资源或当前预览可能已经改变。只向原来的资源发布地址。
    async function resolveWorkspaceOriginalUrl(ref, stillCurrent, outputOwner = null) {
        const owner = outputOwner || window.canvasTabs?.getActiveTab?.();
        const source = captureImageSource(owner);
        const item = source.images.get(ref);
        if (!item) return '';
        const version = item.archiveVersion;
        const blob = await readWorkspaceOriginal(ref, source);
        // 裁剪和拼回可在原标签继续。查看器、涂鸦等交互仍要求当前标签。
        const available = outputOwner ? canvasTabs.isOpen(owner) : owner === window.canvasTabs?.getActiveTab?.();
        if (!blob || !available || (owner?.imageResources || window.canvasImageResources)?.get(ref) !== item ||
            item.archiveVersion !== version || !stillCurrent()) return '';
        // 临时查看地址独立于节点的输入签名，读图不应让正在运行的拼回或处理任务失效。
        const previous = workspaceUrlBlobs.get(item);
        if (previous?.blob === blob) return previous.url;
        const url = URL.createObjectURL(blob);
        const urls = owner ? owner.blobUrls : (window.canvasBlobUrls ||= []);
        urls.push(url);
        (window.workspaceImageUrlRefCache ||= new Map()).set(url, ref);
        workspaceUrlBlobs.set(item, { blob, url });
        return url;
    }
    const workspaceUrlBlobs = new WeakMap();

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
                entry.url = `/local-file/read?path=${encodeURIComponent(slicePath)}&offset=${entry.archiveOffset}&length=${entry.size}&archiveVersion=${encodeURIComponent(entry.archiveVersion || "")}&mime=${encodeURIComponent(entry.mime || 'image/png')}`;
                return entry.url;
            }
            if (!sourceBlob) return '';
            entry.url = URL.createObjectURL(sourceBlob);
            workspaceUrlBlobs.set(entry, { blob: sourceBlob, url: entry.url });
            window.canvasBlobUrls = window.canvasBlobUrls || [];
            window.canvasBlobUrls.push(entry.url);
            window.workspaceImageUrlRefCache = window.workspaceImageUrlRefCache || new Map();
            window.workspaceImageUrlRefCache.set(entry.url, imageRef);
        }
        return entry.url;
    }

    function releaseWorkspaceImageUrls(resources = window.canvasImageResources) {
        if (!window.canvasTabs) window.releaseImportedImageObjectUrls?.();
        (window.canvasBlobUrls || []).forEach(url => {
            try { URL.revokeObjectURL(url); } catch (e) {}
            if (window.workspaceImageUrlRefCache && window.workspaceImageUrlRefCache.has(url)) {
                window.workspaceImageUrlRefCache.delete(url);
            }
        });
        window.canvasBlobUrls = [];
        if (resources && typeof resources.forEach === 'function') {
            resources.forEach(entry => {
                workspaceUrlBlobs.delete(entry);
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
        return `${asciiBase}_${Date.now().toString(36)}_${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}.${ext}`;
    }

    async function stageLocalImageResource(ref, source, options = {}) {
        if (source instanceof Blob) return cacheWorkspaceImageBlobToTemp(ref, source, options);
        const nativePath = String(source || '').trim();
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
        if (!stagingDir || !(blob instanceof Blob) || !window.nativeBridge || !window.nativeBridge.isAvailable() || typeof window.writeBlobToNativePath !== 'function') return null;
        const filename = createTempCacheFilename(ref, blob, options.filename || '');
        const result = await window.writeBlobToNativePath(blob, filename, stagingDir, {
            cacheKind: options.generated ? 'history' : 'staging'
        });
        const length = result?.size ?? result?.bytesWritten;
        if (result?.ok === false || (length != null && length !== blob.size)) throw new Error('写入长度不符');
        const tempPath = result?.path || result?.filePath || result?.fullPath || '';
        return {
            tempPath,
            tempDirectory: stagingDir,
            tempFilename: result?.name || result?.filename || filename
        };
    }

    const pendingStages = new WeakMap();
    const stageQueue = [];
    let activeStages = 0;

    function stageFailure(error) {
        const detail = String(error?.message || '');
        if (/denied|unauthorized|permission|拒绝|权限/i.test(detail)) return '没有写入权限';
        if (/disk full|no space|not enough (?:disk )?space|quota|空间不足/i.test(detail)) return '空间不足';
        if (/timeout|timed out|超时/i.test(detail)) return '写入超时';
        if (detail === '写入长度不符') return detail;
        return error ? '临时文件写入失败' : '暂存目录不可用';
    }

    // 按资源对象合并后台暂存，多个画布的同名图片互不借用。只在尚未入库时登记缓存。
    function stageWorkspaceImage(entry, blob, options) {
        if (!window.nativeBridge?.isAvailable?.() || pendingStages.has(entry)) return;
        const task = (async () => {
            if (activeStages >= 2) await new Promise(resolve => stageQueue.push(resolve));
            else activeStages++;
            try {
                if (entry.archiveOffset > 0) return;
                const staged = await stageLocalImageResource(entry.id, blob, options);
                if (!staged?.tempPath) {
                    window.operationLog?.record('暂存原图', '失败', { reason: '暂存目录不可用' }, entry);
                    return;
                }
                if (!entry.archiveOffset) entry.tempPath = staged.tempPath;
                window.operationLog?.record('暂存原图', '完成', { method: '临时文件' }, entry);
            } catch (error) {
                window.operationLog?.record('暂存原图', '失败', { reason: stageFailure(error) }, entry);
            } finally {
                if (stageQueue.length) stageQueue.shift()();
                else activeStages--;
            }
        })();
        pendingStages.set(entry, task);
        task.finally(() => pendingStages.delete(entry));
    }
    window.stageWorkspaceImage = stageWorkspaceImage;

    async function registerWorkspaceImageBlobFromUrl(url, options = {}) {
        const sourceUrl = String(url || '').trim();
        if (!sourceUrl) return '';
        window.canvasImageResources = window.canvasImageResources || new Map();
        const existingRef = String(options.imageRef || '').trim();
        const resources = options.resources || window.canvasImageResources;
        if (existingRef && resources.has(existingRef)) {
            const existing = await getWorkspaceImageBlob(existingRef);
            if (await isBlobReadable(existing)) return existingRef;
            invalidateDeadEntryBlobCaches(resources.get(existingRef));
        }
        const downloaded = options.blob instanceof Blob
            ? options.blob
            : (typeof fetchImageBlob === 'function' ? await fetchImageBlob(sourceUrl, options.onProgress) : await fetch(sourceUrl).then(response => {
                if (!response.ok) throw new Error('无法缓存画布图片资源');
                return response.blob();
            }));
        const blob = await verifiedImageBlob(downloaded);
        if (!blob) {
            window.imageBlobCache?.delete(sourceUrl);
            throw new Error('无法解码原图，请重新下载');
        }
        if (options.signal?.aborted) throw new DOMException('导入已中止', 'AbortError');
        const ref = existingRef || createWorkspaceImageRef(options.prefix || 'img');
        const entry = createArchiveResource(ref, blob.type || options.mime || 'image/png', blob, {
            originalUrl: sourceUrl,
            filename: options.filename || ''
        });
        resources.set(ref, entry);
        if (resources === window.canvasImageResources) {
            window.workspaceImageUrlRefCache = window.workspaceImageUrlRefCache || new Map();
            window.workspaceImageUrlRefCache.set(sourceUrl, ref);
        }

        window.operationLog?.record('导入图片', '完成', { method: options.prefix === 'gen' ? '生成图片' : '外部导入' }, entry);
        stageWorkspaceImage(entry, blob, {
            filename: options.filename || '', generated: options.prefix === 'gen', tempDirectory: options.tempDirectory || ''
        });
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
        const output = NodeRegistry.outputFor(node);
        if (output) return uniqueImageSourceUrls([node[output.url], node.fullImage, node.content, node.thumb]);
        if (node.type === 'compare') return uniqueImageSourceUrls([node.fullImage, node.content, node.thumb]);
        if (node.type === 'preview' && Array.isArray(node.results)) {
            return rawPreviewResultUrls(getPreviewActiveImage(node));
        }
        return [];
    }

    function addWorkspaceImageJob(jobs, ref, source, nodeInfo = null) {
        if (!ref || !source) return;
        const urls = Array.isArray(source.urls)
            ? uniqueImageSourceUrls(source.urls)
            : uniqueImageSourceUrls([source.url]);
        // 预览可以随元数据保留，但不能在原件不可读时顶替原件。
        const originals = urls.filter(url => url !== source.thumbnail);
        const nextSource = { ...source, urls: originals, url: originals[0] || '' };
        if (!nextSource.imageRef && urls.length === 0 && !nextSource.blob && !source.thumbnail) return;
        jobs.push({ ref, source: nextSource, nodeInfo });
    }

    function processorResultKey(node, result, index) {
        // 单独选中某张图片重跑时，主输出不一定是列表的第一项。
        if ((result.imageRef && result.imageRef === node.imageRef) ||
            (result.url && result.url === node.processorResultUrl)) return 'img_' + node.id + '_output';
        return 'img_' + node.id + '_processor_' + index;
    }

    function collectImageSketchBaseJob(jobs, sketch, jobRef, nodeInfo) {
        if (!sketch || typeof sketch !== 'object') return;
        const baseRef = sketch.baseImageRef || '';
        const urls = uniqueImageSourceUrls([sketch.baseImageDataUrl, sketch.baseImageUrl]);
        const hasRegisteredRef = !!(baseRef && window.canvasImageResources?.has(baseRef));
        if (!hasRegisteredRef && urls.length === 0) return;
        addWorkspaceImageJob(jobs, jobRef, {
            imageRef: baseRef,
            urls
        }, { ...nodeInfo, sketchBase: true });
    }

    function collectWorkspaceImageJobs(nodes) {
        const jobs = [];
        const processorKeys = new Map();
        (nodes || []).forEach(node => {
            if (!node) return;
            const isGeneratingNode = !!(node.isGenerating || node.cropResultPending);
            const nodeInfo = { title: node.customFilename || node.title || node.filename || '', type: node.type || '' };
            if (node.type === 'image' || node.type === 'sketch') {
                if (isGeneratingNode && !node.imageRef && !node.fullImage && !node.content) return;
                addWorkspaceImageJob(jobs, 'img_' + node.id, {
                    imageRef: node.imageRef || '',
                    thumbnail: node.thumb,
                    urls: rawImageNodeUrls(node)
                }, nodeInfo);
                if (node.type === 'image' && node.imageSketch) {
                    collectImageSketchBaseJob(jobs, node.imageSketch, 'img_' + node.id + '_sketch_base', nodeInfo);
                }
                return;
            }
            if (node.type === 'preview' && Array.isArray(node.results)) {
                node.results.forEach((result, index) => {
                    if (!result || result.type !== 'image') return;
                    if (result.isGenerating) return;
                    addWorkspaceImageJob(jobs, 'img_' + node.id + '_' + index, {
                        imageRef: result.imageRef || '',
                        thumbnail: result.thumb,
                        urls: rawPreviewResultUrls(result)
                    }, { ...nodeInfo, slot: index + 1 });
                    if (result.imageSketch) {
                        collectImageSketchBaseJob(jobs, result.imageSketch, 'img_' + node.id + '_' + index + '_sketch_base', { ...nodeInfo, slot: index + 1 });
                    }
                });
                return;
            }
            if (node.type === 'imageProcessor' && Array.isArray(node.processorResults)) {
                // 在清洗地址和替换主图编号之前确定每个结果的原图归属。
                const keys = [];
                processorKeys.set(node.id, keys);
                node.processorResults.forEach((result, index) => {
                    if (!result) return;
                    const key = processorResultKey(node, result, index);
                    keys[index] = key;
                    if (key === 'img_' + node.id + '_output') return;
                    addWorkspaceImageJob(jobs, key, {
                        imageRef: result.imageRef || '',
                        thumbnail: result.thumb,
                        urls: rawPreviewResultUrls(result)
                    }, { ...nodeInfo, slot: index + 1 });
                });
            }
            if (node.type === 'crop' && !hasCropSelection(node)) return;
            if (node.type === 'crop' || node.type === 'stitch' || node.type === 'compare' || node.type === 'imageProcessor') {
                if (isGeneratingNode && !node.imageRef && !node.fullImage && !node.content && !node.cropResultUrl && !node.stitchResultUrl && !node.processorResultUrl) return;
                addWorkspaceImageJob(jobs, 'img_' + node.id + '_output', {
                    imageRef: node.imageRef || '',
                    thumbnail: node.cropResultThumb || node.stitchResultThumb || node.processorResultThumb || node.thumb,
                    urls: rawNodeOutputUrls(node)
                }, nodeInfo);
            }
        });
        return { jobs, processorKeys };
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

    // 归档只需原始字节。已入库的切片允许原样保留，不能用缩略图替代它。
    async function materializeWorkspaceBlob(blob, mime, entry) {
        if (!(blob instanceof Blob) || !blob.size) return null;
        const bytes = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
        if (entry?.archiveOffset > 0 && entry.size === blob.size && entry.blob === blob) return blob;
        const type = imageMimeFromHeader(bytes);
        if (type) return blob.type === type ? blob : blob.slice(0, blob.size, type);
        // 新来源的未知格式才尝试解码，避免把下载错误页当成图片。
        const typed = await verifiedImageBlob(blob.type || !mime ? blob : blob.slice(0, blob.size, mime));
        if (!typed) throw new Error('原图已损坏或格式无法识别');
        return typed;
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
                // 显示用的读取器会在 blob 地址失效时返回缩略图。归档必须读取原地址本身。
                if (!url.startsWith('blob:') && typeof fetchImageBlob === 'function') {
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
                                if (!node.imageRef && !node.original && !node.fullImage) node.fullImage = source;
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

    // 分享时仅携带任务编号和目标摘要。取回请求的地址、鉴权只能来自本机。
    async function taskServiceId(baseUrl, apiType = 'openai') {
        if (!baseUrl || !window.crypto?.subtle) return '';
        try {
            const url = new URL(baseUrl);
            if (!['http:', 'https:'].includes(url.protocol)) return '';
            const path = url.pathname.replace(/\/(images\/(?:generations|edits)|chat\/completions)\/?$/, '').replace(/\/+$/, '');
            const input = new TextEncoder().encode(JSON.stringify([apiType, url.origin, path]));
            const digest = await crypto.subtle.digest('SHA-256', input);
            return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
        } catch { return ''; }
    }

    // 只记排序所需的来源标识，图片和授权在打开后由当前画布重新解析。
    function referenceOrderEntry(ref) {
        if (!ref || typeof ref !== 'object') return null;
        const { type, nodeId, resultIndex, parallelNodeId, folderNodeId } = ref;
        if (type === 'parallel-ref' && typeof parallelNodeId === 'string' && parallelNodeId) {
            return { type, parallelNodeId };
        }
        if (type === 'folder-image' && typeof folderNodeId === 'string' && folderNodeId) {
            const relativePath = ref.relativePath || ref.name;
            if (typeof relativePath !== 'string' || !relativePath || /^(?:[\\/]|[a-z]+:)|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(relativePath)) return null;
            return { type, folderNodeId, relativePath };
        }
        if (!['image-image', 'sketch-image', 'preview-image', 'crop-image', 'stitch-image', 'imageProcessor-image'].includes(type)) return null;
        if (!nodeId || typeof nodeId !== 'string') return null;
        const entry = { type, nodeId };
        if (type === 'preview-image' && Number.isSafeInteger(resultIndex) && resultIndex >= 0) entry.resultIndex = resultIndex;
        return entry;
    }

    function detachedRecoveryTask(pending) {
        if (!pending?.taskId) return null;
        if (pending.lovart) return { taskId: pending.taskId, lovart: { task: pending.taskId, project: pending.lovart.project } };
        const task = { taskId: String(pending.taskId) };
        if (typeof pending.serviceId === 'string' && /^[a-f0-9]{64}$/.test(pending.serviceId)) task.serviceId = pending.serviceId;
        else if (typeof pending.baseUrl === 'string') task.baseUrl = pending.baseUrl.split(/[?#]/)[0];
        if (pending.apiType === 'gemini') task.apiType = 'gemini';
        return task;
    }

    function detachedWorkspaceNode(node) {
        const clean = NodeRegistry.projectFields(node);
        for (const key of generationRuntimeFields) delete clean[key];
        for (const key of ['orderedRefImages',
            'cropResultPending', 'cropOutputRequested', 'abortController', 'generationController', 'headers', 'lastTaskId',
            'apiKey', 'tempPath', 'archiveSourcePath', 'localPath', 'sourcePath', 'filePath', 'localFilePath',
            'localSourcePath', 'tempFilePath', 'tempUrl', 'processorSourceSignature', 'processorBusy', 'processorProgress']) delete clean[key];
        if ((node.type === 'ai' || node.type === 'chat') && Array.isArray(node.orderedRefImages)) {
            clean.orderedRefImages = node.orderedRefImages.map(referenceOrderEntry).filter(Boolean);
        }
        for (const list of ['results', 'processorResults']) {
            if (!Array.isArray(clean[list])) continue;
            clean[list] = clean[list].map((item, index) => {
                if (!item || typeof item !== 'object') return item;
                const running = node.type === 'preview' && list === 'results'
                    && (item.type === 'pending' || node.regeneratingSlots?.[index]);
                const task = running ? getRunningPreviewTask(node, index) : item.pendingTaskInfo;
                if (running && item.type !== 'image') {
                    if (item.localAgent && !task?.taskId) {
                        const message = '保存时本地生成尚未完成，请在相应服务中核对结果。';
                        return { type: 'error', localAgent: true, error: message, friendlyErrorMsg: message };
                    }
                    const pending = detachedRecoveryTask(task || (node.results.length === 1 && node.pendingTaskInfo));
                    const message = pending ? '保存时尚未完成，可手动查询结果' : '保存时没有任务编号，无法自动取回';
                    return { type: 'error', error: message, friendlyErrorMsg: message, ...(pending?.lovart ? { localAgent: true } : {}),
                        ...(pending ? { pendingTaskInfo: pending } : {}) };
                }
                const result = { ...item };
                for (const field of ['headers', 'apiKey', 'tempPath', 'localPath', 'sourcePath', 'localSourcePath',
                    'tempFilePath', 'archiveSourcePath', 'localFilePath', 'filePath', 'tempUrl', 'pendingTaskInfo']) delete result[field];
                if (list === 'results' && (item.type === 'error' || item.type === 'image') && task?.taskId) {
                    result.pendingTaskInfo = detachedRecoveryTask(task);
                    delete result.recoveryUnavailable;
                } else if (running) {
                    result.recoveryUnavailable = true;
                }
                return result;
            });
        }
        const hasPendingSlots = node.type === 'preview' && node.results?.some?.(item => item?.type === 'pending');
        const pending = hasPendingSlots ? null : detachedRecoveryTask(node.pendingTaskInfo);
        delete clean.pendingTaskInfo;
        if (pending) clean.pendingTaskInfo = pending;
        return clean;
    }

    async function prepareSharedNode(node) {
        return sanitizeDetachedNode(detachedWorkspaceNode(node));
    }

    async function sanitizeDetachedNode(clean) {
        const privateUrl = value => typeof value === 'string' &&
            (/^(?:\/?local-file\/|https?:\/\/localhost\/local-file\/|file:|[A-Za-z]:[\\/])/i.test(value) ||
                /^https?:\/\/[^\s]*[?#]/i.test(value));
        const stripUrls = item => {
            for (const field of ['url', 'originalUrl', 'sourceUrl', 'fullImage', 'thumb', 'original',
                'cropResultThumb', 'stitchResultThumb', 'processorResultThumb']) {
                if (privateUrl(item[field])) delete item[field];
            }
        };
        stripUrls(clean);
        if (clean.imageSketch && typeof clean.imageSketch === 'object') {
            clean.imageSketch = { ...clean.imageSketch };
            if (privateUrl(clean.imageSketch.baseImageUrl)) delete clean.imageSketch.baseImageUrl;
        }
        for (const list of [clean.results, clean.processorResults]) {
            if (Array.isArray(list)) for (const result of list) {
                if (!result || typeof result !== 'object') continue;
                stripUrls(result);
                if (result.imageSketch && typeof result.imageSketch === 'object') {
                    result.imageSketch = { ...result.imageSketch };
                    if (privateUrl(result.imageSketch.baseImageUrl)) delete result.imageSketch.baseImageUrl;
                }
            }
        }
        for (const item of [clean, ...(Array.isArray(clean.results) ? clean.results : [])]) {
            if (item) delete item.lovartProject;
            const pending = item?.pendingTaskInfo;
            if (!pending) continue;
            if (pending.lovart) {
                delete item.pendingTaskInfo;
                item.friendlyErrorMsg = 'Lovart 任务请在原账号中核对。';
                continue;
            }
            const serviceId = pending.serviceId || await taskServiceId(pending.baseUrl, pending.apiType);
            item.pendingTaskInfo = { taskId: pending.taskId, serviceId };
        }
        return clean;
    }
    window.taskServiceId = taskServiceId;
    window.detachedWorkspaceNode = detachedWorkspaceNode;
    window.prepareSharedNode = prepareSharedNode;

    function sanitizeImageSketchForArchive(sketch, jobKey, refToCanonical) {
        if (!sketch || typeof sketch !== 'object') return sketch;
        const next = { ...sketch };
        const canonicalRef = refToCanonical[jobKey] || '';
        const baseRef = canonicalRef || next.baseImageRef || '';
        if (baseRef) {
            next.baseImageRef = baseRef;
            next.baseImageUrl = '';
            next.baseImageDataUrl = '';
        }
        if (/^(blob:|data:|\/local-file\/)/i.test(next.baseImageUrl || '')) {
            next.baseImageUrl = '';
        }
        return next;
    }

    async function sanitizeWorkspaceNodeForArchive(node, refToCanonical, processorKeys) {
        if (!node) return null;
        const meta = await sanitizeDetachedNode(node);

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
            if (meta.type === 'image' && meta.imageSketch) {
                meta.imageSketch = sanitizeImageSketchForArchive(meta.imageSketch, 'img_' + node.id + '_sketch_base', refToCanonical);
            }
        } else if (meta.type === 'preview' && Array.isArray(meta.results)) {
            meta.results = meta.results.map((result, index) => {
                if (!result || result.type !== 'image') return result;
                const next = { ...result };
                const ref = refToCanonical['img_' + node.id + '_' + index] || result.imageRef || '';
                if (ref) next.imageRef = ref;
                // 已经打包的原图使用资源编号，避免把签名网址和私有读取路径写入工程。
                for (const field of ['url', 'originalUrl', 'fullImage', 'localPath', 'tempPath', 'sourcePath', 'localFilePath']) {
                    if (ref || /^(blob:|data:|\/local-file\/)/i.test(next[field] || '')) delete next[field];
                }
                delete next.headers;
                if (next.thumb) next.thumb = sanitizeSafeThumbnail(next.thumb);
                if (next.imageSketch) {
                    next.imageSketch = sanitizeImageSketchForArchive(next.imageSketch, 'img_' + node.id + '_' + index + '_sketch_base', refToCanonical);
                }
                return next;
            });
        } else if (meta.type === 'crop' || meta.type === 'stitch' || meta.type === 'compare' || meta.type === 'imageProcessor') {
            if (meta.type === 'crop' && !hasCropSelection(meta)) { meta.imageRef = ''; meta.cropResultThumb = ''; meta.cropMeta = null; }
            const ref = refToCanonical['img_' + node.id + '_output'] || meta.imageRef || '';
            if (ref) meta.imageRef = ref;
            meta.cropResultUrl = '';
            meta.stitchResultUrl = '';
            meta.processorResultUrl = '';
            if (meta.type === 'imageProcessor' && Array.isArray(meta.processorResults)) {
                meta.processorResults.forEach((result, index) => {
                    if (!result || typeof result !== 'object') return;
                    const key = processorKeys.get(node.id)[index];
                    result.imageRef = refToCanonical[key] || '';
                    for (const field of ['url', 'originalUrl', 'fullImage', 'original', 'sourceUrl']) delete result[field];
                    result.thumb = sanitizeSafeThumbnail(result.thumb);
                });
            }
            meta.fullImage = '';
            meta.content = '';
            meta.original = '';
        }
        return NodeRegistry.projectFields(meta);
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
        // 该字段与桌面写入共用无符号 16 位计数。65535 可写，再多一个会溢出。
        if (entries.length > 0xffff) throw new Error('图片资源数量超过 .kagyv 当前兼容格式上限');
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

    // 同一 Blob 只解码一次。文件切片仍要探测可读性，原文件可能已被替换。
    const verifiedImages = new WeakSet();
    const checkingImages = new WeakMap();
    const waitingDecodes = [];
    let activeDecodes = 0;

    async function decodeWorkspaceImage(blob) {
        if (activeDecodes >= 2) await new Promise(resolve => waitingDecodes.push(resolve));
        else activeDecodes++;
        try {
            if (typeof createImageBitmap === 'function' && blob.type !== 'image/svg+xml') {
                const bitmap = await createImageBitmap(blob, { resizeWidth: 1, resizeHeight: 1 });
                try { return bitmap.width > 0 && bitmap.height > 0; }
                finally { bitmap.close(); }
            }
            const url = URL.createObjectURL(blob);
            try {
                const image = new Image();
                image.src = url;
                await image.decode();
                return image.naturalWidth > 0 && image.naturalHeight > 0;
            } finally { URL.revokeObjectURL(url); }
        } catch {
            return false;
        } finally {
            if (waitingDecodes.length) waitingDecodes.shift()();
            else activeDecodes--;
        }
    }

    async function isBlobReadable(blob) {
        if (!(blob instanceof Blob) || !blob.size) return false;
        try { await blob.slice(0, 1).arrayBuffer(); }
        catch { return false; }
        if (verifiedImages.has(blob)) return true;
        if (checkingImages.has(blob)) return checkingImages.get(blob);
        const check = decodeWorkspaceImage(blob);
        checkingImages.set(blob, check);
        try {
            const valid = await check;
            if (valid) verifiedImages.add(blob);
            return valid;
        } finally { checkingImages.delete(blob); }
    }

    async function verifiedImageBlob(blob) {
        if (!await isBlobReadable(blob)) return null;
        let header;
        try { header = new Uint8Array(await blob.slice(0, 32).arrayBuffer()); }
        catch { return null; }
        const mime = imageMimeFromHeader(header);
        if (!mime || blob.type === mime) return blob;
        const typed = blob.slice(0, blob.size, mime);
        verifiedImages.add(typed);
        return typed;
    }

    // 单独的缓存文件可能被其他文件替换。常见图片只读文件头，归档切片由宿主按版本和长度直接复制。
    async function isLocalImageSource(path, signal, size = 0) {
        throwIfWorkspaceSaveAborted(signal);
        try {
            const response = await fetch('/local-file/read?path=' + encodeURIComponent(path), {
                headers: { Range: 'bytes=0-31' }, signal
            });
            const length = Number(response.headers?.get('Content-Range')?.split('/')[1]);
            if (size && length && size !== length) return false;
            if (response.status === 206 && imageMimeFromHeader(new Uint8Array(await response.arrayBuffer()))) return true;
            if (response.status === 200) {
                const blob = await response.blob();
                return (!size || blob.size === size) && !!await materializeWorkspaceBlob(blob);
            }
        } catch (error) {
            if (error?.name === 'AbortError') throw error;
        }
        throwIfWorkspaceSaveAborted(signal);
        try {
            const blob = await readWorkspaceTempPathBlob(path);
            return (!size || blob?.size === size) && !!await materializeWorkspaceBlob(blob);
        } catch { return false; }
    }

    function invalidateDeadEntryBlobCaches(entry) {
        if (!entry || !window.imageBlobCache) return;
        [entry.url, entry.originalUrl, entry.tempUrl].forEach(u => {
            if (u) window.imageBlobCache.delete(u);
        });
    }

    async function resolveReadableJobBlob(job, entry, signal) {
        const unreadable = new Map();
        try {
            for (const field of ['blob', 'data']) {
                const candidate = entry?.[field];
                if (!(candidate instanceof Blob)) continue;
                const valid = await materializeWorkspaceBlob(candidate, entry.mime, entry).catch(() => null);
                if (valid) return valid;
                if (entry[field] !== candidate) continue;
                unreadable.set(field, candidate);
                entry[field] = null;
                invalidateDeadEntryBlobCaches(entry);
            }
            return await readWorkspaceJobBlobWithFallback(job, signal);
        } finally {
            // 解码可能因内存不足暂时失败，不能丢弃用户手里的唯一一份数据。
            for (const [field, value] of unreadable) {
                if (!entry[field]) entry[field] = value;
            }
        }
    }

    // 固定一次保存的画布视图和图片编号，双端按同一组任务选择原件。
    function planWorkspaceArchive(options) {
        const current = Array.isArray(window.state?.nodes) ? window.state.nodes : [];
        const { jobs: imageJobs, processorKeys } = collectWorkspaceImageJobs(current);
        // 任务编号以运行中节点对象为索引，须先取出，再复制可变字段。
        // 缩略图补齐只改本次保存的副本，不能回写已经继续编辑的画布。
        const nodes = current.map(node => node && cloneSingleNode(detachedWorkspaceNode(node)));
        const edges = (window.state?.edges || []).map(edge => ({ ...edge }));
        const refToCanonical = Object.create(null);
        const canonicalByKey = new Map();
        const uniqueJobs = [];

        imageJobs.forEach(job => {
            const key = getWorkspaceJobKey(job);
            if (!key) return;
            let canonical = canonicalByKey.get(key);
            if (!canonical) {
                canonical = job.ref;
                canonicalByKey.set(key, canonical);
                uniqueJobs.push({ ...job, canonical, key, position: uniqueJobs.length + 1 });
            }
            refToCanonical[job.ref] = canonical;
        });
        return {
            nodes, edges, refToCanonical, uniqueJobs, processorKeys,
            signal: options.signal || null,
            report: typeof options.onProgress === 'function' ? options.onProgress : null,
            canvas: {
                zoom: window.state?.zoom || 1,
                panX: window.state?.panX || 0,
                panY: window.state?.panY || 0
            }
        };
    }

    function reportArchiveFailure(job, error, options, entry, stageReason = '') {
        const reason = stageReason || (/损坏|无法识别/.test(error?.message) ? '原图无法识别'
            : !entry && !job.source.url ? '找不到原图' : '原图读取失败');
        const method = stageReason ? '临时文件' : entry?.archiveOffset ? '工程切片'
            : entry?.tempPath ? '临时文件' : entry?.blob || entry?.data ? '独立副本'
            : job.source.url ? '图片地址' : job.source.thumbnail ? '仅有预览' : '无原图记录';
        window.operationLog?.record(stageReason ? '暂存原图' : '读取原图', '失败', {
            position: job.position, save: options.saveNumber, reason, method, node: job.nodeInfo?.type, slot: job.nodeInfo?.slot
        }, entry);
        // 界面可定位到具体节点。原始文件名、路径和异常原文不进运行日志。
        options.onImageFailure?.({ position: job.position, node: job.nodeInfo, reason, stage: !!stageReason });
        return { ref: job.canonical, reason };
    }

    async function describeWorkspaceArchive(plan, skippedImages, options) {
        const { nodes, edges, refToCanonical, processorKeys, signal, canvas } = plan;
        options.checkBeforeWrite?.();
        await ensureNodesHaveThumbnails(nodes, signal);
        options.checkBeforeWrite?.();
        const metaNodes = await Promise.all(nodes.map(node => sanitizeWorkspaceNodeForArchive(node, refToCanonical, processorKeys)));
        options.checkBeforeWrite?.();
        return {
            v: 1,
            app: '辉夜姬.Canvas',
            ts: new Date().toISOString(),
            canvas,
            nodes: metaNodes,
            edges,
            history: [],
            skippedImages: skippedImages.map(item => ({ ...item }))
        };
    }

    async function buildCurrentWorkspaceArchive(options = {}) {
        const plan = planWorkspaceArchive(options);
        const { report, signal, uniqueJobs, refToCanonical } = plan;

        report?.({ stage: 'collect', detail: `扫描到 ${uniqueJobs.length} 项图片资源...`, pct: 8 });
        const resources = new Map();
        const fileEntries = new Map();
        const skippedImages = [];
        let packedBytes = 0;
        let completed = 0;
        await runLimited(uniqueJobs, options.concurrency || 12, async job => {
            options.checkBeforeWrite?.();
            throwIfWorkspaceSaveAborted(signal);
            let skipped = false;
            try {
                const entry = getWorkspaceImageResource(job.source.imageRef);
                const blob = await resolveReadableJobBlob(job, entry, signal);
                if (!blob) throw new Error('画布图片资源不可读（' + (job.canonical || job.ref || '') + '）');
                throwIfWorkspaceSaveAborted(signal);
                const mime = blob.type || job.source.mime || 'image/png';
                resources.set(job.canonical, createArchiveResource(job.canonical, mime, blob));
                if (entry?.archiveOffset > 0) fileEntries.set(job.canonical, entry);
                packedBytes += Number(blob.size || 0);
            } catch (err) {
                if (err?.name === 'AbortError') throw err;
                skipped = true;
                skippedImages.push(reportArchiveFailure(job, err, options, getWorkspaceImageResource(job.source.imageRef)));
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

        const metaJson = await describeWorkspaceArchive(plan, skippedImages, options);
        report?.({ stage: 'write-blob', detail: '生成画布归档...', pct: 86, bytes: packedBytes });
        const blob = createKagyvArchiveBlob(metaJson, resources);
        return {
            blob,
            filename: options.filename || window.currentCanvasFileName || defaultWorkspaceFileName(),
            size: blob.size,
            meta: metaJson,
            resources,
            fileEntries,
            refToCanonical,
            skippedImages
        };
    }

    async function buildWorkspaceSaveManifest(options = {}) {
        const plan = planWorkspaceArchive(options);
        const { report, signal, uniqueJobs, refToCanonical } = plan;

        report?.({ stage: 'collect', detail: `正在扫描 ${uniqueJobs.length} 项图片资源清单...`, pct: 10 });

        // 写入成功后只更新本次实际参与归档的对象，不能按输出编号覆盖撤销记录的原图。
        const fileEntries = new Map();
        // 先等同一批正在进行的暂存。超时或中止不能卡住保存，更不能把迟到的地址写回已保存的工程。
        const pending = uniqueJobs.map(job => pendingStages.get(getWorkspaceImageResource(job.source.imageRef))).filter(Boolean);
        if (pending.length) {
            throwIfWorkspaceSaveAborted(signal);
            await new Promise(resolve => {
                const timer = setTimeout(done, 15000);
                function done() {
                    clearTimeout(timer);
                    signal?.removeEventListener('abort', done);
                    resolve();
                }
                signal?.addEventListener('abort', done, { once: true });
                Promise.all(pending).then(done, done);
            });
            throwIfWorkspaceSaveAborted(signal);
            options.checkBeforeWrite?.();
        }
        const jobMetaList = uniqueJobs.map(job => {
            const canonical = job.canonical;
            const entry = getWorkspaceImageResource(job.source.imageRef);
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
        // 沿用宿主已有的内嵌原图通道。限额按整份工程计算，防止大图撑爆 WebView 消息。
        let inlineRemaining = WORKSPACE_SAVE_BASE64_FALLBACK_MAX_BYTES;
        let completed = 0;

        await runLimited(jobMetaList, Math.min(options.concurrency || 2, 2), async (metaItem) => {
            options.checkBeforeWrite?.();
            throwIfWorkspaceSaveAborted(signal);
            const { job, canonical, sliceSourcePath, tempFilePath, localDirectPath } = metaItem;
            const entry = metaItem.entry;
            let resourceItem = null;
            let stageReason = '';
            let skipped = false;

            try {
                const hasValidSlice = !!(sliceSourcePath && pathExistsOnDisk(sliceSourcePath));
                const hasValidTempFile = !!(tempFilePath && pathExistsOnDisk(tempFilePath));
                const validLocalDirectPath = (localDirectPath && pathExistsOnDisk(localDirectPath)) ? localDirectPath : '';

                // 1. 直接复用切片。宿主在同一打开的源文件上检查版本、偏移和实际复制长度。
                if (hasValidSlice && entry.archiveVersion) {
                    resourceItem = {
                        id: canonical,
                        mime: entry.mime || 'image/png',
                        sourceType: 'slice',
                        sourcePath: sliceSourcePath,
                        sourceVersion: entry.archiveVersion || '',
                        offset: Number(entry.archiveOffset),
                        length: Number(entry.size)
                    };
                }
                // 2. 检查是否有本地临时缓存路径 (物理文件存在)
                else if (hasValidTempFile && await isLocalImageSource(tempFilePath, signal, entry.size)) {
                    resourceItem = {
                        id: canonical,
                        mime: entry.mime || 'image/png',
                        sourceType: 'file',
                        sourcePath: tempFilePath,
                        length: entry.size || undefined
                    };
                }
                // 3. 极速直通：检查是否原本就对应本地磁盘物理文件（如导入本地图片、下载目录原图等，免除无意义的 HTTP 读写与二次落盘）
                else if (validLocalDirectPath && validLocalDirectPath !== tempFilePath && await isLocalImageSource(validLocalDirectPath, signal)) {
                    resourceItem = {
                        id: canonical,
                        mime: entry?.mime || job?.source?.mime || 'image/png',
                        sourceType: 'file',
                        sourcePath: validLocalDirectPath
                    };
                }
                // 4. 原文件已被删除或内存 Blob / Data / URL 需要重新落盘或转 Base64
                else {
                    const blob = await resolveReadableJobBlob(job, entry, signal);

                    if (!(blob instanceof Blob)) throw new Error('找不到原图');
                    const native = window.nativeBridge?.isAvailable?.();
                    const fields = { save: options.saveNumber, position: job.position };
                    let staged;
                    if (native) {
                        try {
                            if (pendingStages.has(entry)) throw new Error('暂存超时');
                            staged = await cacheWorkspaceImageBlobToTemp(canonical, blob);
                            if (!staged?.tempPath) stageReason = '暂存目录不可用';
                        } catch (error) {
                            stageReason = stageFailure(error);
                        }
                        throwIfWorkspaceSaveAborted(signal);
                    }
                    const mime = blob.type || entry?.mime || 'image/png';
                    if (staged?.tempPath) {
                        resourceItem = { id: canonical, mime, sourceType: 'file', sourcePath: staged.tempPath, length: blob.size };
                        if (tempFilePath || sliceSourcePath) {
                            window.operationLog?.record('读取原图', '已恢复', { ...fields, method: '独立副本' }, entry);
                        }
                    } else {
                        if (native) {
                            if (blob.size > inlineRemaining) throw new Error(stageReason);
                            inlineRemaining -= blob.size;
                            window.operationLog?.record('暂存原图', '失败', { ...fields, reason: stageReason }, entry);
                        }
                        stageReason = '';
                        const dataBase64 = await blobToBase64(blob);
                        throwIfWorkspaceSaveAborted(signal);
                        if (!dataBase64) throw new Error('原图读取失败');
                        resourceItem = { id: canonical, mime, sourceType: 'base64', dataBase64, length: blob.size };
                        if (native) window.operationLog?.record('准备保存', '已恢复', { ...fields, method: '直接写入' }, entry);
                    }
                }

                if (resourceItem) {
                    if ((resourceItem.sourceType === 'file' || resourceItem.sourceType === 'slice') && (!resourceItem.sourcePath || typeof resourceItem.sourcePath !== 'string' || !resourceItem.sourcePath.trim())) {
                        throw new Error(`资源物理路径为空 (${canonical})`);
                    }
                    resources.push(resourceItem);
                    if (entry) fileEntries.set(canonical, entry);
                } else {
                    throw new Error('找不到原图');
                }
            } catch (err) {
                if (err?.name === 'AbortError') throw err;
                skipped = true;
                skippedImages.push(reportArchiveFailure(job, err, options, entry, stageReason));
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

        const metaJson = await describeWorkspaceArchive(plan, skippedImages, options);

        return {
            filename: options.filename || window.currentCanvasFileName || defaultWorkspaceFileName(),
            metaJson,
            resources,
            fileEntries,
            skippedImages,
            refToCanonical
        };
    }

    function normalizeImportedWorkspaceNode(metaNode) {
        const node = detachedWorkspaceNode(metaNode || {});
        if (node.type === 'crop') restoreCropSelection(node);

        // 1. 基础身份与坐标保全
        if (!node.id || typeof node.id !== 'string') {
            node.id = 'node_' + Math.random().toString(36).slice(2, 11) + '_' + Date.now().toString(36).slice(4);
        }
        node.type = String(node.type || 'text').trim() || 'text';
        node.x = Number.isFinite(Number(node.x)) ? Number(node.x) : 0;
        node.y = Number.isFinite(Number(node.y)) ? Number(node.y) : 0;

        // 默认尺寸兜底保障，杜绝宽高为 0/NaN 导致布局坍塌与连线端点重叠
        const [w, h] = NodeRegistry.sizeFor(node.type, true);
        const fallback = { w, h };
        const parsedW = Number(node.width);
        const parsedH = Number(node.height);
        node.width = (Number.isFinite(parsedW) && parsedW > 0) ? parsedW : fallback.w;
        node.height = (Number.isFinite(parsedH) && parsedH > 0) ? parsedH : fallback.h;

        // 2. 清理所有运行态与临时锁定标记，防止导入后死锁在生成中
        if (NodeRegistry.get(node.type)?.generation) node.isGenerating = false;


        const defaultThumbSize = getCanvasPreviewImageSizeLimit();

        const cleanImportedImageSketch = (sketch) => {
            if (!sketch || typeof sketch !== 'object') return sketch;
            const next = { ...sketch };
            if (!next.baseImageRef || /^(blob:|\/local-file\/)/i.test(next.baseImageUrl || '')) {
                next.baseImageUrl = '';
            }
            return next;
        };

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
            if (node.type === 'image' && node.imageSketch) {
                node.imageSketch = cleanImportedImageSketch(node.imageSketch);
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
                if (nextRes.imageSketch) {
                    nextRes.imageSketch = cleanImportedImageSketch(nextRes.imageSketch);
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

    function hydrateProcessorResults(node) {
        if (node.type !== 'imageProcessor' || !Array.isArray(node.processorResults)) return false;
        let changed = false;
        node.processorResults = node.processorResults.map(item => {
            const url = item?.imageRef && getWorkspaceImageUrl(item.imageRef);
            if (!url || url === item.url) return item;
            changed = true;
            return { ...item, url };
        });
        return changed;
    }

    // 挂载、撤销和后台补读使用同一套映射。后台只更新原图，保留已经显示的缩略图。
    function hydrateWorkspaceNodeResourceUrls(nodes, { restoreContent = true } = {}) {
        let changed = false;
        function update(item, key, url) {
            if (item[key] === url) return;
            item[key] = url;
            changed = true;
        }
        for (const node of nodes || []) {
            if (!node) continue;
            if (hydrateProcessorResults(node)) changed = true;
            const url = node.imageRef && getWorkspaceImageUrl(node.imageRef);
            if (url) {
                const output = NodeRegistry.outputFor(node);
                if (output) update(node, output.url, url);
                else if (node.type === 'image' || node.type === 'sketch') {
                    update(node, 'fullImage', url);
                    if (restoreContent && !String(node.content || '').startsWith('data:image/')) update(node, 'content', url);
                }
            }
            if (node.imageSketch?.baseImageRef) {
                const baseUrl = getWorkspaceImageUrl(node.imageSketch.baseImageRef);
                if (baseUrl) update(node.imageSketch, 'baseImageUrl', baseUrl);
            }
            if (node.type !== 'preview' || !Array.isArray(node.results)) continue;
            for (const item of node.results) {
                if (item?.type !== 'image') continue;
                if (item.imageRef) {
                    const original = getWorkspaceImageUrl(item.imageRef);
                    if (original) {
                        update(item, 'url', original);
                        update(item, 'fullImage', original);
                        update(item, 'originalUrl', original);
                    }
                }
                if (item.imageSketch?.baseImageRef) {
                    const baseUrl = getWorkspaceImageUrl(item.imageSketch.baseImageRef);
                    if (baseUrl) update(item.imageSketch, 'baseImageUrl', baseUrl);
                }
            }
        }
        return changed;
    }

    async function restorePhysicalImageResources() {
        const owner = CanvasDocument.active;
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
        const resources = window.canvasImageResources;
        for (const entry of entriesToRestore) {
            if (owner !== CanvasDocument.active || resources !== window.canvasImageResources) return;
            try {
                await getWorkspaceImageBlob(entry.id);
            } catch (err) {
                console.warn(`[Archive] 恢复归档/物理切片图片失败 ${entry.id}:`, err);
            }
        }

        if (!owner || owner !== CanvasDocument.active || resources !== window.canvasImageResources) return;
        if (hydrateWorkspaceNodeResourceUrls(owner.nodes, { restoreContent: false })) {
            CanvasBus.emit(CanvasEvents.WORKSPACE_IMAGES_READY, owner);
        }
    }
    window.restorePhysicalImageResources = restorePhysicalImageResources;
    window.restoreWorkspaceImageResources = restorePhysicalImageResources;

    function createWorkspaceSnapshotFromArchive(archive, options = {}) {
        const meta = archive?.meta || {};
        const source = archive?.source || {};
        const filePath = options.path || source.path || source.nativePath || '';
        const images = archive?.images || new Map();
        const fileHandle = options.fileHandle || source.handle || null;
        if (fileHandle) {
            for (const entry of images.values()) {
                if (entry?.archiveOffset > 0) entry.archiveHandle = fileHandle;
            }
        }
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
            fileHandle,
            lastFileSize: Number(options.size || source.size || 0)
        };
    }

    function prepareWorkspaceResources(data) {
        if (data.filePath && data.imageResources && typeof data.imageResources.forEach === 'function') {
            data.imageResources.forEach(entry => {
                if (entry && !entry.archiveSourcePath) {
                    entry.archiveSourcePath = data.filePath;
                }
            });
        }
        hydrateWorkspaceNodeResourceUrls(data.nodes);
    }
    window.prepareWorkspaceResources = prepareWorkspaceResources;

    // 只在本次会话内比较。逐块摘要覆盖正文，不一次性把整个工程转成 ArrayBuffer。
    async function workspaceFileVersion(file, checkActive) {
        const chunkSize = 4 * 1024 * 1024;
        const hashes = new Uint8Array(Math.ceil(file.size / chunkSize) * 32);
        for (let start = 0; start < file.size; start += chunkSize) {
            checkActive?.();
            const chunk = await file.slice(start, start + chunkSize).arrayBuffer();
            const hash = await crypto.subtle.digest('SHA-256', chunk);
            hashes.set(new Uint8Array(hash), start / chunkSize * 32);
        }
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', hashes));
        checkActive?.();
        return [file.size, file.lastModified, digest.join('-')].join(':');
    }
    window.workspaceFileVersion = workspaceFileVersion;

    async function createWorkspaceSnapshotFromSource(input, options = {}) {
        const archive = await parseKagyvArchive(input, options);
        const snapshot = createWorkspaceSnapshotFromArchive(archive, {
            name: options.name,
            path: options.path,
            fileHandle: options.fileHandle,
            size: options.size || archive.source?.size
        });
        snapshot.fileVersion = input.fileVersion || '';
        if (snapshot.fileHandle && archive.source?.blob instanceof File) {
            snapshot.fileVersion = await workspaceFileVersion(archive.source.blob, () => throwIfArchiveAborted(options.signal));
        }
        return snapshot;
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
    window.getWorkspaceImageResource = getWorkspaceImageResource;
    window.getWorkspaceImageBlob = getWorkspaceImageBlob;
    window.readWorkspaceOriginal = readWorkspaceOriginal;
    window.resolveWorkspaceOriginalUrl = resolveWorkspaceOriginalUrl;
    window.captureImageSource = captureImageSource;
    window.getWorkspaceImageUrl = getWorkspaceImageUrl;
    window.verifiedImageBlob = verifiedImageBlob;
    window.registerWorkspaceImageBlobFromUrl = registerWorkspaceImageBlobFromUrl;
    window.releaseWorkspaceImageUrls = releaseWorkspaceImageUrls;
    window.defaultWorkspaceFileName = defaultWorkspaceFileName;
})();
