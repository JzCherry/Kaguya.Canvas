// 辉夜姬.Canvas - 参考图预处理、图床上传、提示词反推与网络重试传输层 (api-transport.js)

        function getApiPlatformName(baseUrl = aiConfig.baseUrl, apiType = aiConfig.apiType) {
            if (isTangguoBaseUrl(baseUrl)) return '糖果 API';
            if (isMookoBaseUrl(baseUrl)) return '木瓜 API';
            const endpoint = normalizeOpenAICompatBaseUrl(baseUrl || '');
            try {
                const host = new URL(endpoint).hostname.toLowerCase();
                if (host.includes('comfly.chat') || host.includes('comfly.org') || host.includes('apilio.ai')) return host.includes('apilio.ai') ? 'Apilio' : 'Comfly';
                if (apiType === 'gemini') return 'Gemini 官方';
                return host || (apiType === 'openai' ? 'OpenAI 兼容' : apiType);
            } catch (e) {
                if (apiType === 'gemini') return 'Gemini 官方';
                if (apiType === 'openai') return 'OpenAI 兼容';
                return apiType || '未知平台';
            }
        }

        function extractGeminiResultItems(data) {
            const results = [];
            const cost = data?.cost ?? data?.usage?.cost ?? data?.task?.cost ?? data?.task?.usage?.cost ?? data?.task?.data?.cost;

            const pushGeminiImageBlock = (block) => {
                if (!block) return;
                const mimeType = String(block.mime_type || block.mimeType || 'image/png').trim();
                let url = '';
                if (block.data) {
                    const rawData = String(block.data);
                    const trimmed = rawData.trim();
                    if (mimeType === 'image/svg+xml' && (trimmed.startsWith('<svg') || trimmed.startsWith('<?xml'))) {
                        url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(rawData)}`;
                    } else {
                        url = `data:${mimeType};base64,${rawData}`;
                    }
                } else if (block.url || block.uri) {
                    url = String(block.url || block.uri).trim();
                }
                if (!url) return;
                const item = { type: 'image', url };
                if (cost != null) {
                    item.cost = cost;
                }
                results.push(item);
            };

            const pushGeminiTextOrImages = (rawText) => {
                const trimmed = String(rawText || '').trim();
                if (!trimmed) return;
                const matchedUrls = [];
                const seenUrls = new Set();
                const mdImgRegex = /!\[[^\]]*\]\((https?:\/\/[^\s)]+|data:image\/[^\s)]+)\)/gi;
                let match;
                while ((match = mdImgRegex.exec(trimmed)) !== null) {
                    const rawUrl = String(match[1] || '').trim();
                    const normalizedUrl = typeof normalizeMookoImageUrl === 'function' ? normalizeMookoImageUrl(rawUrl) : rawUrl;
                    if (normalizedUrl && !seenUrls.has(normalizedUrl)) {
                        seenUrls.add(normalizedUrl);
                        matchedUrls.push(normalizedUrl);
                    }
                }
                if (matchedUrls.length === 0 && (trimmed.startsWith('data:image/') || /^https?:\/\/\S+\.(?:png|jpe?g|webp|gif|svg|avif)(?:\?\S*)?$/i.test(trimmed))) {
                    const normalizedUrl = typeof normalizeMookoImageUrl === 'function' ? normalizeMookoImageUrl(trimmed) : trimmed;
                    if (normalizedUrl) matchedUrls.push(normalizedUrl);
                }
                if (matchedUrls.length > 0) {
                    matchedUrls.forEach(url => {
                        const item = { type: 'image', url };
                        if (cost != null) item.cost = cost;
                        results.push(item);
                    });
                    return;
                }
                results.push({ type: 'text', content: trimmed });
            };

            const processBlocks = (blocks) => {
                if (!Array.isArray(blocks)) return;
                blocks.forEach(block => {
                    if (!block) return;
                    if (block.type === 'image' && (block.data || block.url || block.uri)) {
                        pushGeminiImageBlock(block);
                    } else if (block.type === 'text' && block.text && block.text.trim()) {
                        pushGeminiTextOrImages(block.text);
                    }
                });
            };

            if (data && Array.isArray(data.steps)) {
                data.steps.forEach(step => {
                    if (step.type === 'model_output' || step.type === 'modelOutput') {
                        processBlocks(step.content || step.contents || []);
                    }
                });
                return results;
            }

            if (data && Array.isArray(data.outputs)) {
                processBlocks(data.outputs);
                return results;
            }

            const parts = data?.candidates?.[0]?.content?.parts || [];
            parts.forEach(part => {
                const inlineData = part.inlineData || part.inline_data;
                if (inlineData?.data) {
                    pushGeminiImageBlock(inlineData);
                    return;
                }
                if (part.text && part.text.trim()) {
                    pushGeminiTextOrImages(part.text);
                }
            });
            return results;
        }

        function geminiResultsToChatContent(data) {
            const results = extractGeminiResultItems(data);
            return results.map(item => {
                if (item.type === 'image') return `![generated image](${item.url})`;
                return item.content;
            }).filter(Boolean).join('\n\n') || '无返回内容';
        }

        function getCustomModelByRefForApi(modelRef) {
            const ref = String(modelRef || '').trim();
            if (!ref) return {};
            if (typeof findCustomModelByRef === 'function') return findCustomModelByRef(ref) || {};
            const models = typeof getCustomModels === 'function' ? getCustomModels() : [];
            return models.find(m => String(m?.uid || m?.ref || m?.customId || m?.id || '').trim() === ref)
                || models.find(m => !m.uid && String(m?.modelId || m?.id || '').trim() === ref)
                || {};
        }

        function resolveModelIdForApi(modelRef) {
            if (typeof resolveModelId === 'function') return resolveModelId(modelRef);
            const customModel = getCustomModelByRefForApi(modelRef);
            return customModel && (customModel.modelId || customModel.id)
                ? String(customModel.modelId || customModel.id).trim()
                : modelRef;
        }

        function getEffectiveApiConfig(modelId, fallback = {}) {
            const customModel = getCustomModelByRefForApi(modelId);
            const apiType = customModel.apiType || fallback.apiType || aiConfig.apiType || 'openai';
            const apiKey = customModel.apiKey && customModel.apiKey.trim() !== ''
                ? customModel.apiKey.trim()
                : (fallback.apiKey ?? aiConfig.apiKey ?? '');
            const baseUrl = customModel.baseUrl && customModel.baseUrl.trim() !== ''
                ? customModel.baseUrl.trim()
                : (fallback.baseUrl ?? aiConfig.baseUrl ?? '');
            return { apiType, apiKey, baseUrl, modelId: resolveModelIdForApi(modelId) };
        }

        // 核心：动态获取生效的 API KEY
        function getEffectiveKey(modelId, fallbackGlobalKey = aiConfig.apiKey) {
            return getEffectiveApiConfig(modelId, { apiKey: fallbackGlobalKey }).apiKey;
        }

        function getNormalizedBaseUrl(modelId) {
            const apiConfig = getEffectiveApiConfig(modelId);
            if (apiConfig.apiType === 'gemini') {
                return normalizeMookoGeminiBaseUrl(apiConfig.baseUrl) || stripComflyApiPath(apiConfig.baseUrl);
            }
            return normalizeOpenAICompatBaseUrl(apiConfig.baseUrl);
        }

        function getDefaultReverseModel() {
            const chatModel = getAllModels().find(model => model.type === 'chat');
            return chatModel?.id || aiConfig.defaultModel;
        }

        function compressImageToDataUrl(src, maxSize = 1080) {
            return new Promise(resolve => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = async () => {
                    try {
                        const sourceW = img.naturalWidth || img.width || 1;
                        const sourceH = img.naturalHeight || img.height || 1;
                        
                        // 估算原始 DataURL 的大概字节大小，Base64 长度大约是实际字节数的 1.33 倍
                        // 如果分辨率已经小于等于最大限制，且文件体积本来就很小（约小于 200KB），则不需要压缩，直接返回原图
                        const isSmallImage = src.length < 270000;
                        if (sourceW <= maxSize && sourceH <= maxSize && isSmallImage) {
                            resolve(src);
                            return;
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
                        
                        // 使用 64x64 极小探针画布检测透明像素（JPEG 直接跳过），杜绝大图同步 GPU 回读阻塞动画
                        let hasAlpha = false;
                        if (!/^data:image\/jpe?g;/i.test(src)) {
                            try {
                                const probeW = Math.max(1, Math.min(64, targetW));
                                const probeH = Math.max(1, Math.min(64, targetH));
                                const probeCanvas = document.createElement('canvas');
                                probeCanvas.width = probeW;
                                probeCanvas.height = probeH;
                                const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
                                if (probeCtx) {
                                    probeCtx.drawImage(img, 0, 0, probeW, probeH);
                                    const data = probeCtx.getImageData(0, 0, probeW, probeH).data;
                                    for (let i = 3, len = data.length; i < len; i += 4) {
                                        if (data[i] < 250) {
                                            hasAlpha = true;
                                            break;
                                        }
                                    }
                                }
                            } catch (e) {
                                hasAlpha = false;
                            }
                        }

                        const canvas = document.createElement('canvas');
                        canvas.width = targetW;
                        canvas.height = targetH;
                        const ctx = canvas.getContext('2d');
                        if (!hasAlpha) {
                            ctx.fillStyle = '#ffffff';
                            ctx.fillRect(0, 0, targetW, targetH);
                        }
                        ctx.drawImage(img, 0, 0, targetW, targetH);

                        const encodeAsync = (mime, quality) => new Promise(done => {
                            if (typeof canvas.toBlob === 'function') {
                                try {
                                    canvas.toBlob(blob => {
                                        if (!blob) {
                                            try { done(canvas.toDataURL(mime, quality)); } catch (_) { done(''); }
                                            return;
                                        }
                                        const reader = new FileReader();
                                        reader.onload = () => done(typeof reader.result === 'string' ? reader.result : '');
                                        reader.onerror = () => done('');
                                        reader.readAsDataURL(blob);
                                    }, mime, quality);
                                    return;
                                } catch (_) {}
                            }
                            try { done(canvas.toDataURL(mime, quality)); } catch (_) { done(''); }
                        });

                        let compressedDataUrl;
                        if (hasAlpha) {
                            compressedDataUrl = await encodeAsync('image/webp', 0.8);
                            if (!compressedDataUrl.startsWith('data:image/webp') && compressedDataUrl.length >= src.length) {
                                compressedDataUrl = src;
                            }
                        } else {
                            compressedDataUrl = await encodeAsync('image/jpeg', 0.8);
                        }
                        
                        // 确保压缩后的数据确实更小，否则使用原图
                        if (compressedDataUrl && compressedDataUrl.length < src.length) {
                            resolve(compressedDataUrl);
                        } else {
                            resolve(src);
                        }
                    } catch (e) {
                        resolve(src);
                    }
                };
                img.onerror = () => resolve(src);
                img.src = src;
            });
        }

        async function prepareVisionImageUrl(url, node = null) {
            let dataUrl = '';
            try {
                dataUrl = await prepareGenerationReferenceImageUrl(url);
            } catch (e) {
                if (typeof url === 'string') dataUrl = url;
            }
            if (node && node.compressRefEnabled && dataUrl && dataUrl.startsWith('data:image/')) {
                try {
                    if (typeof window.compressRefImageForDrawing === 'function') {
                        dataUrl = await window.compressRefImageForDrawing(dataUrl);
                    } else {
                        dataUrl = await compressImageToDataUrl(dataUrl, 1000);
                    }
                } catch (e) {
                    console.error('Failed to compress vision image:', e);
                }
            }
            return dataUrl;
        }

        function readBlobAsDataUrlForApi(blob) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => reject(new Error('无法读取本地参考图，请重新导入图片后再生成'));
                reader.readAsDataURL(blob);
            });
        }

        async function prepareGenerationReferenceImageUrl(url) {
            if (!url) return '';

            // 1. 文件夹参考图特殊处理
            if (typeof url === 'object' && url.type === 'folder-image') {
                if (typeof readFolderImageAsDataUrl !== 'function') {
                    throw new Error('无法读取文件夹参考图，请重新选择文件夹后再生成');
                }
                return readFolderImageAsDataUrl(url);
            }

            // 提取结构化元数据
            const refObj = (typeof url === 'object' && url !== null) ? url : null;
            const imageRef = refObj?.imageRef || (typeof url === 'string' && window.canvasImageResources?.has(url) ? url : '');
            const targetNodeId = refObj?.nodeId || '';
            const fallbackThumb = refObj?.thumb || '';
            const rawUrl = refObj
                ? (typeof getReferenceImageUrl === 'function' ? getReferenceImageUrl(refObj) : (refObj.url || refObj.thumb || ''))
                : String(url || '').trim();

            // 2. 若直接是 data:image/，直接返回
            if (rawUrl && rawUrl.startsWith('data:image/')) {
                return rawUrl;
            }

            // 3. 核心优先级：优先通过 imageRef 从物理临时暂存区 / 工作区资源中恢复 Blob（即使当前会话中的 ObjectURL 失效）
            if (imageRef && typeof getWorkspaceImageBlob === 'function') {
                try {
                    const wsBlob = await getWorkspaceImageBlob(imageRef);
                    if (wsBlob instanceof Blob && wsBlob.size > 0) {
                        const dataUrl = await readBlobAsDataUrlForApi(wsBlob);
                        if (dataUrl && dataUrl.startsWith('data:image/')) {
                            return dataUrl;
                        }
                    }
                } catch (e) {
                    console.warn(`[prepareGenerationReferenceImageUrl] 通过 imageRef(${imageRef}) 读取暂存文件失败:`, e);
                }
            }

            // 4. 尝试从 URL (fetchImageBlob) 中获取
            if (rawUrl) {
                try {
                    if (typeof fetchImageBlob === 'function') {
                        const blob = await fetchImageBlob(rawUrl);
                        if (blob instanceof Blob && blob.size > 0) {
                            const typedBlob = blob.type ? blob : new Blob([blob], { type: 'image/png' });
                            const dataUrl = await readBlobAsDataUrlForApi(typedBlob);
                            if (dataUrl && dataUrl.startsWith('data:image/')) {
                                return dataUrl;
                            }
                        }
                    } else if (rawUrl.startsWith('data:image/')) {
                        return rawUrl;
                    }
                } catch (fetchErr) {
                    console.warn(`[prepareGenerationReferenceImageUrl] fetchImageBlob(${rawUrl}) 失败:`, fetchErr);
                }
            }

            // 5. 跨维节点与物理暂存全量反查（针对重启会话/撤销重做/历史记录导致的旧 blob: URL）
            if (targetNodeId && window.state && Array.isArray(window.state.nodes)) {
                const targetNode = window.state.nodes.find(n => n.id === targetNodeId);
                if (targetNode) {
                    // 5.0 若目标是裁剪节点，优先确保使用裁剪后的结果图（绝对禁止越过裁剪使用裁剪前原图）
                    if (targetNode.type === 'crop') {
                        if (targetNode.cropResultUrl && targetNode.cropResultUrl.startsWith('data:image/')) {
                            return targetNode.cropResultUrl;
                        }
                        if (typeof runCropNodeOutput === 'function') {
                            try {
                                const cropUrl = await runCropNodeOutput(targetNode);
                                if (cropUrl && cropUrl.startsWith('data:image/')) {
                                    return cropUrl;
                                }
                            } catch (_) {}
                        }
                    }

                    // 5.0b 若目标节点经过了草图画板编辑/裁剪（具有 imageSketch），优先使用编辑裁剪后的合成图片
                    if (targetNode.imageSketch || targetNode.sourceQuality === 'image-sketch') {
                        if (targetNode.fullImage && targetNode.fullImage.startsWith('data:image/')) {
                            return targetNode.fullImage;
                        }
                        if (targetNode.content && targetNode.content.startsWith('data:image/')) {
                            return targetNode.content;
                        }
                    }

                    // 5.1 检查节点自身的 imageRef
                    if (targetNode.imageRef && typeof getWorkspaceImageBlob === 'function') {
                        try {
                            const nodeBlob = await getWorkspaceImageBlob(targetNode.imageRef);
                            if (nodeBlob instanceof Blob && nodeBlob.size > 0) {
                                const dataUrl = await readBlobAsDataUrlForApi(nodeBlob);
                                if (dataUrl && dataUrl.startsWith('data:image/')) {
                                    return dataUrl;
                                }
                            }
                        } catch (e) {}
                    }
                    // 5.2 检查 preview 节点的 activePreview 资源
                    if (targetNode.type === 'preview' && Array.isArray(targetNode.results)) {
                        const resIndex = refObj?.resultIndex != null ? Number(refObj.resultIndex) : (targetNode.activePreviewIndex || 0);
                        const resItem = targetNode.results[resIndex] || targetNode.results[0];
                        if (resItem?.imageRef && typeof getWorkspaceImageBlob === 'function') {
                            try {
                                const resBlob = await getWorkspaceImageBlob(resItem.imageRef);
                                if (resBlob instanceof Blob && resBlob.size > 0) {
                                    const dataUrl = await readBlobAsDataUrlForApi(resBlob);
                                    if (dataUrl && dataUrl.startsWith('data:image/')) {
                                        return dataUrl;
                                    }
                                }
                            } catch (e) {}
                        }
                        if (resItem?.thumb && resItem.thumb.startsWith('data:image/')) {
                            console.warn('[prepareGenerationReferenceImageUrl] 原图暂存丢失，已平滑降级使用 Preview 缩略图');
                            return resItem.thumb;
                        }
                    }
                    // 5.3 检查节点的 thumb / content Base64
                    const nodeThumb = targetNode.thumb || targetNode.content || '';
                    if (nodeThumb && nodeThumb.startsWith('data:image/')) {
                        console.warn('[prepareGenerationReferenceImageUrl] 原图暂存丢失，已平滑降级使用节点内置缩略图');
                        return nodeThumb;
                    }
                }
            }

            // 6. 兜底尝试 fallbackThumb
            if (fallbackThumb && fallbackThumb.startsWith('data:image/')) {
                console.warn('[prepareGenerationReferenceImageUrl] 已降级使用传入的参考图缩略图');
                return fallbackThumb;
            }

            // 若原本不是 blob: 开头的普通网络 URL，直接返回原网络 URL 供生图使用
            if (rawUrl && !rawUrl.startsWith('blob:') && (rawUrl.startsWith('http://') || rawUrl.startsWith('https://'))) {
                return rawUrl;
            }

            throw new Error('无法读取本地参考图，请重新导入图片后再生成');
        }

        async function dataURLToBlob(dataUrl) {
            try {
                const res = await fetch(dataUrl);
                if (res.ok) return await res.blob();
            } catch (e) {}
            const arr = String(dataUrl || '').split(',');
            if (arr.length < 2) throw new Error('参考图数据格式异常，无法上传');
            // 畸形 data URL（缺少冒号或分号）下 match 返回 null，直接取 [1] 会抛 TypeError
            const mime = arr[0].match(/:(.*?);/)?.[1] || 'image/png';
            const bstr = atob(arr[1]);
            let n = bstr.length;
            const u8arr = new Uint8Array(n);
            for (let i = 0; i < n; i++) {
                u8arr[i] = bstr.charCodeAt(i);
            }
            return new Blob([u8arr], { type: mime });
        }

        async function uploadToComfly(base64Data, apiKey, signal = null) {
            const effectiveKey = apiKey || aiConfig.apiKey;
            if (!effectiveKey) {
                throw new Error('未配置 API Key，请在设置中填写全局 API Key 或专用的 Comfly API Key');
            }

            throwIfSignalAborted(signal);

            let blob;
            try {
                blob = await dataURLToBlob(base64Data);
            } catch (e) {
                throw new Error('参考图转换失败，无法上传');
            }

            if (window.appSettings && window.appSettings.debugMode) {
                const confirmed = await showDebugConfirmModal({
                    stepName: '上传参考图 (Comfly 文件上传)',
                    endpoint: 'https://ai.comfly.org/v1/files',
                    payload: base64Data
                });
                if (!confirmed) {
                    const cancelErr = new Error('调试已中止');
                    cancelErr.isAbortedByDebug = true;
                    throw cancelErr;
                }
            }

            throwIfSignalAborted(signal);

            const formData = new FormData();
            formData.append('file', blob, 'reference_image.png');

            const response = await fetch('https://ai.comfly.org/v1/files', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${effectiveKey}`
                },
                body: formData,
                signal: signal
            });

            if (!response.ok) {
                let errorMsg = response.statusText;
                try {
                    const errJson = await response.json();
                    errorMsg = errJson?.error?.message || response.statusText;
                } catch(e) {}
                throw new Error(`上传失败: ${errorMsg}`);
            }

            const data = await response.json();
            const url = data.url || data.data?.url || (data.id ? `https://ai.comfly.org/v1/files/${data.id}/content` : '');
            if (url) {
                return url;
            }
            throw new Error('上传成功，但服务器响应未包含图片 URL 链接');
        }

        async function uploadToImgBB(base64Data, apiKey, signal = null) {
            if (!apiKey) {
                throw new Error('未配置 ImgBB API Key，请先在设置中填写并保存。');
            }
            const cleanBase64 = String(base64Data || '').replace(/^data:[^,]+,/, '');
            if (!cleanBase64) {
                throw new Error('无效的参考图数据，无法上传到图床');
            }

            throwIfSignalAborted(signal);

            if (window.appSettings && window.appSettings.debugMode) {
                const confirmed = await showDebugConfirmModal({
                    stepName: '上传参考图 (ImgBB 图床)',
                    endpoint: `https://api.imgbb.com/1/upload?key=${apiKey}`,
                    payload: base64Data
                });
                if (!confirmed) {
                    const cancelErr = new Error('调试已中止');
                    cancelErr.isAbortedByDebug = true;
                    throw cancelErr;
                }
            }

            throwIfSignalAborted(signal);

            const formData = new FormData();
            formData.append('image', cleanBase64);

            const response = await fetch(`https://api.imgbb.com/1/upload?key=${apiKey}`, {
                method: 'POST',
                body: formData,
                signal: signal
            });

            if (!response.ok) {
                let errorMsg = response.statusText;
                try {
                    const errJson = await response.json();
                    errorMsg = errJson?.error?.message || errorMsg;
                } catch(e) {}
                throw new Error(`上传图床失败: ${errorMsg}`);
            }

            const data = await response.json();
            if (data && data.data && data.data.url) {
                return data.data.url;
            }
            throw new Error('上传图床成功，但未获取到图片链接');
        }

        function buildRefBatchCacheKey(ref, node) {
            const compressFlag = node && node.compressRefEnabled ? '1' : '0';
            const modeFlag = window.appSettings?.refImageMode || 'base64';
            if (typeof ref === 'string') {
                return `s|${compressFlag}|${modeFlag}|${ref.length}|${ref.slice(0, 96)}|${ref.slice(-48)}`;
            }
            if (ref && typeof ref === 'object') {
                if (ref.type === 'folder-image') {
                    return `f|${compressFlag}|${modeFlag}|${ref.path || ref.name || ''}`;
                }
                const idKey = ref.imageRef || ref.url || (typeof getReferenceImageUrl === 'function' ? getReferenceImageUrl(ref) : '') || '';
                if (idKey) {
                    return `o|${compressFlag}|${modeFlag}|${ref.nodeId || ''}|${ref.resultIndex ?? ''}|${idKey.length}|${idKey.slice(0, 96)}`;
                }
            }
            return null;
        }

        async function resolveReferenceImageBlobFast(url) {
            if (!url || (typeof url === 'object' && url.type === 'folder-image')) return null;
            const refObj = (typeof url === 'object' && url !== null) ? url : null;
            const imageRef = refObj?.imageRef || (typeof url === 'string' && window.canvasImageResources?.has(url) ? url : '');
            const rawUrl = refObj
                ? (typeof getReferenceImageUrl === 'function' ? getReferenceImageUrl(refObj) : (refObj.url || refObj.thumb || ''))
                : String(url || '').trim();
            if (rawUrl && rawUrl.startsWith('data:image/')) return null;

            if (imageRef && typeof getWorkspaceImageBlob === 'function') {
                try {
                    const wsBlob = await getWorkspaceImageBlob(imageRef);
                    if (wsBlob instanceof Blob && wsBlob.size > 0) return wsBlob;
                } catch (_) {}
            }
            if (rawUrl && (rawUrl.startsWith('blob:') || rawUrl.startsWith('/local-file/') || rawUrl.startsWith('http://127.0.0.1:')) && typeof fetchImageBlob === 'function') {
                try {
                    const blob = await fetchImageBlob(rawUrl);
                    if (blob instanceof Blob && blob.size > 0) {
                        return blob.type ? blob : new Blob([blob], { type: 'image/png' });
                    }
                } catch (_) {}
            }
            return null;
        }

        async function prepareGenerationReferenceImages(refs = [], node = null, signal = null, batchCache = null) {
            const preparedRefs = [];
            for (let idx = 0; idx < (refs || []).length; idx++) {
                const ref = refs[idx];
                throwIfSignalAborted(signal);
                const cacheKey = batchCache ? buildRefBatchCacheKey(ref, node) : null;
                if (cacheKey && batchCache.has(cacheKey)) {
                    preparedRefs.push(await batchCache.get(cacheKey));
                    continue;
                }
                const workPromise = (async () => {
                    if (idx > 0) {
                        await new Promise(r => setTimeout(r, 0));
                        throwIfSignalAborted(signal);
                    }
                    let dataUrl = '';
                    // 开启压缩时优先直接拿原始 Blob 交给 createImageBitmap 离线程解码压缩，彻底省去十几 MB 的原始 Base64 编解码中转
                    if (node && node.compressRefEnabled && typeof window.compressRefImageForDrawing === 'function') {
                        const rawBlob = await resolveReferenceImageBlobFast(ref);
                        throwIfSignalAborted(signal);
                        if (rawBlob) {
                            try {
                                dataUrl = await window.compressRefImageForDrawing(rawBlob);
                            } catch (e) {
                                console.error('Failed to compress reference blob directly:', e);
                                dataUrl = '';
                            }
                        }
                    }
                    if (!dataUrl) {
                        dataUrl = await prepareGenerationReferenceImageUrl(ref);
                        if (node && node.compressRefEnabled && dataUrl && dataUrl.startsWith('data:image/')) {
                            try {
                                if (typeof window.compressRefImageForDrawing === 'function') {
                                    dataUrl = await window.compressRefImageForDrawing(dataUrl);
                                } else {
                                    dataUrl = await compressImageToDataUrl(dataUrl, 1000);
                                }
                            } catch (e) {
                                console.error('Failed to compress reference image:', e);
                            }
                        }
                    }
                    throwIfSignalAborted(signal);
                    if (window.appSettings.refImageMode === 'imgbb' && dataUrl && dataUrl.startsWith('data:image/')) {
                        try {
                            dataUrl = await uploadToImgBB(dataUrl, window.appSettings.imgbbApiKey, signal);
                        } catch (err) {
                            if (err.name === 'AbortError') throw err;
                            throw new Error(`参考图上传至图床失败: ${err.message}`);
                        }
                    } else if (window.appSettings.refImageMode === 'comfly' && dataUrl && dataUrl.startsWith('data:image/')) {
                        try {
                            dataUrl = await uploadToComfly(dataUrl, window.appSettings.comflyApiKey, signal);
                        } catch (err) {
                            if (err.name === 'AbortError') throw err;
                            throw new Error(`参考图上传至 Comfly 失败: ${err.message}`);
                        }
                    }
                    return dataUrl;
                })();
                if (cacheKey) {
                    batchCache.set(cacheKey, workPromise);
                }
                try {
                    preparedRefs.push(await workPromise);
                } catch (err) {
                    if (cacheKey) batchCache.delete(cacheKey);
                    throw err;
                }
            }
            return preparedRefs.filter(Boolean);
        }

        function extractTextFromAIResponse(data) {
            const messageContent = data?.choices?.[0]?.message?.content;
            if (Array.isArray(messageContent)) {
                return messageContent.map(part => part.text || part.content || '').filter(Boolean).join('\n').trim();
            }
            if (typeof messageContent === 'string') return messageContent.trim();
            if (typeof data?.output_text === 'string') return data.output_text.trim();
            
            if (data && Array.isArray(data.steps)) {
                const textParts = [];
                data.steps.forEach(step => {
                    if (step.type === 'model_output' || step.type === 'modelOutput') {
                        const contents = step.content || step.contents || [];
                        if (Array.isArray(contents)) {
                            contents.forEach(block => {
                                if (block.type === 'text' && block.text) {
                                    textParts.push(block.text);
                                }
                            });
                        }
                    }
                });
                if (textParts.length > 0) return textParts.join('\n').trim();
            }

            const geminiParts = data?.candidates?.[0]?.content?.parts || [];
            const geminiText = geminiParts.map(part => part.text || '').filter(Boolean).join('\n').trim();
            if (geminiText) return geminiText;
            if (typeof data?.text === 'string') return data.text.trim();
            return '';
        }

        function cleanReversePromptText(text) {
            return String(text || '')
                .replace(/^```[\w-]*\s*/i, '')
                .replace(/```$/i, '')
                .replace(/^\s*(提示词|反推提示词|Prompt)\s*[:：]\s*/i, '')
                .trim();
        }

        async function reverseReferencePromptForNode(node, refs = [], basePrompt = '') {
            const imageRefs = (refs || []).filter(Boolean);
            if (imageRefs.length === 0) return '';
            const reverseModelRef = node.reverseModel || getDefaultReverseModel();
            const apiConfig = getEffectiveApiConfig(reverseModelRef);
            const reverseModel = apiConfig.modelId || resolveModelIdForApi(reverseModelRef);
            const effectiveKey = apiConfig.apiKey;
            if (!effectiveKey) {
                const error = new Error('请先配置反推语言模型的 API KEY');
                error.code = 'missing_reverse_key';
                throw error;
            }
            let endpoint = apiConfig.baseUrl.trim();
            if (!endpoint.startsWith('http')) endpoint = 'https://' + endpoint;
            const instruction = (node.reversePrompt || window.DEFAULT_REVERSE_REF_PROMPT || '').trim() || window.DEFAULT_REVERSE_REF_PROMPT;
            const userText = basePrompt && basePrompt.trim()
                ? `${instruction}\n\n用户补充要求：${basePrompt.trim()}`
                : instruction;
            const visionUrls = await Promise.all(imageRefs.map(url => prepareVisionImageUrl(url, node)));
            const headers = { 'Content-Type': 'application/json' };
            const urlLower = String(apiConfig.baseUrl || '').toLowerCase();
            const isOfficialGemini = apiConfig.apiType === 'gemini' && (urlLower.includes('googleapis.com') || urlLower.includes('google.dev') || !urlLower);
            if (isOfficialGemini) {
                headers['x-goog-api-key'] = effectiveKey;
            } else if (apiConfig.apiType === 'gemini') {
                headers['Authorization'] = `Bearer ${effectiveKey}`;
                headers['x-goog-api-key'] = effectiveKey;
            } else {
                headers['Authorization'] = `Bearer ${effectiveKey}`;
            }
            const baseFetchOptions = { method: 'POST', headers };

            if (apiConfig.apiType === 'gemini') {
                const gEnd = buildGeminiGenerateContentEndpoint(endpoint, reverseModel);
                const parts = [{ text: userText }];
                visionUrls.forEach(url => {
                    if (url && url.startsWith('data:')) {
                        const mimeType = url.split(';')[0].split(':')[1] || 'image/png';
                        const base64Data = url.split(',')[1] || '';
                        if (base64Data) parts.push({ inlineData: { mimeType, data: base64Data } });
                    } else if (url) {
                        parts.push({ text: `参考图 URL：${url}` });
                    }
                });
                const payload = { contents: [{ role: 'user', parts }] };
                const data = await fetchAIResult(gEnd, {
                    ...baseFetchOptions,
                    body: JSON.stringify(payload),
                    timeoutMs: 1000000,
                    debugStep: '反推参考图提示词 (Gemini)',
                    debugPayload: payload
                });
                return cleanReversePromptText(extractTextFromAIResponse(data));
            }

            const oEnd = buildOpenAIChatEndpoint(endpoint);
            const content = [{ type: 'text', text: userText }];
            visionUrls.forEach(url => {
                if (url) content.push({ type: 'image_url', image_url: { url } });
            });
            const payload = {
                model: reverseModel,
                messages: [{ role: 'user', content }],
                temperature: 0.2
            };
            if (isMookoBaseUrl(endpoint) && isMookoChatImageModel(reverseModel)) payload.stream = true;
            const data = await fetchAIResult(oEnd, {
                ...baseFetchOptions,
                body: JSON.stringify(payload),
                timeoutMs: 1000000,
                debugStep: '反推参考图提示词 (OpenAI)',
                debugPayload: payload
            });
            return cleanReversePromptText(extractTextFromAIResponse(data));
        }

        function parseStreamingAIResponse(textResponse) {
            const chunks = [];
            const contentParts = [];
            textResponse.split(/\r?\n/).forEach(line => {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) return;
                const payloadText = trimmed.replace(/^data:\s*/, '');
                if (!payloadText || payloadText === '[DONE]') return;
                try {
                    const payload = JSON.parse(payloadText);
                    chunks.push(payload);
                    const deltaContent = payload.choices?.[0]?.delta?.content;
                    const messageContent = payload.choices?.[0]?.message?.content;
                    if (typeof deltaContent === 'string') contentParts.push(deltaContent);
                    else if (typeof messageContent === 'string') contentParts.push(messageContent);
                } catch (e) {}
            });

            if (chunks.length === 0) return null;
            const last = chunks[chunks.length - 1];
            if (contentParts.length > 0) {
                return {
                    ...last,
                    choices: [{
                        ...(last.choices?.[0] || {}),
                        message: {
                            ...((last.choices?.[0] || {}).message || {}),
                            content: contentParts.join('')
                        }
                    }],
                    _streamChunks: chunks.length
                };
            }
            return { ...last, _streamChunks: chunks.length };
        }

        function getHeaderValue(headers, name) {
            if (!headers) return '';
            if (typeof headers.get === 'function') return headers.get(name) || '';
            const target = String(name || '').toLowerCase();
            const key = Object.keys(headers).find(item => item.toLowerCase() === target);
            const value = key ? headers[key] : '';
            return Array.isArray(value) ? value.join(', ') : String(value || '');
        }

        function parseAITextResponse(status, ok, textResponse) {
            const rawText = String(textResponse || '');
            let data;
            try {
                data = JSON.parse(rawText);
            } catch (e) {
                const streamedData = parseStreamingAIResponse(rawText);
                if (streamedData) {
                    data = streamedData;
                } else {
                    // 如果是纯文本且看起来像 URL，包装成标准格式
                    if (rawText.trim().startsWith('http')) {
                        return { data: [{ url: rawText.trim() }] };
                    }
                    throw new Error(`非 JSON 格式 (HTTP ${status}): ${rawText.substring(0, 200)}...`);
                }
            }

            const firstArrayError = Array.isArray(data) ? (data[0]?.error?.message || data[0]?.error || data[0]?.message) : null;
            if (!ok || data?.error || firstArrayError) {
                const errMsg = data?.error?.message
                    || data?.error
                    || firstArrayError
                    || data?.message
                    || data?.detail
                    || (rawText && rawText.trim() ? `HTTP ${status}: ${rawText.trim().slice(0, 300)}` : `HTTP ${status}`);
                throw new Error(typeof errMsg === 'object' ? JSON.stringify(errMsg) : errMsg);
            }
            return data;
        }

        function shouldUseNativeHttp(endpoint, fetchOptions) {
            if (!(window.nativeBridge && window.nativeBridge.isAvailable && window.nativeBridge.isAvailable())) return false;
            if (fetchOptions && (
                fetchOptions.body instanceof FormData ||
                fetchOptions.body?.constructor?.name === 'FormData' ||
                (fetchOptions.body && typeof fetchOptions.body === 'object' && typeof fetchOptions.body.append === 'function')
            )) return false;
            try {
                const url = new URL(endpoint);
                return url.protocol === 'http:' || url.protocol === 'https:';
            } catch (e) {
                return false;
            }
        }

        function encodeUtf8ToBase64ForHeader(str) {
            const bytes = new TextEncoder().encode(String(str || ''));
            let binary = '';
            for (let i = 0; i < bytes.length; i++) {
                binary += String.fromCharCode(bytes[i]);
            }
            return btoa(binary);
        }

        async function fetchViaLocalHttpProxy(endpoint, fetchOptions, timeoutMs) {
            const port = window.__KAGUYA_HTTP_PORT__;
            const token = window.__KAGUYA_HTTP_TOKEN__;
            if (!port || !token) return null;

            const proxyUrl = `http://127.0.0.1:${port}/http-proxy`;
            const body = fetchOptions?.body;
            const externalSignal = fetchOptions?.signal;
            const localController = new AbortController();
            const onExternalAbort = () => localController.abort();
            if (externalSignal) {
                if (externalSignal.aborted) throw createAbortError();
                externalSignal.addEventListener('abort', onExternalAbort, { once: true });
            }
            const timer = setTimeout(() => localController.abort(), timeoutMs + 15000);

            let reachedLocalProxy = false;
            try {
                const proxyRes = await fetch(proxyUrl, {
                    method: 'POST',
                    headers: {
                        'X-Kaguya-Token': token,
                        'X-Kaguya-Target-Url': endpoint,
                        'X-Kaguya-Method': fetchOptions?.method || 'GET',
                        'X-Kaguya-Timeout': String(timeoutMs),
                        'X-Kaguya-Headers': encodeUtf8ToBase64ForHeader(JSON.stringify(fetchOptions?.headers || {})),
                        'Content-Type': 'application/octet-stream'
                    },
                    body: typeof body === 'string' ? body : '',
                    signal: localController.signal
                });
                reachedLocalProxy = true;

                const upstreamStatusHeader = proxyRes.headers.get('X-Kaguya-Upstream-Status');
                if (upstreamStatusHeader != null && upstreamStatusHeader !== '') {
                    const status = Number(upstreamStatusHeader);
                    const ok = status >= 200 && status < 300;
                    const contentType = proxyRes.headers.get('X-Kaguya-Upstream-Content-Type') || proxyRes.headers.get('content-type') || '';
                    if (contentType.includes('image/')) {
                        const blob = await proxyRes.blob();
                        return await new Promise((resolve, reject) => {
                            const reader = new FileReader();
                            reader.onload = () => {
                                const dataUrl = typeof reader.result === 'string' ? reader.result : '';
                                const commaIdx = dataUrl.indexOf(',');
                                if (commaIdx < 0) {
                                    reject(new Error('读取原生图片流失败'));
                                    return;
                                }
                                resolve({ data: [{ b64_json: dataUrl.slice(commaIdx + 1) }] });
                            };
                            reader.onerror = () => reject(new Error('读取原生图片流失败'));
                            reader.readAsDataURL(blob);
                        });
                    }
                    const textResponse = await proxyRes.text();
                    return parseAITextResponse(status, ok, textResponse);
                }

                // 代理层自身返回的上游传输异常（如 SSL 握手中断 / 超时 / DNS 失败）
                let proxyErrMsg = `HTTP ${proxyRes.status}`;
                try {
                    const errJson = await proxyRes.json();
                    if (errJson && errJson.error) proxyErrMsg = String(errJson.error);
                } catch (_) {}
                throw new Error(proxyErrMsg);
            } catch (err) {
                if (err && err.name === 'AbortError') {
                    if (externalSignal?.aborted) throw createAbortError();
                    throw new Error(`请求超时，已等待 ${Math.round(timeoutMs / 1000)} 秒`);
                }
                if (reachedLocalProxy) {
                    throw err;
                }
                // 仅当本地代理端口不可达（例如旧版壳）时，才回退至 nativeBridge postMessage 通道
                return null;
            } finally {
                clearTimeout(timer);
                if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
            }
        }

        async function fetchNativeAIResult(endpoint, fetchOptions, timeoutMs) {
            throwIfSignalAborted(fetchOptions?.signal);

            // 优先走本地流式 HTTP 代理通道：彻底绕过 WebView2 postMessage 二次 JSON 转义与 COM UI 线程大字符串拷贝，零卡顿提交
            if (window.__KAGUYA_HTTP_PORT__ && window.__KAGUYA_HTTP_TOKEN__) {
                const proxiedResult = await fetchViaLocalHttpProxy(endpoint, fetchOptions, timeoutMs);
                if (proxiedResult !== null) {
                    return proxiedResult;
                }
            }

            const body = fetchOptions?.body;
            const nativePromise = window.nativeBridge.request('httpRequest', {
                url: endpoint,
                method: fetchOptions?.method || 'GET',
                headers: fetchOptions?.headers || {},
                body: typeof body === 'string' ? body : '',
                timeoutMs
            }, { timeoutMs: timeoutMs + 15000 });
            const signal = fetchOptions?.signal;
            let nativeResponse;
            if (signal) {
                let onAbort = null;
                nativePromise.catch(() => {});
                try {
                    nativeResponse = await Promise.race([
                        nativePromise,
                        new Promise((resolve, reject) => {
                            onAbort = () => reject(createAbortError());
                            if (signal.aborted) {
                                onAbort();
                                return;
                            }
                            signal.addEventListener('abort', onAbort, { once: true });
                        })
                    ]);
                } finally {
                    if (onAbort) signal.removeEventListener('abort', onAbort);
                }
            } else {
                nativeResponse = await nativePromise;
            }

            const headers = nativeResponse?.headers || {};
            const contentType = getHeaderValue(headers, 'content-type');
            if (contentType.includes('image/')) {
                if (!nativeResponse?.bodyBase64) throw new Error('读取原生图片流失败');
                return { data: [{ b64_json: nativeResponse.bodyBase64 }] };
            }

            const status = Number(nativeResponse?.status || 0);
            const ok = nativeResponse?.ok !== undefined ? !!nativeResponse.ok : (status >= 200 && status < 300);
            return parseAITextResponse(status, ok, nativeResponse?.bodyText || '');
        }

        // === 异步并发 API 请求核心 ===
        function isSslHandshakeError(error) {
            if (!error) return false;
            let message = typeof error === 'string' ? error : (error.message || error.error || JSON.stringify(error));
            if (typeof message !== 'string') message = String(message);
            if (/SslStream|HttpRequestException.*SSL|EOF or 0 bytes|unexpected EOF|SSL connection could not be established|CERT_|TLS/i.test(message)) {
                return true;
            }
            if (message.includes('网络连接中断 (SSL/TLS 握手终止)')) {
                return true;
            }
            if (typeof parseFriendlyErrorMessage === 'function') {
                try {
                    return parseFriendlyErrorMessage(error) === '网络连接中断 (SSL/TLS 握手终止)';
                } catch (e) {}
            }
            return false;
        }

        function waitSslRetryCountdown(totalMs, signal, onTick) {
            return new Promise((resolve, reject) => {
                if (signal?.aborted) return reject(createAbortError());
                let remainingMs = Math.max(0, totalMs);
                let intervalId = null;
                let onAbort = null;

                const cleanup = () => {
                    if (intervalId) { clearInterval(intervalId); intervalId = null; }
                    if (onAbort && signal) { signal.removeEventListener('abort', onAbort); onAbort = null; }
                };

                onAbort = () => {
                    cleanup();
                    reject(createAbortError());
                };
                if (signal) signal.addEventListener('abort', onAbort, { once: true });

                const initialSec = Math.max(1, Math.ceil(remainingMs / 1000));
                if (typeof onTick === 'function') onTick(initialSec);

                intervalId = setInterval(() => {
                    remainingMs -= 1000;
                    if (remainingMs <= 0) {
                        cleanup();
                        resolve();
                    } else {
                        const sec = Math.max(1, Math.ceil(remainingMs / 1000));
                        if (typeof onTick === 'function') onTick(sec);
                    }
                }, 1000);
            });
        }

        function setNodeGenerationRetryStatus(previewNode, aiNode, slotIndex, statusInfo) {
            if (!statusInfo) return;
            const type = statusInfo.type;

            if (type === 'success' || type === 'failed' || type === 'reset') {
                if (previewNode) {
                    if (slotIndex != null && previewNode.retryStatuses) {
                        delete previewNode.retryStatuses[slotIndex];
                        if (Object.keys(previewNode.retryStatuses).length === 0) {
                            delete previewNode.retryStatuses;
                            delete previewNode.retryStatusText;
                        } else {
                            previewNode.retryStatusText = Object.values(previewNode.retryStatuses)[0] || '';
                        }
                    } else {
                        delete previewNode.retryStatuses;
                        delete previewNode.retryStatusText;
                    }
                    if (typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function') {
                        window.updatePreviewNodeGenerationPhaseInPlace(previewNode);
                    } else if (typeof markNodeDirty === 'function') {
                        markNodeDirty(previewNode.id);
                        if (typeof renderNodes === 'function') renderNodes();
                    }
                }

                if (aiNode) {
                    delete aiNode.retryStatusText;
                    if (typeof window.updateAINodeGenerationPhaseInPlace === 'function') {
                        window.updateAINodeGenerationPhaseInPlace(aiNode);
                    } else if (typeof markNodeDirty === 'function') {
                        markNodeDirty(aiNode.id);
                        if (typeof renderNodes === 'function') renderNodes();
                    }
                }
                return;
            }

            let previewText = '';
            let cellText = '';
            let aiText = '';
            const attempt = statusInfo.attempt || 1;

            if (type === 'countdown') {
                const sec = statusInfo.remainingSec || 3;
                previewText = `网络连接中断，${sec}s后重试 (第 ${attempt} 次)...`;
                cellText = `重试中(${sec}s)`;
                aiText = `重试中(${sec}s)`;
            } else if (type === 'retrying') {
                previewText = `网络重连中 (第 ${attempt} 次)...`;
                cellText = `重连中(${attempt})`;
                aiText = `重连中(${attempt})`;
            }

            if (previewNode) {
                previewNode.retryStatusText = previewText;
                if (slotIndex != null) {
                    if (!previewNode.retryStatuses) previewNode.retryStatuses = {};
                    previewNode.retryStatuses[slotIndex] = cellText;
                }
                if (typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function') {
                    window.updatePreviewNodeGenerationPhaseInPlace(previewNode);
                } else if (typeof markNodeDirty === 'function') {
                    markNodeDirty(previewNode.id);
                    if (typeof renderNodes === 'function') renderNodes();
                }
            }

            if (aiNode) {
                aiNode.retryStatusText = aiText;
                if (typeof window.updateAINodeGenerationPhaseInPlace === 'function') {
                    window.updateAINodeGenerationPhaseInPlace(aiNode);
                } else if (typeof markNodeDirty === 'function') {
                    markNodeDirty(aiNode.id);
                    if (typeof renderNodes === 'function') renderNodes();
                }
            }
        }

        function isRetryableAIRequestError(error) {
            const message = String(error?.message || error || '');
            if (!message) return false;
            return /ResponseEnded|ended prematurely|HttpIOException|HttpRequestException|Failed to fetch|network|ECONNRESET|ETIMEDOUT|timeout/i.test(message)
                || error?.name === 'TypeError';
        }

        function getAIRequestRetryCount(endpoint, fetchOptions = {}) {
            if (fetchOptions.retryCount != null) return Math.max(0, Number(fetchOptions.retryCount) || 0);
            const method = String(fetchOptions.method || 'GET').toUpperCase();
            if (method !== 'POST') return 0;
            return isComflyBaseUrl(endpoint) ? 1 : 0;
        }

        function waitAIRequestRetry(attempt, signal) {
            const delayMs = 1200 + attempt * 800;
            return new Promise((resolve, reject) => {
                if (signal?.aborted) {
                    reject(createAbortError());
                    return;
                }
                const onAbort = () => {
                    clearTimeout(timer);
                    reject(createAbortError());
                };
                const timer = setTimeout(() => {
                    if (signal) signal.removeEventListener('abort', onAbort);
                    resolve();
                }, delayMs);
                if (signal) signal.addEventListener('abort', onAbort, { once: true });
            });
        }

        async function fetchAIResult(endpoint, fetchOptions) {
            if (window.appSettings && window.appSettings.debugMode && fetchOptions && fetchOptions.debugStep) {
                const confirmed = await showDebugConfirmModal({
                    stepName: fetchOptions.debugStep,
                    endpoint: endpoint,
                    payload: fetchOptions.debugPayload || fetchOptions.body
                });
                if (!confirmed) {
                    const cancelErr = new Error('调试已中止');
                    cancelErr.isAbortedByDebug = true;
                    throw cancelErr;
                }
            }
            const timeoutMs = fetchOptions?.timeoutMs || 1000000;
            const standardRetryCount = getAIRequestRetryCount(endpoint, fetchOptions);
            const enableSslRetry = fetchOptions?.enableSslRetry !== false;
            const maxSslRetryDurationMs = fetchOptions?.maxSslRetryDurationMs ?? (5 * 60 * 1000);
            const sslRetryIntervalMs = fetchOptions?.sslRetryIntervalMs ?? 3000;

            let firstSslErrorAt = null;
            let sslRetryAttempt = 0;
            let standardAttempt = 0;
            let lastError = null;

            while (true) {
                throwIfSignalAborted(fetchOptions?.signal);
                const controller = new AbortController();
                const abortExternalSignal = () => controller.abort();
                if (fetchOptions?.signal) fetchOptions.signal.addEventListener('abort', abortExternalSignal, { once: true });
                const timer = setTimeout(() => controller.abort(), timeoutMs);

                try {
                    let result;
                    if (shouldUseNativeHttp(endpoint, fetchOptions)) {
                        result = await fetchNativeAIResult(endpoint, fetchOptions, timeoutMs);
                    } else {
                        const response = await fetch(endpoint, { ...fetchOptions, signal: controller.signal });
                        const contentType = response.headers.get('content-type') || '';
                        if (contentType.includes('image/')) {
                            const blob = await response.blob();
                            result = await new Promise((resolve, reject) => {
                                const reader = new FileReader();
                                reader.onload = () => {
                                    const dataUrl = typeof reader.result === 'string' ? reader.result : '';
                                    const commaIdx = dataUrl.indexOf(',');
                                    if (commaIdx < 0) {
                                        reject(new Error('解析图片数据流失败'));
                                        return;
                                    }
                                    resolve({ data: [{ b64_json: dataUrl.slice(commaIdx + 1) }] });
                                };
                                reader.onerror = () => reject(new Error('读取图片流失败'));
                                reader.readAsDataURL(blob);
                            });
                        } else {
                            const textResponse = await response.text();
                            result = parseAITextResponse(response.status, response.ok, textResponse);
                        }
                    }

                    if (sslRetryAttempt > 0 && typeof fetchOptions?.onRetryStatus === 'function') {
                        try {
                            fetchOptions.onRetryStatus({ type: 'success', attempt: sslRetryAttempt });
                        } catch (e) {}
                    }
                    return result;
                } catch (error) {
                    lastError = error;
                    if (error.name === 'AbortError') {
                        lastError = fetchOptions?.signal?.aborted
                            ? createAbortError()
                            : new Error(`请求超时，已等待 ${Math.round(timeoutMs / 1000)} 秒`);
                    }

                    throwIfSignalAborted(fetchOptions?.signal);

                    // 1. 优先检查是否为 SSL/TLS 握手终止错误（支持 5 分钟内自动重试）
                    if (enableSslRetry && isSslHandshakeError(lastError)) {
                        if (!firstSslErrorAt) firstSslErrorAt = Date.now();
                        const elapsedMs = Date.now() - firstSslErrorAt;
                        if (elapsedMs < maxSslRetryDurationMs) {
                            sslRetryAttempt++;
                            await waitSslRetryCountdown(sslRetryIntervalMs, fetchOptions?.signal, (remainingSec) => {
                                if (typeof fetchOptions?.onRetryStatus === 'function') {
                                    try {
                                        fetchOptions.onRetryStatus({
                                            type: 'countdown',
                                            attempt: sslRetryAttempt,
                                            remainingSec,
                                            error: lastError,
                                            elapsedMs
                                        });
                                    } catch (e) {}
                                }
                            });
                            throwIfSignalAborted(fetchOptions?.signal);
                            if (typeof fetchOptions?.onRetryStatus === 'function') {
                                try {
                                    fetchOptions.onRetryStatus({
                                        type: 'retrying',
                                        attempt: sslRetryAttempt,
                                        error: lastError,
                                        elapsedMs
                                    });
                                } catch (e) {}
                            }
                            continue;
                        } else {
                            if (typeof fetchOptions?.onRetryStatus === 'function') {
                                try {
                                    fetchOptions.onRetryStatus({
                                        type: 'failed',
                                        attempt: sslRetryAttempt,
                                        error: lastError,
                                        elapsedMs
                                    });
                                } catch (e) {}
                            }
                            const finalErr = new Error(`网络连接中断 (SSL/TLS 握手终止) [已在 5 分钟内自动重试 ${sslRetryAttempt} 次仍未恢复]`);
                            finalErr.rawError = lastError;
                            throw finalErr;
                        }
                    }

                    // 2. 常规重试检查 (针对非 SSL 错误，如普通超时、Comfly 1次重试等)
                    const shouldStandardRetry = standardAttempt < standardRetryCount && isRetryableAIRequestError(lastError);
                    if (!shouldStandardRetry) {
                        throw lastError;
                    }
                    standardAttempt++;
                    await waitAIRequestRetry(standardAttempt, fetchOptions?.signal);
                } finally {
                    clearTimeout(timer);
                    if (fetchOptions?.signal) fetchOptions.signal.removeEventListener('abort', abortExternalSignal);
                }
            }
        }
