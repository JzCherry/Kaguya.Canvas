// 辉夜姬.Canvas - 多平台生图协议、模型尺寸映射与 Payload 适配器 (api-providers.js)

function isGPTImage2Model(modelId) {
            const raw = String(modelId || '').trim();
            if (!raw) return false;
            const realId = (typeof resolveModelId === 'function' ? resolveModelId(raw) : raw).toLowerCase();
            return realId === 'gpt-image-2' || realId.startsWith('gpt-image-2');
        }

        function isGPTImageModel(modelId) {
            return false;
        }

        function isOpenAIChatImageModel(modelId) {
            const id = (modelId || '').toLowerCase();
            return id === 'gpt-4o-image' || id === 'gpt-4.1' || id === 'gpt-4.1-mini' || id === 'gpt-4.1-nano';
        }

        function shouldUseGPTImageFormat(modelId, apiType) {
            if (apiType !== 'openai') return false;
            return isGPTImageModel(modelId) || isOpenAIChatImageModel(modelId);
        }

        function buildOpenAIImageEndpoint(baseUrl, mode) {
            let endpoint = normalizeMookoOpenAIBaseUrl(baseUrl) || normalizeOpenAICompatBaseUrl(baseUrl);
            if (!endpoint.endsWith('/')) endpoint += '/';
            if (mode === 'edit') {
                if (endpoint.includes('images/edits')) return endpoint;
                if (endpoint.includes('images/generations')) return endpoint.replace('images/generations', 'images/edits');
                if (endpoint.includes('chat/completions')) return endpoint.replace('chat/completions', 'images/edits');
                return endpoint + 'images/edits';
            }
            if (endpoint.includes('images/generations')) return endpoint;
            if (endpoint.includes('images/edits')) return endpoint.replace('images/edits', 'images/generations');
            if (endpoint.includes('chat/completions')) return endpoint.replace('chat/completions', 'images/generations');
            return endpoint + 'images/generations';
        }

        function stripComflyApiPath(baseUrl) {
            let endpoint = String(baseUrl || '').trim();
            if (!endpoint) return '';
            if (!endpoint.startsWith('http')) endpoint = 'https://' + endpoint;
            if (endpoint.endsWith('/')) endpoint = endpoint.slice(0, -1);
            const lower = endpoint.toLowerCase();
            for (const path of COMFLY_COMPAT_PATHS.sort((a, b) => b.length - a.length)) {
                const pathLower = path.toLowerCase();
                const idx = lower.indexOf(pathLower);
                if (idx >= 0) {
                    endpoint = endpoint.slice(0, idx);
                    break;
                }
            }
            endpoint = endpoint.replace(/\/v1$/i, '');
            return endpoint.replace(/\/$/, '');
        }

        function normalizeOpenAICompatBaseUrl(baseUrl) {
            let endpoint = stripComflyApiPath(baseUrl);
            if (!endpoint) return '';
            if (!endpoint.endsWith('/v1')) endpoint += '/v1';
            return endpoint;
        }

        function isComflyBaseUrl(baseUrl) {
            const endpoint = stripComflyApiPath(baseUrl || aiConfig.baseUrl);
            if (!endpoint) return false;
            try {
                const host = new URL(endpoint).hostname.toLowerCase();
                return host.includes('comfly.chat') || host.includes('comfly.org') || host.includes('apilio.ai');
            } catch (e) {
                return /(comfly\.(chat|org)|apilio\.ai)/i.test(endpoint);
            }
        }

        function isModelScopeBaseUrl(baseUrl) {
            const endpoint = stripComflyApiPath(baseUrl || aiConfig.baseUrl);
            if (!endpoint) return false;
            try {
                return new URL(endpoint).hostname.toLowerCase().includes('modelscope');
            } catch (e) {
                return /modelscope/i.test(endpoint);
            }
        }

        function normalizeGenerationMode(mode) {
            return String(mode || 'async').toLowerCase() === 'sync' ? 'sync' : 'async';
        }

        function getNodeGenerationMode(node, modelId = '') {
            const mId = modelId || node?.model || '';
            const drawingParams = typeof getModelDrawingParams === 'function' ? getModelDrawingParams(mId) : (window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
            if (!drawingParams.includes('mode')) {
                return 'async';
            }
            return normalizeGenerationMode(node?.generationMode || 'async');
        }

        function buildImageRequestHeaders(headers = {}, endpoint = '') {
            const nextHeaders = { ...headers };
            if (isModelScopeBaseUrl(endpoint)) nextHeaders['X-ModelScope-Async-Mode'] = 'true';
            return nextHeaders;
        }

        function buildOpenAIChatEndpoint(baseUrl) {
            const endpoint = normalizeMookoOpenAIBaseUrl(baseUrl) || normalizeOpenAICompatBaseUrl(baseUrl);
            return endpoint ? `${endpoint}/chat/completions` : '';
        }

        function buildGeminiGenerateContentEndpoint(baseUrl, modelId) {
            let endpoint = normalizeMookoGeminiBaseUrl(baseUrl) || stripComflyApiPath(baseUrl);
            if (!endpoint) return '';
            if (!endpoint.endsWith('/v1beta')) endpoint += '/v1beta';
            return `${endpoint}/models/${modelId}:generateContent`;
        }

        function shouldUseGeminiInteractionsApi(modelId, baseUrl = '') {
            const id = String(modelId || '').toLowerCase();
            const isImageModel = id.includes('nano-banana') || id.includes('banana') || (id.includes('gemini') && id.includes('image'));
            if (!isImageModel) return false;
            const urlLower = String(baseUrl || '').trim().toLowerCase();
            // 仅 Google 官方域名支持 /v1beta/interactions；第三方中转站（如 Apilio/Comfly 等）统一走标准 :generateContent
            return !urlLower || urlLower.includes('googleapis.com') || urlLower.includes('google.dev');
        }

        function buildGeminiInteractionsEndpoint(baseUrl) {
            let endpoint = normalizeMookoGeminiBaseUrl(baseUrl) || stripComflyApiPath(baseUrl);
            if (!endpoint) return '';
            if (!endpoint.endsWith('/v1beta')) endpoint += '/v1beta';
            return `${endpoint}/interactions`;
        }

        function buildGeminiInteractionsPayload(modelId, prompt, refImages = [], node = {}) {
            const drawingParams = typeof getModelDrawingParams === 'function'
                ? (getModelDrawingParams(node.model) || getModelDrawingParams(modelId))
                : (window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
            const hasRatio = drawingParams.includes('ratio');
            const hasSize = drawingParams.includes('size') || drawingParams.includes('resolution');
            const hasFormat = drawingParams.includes('format');
            const hasBackground = drawingParams.includes('background');
            const hasThinking = drawingParams.includes('thinking') || (node.thinking !== undefined && node.thinking !== null);
            const hasGrounding = drawingParams.includes('grounding') || (node.grounding !== undefined && node.grounding !== null);

            const input = [{ type: 'text', text: prompt }];
            refImages.forEach(imgB64 => {
                if (imgB64.startsWith('data:')) {
                    const mimeType = imgB64.split(';')[0].split(':')[1];
                    const base64Data = imgB64.split(',')[1];
                    input.push({
                        type: 'image',
                        mime_type: mimeType,
                        data: base64Data
                    });
                }
            });

            const payload = {
                model: modelId,
                input: input
            };

            const rawFormat = hasFormat ? String(node.imageFormat || '').trim().toLowerCase() : '';
            const rawBackground = hasBackground ? String(node.imageBackground || '').trim().toLowerCase() : '';
            const formatMimeMap = {
                png: 'image/png',
                jpg: 'image/jpeg',
                jpeg: 'image/jpeg',
                webp: 'image/webp',
                svg: 'image/svg+xml'
            };
            let mimeType = formatMimeMap[rawFormat] || 'image/jpeg';
            if (rawBackground === 'transparent' && mimeType === 'image/jpeg') {
                mimeType = 'image/png';
            }

            const responseFormat = { type: 'image', mime_type: mimeType };
            if (hasBackground && (rawBackground === 'transparent' || rawBackground === 'opaque')) {
                responseFormat.background = rawBackground;
            }

            if (hasRatio && !isAutoAspectRatio(node.aspectRatio)) {
                responseFormat.aspect_ratio = String(node.aspectRatio).trim();
            }

            if (hasSize && node.imageSize && node.imageSize !== 'Auto' && node.imageSize !== 'auto') {
                let size = String(node.imageSize).toUpperCase();
                if (size === '512PX' || size === '0.5K' || size === '05.K') {
                    size = '512px (05.K)';
                }
                responseFormat.image_size = size;
            }

            payload.response_format = responseFormat;
            const isSvgLayering = hasFormat && rawFormat === 'svg';
            if (isSvgLayering) {
                payload.generation_config = {
                    ...(payload.generation_config || {}),
                    image_config: { task: 'svg_layering' }
                };
            }
            const currentThinking = node.thinking || 'medium';
            if (hasThinking && currentThinking && currentThinking !== 'off' && currentThinking !== 'none' && currentThinking !== '关闭') {
                payload.generation_config = {
                    ...(payload.generation_config || {}),
                    thinking_level: currentThinking
                };
            }
            const isGroundingOn = node.grounding === true || node.grounding === 'on' || node.grounding === 'true' || node.grounding === 1 || node.grounding === '1' || node.grounding === '开启';
            if (hasGrounding && isGroundingOn && !isSvgLayering) {
                payload.grounding = true;
            }
            return payload;
        }

        function buildGeminiGenerateContentImagePayload(modelId, prompt, refImages = [], node = {}) {
            const drawingParams = typeof getModelDrawingParams === 'function'
                ? (getModelDrawingParams(node.model) || getModelDrawingParams(modelId))
                : (window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
            const hasRatio = drawingParams.includes('ratio');
            const hasSize = drawingParams.includes('size') || drawingParams.includes('resolution');
            const hasFormat = drawingParams.includes('format');
            const hasBackground = drawingParams.includes('background');
            const hasThinking = drawingParams.includes('thinking') || (node.thinking !== undefined && node.thinking !== null);
            const hasGrounding = drawingParams.includes('grounding') || (node.grounding !== undefined && node.grounding !== null);

            const parts = [{ text: prompt }];
            (refImages || []).forEach(imgB64 => {
                if (typeof imgB64 === 'string' && imgB64.startsWith('data:')) {
                    const mimeType = imgB64.split(';')[0].split(':')[1];
                    const base64Data = imgB64.split(',')[1];
                    parts.push({ inlineData: { mimeType, data: base64Data } });
                }
            });

            const generationConfig = {
                responseModalities: ['TEXT', 'IMAGE']
            };

            const imageConfig = {};
            if (hasRatio && !isAutoAspectRatio(node.aspectRatio)) {
                imageConfig.aspectRatio = String(node.aspectRatio).trim();
            }
            if (hasSize && node.imageSize && node.imageSize !== 'Auto' && node.imageSize !== 'auto') {
                let size = String(node.imageSize).toUpperCase();
                if (size === '512PX' || size === '0.5K' || size === '05.K') {
                    size = '512px';
                }
                imageConfig.imageSize = size;
            }
            if (hasBackground) {
                const rawBackground = String(node.imageBackground || '').trim().toLowerCase();
                if (rawBackground === 'transparent' || rawBackground === 'opaque') {
                    imageConfig.background = rawBackground.toUpperCase();
                }
            }
            if (Object.keys(imageConfig).length > 0) {
                generationConfig.imageConfig = imageConfig;
            }

            if (hasThinking) {
                const currentThinking = String(node.thinking || 'medium').trim().toLowerCase();
                const isThinkingOff = currentThinking === 'off' || currentThinking === 'none' || currentThinking === '关闭';
                const idLower = String(modelId || '').toLowerCase();
                const useThinkingLevel = idLower.includes('gemini-3') || idLower.includes('nano-banana-2.1') || idLower.includes('nano-banana-3') || idLower.includes('banana-3');
                if (useThinkingLevel) {
                    if (!isThinkingOff) {
                        generationConfig.thinkingConfig = {
                            thinkingLevel: currentThinking.toUpperCase()
                        };
                    }
                } else {
                    const thinkingBudgetMap = { minimal: 128, medium: 512, high: 1024, off: 0 };
                    generationConfig.thinkingConfig = isThinkingOff
                        ? { thinkingBudget: 0 }
                        : { thinkingBudget: thinkingBudgetMap[currentThinking] || 512, includeThoughts: true };
                }
            }

            const payload = {
                contents: [{ role: 'user', parts }],
                generationConfig
            };

            const isGroundingOn = node.grounding === true || node.grounding === 'on' || node.grounding === 'true' || node.grounding === 1 || node.grounding === '1' || node.grounding === '开启';
            if (hasGrounding && isGroundingOn) {
                payload.tools = [{ googleSearch: {} }];
            }
            return payload;
        }

        function isSquareImageDimensions(width, height) {
            return width > 0 && height > 0 && Math.abs(width / height - 1) <= 0.01;
        }

        function measureImageDataUrlDimensions(dataUrl) {
            if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/') || typeof Image !== 'function') {
                return Promise.resolve(null);
            }
            return new Promise(resolve => {
                let settled = false;
                const done = result => {
                    if (settled) return;
                    settled = true;
                    resolve(result);
                };
                try {
                    const img = new Image();
                    img.onload = () => done({
                        width: img.naturalWidth || img.width || 0,
                        height: img.naturalHeight || img.height || 0
                    });
                    img.onerror = () => done(null);
                    img.src = dataUrl;
                } catch (_) {
                    done(null);
                }
            });
        }

        async function resolveGeminiAutoAspectRatio(node = {}, refImages = []) {
            if (!isAutoAspectRatio(node?.aspectRatio)) {
                return node.aspectRatio;
            }
            const fallback = node?.aspectRatio || 'Auto';
            const dataUrls = (Array.isArray(refImages) ? refImages : [])
                .filter(img => typeof img === 'string' && img.startsWith('data:image/'));
            if (dataUrls.length === 0) return fallback;
            const dimensions = await Promise.all(dataUrls.map(measureImageDataUrlDimensions));
            const allSquare = dimensions.every(d => d && isSquareImageDimensions(d.width, d.height));
            return allSquare ? '1:1' : fallback;
        }

        function buildOpenAIImagePayload(modelId, prompt, options = {}) {
            const payload = { model: modelId, prompt };
            if (options.n != null) payload.n = options.n;
            if (options.size) payload.size = options.size;
            if (options.outputFormat) payload.output_format = options.outputFormat;
            if (options.outputCompression != null) payload.output_compression = options.outputCompression;
            if (options.background) payload.background = options.background;
            const quality = (isGPTImageModel(modelId) || isOpenAIChatImageModel(modelId))
                ? normalizeGPTImageQuality(options.quality, '')
                : options.quality;
            if (quality) payload.quality = quality;
            if (options.thinking && options.thinking !== 'off') payload.thinking = options.thinking;
            if (options.grounding === 'on' || options.grounding === true) payload.grounding = true;
            if (options.moderation) payload.moderation = options.moderation;
            if (options.stream != null) payload.stream = options.stream;
            if (options.user) payload.user = options.user;
            return payload;
        }

        function isMookoBaseUrl(baseUrl) {
            const endpoint = normalizeOpenAICompatBaseUrl(baseUrl || aiConfig.baseUrl);
            if (!endpoint) return false;
            try {
                return getMookoKnownHost(new URL(endpoint).hostname) !== '';
            } catch (e) {
                return false;
            }
        }

        function getMookoKnownHost(hostname = '') {
            const host = String(hostname || '').toLowerCase();
            if (host === 'api.mooko.ai') return 'api.mooko.ai';
            if (host === 'mooko.ai' || host === 'www.mooko.ai') return 'api.mooko.ai';
            if (host === 'mookoapi.apifox.cn') return 'api.mooko.ai';
            return '';
        }

        function normalizeMookoVersionedBaseUrl(baseUrl, versionPath) {
            const endpoint = stripComflyApiPath(baseUrl || aiConfig.baseUrl);
            if (!endpoint) return '';
            try {
                const knownHost = getMookoKnownHost(new URL(endpoint).hostname);
                if (!knownHost) return '';
                return `https://${knownHost}/${versionPath}`;
            } catch (e) {
                return '';
            }
        }

        function normalizeMookoOpenAIBaseUrl(baseUrl) {
            return normalizeMookoVersionedBaseUrl(baseUrl, 'v1');
        }

        function normalizeMookoGeminiBaseUrl(baseUrl) {
            return normalizeMookoVersionedBaseUrl(baseUrl, 'v1beta');
        }

        function normalizeMookoImageAssetBaseUrl() {
            return 'https://gimg.mooko.ai';
        }

        function isMookoRelativeImageUrl(imageUrl) {
            return typeof imageUrl === 'string' && imageUrl.startsWith('/p/img/');
        }

        function isMookoGPTImage2ProModel(modelId) {
            return (modelId || '').toLowerCase() === 'gpt-image-2-pro';
        }

        function isMookoGPTImage2Model(modelId) {
            return (modelId || '').toLowerCase() === 'gpt-image-2';
        }

        function isMookoChatImageModel(modelId) {
            const id = (modelId || '').toLowerCase();
            return id.includes('jimeng');
        }

        function isTangguoBaseUrl(baseUrl) {
            const endpoint = normalizeOpenAICompatBaseUrl(baseUrl || aiConfig.baseUrl);
            if (!endpoint) return false;
            try {
                return getTangguoKnownHost(new URL(endpoint).hostname) !== '';
            } catch (e) {
                return false;
            }
        }

        function getTangguoKnownHost(hostname = '') {
            const host = String(hostname || '').toLowerCase();
            if (host === 'newapi.pockgo.com') return host;
            if (host === 'newapi.aicohere.org') return host;
            return '';
        }

        function isTangguoChatImageModel(modelId) {
            const id = (modelId || '').toLowerCase();
            return id.includes('nano-banana') || (id.includes('gemini') && id.includes('image'));
        }

        const TANGGUO_IMAGE_RATIO_VALUES = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];

        function getTangguoAspectRatio(aspectRatio) {
            const ratio = String(aspectRatio || '').trim();
            return TANGGUO_IMAGE_RATIO_VALUES.includes(ratio) ? ratio : '';
        }

        function shouldUseTangguoImageConfig(modelId, aspectRatio) {
            const id = (modelId || '').toLowerCase();
            return id === 'gemini-2.5-flash-image' && !!getTangguoAspectRatio(aspectRatio);
        }

        function isTangguoGPTImage2Model(modelId) {
            return (modelId || '').toLowerCase() === 'gpt-image-2';
        }

        function shouldUseTangguoChatImageEndpoint(modelId, refImages = []) {
            return isTangguoGPTImage2Model(modelId) && (refImages || []).filter(Boolean).length > 0;
        }

        function buildTangguoChatImagePayload(modelId, prompt, refImages = [], node = {}) {
            const content = [{ type: 'text', text: prompt }];
            (refImages || []).filter(Boolean).forEach(img => {
                content.push({ type: 'image_url', image_url: { url: String(img).trim() } });
            });

            const messages = [];
            const aspectRatio = getTangguoAspectRatio(node.aspectRatio);
            if (shouldUseTangguoImageConfig(modelId, node.aspectRatio)) {
                messages.push({
                    role: 'system',
                    content: JSON.stringify({ imageConfig: { aspectRatio } })
                });
            }
            messages.push({ role: 'user', content });

            const payload = {
                model: modelId,
                messages,
                max_tokens: 150,
                temperature: 0.7
            };
            if (shouldUseTangguoImageConfig(modelId, node.aspectRatio)) {
                payload.extra_body = { imageConfig: { aspectRatio } };
            }
            return payload;
        }

        function stripDataUrlPrefix(imageUrl) {
            return typeof imageUrl === 'string' && imageUrl.startsWith('data:') && imageUrl.includes(',')
                ? imageUrl.split(',')[1]
                : imageUrl;
        }

        function normalizeMookoImageRefs(refImages = []) {
            return (refImages || []).filter(Boolean).map(img => String(img).trim()).filter(Boolean);
        }

        async function getMookoPayloadRefs(modelId, refImages = []) {
            return normalizeMookoImageRefs(refImages);
        }

        function normalizePixelSize(sizeValue) {
            const rawSize = String(sizeValue || '').trim().replace('×', 'x').toLowerCase();
            return /^\d+x\d+$/i.test(rawSize) ? rawSize : '';
        }

        const GPT_IMAGE_SIZE_CONSTRAINTS = {
            maxEdge: 3840,
            minPixels: 655360,
            maxPixels: 8294400,
            multiple: 16,
            maxRatio: 3
        };

        const GPT_IMAGE_RATIO_VALUES = [
            '1:3',
            '9:16',
            '2:3',
            '3:4',
            '4:5',
            '1:1',
            '5:4',
            '4:3',
            '3:2',
            '16:9',
            '21:9',
            '3:1'
        ];

        const GPT_IMAGE_RATIO_ALIASES = {
            '1:4': '1:3',
            '1:8': '1:3',
            '4:1': '3:1',
            '8:1': '3:1'
        };

        const GPT_IMAGE_SIZE_RATIO_MAP = {
            '1k': {
                '1:3': '512x1536',
                '9:16': '864x1536',
                '2:3': '1024x1536',
                '3:4': '1152x1536',
                '4:5': '1024x1280',
                '1:1': '1024x1024',
                '5:4': '1280x1024',
                '4:3': '1536x1152',
                '3:2': '1536x1024',
                '16:9': '1536x864',
                '21:9': '1568x672',
                '3:1': '1536x512'
            },
            '2k': {
                '1:3': '672x2016',
                '9:16': '1152x2048',
                '2:3': '1344x2016',
                '3:4': '1536x2048',
                '4:5': '1536x1920',
                '1:1': '2048x2048',
                '5:4': '1920x1536',
                '4:3': '2048x1536',
                '3:2': '2016x1344',
                '16:9': '2048x1152',
                '21:9': '2016x864',
                '3:1': '2016x672'
            },
            '4k': {
                '1:3': '1280x3840',
                '9:16': '2160x3840',
                '2:3': '2336x3504',
                '3:4': '2448x3264',
                '4:5': '2560x3200',
                '1:1': '2880x2880',
                '5:4': '3200x2560',
                '4:3': '3264x2448',
                '3:2': '3504x2336',
                '16:9': '3840x2160',
                '21:9': '3808x1632',
                '3:1': '3840x1280'
            }
        };

        const GPT_IMAGE_SIZE_ALIASES = {
            '512px': '1k',
            '1k': '1k',
            '2k': '2k',
            '4k': '4k'
        };

        const GPT_IMAGE_2_POPULAR_SIZES = [
            { value: 'auto', label: '自动 (默认)' },
            { value: '1024x1024', label: '1024 x 1024 (正方形)' },
            { value: '1536x1024', label: '1536 x 1024 (横向)' },
            { value: '1024x1536', label: '1024 x 1536 (竖屏)' },
            { value: '2048x2048', label: '2048 x 2048 (2K 正方形)' },
            { value: '2048x1152', label: '2048 x 1152 (2K 横向)' },
            { value: '3840x2160', label: '3840 x 2160 (4K 横向)' },
            { value: '2160x3840', label: '2160 x 3840 (4K 竖屏)' }
        ];

        const GPT_IMAGE_QUALITY_VALUES = ['low', 'medium', 'high', 'auto'];

        function parseGPTImageResolution(input) {
            if (!input) return null;
            const str = String(input).trim().replace(/[×*,\s]+/g, 'x').toLowerCase();
            const match = str.match(/^(\d+)x(\d+)$/);
            if (!match) return null;
            const width = parseInt(match[1], 10);
            const height = parseInt(match[2], 10);
            if (!width || !height || width <= 0 || height <= 0) return null;
            return { width, height, value: `${width}x${height}` };
        }

        function isGPTImage2ResolutionAllowed(sizeValue) {
            const parsed = parseGPTImageResolution(sizeValue);
            if (!parsed) return false;
            const { width, height } = parsed;
            const longEdge = Math.max(width, height);
            const shortEdge = Math.min(width, height);
            const pixels = width * height;
            return longEdge <= 3840
                && width % 16 === 0
                && height % 16 === 0
                && longEdge / shortEdge <= 3
                && pixels >= 655360
                && pixels <= 8294400;
        }

        function clampToClosestGPTImage2Resolution(input) {
            const str = String(input || '').trim().toLowerCase();
            if (!str || str === 'auto') return 'auto';
            const parsed = parseGPTImageResolution(str);
            if (!parsed) return 'auto';
            if (isGPTImage2ResolutionAllowed(parsed.value)) return parsed.value;

            let { width: origW, height: origH } = parsed;
            const origRatio = origW / origH;
            const clampedRatio = Math.max(1 / 3, Math.min(3, origRatio));
            const origPixels = origW * origH;
            const clampedPixels = Math.max(655360, Math.min(8294400, origPixels));
            
            let w0 = Math.sqrt(clampedPixels * clampedRatio);
            let h0 = Math.sqrt(clampedPixels / clampedRatio);
            if (w0 > 3840) { w0 = 3840; h0 = 3840 / clampedRatio; }
            if (h0 > 3840) { h0 = 3840; w0 = 3840 * clampedRatio; }
            
            const baseW = Math.max(16, Math.min(3840, Math.round(w0 / 16) * 16));
            const baseH = Math.max(16, Math.min(3840, Math.round(h0 / 16) * 16));
            let bestW = baseW;
            let bestH = baseH;
            let bestScore = Infinity;
            
            const searchStep = 16;
            const radius = 24;
            const minW = Math.max(16, baseW - radius * searchStep);
            const maxW = Math.min(3840, baseW + radius * searchStep);
            const minH = Math.max(16, baseH - radius * searchStep);
            const maxH = Math.min(3840, baseH + radius * searchStep);
            
            for (let w = minW; w <= maxW; w += searchStep) {
                for (let h = minH; h <= maxH; h += searchStep) {
                    const longEdge = Math.max(w, h);
                    const shortEdge = Math.min(w, h);
                    const pixels = w * h;
                    if (longEdge <= 3840 && pixels >= 655360 && pixels <= 8294400 && longEdge / shortEdge <= 3) {
                        const ratioDiff = Math.abs(Math.log((w / h) / origRatio));
                        const pixelDiff = Math.abs(Math.log(pixels / origPixels));
                        const score = ratioDiff * 3.0 + pixelDiff * 1.0;
                        if (score < bestScore) {
                            bestScore = score;
                            bestW = w;
                            bestH = h;
                        }
                    }
                }
            }
            if (bestScore === Infinity) return '1024x1024';
            return `${bestW}x${bestH}`;
        }

        function normalizeGPTImage2Resolution(input) {
            return clampToClosestGPTImage2Resolution(input);
        }

        function parsePixelSize(sizeValue) {
            const pixelSize = normalizePixelSize(sizeValue);
            if (!pixelSize) return null;
            const parts = pixelSize.split('x').map(value => parseInt(value, 10));
            if (!parts[0] || !parts[1]) return null;
            return { width: parts[0], height: parts[1], value: `${parts[0]}x${parts[1]}` };
        }

        function isGPTImagePixelSizeAllowed(sizeValue) {
            const parsed = parsePixelSize(sizeValue);
            if (!parsed) return false;
            const longEdge = Math.max(parsed.width, parsed.height);
            const shortEdge = Math.min(parsed.width, parsed.height);
            const pixels = parsed.width * parsed.height;
            return longEdge <= GPT_IMAGE_SIZE_CONSTRAINTS.maxEdge
                && parsed.width % GPT_IMAGE_SIZE_CONSTRAINTS.multiple === 0
                && parsed.height % GPT_IMAGE_SIZE_CONSTRAINTS.multiple === 0
                && longEdge / shortEdge <= GPT_IMAGE_SIZE_CONSTRAINTS.maxRatio
                && pixels >= GPT_IMAGE_SIZE_CONSTRAINTS.minPixels
                && pixels <= GPT_IMAGE_SIZE_CONSTRAINTS.maxPixels;
        }

        function isAutoAspectRatio(aspectRatio) {
            const normalized = String(aspectRatio || '').trim().toLowerCase();
            return !normalized || normalized === 'auto';
        }

        function getRatioNumber(ratioKey) {
            const parts = String(ratioKey || '').split(':').map(value => parseFloat(value));
            if (!parts[0] || !parts[1]) return 1;
            return parts[0] / parts[1];
        }

        function parseAspectRatioValue(aspectRatio) {
            const ratioText = String(aspectRatio || '').trim().toLowerCase();
            const match = ratioText.match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
            if (!match) return null;
            const width = parseFloat(match[1]);
            const height = parseFloat(match[2]);
            if (!width || !height) return null;
            return { width, height, ratio: width / height };
        }

        function findClosestGPTImageRatioKey(ratio) {
            const clamped = Math.max(1 / GPT_IMAGE_SIZE_CONSTRAINTS.maxRatio, Math.min(GPT_IMAGE_SIZE_CONSTRAINTS.maxRatio, ratio || 1));
            return GPT_IMAGE_RATIO_VALUES.reduce((bestKey, key) => {
                const bestDistance = Math.abs(Math.log(clamped / getRatioNumber(bestKey)));
                const currentDistance = Math.abs(Math.log(clamped / getRatioNumber(key)));
                return currentDistance < bestDistance ? key : bestKey;
            }, '1:1');
        }

        function normalizeGPTImageAspectRatio(aspectRatio) {
            const ratioText = String(aspectRatio || '').trim().toLowerCase();
            if (!ratioText || ratioText === 'auto') return '1:1';
            if (GPT_IMAGE_RATIO_ALIASES[ratioText]) return GPT_IMAGE_RATIO_ALIASES[ratioText];
            if (GPT_IMAGE_RATIO_VALUES.includes(ratioText)) return ratioText;
            const parsed = parseAspectRatioValue(ratioText);
            if (!parsed) return '1:1';
            if (parsed.ratio >= GPT_IMAGE_SIZE_CONSTRAINTS.maxRatio) return '3:1';
            if (parsed.ratio <= 1 / GPT_IMAGE_SIZE_CONSTRAINTS.maxRatio) return '1:3';
            return findClosestGPTImageRatioKey(parsed.ratio);
        }

        function normalizeGPTImageSizeKey(sizeValue) {
            const normalized = String(sizeValue || '').trim().toLowerCase();
            if (!normalized || normalized === 'auto') return 'auto';
            return GPT_IMAGE_SIZE_ALIASES[normalized] || normalized;
        }

        function getGPTImageMappedSizeValue(sizeValue, aspectRatio) {
            const pixelSize = normalizePixelSize(sizeValue);
            if (pixelSize) return isGPTImagePixelSizeAllowed(pixelSize) ? pixelSize : 'auto';
            const ratioKey = normalizeGPTImageAspectRatio(aspectRatio);
            const sizeKey = normalizeGPTImageSizeKey(sizeValue);
            if (sizeKey === 'auto') {
                return isAutoAspectRatio(aspectRatio) ? 'auto' : GPT_IMAGE_SIZE_RATIO_MAP['1k'][ratioKey];
            }
            const sizeMap = GPT_IMAGE_SIZE_RATIO_MAP[sizeKey];
            if (!sizeMap) return isAutoAspectRatio(aspectRatio) ? 'auto' : GPT_IMAGE_SIZE_RATIO_MAP['1k'][ratioKey];
            const mapped = sizeMap[ratioKey] || sizeMap['1:1'];
            return isGPTImagePixelSizeAllowed(mapped) ? mapped : 'auto';
        }

        function normalizeGPTImageQuality(quality, fallback = 'auto') {
            const normalized = String(quality || '').trim().toLowerCase();
            return GPT_IMAGE_QUALITY_VALUES.includes(normalized) ? normalized : fallback;
        }

        function getMookoAspectOrientation(aspectRatio) {
            const ratioText = String(aspectRatio || '').trim();
            const match = ratioText.match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
            if (!match) return 'square';
            const width = parseFloat(match[1]);
            const height = parseFloat(match[2]);
            if (!width || !height) return 'square';
            const ratio = width / height;
            if (ratio > 1.2) return 'landscape';
            if (ratio < 0.84) return 'portrait';
            return 'square';
        }

        function getMookoGPTImage2SizeValue(sizeValue, aspectRatio) {
            return getGPTImageMappedSizeValue(sizeValue, aspectRatio);
        }

        function getMookoProImageSizeValue(sizeValue, aspectRatio) {
            return getGPTImageMappedSizeValue(sizeValue, aspectRatio);
        }

        function getMookoGenericImageSizeValue(sizeValue, aspectRatio) {
            const pixelSize = normalizePixelSize(sizeValue);
            if (pixelSize) return pixelSize;
            const normalized = String(sizeValue || '').trim().toLowerCase();
            const orientation = getMookoAspectOrientation(aspectRatio);
            if (normalized === '2k' || normalized === '4k') {
                if (orientation === 'portrait') return '1024x1536';
                if (orientation === 'landscape') return '1536x1024';
                return '1024x1024';
            }
            if (normalized === '1k' || normalized === '512px') {
                if (orientation === 'portrait') return '1024x1536';
                if (orientation === 'landscape') return '1536x1024';
                return '1024x1024';
            }
            return 'auto';
        }

        function getMookoImageSizeValue(modelId, sizeValue, aspectRatio) {
            if (isMookoGPTImage2ProModel(modelId)) return getMookoProImageSizeValue(sizeValue, aspectRatio);
            if (isMookoGPTImage2Model(modelId)) return getMookoGPTImage2SizeValue(sizeValue, aspectRatio);
            return getMookoGenericImageSizeValue(sizeValue, aspectRatio);
        }

        function buildMookoImageEndpoint(baseUrl, modelId, refImages = []) {
            const useEditEndpoint = isMookoGPTImage2ProModel(modelId) && refImages.length > 0;
            return buildOpenAIImageEndpoint(baseUrl, useEditEndpoint ? 'edit' : 'generate');
        }

        function buildMookoImagePayload(modelId, prompt, refImages = [], options = {}) {
            const payload = { model: modelId, prompt };
            if (options.n != null) payload.n = options.n;
            payload.size = getMookoImageSizeValue(modelId, options.size, options.aspectRatio);
            if (options.background) payload.background = options.background;

            const normalizedImages = normalizeMookoImageRefs(refImages);
            if (isMookoGPTImage2Model(modelId)) {
                if (normalizedImages.length > 0) payload.reference_images = normalizedImages;
                return payload;
            }

            if (isMookoGPTImage2ProModel(modelId)) {
                payload.response_format = options.responseFormat || 'url';
                const quality = normalizeGPTImageQuality(options.quality, '');
                if (quality) payload.quality = quality;
                if (options.moderation) payload.moderation = options.moderation;
                if (normalizedImages.length > 0) payload.image = normalizedImages.map(stripDataUrlPrefix);
                return payload;
            }

            if (normalizedImages.length > 0) payload.image = normalizedImages.map(stripDataUrlPrefix);
            return payload;
        }

        function getMookoProImageQuality(modelId, sizeValue, explicitQuality = '') {
            if (!isMookoGPTImage2ProModel(modelId)) return explicitQuality || '';
            const quality = normalizeGPTImageQuality(explicitQuality, '');
            if (quality) return quality;
            const sizeLower = String(sizeValue || '').trim().toLowerCase();
            const parsed = parsePixelSize(sizeValue);
            const is4K = sizeLower === '4k' || (parsed && (Math.max(parsed.width, parsed.height) >= 3200 || parsed.width * parsed.height >= 6000000));
            return is4K ? 'auto' : 'high';
        }

        function isMookoPro4KPayload(payload = {}) {
            if (!isMookoGPTImage2ProModel(payload.model)) return false;
            const parsed = parsePixelSize(payload.size);
            if (!parsed) return false;
            const longEdge = Math.max(parsed.width, parsed.height);
            const pixels = parsed.width * parsed.height;
            return longEdge >= 3200 || pixels >= 6000000;
        }

        function getErrorText(error) {
            return [error?.name, error?.message, error?.stack, String(error || '')].filter(Boolean).join('\n');
        }

        function isLikelyTransportError(error) {
            const text = getErrorText(error).toLowerCase();
            return /failed to fetch|sending the request|httprequestexception|taskcanceledexception|time.?out|timed out|connection|transport connection|response ended prematurely|forcibly closed|ssl|tls|socket|eof|proxy|网关|代理|连接|传输|超时|中断/.test(text);
        }

        function enhanceMookoTransportError(error, payload = {}) {
            if (!isMookoPro4KPayload(payload) || !isLikelyTransportError(error)) return error;
            const baseMessage = error?.message || String(error || '请求失败');
            const hint = '可能原因：木瓜 gpt-image-2-pro 的 4K 同步生图连接耗时过长，被服务端、代理或本机网络链路在等待中断。建议改用 2K，或把质量设为 auto/medium；如果木瓜后续提供异步任务接口，4K 应切到提交任务 + 轮询结果。';
            const enhanced = new Error(`${baseMessage}\n\n${hint}`);
            enhanced.name = error?.name || 'Error';
            enhanced.stack = error?.stack || enhanced.stack;
            return enhanced;
        }


        function normalizeMookoImageUrl(imageUrl, baseUrl = aiConfig.baseUrl) {
            if (isMookoRelativeImageUrl(imageUrl)) return new URL(imageUrl, normalizeMookoImageAssetBaseUrl()).href;
            if (!imageUrl || !isMookoBaseUrl(baseUrl) || !String(imageUrl).startsWith('/')) return imageUrl;
            return new URL(imageUrl, normalizeMookoImageAssetBaseUrl()).href;
        }

        function buildMookoGeminiPayload(prompt, refImages = [], node = {}) {
            const parts = [{ text: prompt }];
            refImages.forEach(imgB64 => {
                if (imgB64.startsWith('data:')) {
                    const mimeType = imgB64.split(';')[0].split(':')[1];
                    const base64Data = imgB64.split(',')[1];
                    parts.push({ inlineData: { mimeType, data: base64Data } });
                }
            });
            const payload = {
                contents: [{ role: 'user', parts }],
                generationConfig: {
                    responseModalities: ['TEXT', 'IMAGE']
                }
            };
            const imageConfig = {};
            if (!isAutoAspectRatio(node.aspectRatio)) imageConfig.aspectRatio = String(node.aspectRatio).trim();
            if (node.imageSize && node.imageSize !== 'Auto') imageConfig.imageSize = String(node.imageSize).toUpperCase();
            if (Object.keys(imageConfig).length > 0) payload.generationConfig.imageConfig = imageConfig;
            return payload;
        }

        function appendAsyncQuery(url) {
            return url.includes('?') ? `${url}&async=true` : `${url}?async=true`;
        }


        function shouldUseAsyncEditEndpoint(modelId, refs = []) {
            const id = (modelId || '').toLowerCase();
            return refs && refs.length > 0 && !id.includes('gpt-image') && id.includes('flux-kontext');
        }


        function getGPTImageSizeOptions() {
            return [
                { value: 'auto', label: 'auto（自动）' },
                { value: '1k', label: '1K（按比例映射）' },
                { value: '2k', label: '2K（按比例映射）' },
                { value: '4k', label: '4K（按比例映射）' }
            ];
        }

        function getUnifiedImageSizeOptions() {
            return [
                { value: 'auto', label: 'Auto（自动）' },
                { value: '512px', label: '512px' },
                { value: '1k', label: '1k' },
                { value: '2k', label: '2k' },
                { value: '4k', label: '4k' }
            ];
        }

        function getUnifiedImageSizeValue(modelId, sizeValue, aspectRatio) {
            if (isGPTImage2Model(modelId)) {
                return normalizeGPTImage2Resolution(sizeValue);
            }
            const normalized = (sizeValue || '').toString().toLowerCase();
            if (isGPTImageModel(modelId) || isOpenAIChatImageModel(modelId)) {
                return getGPTImageMappedSizeValue(normalized, aspectRatio);
            }
            return normalized;
        }

        function isQwenImageModel(modelId) {
            const id = String(modelId || '').toLowerCase();
            return id.includes('qwen-image') || (id.includes('qwen') && id.includes('image'));
        }

        function getWxHImageSizeValue(sizeValue, aspectRatio) {
            const pixelSize = normalizePixelSize(sizeValue);
            if (pixelSize) return pixelSize;
            const mapped = getGPTImageMappedSizeValue(sizeValue, aspectRatio);
            if (mapped && mapped !== 'auto') return mapped;
            return GPT_IMAGE_SIZE_RATIO_MAP['1k'][normalizeGPTImageAspectRatio(aspectRatio)] || '1024x1024';
        }

        function getCompatibleImageSizeValue(modelId, sizeValue, aspectRatio) {
            if (isGPTImage2Model(modelId)) return normalizeGPTImage2Resolution(sizeValue);
            if (isQwenImageModel(modelId)) return getWxHImageSizeValue(sizeValue, aspectRatio);
            return getUnifiedImageSizeValue(modelId, sizeValue, aspectRatio);
        }

// 归一化供应商返回的图片和用量。
        function collectImageResultItems(value, output = []) {
            if (!value) return output;
            if (typeof value === 'string') {
                const trimmed = value.trim();
                if (trimmed.startsWith('data:image/') || trimmed.startsWith('http') || trimmed.startsWith('/')) {
                    output.push({ url: trimmed });
                }
                return output;
            }
            if (Array.isArray(value)) {
                value.forEach(item => collectImageResultItems(item, output));
                return output;
            }
            if (typeof value !== 'object') return output;

            if (value.url || value.b64_json) output.push(value);
            if (typeof value.image_url === 'string') output.push({ url: value.image_url });
            else if (value.image_url?.url) output.push({ url: value.image_url.url });
            const inlineData = value.inlineData || value.inline_data;
            if (inlineData?.data) {
                const mimeType = inlineData.mimeType || inlineData.mime_type || 'image/png';
                output.push({ url: `data:${mimeType};base64,${inlineData.data}` });
            }
            ['data', 'output', 'result', 'results', 'images', 'choices', 'message', 'content', 'parts'].forEach(key => {
                if (value[key] !== undefined && value[key] !== value) {
                    collectImageResultItems(value[key], output);
                }
            });
            return output;
        }

        function createImageResultItem(data, fallbackPrompt = '') {
            const item = collectImageResultItems(data)[0] || {};
            const imageUrl = item.b64_json ? `data:image/png;base64,${item.b64_json}` : normalizeMookoImageUrl(item.url || '');
            if (imageUrl) {
                const result = { type: 'image', url: imageUrl };
                const rawFallback = String(item.fallback_url || item.fallbackUrl || '').trim();
                if (rawFallback) {
                    const normalizedFallback = normalizeMookoImageUrl(rawFallback);
                    if (normalizedFallback && normalizedFallback !== imageUrl) {
                        result.fallbackUrl = normalizedFallback;
                    }
                }
                if (item.width || item.size) {
                    const w = item.width || (item.size || '').split('x')[0];
                    const h = item.height || (item.size || '').split('x')[1];
                    if (w && h) { result.origW = parseInt(w); result.origH = parseInt(h); }
                }
                const cost = data?.cost ?? item?.cost ?? data?.usage?.cost ?? data?.task?.cost ?? data?.task?.usage?.cost ?? data?.task?.data?.cost;
                if (cost != null) {
                    result.cost = cost;
                }
                return result;
            }
            const textContent = data?.choices?.[0]?.message?.content || data?.output_text || data?.text || fallbackPrompt;
            if (typeof textContent === 'string' && textContent.trim()) {
                const match = textContent.match(/!\[.*?\]\((.*?)\)/);
                if (match && match[1]) return { type: 'image', url: normalizeMookoImageUrl(match[1].trim()) };
                const trimmed = textContent.trim();
                if (trimmed.startsWith('data:image/') || trimmed.startsWith('http') || trimmed.startsWith('/')) return { type: 'image', url: normalizeMookoImageUrl(trimmed) };
            }
            return null;
        }

        function createImageResultItems(data, fallbackPrompt = '') {
            const items = collectImageResultItems(data);
            if (items.length > 0) {
                return items.map(item => {
                    const result = createImageResultItem({ data: [item] }, fallbackPrompt);
                    if (result) {
                        const cost = data?.cost ?? item?.cost ?? data?.usage?.cost ?? data?.task?.cost ?? data?.task?.usage?.cost ?? data?.task?.data?.cost;
                        if (cost != null) {
                            result.cost = cost;
                        }
                    }
                    return result;
                }).filter(Boolean);
            }
            const single = createImageResultItem(data, fallbackPrompt);
            return single ? [single] : [];
        }

        function parseGenerationCostValue(raw) {
            if (raw === null || raw === undefined || raw === '') return null;
            if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? raw : null;
            const cleaned = String(raw).replace(/[^\d.-]/g, '').trim();
            if (!cleaned) return null;
            const num = Number(cleaned);
            return Number.isFinite(num) && num >= 0 ? num : null;
        }

        function collectSuccessfulResponseCostMetrics(data, items) {
            const images = (Array.isArray(items) ? items : []).filter(item => item && item.type === 'image' && item.url);
            if (!images.length) return { count: 0, cost: 0, pricedCount: 0 };

            const topCost = parseGenerationCostValue(
                data?.cost ?? data?.usage?.cost ?? data?.task?.cost ?? data?.task?.usage?.cost ?? data?.task?.data?.cost
            );
            const itemCosts = images.map(img => parseGenerationCostValue(img.cost));
            const hasTopCostOnly = topCost !== null && images.length > 1 && itemCosts.every(c => c === null || Math.abs(c - topCost) < 1e-9);

            if (hasTopCostOnly) {
                return {
                    count: images.length,
                    cost: topCost,
                    pricedCount: images.length
                };
            }

            let totalCost = 0;
            let pricedCount = 0;
            itemCosts.forEach(c => {
                if (c !== null) {
                    totalCost += c;
                    pricedCount += 1;
                }
            });
            if (totalCost === 0 && topCost !== null && pricedCount === 0) {
                totalCost = topCost;
                pricedCount = images.length;
            }
            return {
                count: images.length,
                cost: Math.round(totalCost * 1e6) / 1e6,
                pricedCount
            };
        }

window.GPT_IMAGE_SIZE_RATIO_MAP = GPT_IMAGE_SIZE_RATIO_MAP;
window.GPT_IMAGE_2_POPULAR_SIZES = GPT_IMAGE_2_POPULAR_SIZES;
