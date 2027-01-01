// 请求层只处理服务协议和发起请求。预览、撤销、文件和通知由调用方处理。
// 继续提供单独的提交和查询入口，取回任务不经过新建任务的调度。
async function fetchMookoImage(taskDebug, label, endpoint, payload, fetchOptions) {
    try {
        return await trackDebugRequest(taskDebug, label, endpoint, payload,
            fetchAIResult(endpoint, { ...fetchOptions, timeoutMs: 1000000 }));
    } catch (error) {
        // 降低分辨率也是新订单，只提示用户核对，不自动再次提交。
        throw enhanceMookoTransportError(error, payload);
    }
}

async function submitAsyncImageTask(endpoint, payload, headers, pollBaseUrl, options = {}) {
    throwIfSignalAborted(options.signal);

    const submitData = await fetchAIResult(appendAsyncQuery(endpoint), {
        method: 'POST',
        headers,
        body: typeof options.serializedBody === 'string' ? options.serializedBody : JSON.stringify(payload),
        timeoutMs: options.timeoutMs || 1000000,
        signal: options.signal,
        debugStep: options.debugStep,
        debugPayload: options.debugPayload,
        onRetryStatus: options.onRetryStatus
    });
    const directItems = collectImageResultItems(submitData);
    if (directItems.length > 0) return submitData;
    const taskId = submitData.task_id || submitData.id || submitData.data?.task_id || submitData.data?.id || submitData.data;
    if (!taskId || typeof taskId === 'object') {
        throw new Error(`异步提交未返回任务 ID，网站可能没有创建任务：${JSON.stringify(summarizeDebugValue(submitData)).slice(0, 500)}`);
    }
    if (typeof options.onTaskIdReceived === 'function') options.onTaskIdReceived(String(taskId));
    return pollOpenAIImageTask(String(taskId), pollBaseUrl || endpoint, headers, options);
}

async function pollOpenAIImageTask(taskId, baseUrl, headers, options = {}) {
    const maxPollAttempts = options.maxPollAttempts || 300;
    const pollInterval = options.pollInterval || 2500;
    const timeoutMs = options.timeoutMs || 1000000;
    let queryUrl = baseUrl;
    // 确保 queryUrl 不带查询参数
    if (queryUrl.includes('?')) queryUrl = queryUrl.split('?')[0];

    if (!queryUrl.endsWith('/')) queryUrl += '/';
    if (queryUrl.includes('images/generations/')) queryUrl = queryUrl.replace('images/generations/', `images/tasks/${taskId}`);
    else if (queryUrl.includes('images/edits/')) queryUrl = queryUrl.replace('images/edits/', `images/tasks/${taskId}`);
    else if (queryUrl.includes('chat/completions/')) queryUrl = queryUrl.replace('chat/completions/', `images/tasks/${taskId}`);
    else queryUrl += `images/tasks/${taskId}`;

    let attempts = 0;
    while (attempts < maxPollAttempts) {
        throwIfSignalAborted(options.signal);
        // 轮询等待：abort 监听必须在每轮结束后主动摘掉。
        // 只靠 { once: true } 的话，正常完成的那几十上百轮监听会一直挂在同一个 signal 上累积
        await new Promise((resolve, reject) => {
            let onAbort = null;
            const cleanup = () => {
                if (onAbort && options.signal) options.signal.removeEventListener('abort', onAbort);
                onAbort = null;
            };
            const timer = setTimeout(() => {
                cleanup();
                resolve();
            }, pollInterval);
            if (options.signal) {
                onAbort = () => {
                    clearTimeout(timer);
                    cleanup();
                    reject(createAbortError());
                };
                options.signal.addEventListener('abort', onAbort, { once: true });
            }
        });
        throwIfSignalAborted(options.signal);
        attempts += 1;
        const statusData = await fetchAIResult(queryUrl, {
            method: 'GET',
            headers,
            timeoutMs,
            signal: options.signal,
            debugStep: `轮询任务状态 [任务 ID: ${taskId}] (尝试: ${attempts}/${maxPollAttempts})`,
            debugPayload: { taskId, attempts, queryUrl },
            onRetryStatus: options.onRetryStatus
        });
        const inner = statusData?.data || {};
        const status = inner?.status || inner?.task_status || statusData?.status || statusData?.task_status || '';
        const normalizedStatus = String(status || '').toLowerCase();
        if (['success', 'succeed', 'succeeded', 'completed', 'done'].includes(normalizedStatus)) {
            const resultItems = collectImageResultItems(inner?.data || statusData?.data || statusData);
            if (resultItems.length > 0) {
                return { data: resultItems, task: statusData };
            }
            throw new Error(`任务成功但无图片数据: ${JSON.stringify(statusData)}`);
        }
        if (['failure', 'failed', 'error', 'cancelled', 'canceled'].includes(normalizedStatus)) {
            throw new Error(`任务失败: ${inner?.fail_reason || 'Unknown error'}`);
        }
    }
    throw new Error(`轮询超时，任务 ${taskId} 在 ${maxPollAttempts} 次轮询后仍未完成`);
}

