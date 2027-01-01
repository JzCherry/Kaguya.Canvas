// 受理后只有这里结束任务。预览和历史按分支交付，不能用一条异常覆盖整批。
const generationPipeline = (() => {
    async function countdown(run) {
        if (run.options?.externalRelay?.skipCountdown) return;
        const waitEnabled = window.appSettings?.generationWaitEnabled !== false;
        const waitTimeSec = Math.max(1, parseInt(window.appSettings?.generationWaitTime ?? 3, 10) || 3);
        if (!waitEnabled) return;
        const { generationControl, node, targetPreviewNodes } = run;
        const end = Date.now() + waitTimeSec * 1000;
        const targets = targetPreviewNodes.filter(pn => pn.type === 'preview');
        let remaining = 0;
        try {
            while (Date.now() < end) {
                throwIfSignalAborted(generationControl.signal);
                const next = Math.max(1, Math.ceil((end - Date.now()) / 1000));
                if (next !== remaining) {
                    remaining = next;
                    node.aiGenerationPhase = 'waiting';
                    node.waitingRemainingSec = remaining;
                    for (const pn of targets) pn.waitingRemainingSec = remaining;
                    generationView.phase(run.tab, [node]);
                    generationPreviews.setPhase(run, 'waiting');
                }
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            throwIfSignalAborted(generationControl.signal);
        } finally {
            const other = generationRuntime.getActiveGenerationControlsForNode(node.id, run.tab).some(c => c !== generationControl);
            if (!other || !generationControl.signal.aborted) {
                delete node.waitingRemainingSec;
                if (node.aiGenerationPhase === 'waiting') node.aiGenerationPhase = generationControl.signal.aborted ? null : 'submitting';
            }
            for (const pn of targets) {
                if (!pn.activeGenerationTokens?.some(t => t !== run.generationToken)) delete pn.waitingRemainingSec;
            }
        }
        generationView.phase(run.tab, [node]);
        generationPreviews.setPhase(run, run.initialPhase);
    }

    async function prepareReferences(run) {
        const { tasks, settings, generationControl, baseRefImages, referenceSource } = run;
        const batchRefCache = new Map();
        await yieldToPaintFrame();
        throwIfSignalAborted(generationControl.signal);
        run.tasks = await Promise.all(tasks.map(async task => {
            const sourceRefs = task.refs || [];
            const namingRefs = sourceRefs.length > 0 ? sourceRefs : (baseRefImages || []);
            const refs = await prepareGenerationReferenceImages(sourceRefs, settings, generationControl.signal, batchRefCache, referenceSource);
            return {
                ...task,
                sourceRefs,
                namingRefs,
                referenceFilename: typeof getReferenceImageFilename === 'function'
                    ? getReferenceImageFilename(namingRefs[0], '')
                    : '',
                refs
            };
        }));
        throwIfSignalAborted(generationControl.signal);
    }

    function prepareSubmission(run) {
        const { settings: node, apiConfig, currentModel, basePrompt, directSources, tasks, countPerTask, generationControl } = run;
        const generationDebug = createGenerationDebugSession({
            node,
            currentModel,
            apiType: apiConfig.apiType,
            baseUrl: apiConfig.baseUrl,
            basePrompt,
            directSources,
            tasks
        });
        const request = generationRequests.prepare(apiConfig, generationControl.signal);
        const generationMode = getNodeGenerationMode(node);
        generationDebug.generationMode = generationMode;

        // --- 统一模型标识：所有模型均保持原模型名（与 Banana 系列一致，不拼接尺寸后缀，尺寸参数统一通过 Payload 传递） ---
        const actualModelId = currentModel;

        generationDebug.actualModel = actualModelId;
        generationDebug.countPerTask = countPerTask;
        generationDebug.apiPlatform = request.activeApiPlatform;
        Object.assign(run, request, { generationMode, actualModelId, generationDebug });
        generationResults.startHistory(run);
    }

    function trackRequest(run, tIdx, submittedTasks, getSlotIndex) {
        const { generationControl, node, targetPreviewNodes, endpoint, apiConfig, currentModelRef } = run;
        const asyncTaskOptions = index => ({
            timeoutMs: 1000000,
            signal: generationControl.signal,
            onTaskIdReceived: (receivedTaskId, ticket) => {
                if (!generationRuntime.isRunning(generationControl)) return;
                const preview = targetPreviewNodes[tIdx];
                const task = generationPreviews.acceptTask(generationControl.tab, node, preview, receivedTaskId, {
                    pollBaseUrl: endpoint, apiType: apiConfig.apiType, modelRef: currentModelRef
                });
                if (!task || !preview) return;
                if (ticket && lovartDrawing.is(currentModelRef)) {
                    task.lovart = ticket;
                    const slot = preview.results?.[getSlotIndex(index)];
                    if (slot?.type === 'pending') slot.pendingTaskInfo = task;
                }
                submittedTasks[index] = task;
                const pending = generationControl.recoveryTasks ??= new Map();
                if (!pending.has(preview)) pending.set(preview, []);
                pending.get(preview)[getSlotIndex(index)] = task;
                generationControl.tab.acceptTask();
            }
        });

        return asyncTaskOptions;
    }

    // 同一分支只组装一次请求，每格最多发起一次。大图让出一帧后仍检查取消。
    async function sendSlots(control, count, size, send) {
        const pending = [];
        for (let i = 0; i < count; i++) {
            if (i && size > 131072) await yieldToPaintFrame();
            throwIfSignalAborted(control.signal);
            // 同步异常也只归入对应的格子。后一格可能让出一帧，立即观察早到的拒绝。
            let request;
            try { request = Promise.resolve(send(i)); }
            catch (error) { request = Promise.reject(error); }
            request.catch(() => {});
            pending.push(request);
        }
        return pending;
    }

    async function executeBranch(run, task, tIdx, runSerializedDispatch) {
        const { node, generationControl, generationDebug, tasks, countPerTask,
            targetPreviewNodes, targetPreviewNode, replaceResultIndex, previewReplacementState, apiConfig,
            endpoint, actualModelId, currentModelRef, nodeDrawingParams,
            baseFetchOptions, generationMode, cacheOptions, outputFolderNode } = run;
        const taskDebug = generationDebug.tasks[tIdx] || {
            taskIndex: tIdx,
            prompt: summarizeDebugString(task.prompt || ''),
            refs: summarizeDebugImageRefs(task.refs || []),
            requests: [],
            settled: [],
            results: [],
            errors: [],
            warnings: []
        };
        taskDebug.actualModel = actualModelId;
        taskDebug.countPerTask = countPerTask;
        const submittedTasks = [];
        const targetPn = targetPreviewNodes[tIdx];
        const getSlotIndex = (i) => (replaceResultIndex != null && targetPn?.id === targetPreviewNode?.id)
            ? replaceResultIndex
            : i;
        const makeRetryStatusHandler = (slotIdx) => (statusInfo) => {
            if (generationRuntime.isRunning(generationControl)) setNodeGenerationRetryStatus(targetPn, node, slotIdx, statusInfo, run.tab);
        };

        const asyncTaskOptions = trackRequest(run, tIdx, submittedTasks, getSlotIndex);
        const earlyPrepared = new Map();
        const phaseTimer = generationPreviews.scheduleProgress(run, targetPn);
        let settledResults;
        try {
            settledResults = await settleBranch();
        } finally {
            clearTimeout(phaseTimer);
        }

        async function settleBranch() {
            const dispatchArgs = {
                apiConfig, endpoint, actualModelId, currentModelRef, nodeDrawingParams, generationNode: run.settings,
                baseFetchOptions, generationMode, task, tIdx,
                taskCount: tasks.length, taskDebug, countPerTask, asyncTaskOptions, lovart: run.lovart,
                retryStatus: i => makeRetryStatusHandler(getSlotIndex(i)),
                sendSlots: (size, send) => sendSlots(generationControl, countPerTask, size, send)
            };
            let promises = await (runSerializedDispatch
                ? runSerializedDispatch(() => {
                    throwIfSignalAborted(generationControl.signal);
                    return generationRequests.dispatch(dispatchArgs);
                })
                : generationRequests.dispatch(dispatchArgs));

            if (!outputFolderNode) {
                const preview = { generationControl, tIdx, apiType: apiConfig.apiType, task, cacheOptions, earlyPrepared };
                promises = promises.map((promise, i) => promise.then(data =>
                    generationPreviews.showEarly(data, getSlotIndex(i), preview)));
            }

            return Promise.allSettled(promises);
        }
        if (!generationRuntime.canDeliverGeneration(generationControl)) return;
        const resetSlotIndex = (replaceResultIndex != null && targetPn?.id === targetPreviewNode?.id) ? replaceResultIndex : null;
        const shouldResetAINodeRetry = (node?.activeGenerationCount || 0) <= 1;
        setNodeGenerationRetryStatus(targetPn, shouldResetAINodeRetry ? node : null, resetSlotIndex, { type: 'reset' }, run.tab);
        const { validResults, imageResults, errorMsgs, statistics, resultSlots, failedRequests } =
            generationResults.parse(settledResults, apiConfig.apiType, task.prompt, submittedTasks);
        for (const { metrics, taskId } of statistics) {
            void generationResults.recordStats(metrics, taskId, endpoint, apiConfig.apiType);
        }
        imageResults.forEach((res, i) => generationPreviews.nameImage(res, i, task, tIdx, run.settings));
        if (apiConfig.apiType !== 'local-agent') generationResults.describeBranch(taskDebug, settledResults, validResults, errorMsgs);

        const pn = await generationPreviews.commit({ generationControl, tIdx, cacheOptions, outputFolderNode,
            previewReplacementState, validResults, resultSlots, errorMsgs, failedRequests, earlyPrepared });
        if (!pn || !generationRuntime.canDeliverGeneration(generationControl)) return;
        await generationResults.deliver(run, task, tIdx, taskDebug, pn, {
            validResults, imageResults, errorMsgs, retainUnsaved: generationPreviews.retainUnsaved
        });
        if (tIdx === 0 && run.options?.externalRelay?.onSettled) {
            if (imageResults.length > 0) {
                run.options.externalRelay.onSettled({ ok: true, item: imageResults[0], previewNode: pn });
            } else {
                run.options.externalRelay.onSettled({ ok: false, error: errorMsgs[0] || '生成完成但未返回图片' });
            }
        }
    }

    async function submit(run) {
        await yieldToPaintFrame();
        throwIfSignalAborted(run.generationControl.signal);
        prepareSubmission(run);
        throwIfSignalAborted(run.generationControl.signal);
        run.dispatched = true;
        // 仅序列化各分支的发包入队阶段（不等待网络响应），确保同一预览节点的各张图片连续入队
        let dispatchTurn = Promise.resolve();
        const runSerializedDispatch = (fn) => {
            const next = dispatchTurn.then(fn, fn);
            dispatchTurn = next.catch(() => {});
            return next;
        };
        const settled = await Promise.allSettled(run.tasks.map((task, index) => executeBranch(run, task, index, runSerializedDispatch)));
        if (!generationRuntime.canDeliverGeneration(run.generationControl)) throw createAbortError();
        let error = null;
        for (const [index, branch] of settled.entries()) {
            if (branch.status !== 'rejected') continue;
            const reason = branch.reason || new Error('生成任务失败');
            error ??= reason;
            if (run.delivered.has(index)) continue;
            const message = reason.isAbortedByDebug ? '调试已手动中止'
                : reason.message === 'Failed to fetch' || reason.name === 'TypeError'
                    ? '请求被拦截(CORS)或地址无效。' : reason.message || String(reason);
            generationPreviews.fail(run, index, message, reason.isAbortedByDebug);
            generationResults.failHistory(run, index, reason, message);
            if (index === 0 && run.options?.externalRelay?.onSettled) {
                run.options.externalRelay.onSettled({ ok: false, error: message });
            }
        }
        if (error) throw error;
        return generationResults.complete(run.generationSummary);
    }

    function finish(run) {
        const { pendingHistoryIds, node, generationControl, tab } = run;
        try {
            generationResults.clearPending(pendingHistoryIds);
        } finally {
            try {
                generationPreviews.release(run);
            } finally {
                generationRuntime.closeImageRun(generationControl);
            }
        }
        if (run.submitted && generationRuntime.canDeliverGeneration(generationControl)) window.canvasTabs.recordChange(tab);
        generationView.redraw(tab, [node, ...run.targetPreviewNodes.filter(pn => pn.type === 'preview')],
            { ai: node, edges: true, align: true });
    }

    return async function runGeneration(run) {
        const { node, options } = run;
        const generationControl = generationRuntime.startImageRun(node, run.tab);
        if (options?.externalRelay?.onControlCreated) {
            try { options.externalRelay.onControlCreated(generationControl); } catch { }
        }
        const generationToken = generationControl.token;
        const generationSummary = generationResults.begin(run.tasks.length, !!run.outputFolderNode);
        Object.assign(run, { generationToken, generationControl, generationSummary, pendingHistoryIds: [],
            targetPreviewNodes: [], submitted: false, delivered: new Set(),
            cacheOptions: { prefix: 'gen', resources: generationControl.resources, signal: generationControl.signal } });
        let outcome = 'unsubmitted';
        try {
            // 挂载完成才允许外部观察者切换画布。一个任务只发布一次开始事件。
            generationPreviews.mount(run);
            CanvasBus.emit(CanvasEvents.GENERATION_STARTED);
            options.onStarted?.();
            throwIfSignalAborted(generationControl.signal);
            await countdown(run);
            outcome = 'finished';
            if (lovartDrawing.is(run.currentModelRef)) run.lovart = await lovartDrawing.prepare(run);
            await prepareReferences(run);
            generationPreviews.setPhase(run, 'submitting');
            run.submitted = true;
            return await submit(run);
        } catch (error) {
            const canceled = generationControl.signal.aborted || error?.code === 'generation_aborted';
            if (!run.submitted && !canceled) generationPreviews.rollback(run);
            if (canceled || error?.isAbortedByDebug) {
                if (outcome !== 'unsubmitted') outcome = 'aborted';
                if (error?.isAbortedByDebug) CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '调试生图已手动中止');
                options?.externalRelay?.onSettled?.({ ok: false, error: '任务已取消' });
                return false;
            }
            outcome = 'error';
            if (!run.submitted) CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, error?.message || '参考图读取失败，请重新导入图片后再生成');
            else {
                if (!run.dispatched) {
                    for (let i = 0; i < run.targetPreviewNodes.length; i++) {
                        generationPreviews.fail(run, i, error?.message || '生成任务失败', false);
                    }
                }
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '系统分配错误: ' + (error?.message || '生成任务失败'));
            }
            options?.externalRelay?.onSettled?.({ ok: false, error: error?.message || '生成任务失败' });
            return false;
        } finally {
            try { finish(run); }
            finally { generationResults.finish(generationSummary, outcome); }
        }
    };
})();
