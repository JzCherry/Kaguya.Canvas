// 每个调用独立记录结果，页面只在最后一次调用结束时合并通知。
// 一个任务可同时返回图片和错误，任务数、请求数、图片数和落盘数分开计算。
const generationResults = (() => {
    const counts = () => ({
        totalTasks: 0, completedTasks: 0, failedTasks: 0, partialTasks: 0,
        abortedTasks: 0, imageCount: 0, resultCount: 0, savedToFolder: 0, folderSaveFailed: 0, retainedInCanvas: 0
    });
    let active = 0;
    let batch = counts();

    function begin(totalTasks, hasFolderOutput) {
        active++;
        return { ...counts(), totalTasks, hasFolderOutput, closed: false };
    }

    function record(run, results, images, errors) {
        if (results.length) {
            run.completedTasks++;
            run.resultCount += results.length;
            run.imageCount += images.length;
            if (errors.length) run.partialTasks++;
        } else {
            run.failedTasks++;
        }
    }

    function complete(run) {
        return run.totalTasks > 0 && run.completedTasks === run.totalTasks &&
            !run.partialTasks && !run.failedTasks && !run.folderSaveFailed && !run.abortedTasks;
    }

    function describe(summary) {
        const { totalTasks, completedTasks, partialTasks, failedTasks, abortedTasks,
            savedToFolder, folderSaveFailed, imageCount } = summary;
        const success = complete(summary);
        const status = success ? 'success' : completedTasks ? 'partial' : 'failed';
        const details = [];
        if (failedTasks) details.push(`失败 ${failedTasks} 个`);
        if (abortedTasks) details.push(`中止 ${abortedTasks} 个`);
        if (partialTasks) details.push(`${partialTasks} 个任务有部分结果或输出异常`);
        if (summary.hasFolderOutput) {
            if (summary.outputChanged) details.push('输出目录已更换');
            if (summary.retainedInCanvas) details.push(summary.retainedInCanvas + ' 张未保存图片已留在画布预览中');
            else if (summary.outputChanged && currentHistoryLimit() > 0) details.push('请从生成历史取图');
            if (savedToFolder) details.push(`已保存 ${savedToFolder} 张原图到文件夹`);
            if (folderSaveFailed) details.push(`${folderSaveFailed} 张保存失败`);
            if (!savedToFolder && !folderSaveFailed && success) details.push('没有返回可保存的图片');
        }
        const title = success ? '绘图全部完成' : completedTasks ? '绘图部分完成'
            : abortedTasks === totalTasks ? '绘图任务已中止' : '绘图任务未完成';
        const message = [title, `${completedTasks}/${totalTasks} 个任务返回结果`,
            imageCount ? `共生成 ${imageCount} 张图片` : '', ...details].filter(Boolean).join('，');
        return { status, message };
    }

    function finish(run, reason = 'finished') {
        if (run.closed) return;
        run.closed = true;
        if (reason !== 'unsubmitted') {
            const missing = Math.max(0, run.totalTasks - run.completedTasks - run.failedTasks);
            if (reason === 'aborted') run.abortedTasks += missing;
            else run.failedTasks += missing;
            if (reason === 'error' && !missing && complete(run)) run.partialTasks++;
            for (const key of Object.keys(counts())) batch[key] += run[key];
            batch.hasFolderOutput ||= run.hasFolderOutput;
            batch.outputChanged ||= run.outputChanged;
        }
        if (--active) return;
        const summary = batch;
        batch = counts();
        if (!summary.totalTasks) return;
        const { status, message } = describe(summary);
        window.operationLog?.record('绘图', summary.abortedTasks === summary.totalTasks ? '已中止'
            : status === 'success' ? '完成' : status === 'partial' ? '部分完成' : '失败',
            { count: summary.completedTasks, total: summary.totalTasks });
        CanvasBus.emit(CanvasEvents.GENERATION_COMPLETED, {
            status, message, silent: summary.abortedTasks === summary.totalTasks
        });
    }

    async function recordImageTaskStats(metrics, taskId, baseUrl, apiType) {
        if (typeof window.recordSuccessfulImageGeneration !== 'function') return;
        try {
            let key = '';
            if (taskId) {
                const service = await window.taskServiceId(baseUrl, apiType);
                if (service) {
                    const input = new TextEncoder().encode(JSON.stringify([service, String(taskId)]));
                    const hash = await crypto.subtle.digest('SHA-256', input);
                    key = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
                }
            }
            await window.recordSuccessfulImageGeneration(metrics, key);
        } catch {
            console.warn('未能写入本地生图统计');
        }
    }

    function describeBranch(taskDebug, settledResults, validResults, errorMsgs) {
        taskDebug.settled = settledResults.map((res, idx) => res.status === 'fulfilled'
            ? { index: idx, status: 'fulfilled', response: summarizeDebugValue(res.value) }
            : { index: idx, status: 'rejected', error: summarizeDebugError(res.reason) });
        taskDebug.results = validResults.map(summarizeDebugResult);
        taskDebug.errors = errorMsgs.map(summarizeDebugString);
    }

    function startHistory(run) {
        const { tasks, options, actualModelId, activeApiPlatform, apiConfig, endpoint, countPerTask } = run;
        tasks.forEach((task, tIdx) => {
            const pendingId = 'hist_pending_' + Date.now() + '_' + tIdx + '_' + Math.random().toString(36).substr(2, 5);
            const batchId = options.historyBatchId || pendingId;
            const batchIndex = Number.isInteger(options.historyBatchIndex) ? options.historyBatchIndex : (tIdx + 1);
            const batchCount = Number.isInteger(options.historyBatchCount) ? options.historyBatchCount : Math.max(1, countPerTask || 1);
            pushGenerationHistoryItem({
                id: pendingId,
                batchId,
                batchIndex,
                batchCount,
                status: 'generating',
                date: new Date().toLocaleString('zh-CN', {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit'}),
                timeTaken: '0',
                model: actualModelId,
                apiPlatform: activeApiPlatform,
                apiType: apiConfig.apiType,
                baseUrl: stripComflyApiPath(endpoint || ''),
                prompt: task.prompt.substring(0, 60) + (task.prompt.length > 60 ? '...' : ''),
                taskIndex: tIdx
            });
            run.pendingHistoryIds.push(pendingId);
        });
        scheduleHistorySidebarRefreshIdle();
    }

    function failHistory(run, tIdx, error, errorMsg) {
        const { tasks, pendingHistoryIds, generationDebug, currentModel, activeApiPlatform, apiConfig, targetPreviewNodes } = run;
        if (!pendingHistoryIds[tIdx]) return;
        const task = tasks[tIdx];
        const taskDebug = generationDebug.tasks[tIdx] || {
            taskIndex: tIdx,
            prompt: summarizeDebugString(task.prompt || ''),
            refs: summarizeDebugImageRefs(task.refs || []),
            requests: [],
            settled: [],
            results: [],
            errors: []
        };
        taskDebug.errors = [...(taskDebug.errors || []), summarizeDebugString(errorMsg)];
        replaceGenerationHistoryItem(pendingHistoryIds[tIdx], [{
            id: 'hist_' + Date.now() + Math.random().toString(36).substr(2, 5),
            batchId: run.options.historyBatchId || pendingHistoryIds[tIdx],
            batchIndex: run.options.historyBatchIndex ?? (tIdx + 1),
            batchCount: run.options.historyBatchCount ?? run.countPerTask,
            status: 'failed',
            date: new Date().toLocaleString('zh-CN', {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit'}),
            timeTaken: targetPreviewNodes[tIdx]?.timeTaken || '0',
            model: generationDebug.actualModel || currentModel,
            apiPlatform: activeApiPlatform,
            apiType: apiConfig.apiType,
            baseUrl: stripComflyApiPath(apiConfig.baseUrl || ''),
            prompt: task.prompt.substring(0, 60) + (task.prompt.length > 60 ? '...' : ''),
            error: errorMsg,
            debugText: buildGenerationDebugReport(generationDebug, taskDebug, 'system-failed', {
                model: generationDebug.actualModel || currentModel,
                apiPlatform: activeApiPlatform,
                timeTaken: targetPreviewNodes[tIdx]?.timeTaken || '0',
                systemError: summarizeDebugError(error)
            })
        }]);
        saveHistory();
        scheduleHistorySidebarRefreshIdle();
    }

    // 一条请求可能产生多个结果。失败位置也须保留，以便按原格重试。
    function parseGenerationResults(settledResults, apiType, prompt, submittedTasks) {
        const validResults = [];
        const errorMsgs = [];
        const statistics = [];

        const resultSlots = new Map();
        const failedRequests = [];
        let nextSlot = 0;
        settledResults.forEach((res, requestIndex) => {
            const start = validResults.length;
            if (res.status === 'fulfilled') {
                const data = res.value;
                const rawItems = apiType === 'gemini'
                    ? extractGeminiResultItems(data)
                    : createImageResultItems(data, prompt);
                const imageItems = rawItems.filter(item => item && item.type === 'image');
                const respItems = imageItems.length > 0 ? imageItems : rawItems;
                if (respItems.length > 0) {
                    if (apiType === 'local-agent' && data.lovartProject) respItems[0].lovartProject = data.lovartProject;
                    validResults.push(...respItems);
                    const metrics = collectSuccessfulResponseCostMetrics(data, respItems);
                    if (metrics.count > 0) statistics.push({ metrics, taskId: submittedTasks[requestIndex]?.taskId });
                } else if (data.choices?.[0]?.message?.content) {
                    validResults.push({ type: 'text', content: data.choices[0].message.content });
                }
            } else {
                const errObj = res.reason;
                let errMsg = errObj?.message || errObj || '未知错误';
                if (errMsg === 'Failed to fetch' || errObj?.name === 'TypeError') errMsg = "请求被拦截(CORS)或网络无效。";
                errorMsgs.push(apiType === 'local-agent' ? String(errMsg) : `${errMsg}\n\n详细信息: ${errObj?.stack || errObj}`);
            }
            if (start === validResults.length) {
                if (res.status === 'fulfilled') errorMsgs.push('响应中没有可用的图片或文字');
                failedRequests.push({ index: nextSlot++, task: submittedTasks[requestIndex], local: apiType === 'local-agent' });
            }
            for (let i = start; i < validResults.length; i++) resultSlots.set(validResults[i], nextSlot++);
        });
        const imageResults = validResults.filter(res => res.type === 'image');
        return { validResults, imageResults, errorMsgs, statistics, resultSlots, failedRequests };
    }

    async function deliverGenerationFiles({ outputFolderNode, outputTarget, outputStillSelected, tab,
        imageResults, generationSummary, tIdx, node, errorMsgs }) {
        if (!outputFolderNode || !imageResults.length) return;
        const selected = outputStillSelected();
        if (!selected) generationSummary.outputChanged = true;
        const saveStats = selected
            ? await saveImageResultsToFolderNode(imageResults, outputTarget, {
                owner: tab,
                taskIndex: tIdx,
                fallbackFormat: node.imageFormat || 'png'
            })
            : { saved: 0, failed: imageResults.length, unsaved: imageResults, errors: ['输出目录已更换，未写入文件'] };
        generationSummary.savedToFolder += saveStats.saved;
        generationSummary.folderSaveFailed += saveStats.failed;
        if (outputStillSelected()) {
            outputFolderNode.folderStatus = saveStats.failed > 0
                ? `已保存 ${generationSummary.savedToFolder} 张，失败 ${generationSummary.folderSaveFailed} 张`
                : `已保存 ${generationSummary.savedToFolder} 张原图`;
            outputFolderNode.folderError = saveStats.errors[0] || '';
            CanvasBus.emit(CanvasEvents.GENERATION_OUTPUT, { owner: tab, folder: outputFolderNode });
        }
        if (saveStats.failed > 0) {
            errorMsgs.push(`文件夹输出失败 ${saveStats.failed} 张：${saveStats.errors[0] || '未知错误'}`);
        }
        return saveStats.unsaved || [];
    }

    async function deliver(run, task, tIdx, taskDebug, pn, { validResults, imageResults, errorMsgs, retainUnsaved }) {
        const { outputFolderNode, outputTarget, tab, generationSummary, options, pendingHistoryIds,
            apiConfig, endpoint, generationDebug, actualModelId, activeApiPlatform } = run;
        if (outputFolderNode && imageResults.length) {
            const outputStillSelected = () => tab.owns(outputFolderNode) &&
                outputFolderNode.folderPath === outputTarget.folderPath &&
                folderAccess(outputFolderNode)?.handle === folderAccess(outputTarget)?.handle;
            const unsaved = await deliverGenerationFiles({ outputFolderNode, outputTarget, outputStillSelected, tab,
                imageResults, generationSummary, tIdx, node: run.settings, errorMsgs });
            if (!generationRuntime.canDeliverGeneration(run.generationControl)) return;
            if (currentHistoryLimit() === 0 && unsaved.length && retainUnsaved(run, unsaved)) {
                generationSummary.retainedInCanvas += unsaved.length;
            }
        }
        record(generationSummary, validResults, imageResults, errorMsgs);
        saveGenerationHistory({ options, pendingHistoryIds, tIdx, task, pn, apiConfig, endpoint,
            generationDebug, taskDebug, actualModelId, activeApiPlatform, imageResults, validResults, errorMsgs });
        run.delivered.add(tIdx);
        downloadGenerationResults({ validResults, outputFolderNode, node: run.settings, task, tIdx });
    }

    function saveGenerationHistory({ options, pendingHistoryIds, tIdx, task, pn, apiConfig, endpoint,
        generationDebug, taskDebug, actualModelId, activeApiPlatform, imageResults, validResults, errorMsgs }) {
        const historyDate = new Date().toLocaleString('zh-CN', {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit'});
        const promptPreview = task.prompt.substring(0, 60) + (task.prompt.length > 60 ? '...' : '');
        const finalHistoryItems = [];
        if (imageResults.length > 0) {
            const batchId = options.historyBatchId || pendingHistoryIds[tIdx] || ('hist_batch_' + Date.now() + '_' + tIdx);
            const batchCount = Number.isInteger(options.historyBatchCount) ? options.historyBatchCount : imageResults.length;
            const batchDebugText = buildGenerationDebugReport(generationDebug, taskDebug, errorMsgs.length > 0 ? 'partial-success' : 'success', {
                model: actualModelId,
                apiPlatform: activeApiPlatform,
                timeTaken: pn.timeTaken || '0',
                resultCount: imageResults.length
            });
            imageResults.forEach((res, resIdx) => {
                const batchIndex = Number.isInteger(options.historyBatchIndex) ? options.historyBatchIndex : (resIdx + 1);
                finalHistoryItems.push({
                    id: 'hist_' + Date.now() + Math.random().toString(36).substr(2, 5),
                    batchId,
                    batchIndex,
                    batchCount,
                    status: errorMsgs.length > 0 ? 'partial' : 'success',
                    date: historyDate,
                    timeTaken: pn.timeTaken || '0',
                    model: actualModelId,
                    apiPlatform: activeApiPlatform,
                    apiType: apiConfig.apiType,
                    baseUrl: stripComflyApiPath(endpoint || ''),
                    prompt: promptPreview,
                    url: res.url,
                    thumb: res.historyThumb && res.historyThumb !== res.url ? res.historyThumb : (res.thumb && res.thumb !== res.url ? res.thumb : ''),
                    filename: res.filename || '',
                    referenceFilename: res.referenceFilename || '',
                    origW: res.origW || res.width || null,
                    origH: res.origH || res.height || null,
                    error: resIdx === 0 && errorMsgs.length > 0 ? errorMsgs[0] : '',
                    debugText: resIdx === 0 ? batchDebugText : '',
                    debugRefId: batchId,
                    selectedResultIndex: resIdx,
                    cost: res.cost != null ? res.cost : null
                });
            });
        } else if (validResults.length > 0) {
            const batchId = options.historyBatchId || pendingHistoryIds[tIdx];
            const batchIndex = Number.isInteger(options.historyBatchIndex) ? options.historyBatchIndex : 1;
            const batchCount = Number.isInteger(options.historyBatchCount) ? options.historyBatchCount : 1;
            finalHistoryItems.push({
                id: 'hist_' + Date.now() + Math.random().toString(36).substr(2, 5),
                batchId,
                batchIndex,
                batchCount,
                status: errorMsgs.length > 0 ? 'partial' : 'success',
                date: historyDate,
                timeTaken: pn.timeTaken || '0',
                model: actualModelId,
                apiPlatform: activeApiPlatform,
                apiType: apiConfig.apiType,
                baseUrl: stripComflyApiPath(endpoint || ''),
                prompt: promptPreview,
                textResult: validResults.map(summarizeDebugResult),
                debugText: buildGenerationDebugReport(generationDebug, taskDebug, errorMsgs.length > 0 ? 'partial-success' : 'success', {
                    model: actualModelId,
                    apiPlatform: activeApiPlatform,
                    timeTaken: pn.timeTaken || '0',
                    textResults: validResults.map(summarizeDebugResult)
                })
            });
        } else if (errorMsgs.length > 0) {
            const batchId = options.historyBatchId || pendingHistoryIds[tIdx];
            const batchIndex = Number.isInteger(options.historyBatchIndex) ? options.historyBatchIndex : 1;
            const batchCount = Number.isInteger(options.historyBatchCount) ? options.historyBatchCount : 1;
            finalHistoryItems.push({
                id: 'hist_' + Date.now() + Math.random().toString(36).substr(2, 5),
                batchId,
                batchIndex,
                batchCount,
                status: 'failed',
                date: historyDate,
                timeTaken: pn.timeTaken || '0',
                model: actualModelId,
                apiPlatform: activeApiPlatform,
                apiType: apiConfig.apiType,
                baseUrl: stripComflyApiPath(endpoint || ''),
                prompt: promptPreview,
                error: errorMsgs[0],
                debugText: buildGenerationDebugReport(generationDebug, taskDebug, 'failed', {
                    model: actualModelId,
                    apiPlatform: activeApiPlatform,
                    timeTaken: pn.timeTaken || '0',
                    errors: errorMsgs.map(summarizeDebugString)
                })
            });
        }
        if (finalHistoryItems.length > 0) {
            replaceGenerationHistoryItem(pendingHistoryIds[tIdx], finalHistoryItems);
            saveHistory();
            CanvasBus.emit(CanvasEvents.GENERATION_HISTORY);
        }
    }

    function downloadGenerationResults({ validResults, outputFolderNode, node, task, tIdx }) {
        if (validResults.length > 0 && storageConfig.autoDownload && !outputFolderNode) {
            const folderPrefix = getDownloadFilenamePrefix();
            const targetDirectory = typeof window.getEffectiveAutoDownloadPath === 'function'
                ? window.getEffectiveAutoDownloadPath()
                : (storageConfig.autoDownloadPath || '').trim();
            let dlCount = 0, requested = 0, dlFail = 0;
            const dlTasks = validResults.map((res, idx) => {
                if (res.type !== 'image') return Promise.resolve();
                return fetchImageBlob(res.url).catch(err => {
                    if (res.fallbackUrl && res.fallbackUrl !== res.url) {
                        return fetchImageBlob(res.fallbackUrl);
                    }
                    throw err;
                }).then(blob => {
                    const ext = typeof getImageExtensionFromBlob === 'function'
                        ? getImageExtensionFromBlob(blob, node.imageFormat || 'png')
                        : (node.imageFormat || 'png');
                    const filename = res.filename || (typeof buildGeneratedImageFilenameFromReference === 'function'
                        ? buildGeneratedImageFilenameFromReference(res.referenceFilename || (task.namingRefs || task.sourceRefs || [])[0] || '', idx, {
                            fallbackBase: `${folderPrefix}AI_Gen_T${tIdx}_${Date.now()}`,
                            fallbackExt: ext,
                            extension: ext,
                            usePrefix: false
                        })
                        : `${folderPrefix}AI_Gen_T${tIdx}_${Date.now()}_${idx}.${ext}`);
                    return saveBlobWithConfiguredPath(blob, filename, targetDirectory);
                }).then(receipt => {
                    if (receipt?.browserFallback) requested++;
                    else dlCount++;
                }).catch(() => { dlFail++; });
            });
            Promise.all(dlTasks).then(() => {
                const details = [];
                if (dlCount) details.push(`已自动保存 ${dlCount} 张`);
                if (requested) details.push(`已向浏览器提交 ${requested} 张下载请求`);
                if (dlFail) details.push(`${dlFail} 张自动下载失败，请手动保存原图`);
                if (details.length) CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, {
                    message: details.join('，'), level: dlFail ? 'warning' : 'success'
                });
            });
        }
    }

    async function cacheImageResultForWorkspace(result, options = {}) {
        if (!result || result.type !== 'image' || !result.url || typeof registerWorkspaceImageBlobFromUrl !== 'function') return result;
        const tryCacheUrl = (targetUrl) => registerWorkspaceImageBlobFromUrl(targetUrl, {
            imageRef: result.imageRef || '',
            resources: options.resources, signal: options.signal,
            prefix: options.prefix || 'gen',
            filename: result.filename || '',
            onProgress: options.onProgress
        });
        try {
            let imageRef = '';
            let lastErr = null;
            try {
                imageRef = await tryCacheUrl(result.url);
            } catch (primaryErr) {
                lastErr = primaryErr;
            }
            const canUseFallback = !imageRef
                && result.fallbackUrl
                && result.fallbackUrl !== result.url
                && !options.signal?.aborted;
            if (canUseFallback) {
                try {
                    imageRef = await tryCacheUrl(result.fallbackUrl);
                    if (imageRef) lastErr = null;
                } catch (fallbackErr) {
                    lastErr = fallbackErr;
                }
            }
            if (imageRef) {
                result.imageRef = imageRef;
                result.sourceKind = result.sourceKind || 'generated';
                result.sourceQuality = result.sourceQuality || 'cached';
                delete result.downloadError;
                delete result.downloadErrorMsg;
                if (!result.bytes && typeof window.getWorkspaceImageResource === 'function') {
                    const resObj = options.resources ? options.resources.get(imageRef) : window.getWorkspaceImageResource(imageRef);
                    if (resObj && resObj.size) {
                        result.bytes = Number(resObj.size) || 0;
                    }
                }
            } else if (lastErr) {
                throw lastErr;
            } else {
                result.downloadError = true;
                result.downloadErrorMsg = '未生成有效的资源引用';
            }
        } catch (err) {
            result.downloadError = true;
            result.downloadErrorMsg = err?.message || '下载原图失败';
            console.warn('生成图片缓存到画布资源失败：', err);
        }
        return result;
    }

    async function ensureCanvasPreviewThumbForResult(result, cachedBlob = null) {
        if (!result || result.downloadError || result.type !== 'image' || !result.url || typeof buildCanvasPreviewImage !== 'function') return result;
        try {
            const meta = {};
            // 优先从已缓存的本地 Workspace 资源生成缩略图，避免二次请求外网造成超时
            const sourceForThumb = cachedBlob || (result.imageRef && typeof getWorkspaceImageFullUrl === 'function' ? getWorkspaceImageFullUrl(result.imageRef) : '') || result.url;
            const thumb = await buildCanvasPreviewImage(sourceForThumb, null, meta);
            result.thumb = thumb && thumb !== sourceForThumb && thumb !== result.url ? thumb : '';
            result.canvasThumbMaxSize = result.thumb ? (getCanvasPreviewImageSizeLimit()) : 0;
            if (meta.width && meta.height) {
                result.origW = result.origW || meta.width;
                result.origH = result.origH || meta.height;
            }
        } catch (e) {
            result.thumb = '';
            result.canvasThumbMaxSize = 0;
        }
        return result;
    }

    // 一个任务可能返回多张图。先准备完整组，失败或取消时不占用原画布的资源和预览格。
    async function prepareRecovery(items, { taskId, targetIndex, signal, canWrite, progress }) {
        const staged = new Map();
        for (const [index, item] of items.entries()) {
            if (!canWrite()) return null;
            if (item?.type !== 'image') continue;
            const slot = targetIndex ?? index;
            if (taskId && !item.filename) {
                const ext = typeof getImageExtensionFromUrl === 'function' ? getImageExtensionFromUrl(item.url, 'png') : 'png';
                item.filename = `AI_Gen_Task_${taskId}_${slot}.${ext}`;
            }
            progress(slot, '0%');
            await cacheImageResultForWorkspace(item, {
                prefix: 'gen', resources: staged, signal,
                onProgress(loaded, total) {
                    progress(slot, total > 0 ? Math.round(loaded / total * 100) + '%' : (loaded / 1024).toFixed(1) + 'KB');
                }
            });
            if (!canWrite()) return null;
            const blob = staged.get(item.imageRef)?.blob;
            if (item.downloadError || !blob) {
                throw new Error(taskId ? '原图未下载完整，已保留原预览和任务编号，请重新取回' : (item.downloadErrorMsg || '下载失败'));
            }
            if (!taskId) progress(slot, '准备预览');
            await ensureCanvasPreviewThumbForResult(item, blob);
        }
        return staged;
    }

    return { begin, record, recordStats: recordImageTaskStats, complete, finish, describe, describeBranch, startHistory, failHistory, prepareRecovery,
        clearPending: ids => finishRunningHistory(ids),
        cacheImage: cacheImageResultForWorkspace, ensureThumb: ensureCanvasPreviewThumbForResult,
        parse: parseGenerationResults, deliver, deliverFiles: deliverGenerationFiles,
        saveHistory: saveGenerationHistory, download: downloadGenerationResults };
})();