const generationRequests = (() => {
    function prepare(apiConfig, signal) {
        if (apiConfig.apiType === 'local-agent') return {
            endpoint: '', activeApiPlatform: '本地 Agent', baseFetchOptions: { signal }
        };
        const effectiveKey = apiConfig.apiKey;
        const endpoint = normalizedApiTarget(apiConfig);
        const activeApiPlatform = getApiPlatformName(endpoint, apiConfig.apiType);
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
        const baseFetchOptions = { method: 'POST', headers, signal: signal };
        return { endpoint, activeApiPlatform, baseFetchOptions };
    }

    async function dispatchGenerationRequests({
        apiConfig, endpoint, actualModelId, currentModelRef, nodeDrawingParams, generationNode,
        baseFetchOptions, generationMode,
        task, tIdx, taskCount, taskDebug, sendSlots, retryStatus, asyncTaskOptions, lovart
    }) {
        if (apiConfig.apiType === 'local-agent') {
            return sendSlots(0, i => localAgent.submit(apiConfig.localId, 'image', task.prompt, task.refs,
                baseFetchOptions.signal, retryStatus(i), lovart ? {
                    batch: lovart, accepted: ticket => asyncTaskOptions(i).onTaskIdReceived(ticket.task, ticket)
                } : null));
        }
        const isMookoEndpoint = isMookoBaseUrl(endpoint);
        const isTangguoEndpoint = isTangguoBaseUrl(endpoint);
        if (apiConfig.apiType === 'gemini') {
            if (window.yanzuAdapter?.isYanzuBaseUrl?.(endpoint)) {
                return window.yanzuAdapter.dispatchGeminiGeneration({
                    apiConfig, endpoint, actualModelId, currentModelRef, nodeDrawingParams,
                    generationNode, baseFetchOptions, generationMode, task, tIdx, taskCount,
                    taskDebug, sendSlots, retryStatus, asyncTaskOptions
                });
            }
            const useInteractions = shouldUseGeminiInteractionsApi(actualModelId, endpoint);
            const gEnd = useInteractions
                ? buildGeminiInteractionsEndpoint(endpoint)
                : buildGeminiGenerateContentEndpoint(endpoint, actualModelId);

            const resolvedAspectRatio = await resolveGeminiAutoAspectRatio(generationNode, task.refs);
            const effectiveGeminiNode = resolvedAspectRatio !== generationNode.aspectRatio
                ? { ...generationNode, aspectRatio: resolvedAspectRatio }
                : generationNode;

            let payload;
            if (useInteractions) {
                payload = buildGeminiInteractionsPayload(actualModelId, task.prompt, task.refs, effectiveGeminiNode);
            } else {
                payload = isMookoEndpoint
                    ? buildMookoGeminiPayload(task.prompt, task.refs, effectiveGeminiNode)
                    : buildGeminiGenerateContentImagePayload(actualModelId, task.prompt, task.refs, effectiveGeminiNode);
            }
            // 单任务只执行一次 JSON.stringify，多张并发复用序列化结果并在大负载间让渡绘制帧，防止主线程假死
            const serializedBody = JSON.stringify(payload);

            return sendSlots(serializedBody.length, i => {
                return trackDebugRequest(
                    taskDebug,
                    useInteractions ? 'gemini.interactions' : 'gemini.generateContent',
                    gEnd,
                    payload,
                    fetchAIResult(gEnd, {
                        ...baseFetchOptions,
                        body: serializedBody,
                        timeoutMs: 1000000,
                        debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${taskCount}] (Gemini)`,
                        debugPayload: payload,
                        onRetryStatus: retryStatus(i)
                    })
                );
            });
        } else {
            const isChatModel = (actualModelId.startsWith('gpt-') && !actualModelId.startsWith('gpt-image'))
                || actualModelId.startsWith('qwen-vl')
                || (isMookoEndpoint && isMookoChatImageModel(actualModelId))
                || (isTangguoEndpoint && isTangguoChatImageModel(actualModelId));
            const useTangguoChatImage = isTangguoEndpoint && shouldUseTangguoChatImageEndpoint(actualModelId, task.refs);
            const useGPTImageFormat = shouldUseGPTImageFormat(actualModelId, apiConfig.apiType) && !useTangguoChatImage;
            let oEnd = (isChatModel || useTangguoChatImage) ? buildOpenAIChatEndpoint(endpoint) : buildOpenAIImageEndpoint(endpoint, 'generate');

            if (useGPTImageFormat) {
                const hasRefs = task.refs && task.refs.length > 0;
                oEnd = buildOpenAIImageEndpoint(endpoint, hasRefs ? 'edit' : 'generate');

                const taskDrawingParams = (Array.isArray(nodeDrawingParams) && nodeDrawingParams.length > 0)
                    ? nodeDrawingParams
                    : (typeof getModelDrawingParams === 'function' ? (getModelDrawingParams(generationNode.model) || getModelDrawingParams(currentModelRef) || getModelDrawingParams(actualModelId)) : null)
                    || (window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
                const hasRatio = taskDrawingParams.includes('ratio');
                const hasSize = taskDrawingParams.includes('size') || taskDrawingParams.includes('resolution');
                const hasQuality = taskDrawingParams.includes('quality');
                const hasFormat = taskDrawingParams.includes('format');
                const hasBackground = taskDrawingParams.includes('background');
                const hasThinking = taskDrawingParams.includes('thinking') || (generationNode.thinking !== undefined && generationNode.thinking !== null);
                const hasGrounding = taskDrawingParams.includes('grounding') || (generationNode.grounding !== undefined && generationNode.grounding !== null);

                const currentThinking = generationNode.thinking || 'medium';
                const shouldInjectThinking = hasThinking && currentThinking && currentThinking !== 'off' && currentThinking !== 'none' && currentThinking !== '关闭';
                const isGroundingOn = generationNode.grounding === true || generationNode.grounding === 'on' || generationNode.grounding === 'true' || generationNode.grounding === 1 || generationNode.grounding === '1' || generationNode.grounding === '开启';
                const shouldInjectGrounding = hasGrounding && isGroundingOn;

                const mookoPayloadRefs = isMookoEndpoint
                    ? await getMookoPayloadRefs(actualModelId, task.refs)
                    : task.refs;

                const payload = isMookoEndpoint
                    ? buildMookoImagePayload(actualModelId, task.prompt, mookoPayloadRefs, {
                        "n": 1,
                        size: hasSize ? generationNode.imageSize : undefined,
                        aspectRatio: hasRatio ? generationNode.aspectRatio : undefined,
                        responseFormat: isMookoGPTImage2ProModel(actualModelId) ? 'url' : '',
                        quality: hasQuality ? (isMookoGPTImage2ProModel(actualModelId) ? getMookoProImageQuality(actualModelId, generationNode.imageSize, generationNode.imageQuality) : (generationNode.imageQuality || 'auto')) : undefined,
                        background: hasBackground ? (generationNode.imageBackground || 'auto') : undefined,
                        moderation: generationNode.imageModeration || 'auto'
                    })
                    : (() => {
                        const p = buildOpenAIImagePayload(actualModelId, task.prompt, {
                            "n": 1,
                            size: hasSize ? getCompatibleImageSizeValue(actualModelId, generationNode.imageSize, generationNode.aspectRatio) : undefined,
                            outputFormat: hasFormat ? (generationNode.imageFormat === 'jpg' ? 'jpeg' : (generationNode.imageFormat || 'png')) : undefined,
                            background: hasBackground ? (generationNode.imageBackground || 'auto') : undefined,
                            quality: hasQuality ? normalizeGPTImageQuality(generationNode.imageQuality, 'auto') : undefined,
                            moderation: generationNode.imageModeration || 'auto',
                            user: aiConfig.userId || undefined
                        });
                        const rawSize = String(generationNode.imageSize || '').trim();
                        const rawSizeLower = rawSize.toLowerCase();
                        if (['1k', '2k', '4k', '8k'].includes(rawSizeLower)) {
                            p.image_size = rawSize.toUpperCase();
                        }
                        if (task.refs && task.refs.length > 0) {
                            p.image = task.refs;
                        }
                        return p;
                    })();

                if (shouldInjectThinking) {
                    payload.thinking = currentThinking;
                }
                if (shouldInjectGrounding) {
                    payload.grounding = true;
                }

                const serializedBody = JSON.stringify(payload);
                const requestEndpoint = isMookoEndpoint ? buildMookoImageEndpoint(endpoint, actualModelId, task.refs) : oEnd;
                const requestHeaders = isMookoEndpoint ? baseFetchOptions.headers : buildImageRequestHeaders(baseFetchOptions.headers, oEnd);
                const useAsyncGenerate = !isMookoEndpoint && (generationMode === 'async'
                    || (generationMode !== 'sync' && (actualModelId.toLowerCase().includes('gpt-image') || isComflyBaseUrl(oEnd))));

                return sendSlots(serializedBody.length, i => {
                    const currentRetryHandler = retryStatus(i);
                    if (isMookoEndpoint) {
                        const opt = {
                            ...baseFetchOptions,
                            body: serializedBody,
                            debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${taskCount}] (Mooko)`,
                            debugPayload: payload,
                            onRetryStatus: currentRetryHandler
                        };
                        return fetchMookoImage(taskDebug, 'mooko.image', requestEndpoint, payload, opt);
                    } else {
                        return trackDebugRequest(
                            taskDebug,
                            useAsyncGenerate ? 'openai.image.generate.async' : 'openai.image.generate',
                            oEnd,
                            payload,
                            useAsyncGenerate
                                ? submitAsyncImageTask(oEnd, payload, requestHeaders, oEnd, {
                                    ...asyncTaskOptions(i),
                                    serializedBody,
                                    debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${taskCount}] (Async)`,
                                    debugPayload: payload,
                                    onRetryStatus: currentRetryHandler
                                })
                                : fetchAIResult(oEnd, {
                                    ...baseFetchOptions,
                                    headers: requestHeaders,
                                    body: serializedBody,
                                    timeoutMs: 1000000,
                                    debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${taskCount}] (Sync)`,
                                    debugPayload: payload,
                                    onRetryStatus: currentRetryHandler
                                })
                        );
                    }
                });
            } else if (isChatModel) {
                let messages = [];
                if (task.refs.length > 0) {
                    let contentArr = [{ type: "text", text: task.prompt }];
                    task.refs.forEach(img => { contentArr.push({ type: "image_url", image_url: { url: img } }); });
                    messages.push({ role: "user", content: contentArr });
                } else {
                    messages.push({ role: "user", content: task.prompt });
                }

                const isTangguoChat = useTangguoChatImage || (isTangguoEndpoint && isTangguoChatImageModel(actualModelId));
                const payload = isTangguoChat
                    ? buildTangguoChatImagePayload(actualModelId, task.prompt, task.refs, generationNode)
                    : { model: actualModelId, messages: messages, "n": 1 };
                if (isMookoEndpoint) payload.stream = true;
                const serializedBody = JSON.stringify(payload);

                return sendSlots(serializedBody.length, i => {
                    return trackDebugRequest(
                        taskDebug,
                        isTangguoChat ? 'tangguo.chat.image' : 'chat.image-compatible',
                        oEnd,
                        payload,
                        fetchAIResult(oEnd, {
                            ...baseFetchOptions,
                            body: serializedBody,
                            timeoutMs: 1000000,
                            debugStep: `提交绘图对话 [任务 ${tIdx + 1}/${taskCount}]`,
                            debugPayload: payload,
                            onRetryStatus: retryStatus(i)
                        })
                    );
                });
            } else {
                const taskDrawingParams = (Array.isArray(nodeDrawingParams) && nodeDrawingParams.length > 0)
                    ? nodeDrawingParams
                    : (typeof getModelDrawingParams === 'function' ? (getModelDrawingParams(generationNode.model) || getModelDrawingParams(currentModelRef) || getModelDrawingParams(actualModelId)) : null)
                    || (window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
                const hasRatio = taskDrawingParams.includes('ratio');
                const hasSize = taskDrawingParams.includes('size');
                const hasResolution = taskDrawingParams.includes('resolution');
                const hasQuality = taskDrawingParams.includes('quality');
                const hasFormat = taskDrawingParams.includes('format');
                const hasBackground = taskDrawingParams.includes('background');
                const hasThinking = taskDrawingParams.includes('thinking') || (generationNode.thinking !== undefined && generationNode.thinking !== null);
                const hasGrounding = taskDrawingParams.includes('grounding') || (generationNode.grounding !== undefined && generationNode.grounding !== null);

                const currentThinking = generationNode.thinking || 'medium';
                const shouldInjectThinking = hasThinking && currentThinking && currentThinking !== 'off' && currentThinking !== 'none' && currentThinking !== '关闭';
                const isGroundingOn = generationNode.grounding === true || generationNode.grounding === 'on' || generationNode.grounding === 'true' || generationNode.grounding === 1 || generationNode.grounding === '1' || generationNode.grounding === '开启';
                const shouldInjectGrounding = hasGrounding && isGroundingOn;

                const payload = {
                    model: actualModelId,
                    prompt: task.prompt,
                    "n": 1,
                    response_format: 'url'
                };
                if (hasResolution || isGPTImage2Model(actualModelId)) {
                    if (hasResolution || hasSize) {
                        payload.size = normalizeGPTImage2Resolution(generationNode.imageSize);
                    }
                    if (hasQuality && generationNode.imageQuality) {
                        payload.quality = normalizeGPTImageQuality(generationNode.imageQuality, 'auto');
                    }
                    if (hasBackground && generationNode.imageBackground) {
                        payload.background = generationNode.imageBackground || 'auto';
                    }
                } else {
                    if (hasRatio && generationNode.aspectRatio && generationNode.aspectRatio !== 'Auto') {
                        payload.aspect_ratio = generationNode.aspectRatio;
                    }
                    const rawSize = String(generationNode.imageSize || '').trim();
                    const rawSizeLower = rawSize.toLowerCase();
                    const isTierSize = ['1k', '2k', '4k', '8k', '512px', 'auto'].includes(rawSizeLower);

                    // 统一尺寸参数传递规范：1K/2K/4K/8K 等档位参数统一传为大写的 image_size（与 Banana 系列保持一致，不污染模型名称）
                    if (['1k', '2k', '4k', '8k'].includes(rawSizeLower)) {
                        payload.image_size = rawSize.toUpperCase();
                    } else if (!isTierSize && hasSize && rawSize && rawSizeLower !== 'auto') {
                        payload.size = rawSize;
                    }

                    if (hasQuality && generationNode.imageQuality) {
                        payload.quality = generationNode.imageQuality;
                    }
                    if (hasBackground && generationNode.imageBackground) {
                        payload.background = generationNode.imageBackground;
                    }
                }
                if (hasFormat && generationNode.imageFormat) {
                    payload.output_format = generationNode.imageFormat === 'jpg' ? 'jpeg' : generationNode.imageFormat;
                }
                if (task.refs && task.refs.length > 0) {
                    payload.image = task.refs;
                }
                if (shouldInjectThinking) {
                    payload.thinking = currentThinking;
                }
                if (shouldInjectGrounding) {
                    payload.grounding = true;
                }

                const serializedBody = JSON.stringify(payload);
                const requestHeaders = buildImageRequestHeaders(baseFetchOptions.headers, oEnd);
                const useAsyncGenerate = generationMode === 'async'
                    || (generationMode !== 'sync' && (actualModelId.toLowerCase().includes('gpt-image') || isComflyBaseUrl(oEnd)));

                return sendSlots(serializedBody.length, i => {
                    const currentRetryHandler = retryStatus(i);
                    return trackDebugRequest(
                        taskDebug,
                        useAsyncGenerate ? 'openai.compat.image.async' : 'openai.compat.image',
                        oEnd,
                        payload,
                        useAsyncGenerate
                            ? submitAsyncImageTask(oEnd, payload, requestHeaders, oEnd, {
                                ...asyncTaskOptions(i),
                                serializedBody,
                                debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${taskCount}] (Async)`,
                                debugPayload: payload,
                                onRetryStatus: currentRetryHandler
                            })
                            : fetchAIResult(oEnd, {
                                ...baseFetchOptions,
                                headers: requestHeaders,
                                body: serializedBody,
                                timeoutMs: 1000000,
                                debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${taskCount}] (Sync)`,
                                debugPayload: payload,
                                onRetryStatus: currentRetryHandler
                            })
                    );
                });
            }
        }
    }

    // 调用方决定本次回复能否写回，包括等待时已清空会话的情形。
    async function requestChatReply({ node, apiConfig, currentModel, effectiveKey,
        displayText, visionUrls, upstreamTexts, attempt }) {
        if (apiConfig.apiType === 'local-agent') return localAgent.chat({ id: apiConfig.localId, node, displayText, visionUrls, upstreamTexts, attempt });
        let endpoint = apiConfig.baseUrl.trim();
        if (!endpoint.startsWith('http')) endpoint = 'https://' + endpoint;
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
        let baseFetchOptions = { method: 'POST', headers, signal: attempt.controller.signal };

        const historyCount = parseInt(node.historyCount, 10) || 3;
        const recentMsgs = node.messages.slice(-(historyCount * 2 + 1));
        const systemPromptHeader = upstreamTexts.length > 0
            ? `[画布关联上下文 / 上游物品与角色设定]\n${upstreamTexts.join('\n---\n')}`
            : '';

        if (apiConfig.apiType === 'gemini') {
            const gEnd = buildGeminiGenerateContentEndpoint(endpoint, currentModel);

            const contents = [];
            // 若有上游文本设定，作为前置对话或系统提示注入
            if (systemPromptHeader) {
                contents.push({
                    role: 'user',
                    parts: [{ text: `你是一个智能助手。请参考以下画布中连线上游传入的上下文设定（包括角色、物品与世界观背景）：\n\n${systemPromptHeader}` }]
                });
                contents.push({
                    role: 'model',
                    parts: [{ text: '好的，我已经理解画布上游关联的物品与角色设定。在接下来的对话中我将结合这些设定与参考图为你提供协助。' }]
                });
            }

            recentMsgs.forEach((m, idx) => {
                const msgText = getPromptDisplayText(normalizeLegacyPromptRefs(m.content || ''));
                const isLatest = idx === recentMsgs.length - 1;
                const parts = [{ text: msgText }];

                // 仅在最新消息中附加视觉参考图
                if (isLatest && visionUrls.length > 0) {
                    visionUrls.forEach(vUrl => {
                        if (vUrl && vUrl.startsWith('data:')) {
                            const head = vUrl.split(',')[0] || '';
                            const mimeType = head.split(';')[0].replace('data:', '') || 'image/png';
                            const base64Data = vUrl.split(',')[1] || '';
                            if (base64Data) {
                                parts.push({ inlineData: { mimeType, data: base64Data } });
                            }
                        } else if (vUrl) {
                            parts.push({ text: `[参考图: ${vUrl}]` });
                        }
                    });
                }

                contents.push({
                    role: m.role === 'user' ? 'user' : 'model',
                    parts: parts
                });
            });

            const payload = { contents: contents };
            const data = await fetchAIResult(gEnd, { ...baseFetchOptions, body: JSON.stringify(payload), timeoutMs: 1000000 });
            const geminiItems = typeof extractGeminiResultItems === 'function' ? extractGeminiResultItems(data) : [];
            return { reply: geminiResultsToChatContent(data), metrics: collectSuccessfulResponseCostMetrics(data, geminiItems) };

        } else {
            const isMookoEndpoint = isMookoBaseUrl(endpoint);
            const isTangguoEndpoint = isTangguoBaseUrl(endpoint);
            const useTangguoChatImage = isTangguoEndpoint && shouldUseTangguoChatImageEndpoint(currentModel, visionUrls);
            const useGPTImageFormat = shouldUseGPTImageFormat(currentModel, apiConfig.apiType) && !useTangguoChatImage;
            let oEnd = useGPTImageFormat
                ? buildOpenAIImageEndpoint(endpoint, (visionUrls && visionUrls.length > 0) ? 'edit' : 'generate')
                : buildOpenAIChatEndpoint(endpoint);

            if (useTangguoChatImage) {
                const payload = buildTangguoChatImagePayload(currentModel, displayText, visionUrls, node);
                const data = await fetchAIResult(oEnd, { ...baseFetchOptions, body: JSON.stringify(payload), timeoutMs: 1000000 });
                const resultItem = createImageResultItem(data, displayText);
                const reply = resultItem?.type === 'image'
                    ? `![generated image](${resultItem.url})`
                    : (data.choices?.[0]?.message?.content || '无返回内容');
                return { reply, metrics: collectSuccessfulResponseCostMetrics(data, [resultItem]) };
            } else if (useGPTImageFormat) {
                const mookoPayloadRefs = isMookoEndpoint
                    ? await getMookoPayloadRefs(currentModel, visionUrls)
                    : visionUrls;
                if (attempt.ignored) return;
                const payload = isMookoEndpoint
                    ? buildMookoImagePayload(currentModel, displayText, mookoPayloadRefs, {
                        "n": 1,
                        size: '1K',
                        aspectRatio: 'Auto',
                        responseFormat: isMookoGPTImage2ProModel(currentModel) ? 'url' : '',
                        quality: isMookoGPTImage2ProModel(currentModel) ? getMookoProImageQuality(currentModel, '1K', node.imageQuality) : '',
                        background: node.imageBackground || 'auto',
                        moderation: isMookoGPTImage2ProModel(currentModel) ? 'auto' : ''
                    })
                    : (() => {
                        const p = buildOpenAIImagePayload(currentModel, displayText, {
                            "n": 1,
                            size: getUnifiedImageSizeValue(currentModel, '1k', 'Auto'),
                            outputFormat: 'png',
                            background: node.imageBackground || 'auto'
                        });
                        if (visionUrls && visionUrls.length > 0) {
                            p.image = visionUrls;
                        }
                        return p;
                    })();
                const data = isMookoEndpoint
                    ? await fetchAIResult(buildMookoImageEndpoint(endpoint, currentModel, visionUrls), { ...baseFetchOptions, body: JSON.stringify(payload), timeoutMs: 1000000 })
                    : (String(currentModel).toLowerCase().includes('gpt-image')
                        ? await submitAsyncImageTask(oEnd, payload, baseFetchOptions.headers, oEnd, { timeoutMs: 1000000, signal: attempt.controller.signal })
                        : await fetchAIResult(oEnd, { ...baseFetchOptions, body: JSON.stringify(payload), timeoutMs: 1000000 }));
                const resultItem = createImageResultItem(data, displayText);
                const reply = resultItem?.type === 'image' ? `![generated image](${resultItem.url})` : '无返回内容';
                return { reply, metrics: collectSuccessfulResponseCostMetrics(data, [resultItem]) };
            } else {
                const messages = [];
                if (systemPromptHeader) {
                    messages.push({
                        role: 'system',
                        content: `你是一个智能助手。请结合画布中连线上游传入的上下文设定（包括物品、角色与世界观描述）回答用户：\n\n${systemPromptHeader}`
                    });
                }

                recentMsgs.forEach((m, idx) => {
                    let textContent = getPromptDisplayText(normalizeLegacyPromptRefs(m.content || ''));
                    const isLatest = idx === recentMsgs.length - 1;
                    let contentObj;

                    if (isLatest && visionUrls.length > 0) {
                        contentObj = [{ type: "text", text: textContent }];
                        visionUrls.forEach(vUrl => {
                            contentObj.push({ type: "image_url", image_url: { url: vUrl } });
                        });
                    } else {
                        contentObj = textContent;
                    }

                    messages.push({
                        role: m.role === 'user' ? 'user' : 'assistant',
                        content: contentObj
                    });
                });

                const payload = { model: currentModel, messages: messages };
                if (isMookoEndpoint && isMookoChatImageModel(currentModel)) payload.stream = true;
                const data = await fetchAIResult(oEnd, { ...baseFetchOptions, body: JSON.stringify(payload), timeoutMs: 1000000 });
                return { reply: data.choices?.[0]?.message?.content || '无返回内容' };
            }
        }
    }

    return { prepare, dispatch: dispatchGenerationRequests, chat: requestChatReply };
})();
