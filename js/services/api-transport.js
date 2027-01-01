// 辉夜姬.Canvas - 参考图预处理、图床上传、提示词反推与网络重试传输层 (api-transport.js)

        function getApiPlatformName(baseUrl = aiConfig.baseUrl, apiType = aiConfig.apiType) {
            if (isTangguoBaseUrl(baseUrl)) return '糖果 API';
            if (isMookoBaseUrl(baseUrl)) return '木瓜 API';
            if (window.yanzuAdapter?.isYanzuBaseUrl?.(baseUrl)) return '彦祖 API';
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
                const fallbackUrl = String(block.fallbackUrl || block.fallbackUri || block.fallback_uri || '').trim();
                if (fallbackUrl && fallbackUrl !== url) {
                    item.fallbackUrl = fallbackUrl;
                }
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
                    if (!block || block.thought === true) return;
                    if (block.type === 'image' && (block.data || block.url || block.uri)) {
                        pushGeminiImageBlock(block);
                    } else if (block.fileData || block.file_data) {
                        const fileData = block.fileData || block.file_data;
                        const fileUri = String(fileData?.fileUri || fileData?.file_uri || '').trim();
                        const fallbackUri = String(fileData?.fallbackUri || fileData?.fallback_uri || '').trim();
                        if (fileUri || fallbackUri) {
                            pushGeminiImageBlock({
                                mimeType: fileData?.mimeType || fileData?.mime_type || 'image/png',
                                url: fileUri || fallbackUri,
                                fallbackUrl: fileUri && fallbackUri && fallbackUri !== fileUri ? fallbackUri : ''
                            });
                        }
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
                if (!part || part.thought === true) return;
                const inlineData = part.inlineData || part.inline_data;
                if (inlineData?.data) {
                    pushGeminiImageBlock(inlineData);
                    return;
                }
                const fileData = part.fileData || part.file_data;
                const fileUri = String(fileData?.fileUri || fileData?.file_uri || '').trim();
                const fallbackUri = String(fileData?.fallbackUri || fileData?.fallback_uri || '').trim();
                if (fileUri || fallbackUri) {
                    pushGeminiImageBlock({
                        mimeType: fileData?.mimeType || fileData?.mime_type || 'image/png',
                        url: fileUri || fallbackUri,
                        fallbackUrl: fileUri && fallbackUri && fallbackUri !== fileUri ? fallbackUri : ''
                    });
                    return;
                }
                if (part.text && part.text.trim()) {
                    pushGeminiTextOrImages(part.text);
                }
            });
            if (results.length === 0 && Array.isArray(data?.data)) {
                data.data.forEach(item => {
                    if (!item || typeof item !== 'object') return;
                    if (item.b64_json) {
                        pushGeminiImageBlock({ mimeType: item.mime_type || item.mimeType || 'image/png', data: item.b64_json, fallbackUrl: item.fallback_url || item.fallbackUrl });
                    } else if (item.url || item.uri) {
                        pushGeminiImageBlock({ mimeType: item.mime_type || item.mimeType || 'image/png', url: item.url || item.uri, fallbackUrl: item.fallback_url || item.fallbackUrl });
                    }
                });
            }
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

        // 模型可用同一服务的两种接口。设置切换、任务取回和其他凭据仍各自核对原协议。
        function canUseGlobalModelKey(baseUrl, apiType, globalUrl, globalType) {
            if (apiType === globalType) {
                if (serviceTarget(baseUrl, apiType) === serviceTarget(globalUrl, globalType)) return true;
                if (!['openai', 'gemini'].includes(apiType)) return false;
                // 仅消除相应请求构造器认可的末尾路径。保留协议、端口和租户前缀。
                const endpoint = address => {
                    const raw = String(address || '').trim().replace(/\/+$/, '');
                    if (!modelServiceRoot(raw)) return null;
                    const path = apiType === 'gemini' ? /\/v1beta$/ :
                        /\/v1\/(?:chat\/completions|images\/(?:generations|edits))$/;
                    const root = modelServiceRoot(raw.replace(path, ''));
                    const url = apiType === 'gemini' ? buildGeminiGenerateContentEndpoint(raw, 'model') : buildOpenAIChatEndpoint(raw);
                    if (!root || !url) return null;
                    try { return { root: root.href, url: new URL(url).href }; }
                    catch { return null; }
                };
                const target = endpoint(baseUrl);
                const global = endpoint(globalUrl);
                return !!target && target.root === global?.root && target.url === global.url;
            }
            if (!(apiType === 'gemini' && globalType === 'openai') &&
                !(apiType === 'openai' && globalType === 'gemini')) return false;
            const root = modelServiceRoot(baseUrl);
            return !!root && root.href === modelServiceRoot(globalUrl)?.href;
        }

        function getEffectiveApiConfig(modelId, fallback = {}) {
            if (localAgent.isLocal(modelId)) return { apiType: 'local-agent', localId: modelId, modelId: localAgent.name(modelId), apiKey: '', baseUrl: '' };
            if (!syncConfiguration()) return { apiType: '', apiKey: '', baseUrl: '', modelId, keyError: '配置正在更新，请稍后重试' };
            return modelConnection(modelId, getCustomModelByRefForApi(modelId), fallback);
        }

        // 只在这次任务取回中复用本机模型列表。服务匹配后仍以实时配置复核。
        function recoveryApiConfigs() {
            if (!syncConfiguration()) return [];
            const models = getCustomModels();
            const byRef = new Map();
            for (const model of models) {
                const ref = getCustomModelRef(model);
                if (ref && getCustomModelRealId(model) && !byRef.has(ref)) byRef.set(ref, model);
            }
            const refs = new Set([aiConfig.defaultModel, undefined, ...byRef.keys()]);
            const legacy = models.find(model => model && !model.uid && getCustomModelRealId(model) === aiConfig.defaultModel);
            return Array.from(refs, ref => {
                const model = byRef.get(ref) || (ref && ref === aiConfig.defaultModel && legacy) || {};
                return { ref, config: modelConnection(ref, model) };
            });
        }

        function modelConnection(modelId, customModel, fallback = {}) {
            const globalType = fallback.apiType || aiConfig.apiType || 'openai';
            const globalUrl = fallback.baseUrl ?? aiConfig.baseUrl ?? '';
            const apiType = customModel.apiType || globalType;
            const modelUrl = String(customModel.baseUrl || '').trim();
            const baseUrl = modelUrl || globalUrl;
            const sameTarget = canUseGlobalModelKey(baseUrl, apiType, globalUrl, globalType);
            const modelKey = String(customModel.apiKey || '').trim();
            const apiKey = modelUrl && modelKey ? modelKey : (!modelKey && sameTarget ? (fallback.apiKey ?? aiConfig.apiKey ?? '') : '');
            let keyError = '';
            if (modelKey && !modelUrl) {
                keyError = '模型的独立密钥缺少地址，请在模型高级设置里先填地址，再填密钥';
            } else if (!apiKey && !sameTarget) {
                keyError = apiType !== globalType
                    ? '无法共用全局密钥，请核对服务地址或填写独立地址和密钥'
                    : '模型地址与全局不同，请核对模型地址或填写独立密钥';
            }
            return { apiType, apiKey, baseUrl, modelId: getCustomModelRealId(customModel) || modelId, keyError };
        }

        // 核心：动态获取生效的 API KEY
        function getEffectiveKey(modelId, fallbackGlobalKey) {
            return getEffectiveApiConfig(modelId, { apiKey: fallbackGlobalKey }).apiKey;
        }

        function getNormalizedBaseUrl(modelId) {
            return normalizedApiTarget(getEffectiveApiConfig(modelId));
        }

        function normalizedApiTarget(apiConfig) {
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

        async function prepareVisionImageUrl(url, node = null, source = window.captureImageSource()) {
            let dataUrl = await prepareGenerationReferenceImageUrl(url, source);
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


        async function readBlobAsDataUrlForApi(blob) {
            blob = await window.verifiedImageBlob(blob);
            if (!blob) throw new Error('参考图无法解码，请检查原图');
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => reject(new Error('无法读取本地参考图，请重新导入图片后再生成'));
                reader.readAsDataURL(blob);
            });
        }

        async function prepareGenerationReferenceImageUrl(url, source = null) {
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
            const imageRef = refObj?.imageRef || (typeof url === 'string' && (source ? source.images : window.canvasImageResources)?.has(url) ? url : '');
            const fallbackThumb = refObj?.thumb || '';
            const rawUrl = refObj
                ? (typeof getReferenceImageUrl === 'function' ? getReferenceImageUrl(refObj) : (refObj.url || refObj.thumb || ''))
                : String(url || '').trim();

            // 2. 若直接是 data:image/，直接返回
            if (rawUrl && rawUrl.startsWith('data:image/') && (!imageRef || rawUrl !== fallbackThumb)) {
                return rawUrl;
            }

            // 3. 核心优先级：优先通过 imageRef 从物理临时暂存区 / 工作区资源中恢复 Blob（即使当前会话中的 ObjectURL 失效）
            if (imageRef && typeof getWorkspaceImageBlob === 'function') {
                try {
                    const dataUrl = await window.readWorkspaceOriginal(imageRef, source, readBlobAsDataUrlForApi);
                    if (dataUrl?.startsWith('data:image/')) return dataUrl;
                } catch (e) {
                    console.warn(`[prepareGenerationReferenceImageUrl] 通过 imageRef(${imageRef}) 读取暂存文件失败:`, e);
                }
            }

            // 4. 尝试从 URL (fetchImageBlob) 中获取
            if (imageRef) throw new Error('无法读取发起画布的原图，请检查参考图后重试');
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
                    console.warn('[prepareGenerationReferenceImageUrl] 参考图读取失败', fetchErr?.name);
                }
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
            const effectiveKey = apiKey || (serviceTarget(aiConfig.baseUrl) === serviceTarget('https://ai.comfly.org/v1') ? aiConfig.apiKey : '');
            if (!effectiveKey) {
                throw new Error('请在设置中填写 Comfly 专用 API Key');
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
                    return `f|${compressFlag}|${modeFlag}|${ref[folderBinding]?.version || 0}|${ref.path || ref.name || ''}`;
                }
                const idKey = ref.imageRef || ref.url || (typeof getReferenceImageUrl === 'function' ? getReferenceImageUrl(ref) : '') || '';
                if (idKey) {
                    return `o|${compressFlag}|${modeFlag}|${ref.nodeId || ''}|${ref.resultIndex ?? ''}|${idKey.length}|${idKey.slice(0, 96)}`;
                }
            }
            return null;
        }

        async function resolveReferenceImageBlobFast(url, source = null) {
            if (!url || (typeof url === 'object' && url.type === 'folder-image')) return null;
            const refObj = (typeof url === 'object' && url !== null) ? url : null;
            const imageRef = refObj?.imageRef || (typeof url === 'string' && (source ? source.images : window.canvasImageResources)?.has(url) ? url : '');
            const rawUrl = refObj
                ? (typeof getReferenceImageUrl === 'function' ? getReferenceImageUrl(refObj) : (refObj.url || refObj.thumb || ''))
                : String(url || '').trim();
            if (rawUrl && rawUrl.startsWith('data:image/') && (!imageRef || rawUrl !== refObj?.thumb)) return null;

            if (imageRef && typeof getWorkspaceImageBlob === 'function') {
                try {
                    return await window.readWorkspaceOriginal(imageRef, source);
                } catch (_) {}
            }
            if (imageRef) return null;
            if (rawUrl && (rawUrl.startsWith('blob:') || rawUrl.startsWith('/local-file/') || rawUrl.startsWith('http://127.0.0.1:')) && typeof fetchImageBlob === 'function') {
                try {
                    const blob = await fetchImageBlob(rawUrl);
                    if (blob instanceof Blob && blob.size > 0) {
                        return window.verifiedImageBlob(blob);
                    }
                } catch (_) {}
            }
            return null;
        }

        async function prepareGenerationReferenceImages(refs = [], node = null, signal = null, batchCache = null, source = null) {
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
                        const rawBlob = await resolveReferenceImageBlobFast(ref, source);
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
                        dataUrl = await prepareGenerationReferenceImageUrl(ref, source);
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
                    if (localAgent.isLocal(node?.model)) {
                        if (!dataUrl?.startsWith('data:image/')) throw new Error('无法读取本地参考图原件');
                        return dataUrl;
                    }
                    if (dataUrl?.startsWith('data:image/') && ['imgbb', 'comfly'].includes(window.appSettings.refImageMode)
                        && !syncConfiguration()) throw new Error('设置已更新，请重新确认');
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

        async function reverseReferencePromptForNode(node, refs = [], basePrompt = '', referenceSource = null, signal = null) {
            const imageRefs = (refs || []).filter(Boolean);
            if (imageRefs.length === 0) return '';
            const reverseModelRef = node.reverseModel || getDefaultReverseModel();
            if (localAgent.isLocal(reverseModelRef)) {
                const instruction = (node.reversePrompt || window.DEFAULT_REVERSE_REF_PROMPT || '').trim();
                const prompt = basePrompt?.trim() ? instruction + '\n\n用户补充要求：' + basePrompt.trim() : instruction;
                const source = referenceSource || window.captureImageSource();
                const images = await Promise.all(imageRefs.map(ref => prepareVisionImageUrl(ref, node, source)));
                return (await localAgent.submit(reverseModelRef, 'reverse', prompt, images, signal)).reply;
            }
            const apiConfig = getEffectiveApiConfig(reverseModelRef);
            const reverseModel = apiConfig.modelId || resolveModelIdForApi(reverseModelRef);
            const effectiveKey = apiConfig.apiKey;
            if (!effectiveKey) {
                const error = new Error(apiConfig.keyError || '请先配置反推语言模型的 API KEY');
                error.code = 'missing_reverse_key';
                throw error;
            }
            let endpoint = apiConfig.baseUrl.trim();
            if (!endpoint.startsWith('http')) endpoint = 'https://' + endpoint;
            const instruction = (node.reversePrompt || window.DEFAULT_REVERSE_REF_PROMPT || '').trim() || window.DEFAULT_REVERSE_REF_PROMPT;
            const userText = basePrompt && basePrompt.trim()
                ? `${instruction}\n\n用户补充要求：${basePrompt.trim()}`
                : instruction;
            const source = referenceSource || window.captureImageSource();
            const visionUrls = await Promise.all(imageRefs.map(ref => prepareVisionImageUrl(ref, node, source)));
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

            // null 是本机转发未启动的标记。服务端确实返回 null 时不能再换通道提交。
            if (ok && data === null) throw new Error('服务返回空结果，未确认任务是否受理。请先核对服务端记录。');
            const firstArrayError = Array.isArray(data) ? (data[0]?.error?.message || data[0]?.error || data[0]?.message) : null;
            if (!ok || data?.error || firstArrayError) {
                const errMsg = data?.error?.message
                    || data?.error
                    || firstArrayError
                    || data?.message
                    || data?.detail
                    || (rawText && rawText.trim() ? `HTTP ${status}: ${rawText.trim().slice(0, 300)}` : `HTTP ${status}`);
                const err = new Error(typeof errMsg === 'object' ? JSON.stringify(errMsg) : errMsg);
                err.status = status;
                err.responseData = data;
                throw err;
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

        const LOCAL_HTTP_PROXY_MAX_PER_PORT = 6;
        const localHttpProxyInFlight = new Map();
        let localHttpProxyRrCursor = 0;

        function getLocalHttpProxyPorts() {
            const rawPool = window.__KAGUYA_HTTP_PROXY_PORTS__;
            if (Array.isArray(rawPool) && rawPool.length > 0) {
                const valid = rawPool
                    .map(p => Number(p))
                    .filter(p => Number.isInteger(p) && p > 0 && p <= 65535);
                if (valid.length > 0) return valid;
            }
            const fallback = Number(window.__KAGUYA_HTTP_PORT__);
            return (Number.isInteger(fallback) && fallback > 0 && fallback <= 65535) ? [fallback] : [];
        }

        function acquireLocalHttpProxyPort() {
            const ports = getLocalHttpProxyPorts();
            if (ports.length === 0) return null;
            let bestPort = ports[0];
            let bestCount = Infinity;
            const startIdx = localHttpProxyRrCursor % ports.length;
            for (let i = 0; i < ports.length; i++) {
                const idx = (startIdx + i) % ports.length;
                const candidate = ports[idx];
                const inFlight = localHttpProxyInFlight.get(candidate) || 0;
                if (inFlight < bestCount) {
                    bestCount = inFlight;
                    bestPort = candidate;
                    localHttpProxyRrCursor = (idx + 1) % ports.length;
                    if (bestCount === 0) break;
                }
            }
            // 多端口池满载时在发出 fetch 前溢出至 nativeBridge 通道，避免撞上单端口队列或全局连接池上限
            if (ports.length > 1 && bestCount >= LOCAL_HTTP_PROXY_MAX_PER_PORT) {
                return null;
            }
            localHttpProxyInFlight.set(bestPort, bestCount + 1);
            return bestPort;
        }

        function releaseLocalHttpProxyPort(port) {
            if (!port) return;
            const next = (localHttpProxyInFlight.get(port) || 0) - 1;
            if (next <= 0) localHttpProxyInFlight.delete(port);
            else localHttpProxyInFlight.set(port, next);
        }

        async function fetchViaLocalHttpProxy(endpoint, fetchOptions, timeoutMs, onResponse) {
            const token = window.__KAGUYA_HTTP_TOKEN__;
            if (!token) return null;
            const port = acquireLocalHttpProxyPort();
            if (!port) return null;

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
                    if (status > 0) onResponse?.();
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
                // 本机转发没有返回时，上游可能已经接单。提交不能再换通道发一次。
                if (reachedLocalProxy || String(fetchOptions?.method).toUpperCase() === 'POST') {
                    throw err;
                }
                // 仅当本地代理端口不可达（例如旧版壳）时，才回退至 nativeBridge postMessage 通道
                return null;
            } finally {
                releaseLocalHttpProxyPort(port);
                clearTimeout(timer);
                if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
            }
        }

        async function fetchNativeAIResult(endpoint, fetchOptions, timeoutMs, onResponse) {
            throwIfSignalAborted(fetchOptions?.signal);

            // 优先走本地流式 HTTP 代理通道：彻底绕过 WebView2 postMessage 二次 JSON 转义与 COM UI 线程大字符串拷贝，零卡顿提交
            if ((window.__KAGUYA_HTTP_PORT__ || window.__KAGUYA_HTTP_PROXY_PORTS__?.length) && window.__KAGUYA_HTTP_TOKEN__) {
                const proxiedResult = await fetchViaLocalHttpProxy(endpoint, fetchOptions, timeoutMs, onResponse);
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

            if (nativeResponse?.ok || nativeResponse?.status > 0) onResponse?.();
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

        function parseFriendlyErrorMessage(error) {
            if (!error) return '发生未知错误';
            let message = typeof error === 'string' ? error : (error.message || error.error || JSON.stringify(error));
            if (typeof message !== 'string') message = String(message);

            if (message.includes('未确认任务是否受理')) return '未确认任务是否受理，未自动重发。请先核对服务端记录。';
            if (/SslStream|HttpRequestException.*SSL|EOF or 0 bytes|unexpected EOF|SSL connection could not be established|CERT_/i.test(message)) {
                return '网络连接中断 (SSL/TLS 握手终止)';
            }
            if (/ETIMEDOUT|timeout|Timed out|request_timeout/i.test(message)) {
                return '网络请求超时 (目标服务器未响应)';
            }
            if (/ECONNREFUSED|Failed to fetch|NetworkError|ENOTFOUND|getaddrinfo/i.test(message)) {
                return '无法连接到服务器 (网络中断或连接被拒绝)';
            }
            if (/ECONNRESET|socket hang up|Connection reset|ResponseEnded|ended prematurely/i.test(message)) {
                return '网络连接被重置 (服务器或代理断开)';
            }
            if (/401|403|Unauthorized|Forbidden|Invalid Key|invalid_api_key/i.test(message)) {
                return '鉴权失败 (API Key 无效或超限)';
            }
            if (/429|rate_limit|rate limit/i.test(message)) {
                return '请求过于频繁 (触发速率限制)';
            }
            if (/500|502|503|504|Bad Gateway|Internal Server Error|Service Unavailable/i.test(message)) {
                return '服务器内部或网关异常 (50x Error)';
            }

            const cleanMsg = message.split('\n')[0].split('\r')[0].trim();
            return cleanMsg.length > 70 ? cleanMsg.substring(0, 67) + '...' : cleanMsg || '生成请求失败';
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

        function isRetryableAIRequestError(error) {
            const message = String(error?.message || error || '');
            if (!message) return false;
            return /ResponseEnded|ended prematurely|HttpIOException|HttpRequestException|Failed to fetch|network|ECONNRESET|ETIMEDOUT|timeout/i.test(message)
                || error?.name === 'TypeError';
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
            const submitting = String(fetchOptions?.method || 'GET').toUpperCase() === 'POST';
            const standardRetryCount = Math.max(0, Number(fetchOptions?.retryCount) || 0);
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

                let receivedResponse = false;
                const onResponse = () => { receivedResponse = true; };
                try {
                    let result;
                    if (shouldUseNativeHttp(endpoint, fetchOptions)) {
                        result = await fetchNativeAIResult(endpoint, fetchOptions, timeoutMs, onResponse);
                    } else {
                        const response = await fetch(endpoint, { ...fetchOptions, signal: controller.signal });
                        if (response.status > 0 || response.ok) onResponse();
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

                    // 提交没有服务端去重保证。即使异常看起来像握手失败，也无法证明没有受理。
                    if (submitting) {
                        if (!receivedResponse) {
                            throw new Error('未确认任务是否受理，未自动重发。请先核对服务端记录。' + (lastError.message || ''));
                        }
                        throw lastError;
                    }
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

                    // 2. 按调用方配置重试查询。提交请求已在上方退出。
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
