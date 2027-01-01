// 辉夜姬.Canvas - 彦祖 API (api.yanzuai.xyz) 独立协议适配器 (yanzu-adapter.js)
// 封装站点识别、模型 ID 映射、Gemini 原生异步受理与轮询、幂等回执与 409 原单找回、相对链接归一化。

window.yanzuAdapter = (() => {
    const DEFAULT_ORIGIN = 'https://api.yanzuai.xyz';
    const DEFAULT_TIMEOUT_MS = 1000000;
    const DEFAULT_MAX_POLL_ATTEMPTS = 300;
    const DEFAULT_POLL_INTERVAL_MS = 3000;
    const MAX_CONSECUTIVE_404 = 3;

    function isYanzuBaseUrl(baseUrl) {
        const raw = String(baseUrl || '').trim();
        if (!raw) return false;
        const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        try {
            const host = new URL(normalized).hostname.toLowerCase();
            return host === 'api.yanzuai.xyz' || host === 'yanzuai.xyz' || host.endsWith('.yanzuai.xyz');
        } catch (_) {
            return /(?:^|\/\/)(?:[^/]+\.)?yanzuai\.xyz(?:\/|:|$)/i.test(normalized);
        }
    }

    function getYanzuOrigin(baseUrl) {
        const raw = String(baseUrl || '').trim();
        if (!raw) return DEFAULT_ORIGIN;
        const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        try {
            const parsed = new URL(normalized);
            const host = parsed.hostname.toLowerCase();
            if (host === 'api.yanzuai.xyz' || host === 'yanzuai.xyz' || host.endsWith('.yanzuai.xyz')) {
                return `https://${host}${parsed.port ? `:${parsed.port}` : ''}`;
            }
        } catch (_) {}
        return DEFAULT_ORIGIN;
    }

    function resolveYanzuUrl(baseUrl, pathOrUrl) {
        const target = String(pathOrUrl || '').trim();
        if (!target) return '';
        if (/^(?:https?:|data:|blob:)/i.test(target)) return target;
        if (target.startsWith('/')) return `${getYanzuOrigin(baseUrl)}${target}`;
        return target;
    }

    function resolveYanzuModelId(modelId) {
        const raw = String(modelId || '').trim();
        if (!raw) return raw;
        if (raw.toLowerCase() === 'gemini-nano-banana-3') return 'nano-banana-3';
        return raw;
    }

    function createRequestId() {
        try {
            if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
                return crypto.randomUUID();
            }
        } catch (_) {}
        const rand = Math.random().toString(36).slice(2, 12);
        const raw = `yanzu_${Date.now()}_${rand}`;
        return raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 100);
    }

    function buildGeminiSubmitHeaders(apiKey, requestId, useAsync) {
        const headers = {
            'Content-Type': 'application/json',
            'x-goog-api-key': String(apiKey || '').trim(),
            'Idempotency-Key': String(requestId || '').trim()
        };
        if (useAsync) headers['Prefer'] = 'respond-async';
        return headers;
    }

    function buildQueryHeaders(apiKey) {
        return {
            'Authorization': `Bearer ${String(apiKey || '').trim()}`
        };
    }

    function normalizeYanzuResponseUrls(payload, baseUrl) {
        if (!payload || typeof payload !== 'object') return payload;
        const normalizeField = (obj, key) => {
            if (obj && typeof obj[key] === 'string' && obj[key].trim().startsWith('/')) {
                obj[key] = resolveYanzuUrl(baseUrl, obj[key]);
            }
        };

        const visitParts = (parts) => {
            if (!Array.isArray(parts)) return;
            parts.forEach(part => {
                if (!part || typeof part !== 'object') return;
                if (part.fileData && typeof part.fileData === 'object') {
                    normalizeField(part.fileData, 'fileUri');
                    normalizeField(part.fileData, 'fallbackUri');
                }
                if (part.file_data && typeof part.file_data === 'object') {
                    normalizeField(part.file_data, 'file_uri');
                    normalizeField(part.file_data, 'fallback_uri');
                }
                normalizeField(part, 'url');
                normalizeField(part, 'uri');
                normalizeField(part, 'fallbackUrl');
                normalizeField(part, 'fallbackUri');
                normalizeField(part, 'fallback_uri');
            });
        };

        if (Array.isArray(payload.candidates)) {
            payload.candidates.forEach(candidate => {
                visitParts(candidate?.content?.parts);
            });
        }
        if (Array.isArray(payload.data)) {
            payload.data.forEach(item => {
                if (!item || typeof item !== 'object') return;
                normalizeField(item, 'url');
                normalizeField(item, 'fallback_url');
                normalizeField(item, 'fallbackUrl');
            });
        }
        if (Array.isArray(payload.outputs)) {
            visitParts(payload.outputs);
        }
        if (payload.result && typeof payload.result === 'object' && payload.result !== payload) {
            normalizeYanzuResponseUrls(payload.result, baseUrl);
        }
        return payload;
    }

    function hasImagePayload(data) {
        if (!data || typeof data !== 'object') return false;
        if (typeof extractGeminiResultItems === 'function') {
            try {
                const items = extractGeminiResultItems(data);
                if (Array.isArray(items) && items.some(item => item && item.type === 'image' && item.url)) {
                    return true;
                }
            } catch (_) {}
        }
        if (typeof collectImageResultItems === 'function') {
            try {
                const items = collectImageResultItems(data);
                if (Array.isArray(items) && items.length > 0) return true;
            } catch (_) {}
        }
        if (Array.isArray(data.candidates) && data.candidates.length > 0) return true;
        return false;
    }

    function extractTaskId(data) {
        if (!data || typeof data !== 'object') return '';
        const status = String(data?.status || data?.data?.status || '').trim().toLowerCase();
        const isTerminalSuccess = ['success', 'succeed', 'succeeded', 'completed', 'done'].includes(status);
        if (isTerminalSuccess && hasImagePayload(data.result || data.data?.result || data)) {
            return '';
        }
        const taskId = data?.task_id ?? data?.data?.task_id ?? '';
        if (typeof taskId !== 'string') return '';
        const trimmed = taskId.trim();
        if (!trimmed) return '';
        if (!status && hasImagePayload(data)) return '';
        return trimmed;
    }

    function waitWithAbort(delayMs, signal) {
        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                reject(typeof createAbortError === 'function' ? createAbortError() : new Error('Aborted'));
                return;
            }
            let onAbort = null;
            const cleanup = () => {
                if (onAbort && signal) signal.removeEventListener('abort', onAbort);
                onAbort = null;
            };
            const timer = setTimeout(() => {
                cleanup();
                resolve();
            }, delayMs);
            if (signal) {
                onAbort = () => {
                    clearTimeout(timer);
                    cleanup();
                    reject(typeof createAbortError === 'function' ? createAbortError() : new Error('Aborted'));
                };
                signal.addEventListener('abort', onAbort, { once: true });
            }
        });
    }

    function attachMetaToResult(body, wrapper) {
        if (!body || typeof body !== 'object' || !wrapper || typeof wrapper !== 'object' || body === wrapper) {
            return body;
        }
        if (wrapper.task_id && body.task_id == null) body.task_id = wrapper.task_id;
        if (wrapper.cost != null && body.cost == null) body.cost = wrapper.cost;
        if (wrapper.usage && body.usage == null) body.usage = wrapper.usage;
        return body;
    }

    function formatTaskFailureMessage(data) {
        const msg = data?.error?.message
            || data?.data?.error?.message
            || data?.fail_reason
            || data?.data?.fail_reason
            || data?.message
            || data?.data?.message
            || '未知错误';
        return `任务失败: ${typeof msg === 'object' ? JSON.stringify(msg) : msg}`;
    }

    async function pollTask(taskId, baseUrl, apiKey, options = {}) {
        const maxPollAttempts = options.maxPollAttempts || DEFAULT_MAX_POLL_ATTEMPTS;
        const baseInterval = options.pollInterval || DEFAULT_POLL_INTERVAL_MS;
        const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
        const queryUrl = resolveYanzuUrl(
            baseUrl,
            options.statusUrl || `/v1/images/tasks/${encodeURIComponent(String(taskId).trim())}`
        );
        const headers = buildQueryHeaders(apiKey);
        let attempts = 0;
        let consecutive404 = 0;
        let nextDelayMs = baseInterval;

        while (attempts < maxPollAttempts) {
            throwIfSignalAborted(options.signal);
            if (attempts > 0 || !options.skipInitialWait) {
                await waitWithAbort(nextDelayMs, options.signal);
            }
            throwIfSignalAborted(options.signal);
            nextDelayMs = baseInterval;
            attempts += 1;

            let statusData;
            try {
                statusData = await fetchAIResult(queryUrl, {
                    method: 'GET',
                    headers,
                    timeoutMs,
                    signal: options.signal,
                    retryCount: 2,
                    debugStep: `轮询彦祖任务状态 [任务 ID: ${taskId}] (尝试: ${attempts}/${maxPollAttempts})`,
                    debugPayload: { taskId, attempts, queryUrl },
                    onRetryStatus: options.onRetryStatus
                });
                consecutive404 = 0;
            } catch (err) {
                if (options.signal?.aborted || err?.code === 'generation_aborted' || err?.name === 'AbortError') {
                    throw err;
                }
                const httpStatus = Number(err?.status || 0);
                if (httpStatus === 410) {
                    const expiredErr = new Error('彦祖任务结果或回执已过期（HTTP 410），无法再找回原图');
                    expiredErr.status = 410;
                    expiredErr.rawError = err;
                    throw expiredErr;
                }
                if (httpStatus === 401 || httpStatus === 403) {
                    throw err;
                }
                if (httpStatus === 404) {
                    consecutive404 += 1;
                    if (consecutive404 <= MAX_CONSECUTIVE_404) {
                        nextDelayMs = Math.max(baseInterval, 3000);
                        continue;
                    }
                    const notFoundErr = new Error(`未查询到任务 ${taskId}（HTTP 404，请核对提交时的同一把 API Key 或使用日志）`);
                    notFoundErr.status = 404;
                    notFoundErr.rawError = err;
                    throw notFoundErr;
                }
                if (httpStatus === 429 || (httpStatus >= 500 && httpStatus < 600)) {
                    nextDelayMs = Math.max(baseInterval, 5000);
                    continue;
                }
                throw err;
            }

            const inner = statusData?.data && typeof statusData.data === 'object' && !Array.isArray(statusData.data)
                ? statusData.data
                : null;
            const rawStatus = statusData?.status || inner?.status || statusData?.task_status || inner?.task_status || '';
            const normalizedStatus = String(rawStatus).trim().toLowerCase();

            if (['success', 'succeed', 'succeeded', 'completed', 'done'].includes(normalizedStatus)) {
                const body = statusData?.result || inner?.result || statusData?.data || statusData;
                normalizeYanzuResponseUrls(body, baseUrl);
                return attachMetaToResult(body, statusData);
            }
            if (['failure', 'failed', 'error', 'cancelled', 'canceled'].includes(normalizedStatus)) {
                const failErr = new Error(formatTaskFailureMessage(statusData));
                failErr.responseData = statusData;
                throw failErr;
            }
            if (!normalizedStatus && hasImagePayload(statusData)) {
                return normalizeYanzuResponseUrls(statusData, baseUrl);
            }
        }
        throw new Error(`轮询超时，任务 ${taskId} 在 ${maxPollAttempts} 次轮询后仍未完成`);
    }

    async function queryOriginalResultByUrl(resultUrl, baseUrl, apiKey, options = {}) {
        const targetUrl = resolveYanzuUrl(baseUrl, resultUrl);
        if (!targetUrl) throw new Error('原单查询地址为空');
        const data = await fetchAIResult(targetUrl, {
            method: 'GET',
            headers: buildQueryHeaders(apiKey),
            timeoutMs: options.timeoutMs || DEFAULT_TIMEOUT_MS,
            signal: options.signal,
            retryCount: 2,
            debugStep: `查询彦祖原单结果 [${targetUrl}]`,
            debugPayload: { targetUrl },
            onRetryStatus: options.onRetryStatus
        });
        const body = data?.result || data?.data?.result || data;
        normalizeYanzuResponseUrls(body, baseUrl);
        return attachMetaToResult(body, data);
    }

    async function queryReceiptByRequestId(requestId, baseUrl, apiKey, options = {}) {
        const id = String(requestId || '').trim();
        if (!id) return null;
        const receiptUrl = `${getYanzuOrigin(baseUrl)}/v1/canvas/image-receipts/${encodeURIComponent(id)}`;
        let data;
        try {
            data = await fetchAIResult(receiptUrl, {
                method: 'GET',
                headers: buildQueryHeaders(apiKey),
                timeoutMs: options.timeoutMs || DEFAULT_TIMEOUT_MS,
                signal: options.signal,
                retryCount: 1,
                debugStep: `查询彦祖幂等回执 [${id}]`,
                debugPayload: { requestId: id, receiptUrl },
                onRetryStatus: options.onRetryStatus
            });
        } catch (err) {
            if (options.signal?.aborted || err?.code === 'generation_aborted' || err?.name === 'AbortError') {
                throw err;
            }
            if (Number(err?.status) === 404) return null;
            if (Number(err?.status) === 410) {
                const expiredErr = new Error('彦祖任务结果或回执已过期（HTTP 410），无法再找回原图');
                expiredErr.status = 410;
                expiredErr.rawError = err;
                throw expiredErr;
            }
            throw err;
        }
        const taskId = extractTaskId(data);
        if (taskId) {
            options.onTaskIdReceived?.(taskId);
            return await pollTask(taskId, baseUrl, apiKey, {
                ...options,
                statusUrl: data?.status_url || data?.data?.status_url
            });
        }
        const status = String(data?.status || data?.data?.status || '').trim().toLowerCase();
        if (['failure', 'failed', 'error', 'cancelled', 'canceled'].includes(status)) {
            throw new Error(formatTaskFailureMessage(data));
        }
        if (['success', 'succeed', 'succeeded', 'completed', 'done'].includes(status)) {
            const body = data?.result || data?.data?.result || data;
            normalizeYanzuResponseUrls(body, baseUrl);
            return attachMetaToResult(body, data);
        }
        if (hasImagePayload(data)) {
            return normalizeYanzuResponseUrls(data, baseUrl);
        }
        return null;
    }

    async function recoverTask(id, baseUrl, apiKey, options = {}) {
        const cleanId = String(id || '').trim();
        if (!cleanId) throw new Error('任务 ID 不能为空');
        const allowFallbackQuery = options.allowFallbackQuery !== false;
        try {
            return await pollTask(cleanId, baseUrl, apiKey, options);
        } catch (err) {
            if (!allowFallbackQuery || Number(err?.status) !== 404) throw err;
            if (options.signal?.aborted || err?.code === 'generation_aborted' || err?.name === 'AbortError') {
                throw err;
            }
        }
        try {
            return await queryOriginalResultByUrl(`/v1/images/results/${encodeURIComponent(cleanId)}`, baseUrl, apiKey, options);
        } catch (err) {
            if (options.signal?.aborted || err?.code === 'generation_aborted' || err?.name === 'AbortError') {
                throw err;
            }
            if (Number(err?.status) === 410) {
                const expiredErr = new Error('彦祖任务结果或回执已过期（HTTP 410），无法再找回原图');
                expiredErr.status = 410;
                expiredErr.rawError = err;
                throw expiredErr;
            }
            if (Number(err?.status) !== 404) throw err;
        }
        const receiptResult = await queryReceiptByRequestId(cleanId, baseUrl, apiKey, options);
        if (receiptResult) return receiptResult;
        throw new Error(`未查询到彦祖任务或回执 ${cleanId}（请确认使用提交时的同一把 API Key，或到使用日志核对）`);
    }

    async function dispatchGeminiGeneration({
        apiConfig, endpoint, actualModelId, generationNode, generationMode,
        task, tIdx, taskCount, taskDebug, sendSlots, retryStatus, asyncTaskOptions
    }) {
        const yanzuModelId = resolveYanzuModelId(actualModelId);
        const gEnd = buildGeminiGenerateContentEndpoint(endpoint, yanzuModelId);
        const resolvedAspectRatio = await resolveGeminiAutoAspectRatio(generationNode, task.refs);
        const effectiveGeminiNode = resolvedAspectRatio !== generationNode.aspectRatio
            ? { ...generationNode, aspectRatio: resolvedAspectRatio }
            : generationNode;

        const payload = buildGeminiGenerateContentImagePayload(yanzuModelId, task.prompt, task.refs, effectiveGeminiNode);
        const serializedBody = JSON.stringify(payload);
        const useAsync = generationMode !== 'sync';
        const apiKey = String(apiConfig?.apiKey || '').trim();

        const submitSingleSlot = async (i) => {
            const requestId = createRequestId();
            const headers = buildGeminiSubmitHeaders(apiKey, requestId, useAsync);
            const slotAsyncOpts = typeof asyncTaskOptions === 'function' ? (asyncTaskOptions(i) || {}) : {};
            const slotRetryStatus = typeof retryStatus === 'function' ? retryStatus(i) : undefined;
            const signal = slotAsyncOpts.signal;

            try {
                const submitData = await fetchAIResult(gEnd, {
                    method: 'POST',
                    headers,
                    body: serializedBody,
                    signal,
                    timeoutMs: DEFAULT_TIMEOUT_MS,
                    debugStep: `提交绘图任务 [任务 ${tIdx + 1}/${taskCount}] (彦祖 ${useAsync ? '异步' : '同步'})`,
                    debugPayload: payload,
                    onRetryStatus: slotRetryStatus
                });

                const taskId = extractTaskId(submitData);
                if (taskId) {
                    slotAsyncOpts.onTaskIdReceived?.(taskId);
                    return await pollTask(taskId, endpoint, apiKey, {
                        ...slotAsyncOpts,
                        statusUrl: submitData?.status_url || submitData?.data?.status_url,
                        onRetryStatus: slotRetryStatus
                    });
                }

                return normalizeYanzuResponseUrls(submitData, endpoint);
            } catch (err) {
                if (signal?.aborted || err?.code === 'generation_aborted' || err?.isAbortedByDebug) {
                    throw err;
                }

                const respData = err?.responseData;
                if (Number(err?.status) === 409 && respData?.code === 'LOOKUP_ORIGINAL_REQUEST') {
                    const lookupUrl = respData?.result_url
                        || (respData?.request_id ? `/v1/images/results/${encodeURIComponent(String(respData.request_id))}` : '');
                    if (lookupUrl) {
                        return await queryOriginalResultByUrl(lookupUrl, endpoint, apiKey, {
                            ...slotAsyncOpts,
                            onRetryStatus: slotRetryStatus
                        });
                    }
                }

                const errMsg = String(err?.message || err || '');
                if (errMsg.includes('未确认任务是否受理')) {
                    try {
                        await waitWithAbort(2000, signal);
                        const recovered = await queryReceiptByRequestId(requestId, endpoint, apiKey, {
                            ...slotAsyncOpts,
                            onRetryStatus: slotRetryStatus
                        });
                        if (recovered) return recovered;
                    } catch (recoveryErr) {
                        if (signal?.aborted || recoveryErr?.code === 'generation_aborted') throw recoveryErr;
                        if (Number(recoveryErr?.status) === 410) throw recoveryErr;
                    }
                    const hintErr = new Error(`${errMsg}（幂等键：${requestId}，可到使用日志核对，未自动重发）`);
                    hintErr.rawError = err;
                    hintErr.requestId = requestId;
                    throw hintErr;
                }

                throw err;
            }
        };

        return sendSlots(serializedBody.length, i => trackDebugRequest(
            taskDebug,
            useAsync ? 'yanzu.gemini.async' : 'yanzu.gemini.sync',
            gEnd,
            payload,
            submitSingleSlot(i)
        ));
    }

    return {
        isYanzuBaseUrl,
        getYanzuOrigin,
        resolveYanzuUrl,
        resolveYanzuModelId,
        createRequestId,
        buildGeminiSubmitHeaders,
        buildQueryHeaders,
        normalizeYanzuResponseUrls,
        pollTask,
        queryOriginalResultByUrl,
        queryReceiptByRequestId,
        recoverTask,
        dispatchGeminiGeneration
    };
})();
