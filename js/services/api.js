// 辉夜姬.Canvas - 绘图与对话入口、待取任务和原图重试 (api.js)

        // 任务取回与原图重试共用画布归属、进度和交付检查。切页只影响刷新，关闭或替换后放弃交付。
        function previewRecoveryTarget(node, tab, resources, valid) {
            const active = () => tab === CanvasDocument.active;
            const isVisible = () => active() && tab.owns(node);
            const canWrite = () => window.canvasTabs.isOpen(tab) && tab.owns(node) && valid();
            const slots = new Set();
            function repaint() {
                generationView.redraw(tab, [node]);
            }
            function progress(slot, percent) {
                if (!canWrite() || !node.downloadStatuses) return;
                slots.add(slot);
                node.downloadStatuses[slot] = percent;
                generationView.progress(tab, node, slot, percent);
            }
            function publish(staged) {
                if (!staged || !canWrite()) return false;
                for (const [ref, entry] of staged) {
                    resources.set(ref, entry);
                    if (active()) window.workspaceImageUrlRefCache?.set(entry.originalUrl, ref);
                }
                return true;
            }
            return { canWrite, isVisible, repaint, progress, publish, slots };
        }

        const previewDownloads = new WeakSet();
        async function retryDownloadPreviewImage(nodeId, resultIndex = 0) {
            const tab = CanvasDocument.active;
            const node = tab?.findNode(nodeId);
            const res = node?.results?.[resultIndex];
            if (!res?.url || previewDownloads.has(res) || node.regeneratingSlots?.[resultIndex]) return;
            const item = { ...res, imageRef: '' };
            const target = previewRecoveryTarget(node, tab, tab.imageResources, () =>
                node.results?.[resultIndex] === res && res.url === item.url && !node.regeneratingSlots?.[resultIndex]);
            previewDownloads.add(res);
            try {
                node.downloadStatuses = node.downloadStatuses || {};
                node.downloadStatuses[resultIndex] = '0%';
                target.repaint();
                const staged = await generationResults.prepareRecovery([item], {
                    targetIndex: resultIndex, canWrite: target.canWrite, progress: target.progress
                });
                if (!target.publish(staged)) return;
                // 只更新下载生成的字段，保留等待期间用户改过的文件名和取回信息。
                for (const key of ['imageRef', 'sourceKind', 'sourceQuality', 'bytes', 'thumb', 'canvasThumbMaxSize', 'origW', 'origH']) {
                    if (key in item) res[key] = item[key];
                }
                delete res.downloadError;
                delete res.downloadErrorMsg;
                window.canvasTabs.recordChange(tab);
            } catch (error) {
                if (!target.canWrite()) return;
                res.downloadError = true;
                res.downloadErrorMsg = error?.message || '下载失败';
            } finally {
                previewDownloads.delete(res);
                if (node.downloadStatuses && !node.regeneratingSlots?.[resultIndex] &&
                    !previewDownloads.has(node.results?.[resultIndex])) {
                    delete node.downloadStatuses[resultIndex];
                    if (!Object.keys(node.downloadStatuses).length) node.downloadStatuses = null;
                }
                if (target.canWrite()) target.repaint();
            }
        }


        async function fetchImageByTaskId(nodeId, explicitTaskId = null, targetIndex = null) {
            const tab = CanvasDocument.active;
            const node = tab?.findNode(nodeId);
            if (!node) return false;

            if (targetIndex != null && (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= Math.max(1, node.results?.length || 0))) return false;
            const pending = generationRuntime.recoveryTask(node, targetIndex);
            const lovart = pending?.lovart;
            if (lovart && (explicitTaskId || !localAgent.check(lovartDrawing.codex, false, 'image'))) return false;
            // 旧单号没有服务和格子归属，只接受明确输入或本轮的待取任务。
            let taskId = explicitTaskId || pending?.taskId;
            let localModel = lovart ? lovartDrawing.codex : pending?.modelRef || aiConfig.defaultModel;
            let effectiveConfig = getEffectiveApiConfig(localModel);
            if (pending && !lovart) {
                const serviceId = pending.serviceId || await window.taskServiceId(pending.baseUrl, pending.apiType);
                const checks = new Map();
                const matches = async config => {
                    if (!serviceId || !config.apiKey) return false;
                    const url = normalizedApiTarget(config);
                    const key = JSON.stringify([config.apiType, url]);
                    if (!checks.has(key)) checks.set(key, window.taskServiceId(url, config.apiType));
                    return await checks.get(key) === serviceId;
                };
                if (!pending.modelRef || !await matches(effectiveConfig)) {
                    // 分享文件只有服务摘要。在本机找唯一适用的凭据，不向多个账号试发请求。
                    let selected = null;
                    for (const { ref, config } of recoveryApiConfigs()) {
                        if (!await matches(config)) continue;
                        if (selected && selected.config.apiKey !== config.apiKey) {
                            CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '原服务有多份不同的本机密钥，请确认配置后再取回任务');
                            return false;
                        }
                        selected = { ref, config };
                    }
                    if (!selected) {
                        CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '请先在本机选择提交任务时的生图服务并配置密钥，再取回任务');
                        return false;
                    }
                    localModel = selected.ref;
                    effectiveConfig = selected.config;
                }
                if (pending !== generationRuntime.recoveryTask(node, targetIndex)) return false;
                const current = getEffectiveApiConfig(localModel);
                if (current.apiKey !== effectiveConfig.apiKey || current.apiType !== effectiveConfig.apiType ||
                    current.baseUrl !== effectiveConfig.baseUrl) return false;
            }
            const baseUrl = lovart ? '' : normalizedApiTarget(effectiveConfig);
            if ((!lovart && (!baseUrl || !effectiveConfig.apiKey)) || !tab.isCurrent(node)) {
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '请先选择任务对应的画布和服务，填写本机密钥');
                return false;
            }
            const headers = lovart ? {} : { Authorization: 'Bearer ' + effectiveConfig.apiKey.trim() };
            if (!lovart && effectiveConfig.apiType === 'gemini') headers['x-goog-api-key'] = effectiveConfig.apiKey.trim();

            if (!taskId) {
                const inputId = generationView.requestTaskId();
                if (!inputId || !inputId.trim()) return false;
                taskId = inputId.trim();
            }

            const token = 'fetch_' + Date.now() + '_' + Math.random().toString(36).slice(2);
            const control = generationRuntime.registerAIImageGenerationController(null, token, tab);
            generationRuntime.bindGenerationTargets(control, [node], targetIndex);
            if (targetIndex != null) {
                control.recoveryTasks = new Map([[node, { [targetIndex]: lovart ? pending : { taskId, baseUrl, apiType: effectiveConfig.apiType } }]]);
            }
            generationRuntime.beginPreviewNodeGeneration(node, token);
            if (targetIndex != null) node.regeneratingSlots = { ...node.regeneratingSlots, [targetIndex]: Date.now() };
            const target = previewRecoveryTarget(node, control.tab, control.resources, () =>
                generationRuntime.isRegistered(token) && !control.signal.aborted);
            const { canWrite, isVisible, repaint } = target;
            node.isGenerating = true;
            node.generationPhase = 'generating';
            try {
                CanvasBus.emit(CanvasEvents.GENERATION_STARTED);
                repaint();
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, { message: '正在按任务编号取回图片…', level: 'info' });
                const result = lovart
                    ? await lovartDrawing.recover(lovart, control.signal)
                    : (window.yanzuAdapter?.isYanzuBaseUrl?.(baseUrl)
                        ? await window.yanzuAdapter.recoverTask(String(taskId), baseUrl, effectiveConfig.apiKey.trim(), {
                            signal: control.signal,
                            timeoutMs: 1000000,
                            maxPollAttempts: 300,
                            pollInterval: 3000,
                            onRetryStatus: (statusInfo) => {
                                if (canWrite()) setNodeGenerationRetryStatus(node, null, targetIndex, statusInfo, control.tab);
                            }
                        })
                        : await pollOpenAIImageTask(String(taskId), baseUrl, headers, {
                            signal: control.signal,
                            timeoutMs: 1000000,
                            maxPollAttempts: 300,
                            pollInterval: 2500,
                            onRetryStatus: (statusInfo) => {
                                if (canWrite()) setNodeGenerationRetryStatus(node, null, targetIndex, statusInfo, control.tab);
                            }
                        }));
                if (!canWrite()) return false;

                let imageItems = [];
                if (typeof createImageResultItems === 'function') {
                    imageItems = createImageResultItems(result);
                }
                if ((!imageItems || imageItems.length === 0) && typeof extractGeminiResultItems === 'function') {
                    const geminiItems = extractGeminiResultItems(result);
                    const geminiImages = geminiItems.filter(item => item && item.type === 'image');
                    imageItems = geminiImages.length > 0 ? geminiImages : geminiItems;
                }
                if (!imageItems || imageItems.length === 0) {
                    const directItems = collectImageResultItems(result);
                    imageItems = (directItems || []).map(item => {
                        if (item && item.type === 'image') return item;
                        const imageUrl = item.b64_json ? `data:image/png;base64,${item.b64_json}` : (typeof normalizeMookoImageUrl === 'function' ? normalizeMookoImageUrl(item.url || '') : (item.url || ''));
                        return imageUrl ? { type: 'image', url: imageUrl } : null;
                    }).filter(Boolean);
                }

                if (!imageItems || imageItems.length === 0) {
                    throw new Error('已获取到任务响应，但未解析到有效的图片结果数据');
                }

                node.generationPhase = 'downloading';
                if (lovart) imageItems[0].lovartProject = result.lovartProject;
                node.downloadStatuses = node.downloadStatuses || {};
                repaint();

                const staged = await generationResults.prepareRecovery(imageItems, {
                    taskId, targetIndex, signal: control.signal, canWrite, progress: target.progress
                });
                if (!target.publish(staged)) return false;
                delete node.lastTaskId;
                node.errorMessages = [];
                delete node.friendlyErrorMsg;
                if (node.pendingTaskInfo?.taskId === taskId) delete node.pendingTaskInfo;

                if (!Array.isArray(node.results)) node.results = [];
                if (targetIndex != null && Number.isInteger(targetIndex)) {
                    const prevCustomFilename = node.results[targetIndex]?.customFilename || '';
                    if (prevCustomFilename) imageItems[0].customFilename = prevCustomFilename;
                    node.results[targetIndex] = imageItems[0];
                    if (imageItems.length > 1) node.results.push(...imageItems.slice(1));
                } else {
                    const hasOnlyErrorOrPending = node.results.length === 0 || node.results.every(r => !r || r.type === 'pending' || r.type === 'error');
                    if (hasOnlyErrorOrPending) {
                        node.results = imageItems;
                    } else {
                        let nextResults = node.results.filter(r => r && r.type !== 'pending' && r.type !== 'error');
                        imageItems.forEach(item => {
                            nextResults.push(item);
                        });
                        node.results = nextResults;
                    }
                }

                window.canvasTabs.recordChange(control.tab);
                void generationResults.recordStats(collectSuccessfulResponseCostMetrics(result, imageItems), taskId, baseUrl, effectiveConfig.apiType);
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, { message: '已取回生成结果', level: 'success' });
                return true;
            } catch (err) {
                if (!canWrite()) return false;
                const rawMsg = err?.message || String(err);
                const friendlyMsg = typeof parseFriendlyErrorMessage === 'function' ? parseFriendlyErrorMessage(err) : rawMsg;
                // 新输入的编号会随工程保存。同一任务再次失败时保留原记录及其服务归属。
                if (!pending || String(pending.taskId) !== String(taskId)) {
                    node.errorMessages = [rawMsg];
                    node.friendlyErrorMsg = friendlyMsg;
                    const retry = { taskId: String(taskId), baseUrl, apiType: effectiveConfig.apiType, modelRef: localModel, createdAt: Date.now() };
                    if (node.results?.[targetIndex]) node.results[targetIndex].pendingTaskInfo = retry;
                    else node.pendingTaskInfo = retry;
                    window.canvasTabs.recordChange(control.tab);
                }
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, { message: `取回失败：${friendlyMsg}`, level: 'danger' });
                return false;
            } finally {
                generationRuntime.finishPreviewNodeGeneration(node, token);
                if (!generationRuntime.hasOtherActiveSlotController(node.id, targetIndex, token)) {
                    generationRuntime.clearPreviewRegeneratingSlot(node, targetIndex, token);
                    for (const slot of target.slots) {
                        if (node.downloadStatuses && !generationRuntime.hasOtherActiveSlotController(node.id, slot, token)) {
                            delete node.downloadStatuses[slot];
                        }
                    }
                    setNodeGenerationRetryStatus(node, null, targetIndex, { type: 'reset' }, control.tab);
                }
                generationRuntime.unregisterAIImageGenerationController(token);
                // 重新查询旧任务不应把两次操作之间的空闲时间算作生图用时。
                if (!node.activeGenerationTokens?.length) node.isGenerating = false;
                generationRuntime.stopPreviewNodeTimerIfDone(node, Date.now(), !node.activeGenerationTokens?.length);
                if (isVisible()) {
                    repaint();
                    CanvasBus.emit(CanvasEvents.GENERATION_SETTLED);
                }
            }
        }

        async function reconnectPreviewPendingTask(nodeId) {
            return await fetchImageByTaskId(nodeId);
        }

        // === 处理对话发送逻辑 (含上游上下文与多模态参考图支持) ===
        // 入口只在本地校验通过后报告受理。等待完成的调用方还要核对最终结果。
        function startCanvasNodeTask(nodeId, options = {}) {
            let accept;
            const started = new Promise(resolve => { accept = resolve; });
            const params = { ...options, onStarted: () => accept(true) };
            const finished = options.chat ? sendChatMessage(nodeId, params) : generateAIImage(nodeId, params);
            finished.then(() => accept(false), () => accept(false));
            return { started, finished };
        }


        async function sendChatMessage(nodeId, options = {}) {
            const tab = CanvasDocument.active;
            const node = tab?.findNode(nodeId);
            if (!node || node.isGenerating || generationRuntime.hasChat(node)) return;
            const attempt = { controller: new AbortController(), get ignored() {
                return this.controller.signal.aborted || !tab.owns(node) || !canvasTabs.isRetained(tab);
            } };
            delete node.userManualSize;
            if (!Array.isArray(node.messages)) node.messages = [];

            const explicit = options.message !== undefined;
            const snapshot = captureChatDraft(node, explicit);
            if (!snapshot) return;
            const draft = snapshot.text;
            const rawText = normalizeLegacyPromptRefs(explicit ? String(options.message) : draft).trim();
            const displayText = getPromptDisplayText(rawText).trim();
            if (!displayText) { CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, "不能发送空消息"); return; }

            const currentModelRef = node.model || localStorage.getItem('chat_model') || getDefaultReverseModel() || aiConfig.defaultModel;
            if (!localAgent.check(currentModelRef, options.remote)) return;
            const apiConfig = getEffectiveApiConfig(currentModelRef);
            const currentModel = apiConfig.modelId || resolveModelIdForApi(currentModelRef);
            const effectiveKey = apiConfig.apiKey;
            if (!effectiveKey && !localAgent.isLocal(currentModelRef)) { CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, { message: apiConfig.keyError || '请先配置 API KEY', needsApiSettings: tab === CanvasDocument.active }); return; }

            // 先核对目录，再从本次读取的列表取图。准备失败时不提交消息，也不清草稿。
            const { inputs, folders, stillLinked } = generationInputs.capture(node, tab);
            const syncRefs = () => syncNodeOrderedReferenceImages(node, { inputs, includeParallelInputs: false });
            let syncedRefs;
            if (folders.length) {
                const current = () => !attempt.ignored && stillLinked();
                generationRuntime.trackChat(node, attempt);
                try {
                    const failed = await generationInputs.refreshFolders(folders);
                    if (!current()) return;
                    if (failed) return reportFolderInputFailure(tab, failed);
                    syncedRefs = syncRefs().map(ref => ref?.type === 'folder-image' ? { ...ref } : ref);
                    for (const ref of syncedRefs) {
                        if (ref?.type !== 'folder-image' || ref.url) continue;
                        if (attempt.ignored || !canvasTabs.isOpen(tab)) return;
                        // 重新枚举后可能只有路径。按本次结果取图，避免同名缓存，也不把原图写进引用列表。
                        const [data, thumb] = await Promise.all([readFolderImageAsDataUrl(ref), loadFolderReferenceThumbnail(ref)]);
                        if (!thumb || !data) throw new Error('文件夹图片读取失败');
                        ref.originalUrl = data;
                        ref.thumb = thumb;
                    }
                    if (!current()) return;
                } catch {
                    if (current()) CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '无法读取文件夹图片，消息未发送，请检查后重试');
                    return;
                } finally {
                    generationRuntime.releaseChat(node);
                }
            } else {
                syncedRefs = syncRefs();
            }

            const inEdges = tab.edges.filter(e => e.target === nodeId && (!e.targetPort || e.targetPort === 'input'));
            const directSources = getCanvasEdgeSources(inEdges, tab.nodes);
            const upstreamTexts = [];
            directSources.forEach(src => {
                if (src.type === 'group') {
                    const groupChildren = tab.nodes.filter(n => n.groupId === src.id);
                    groupChildren.forEach(c => {
                        const txt = typeof getNodeOutputText === 'function' ? getNodeOutputText(c) : (c.content || '');
                        if (txt && txt.trim()) upstreamTexts.push(txt.trim());
                    });
                } else {
                    const txt = typeof getNodeOutputText === 'function' ? getNodeOutputText(src) : (src.content || '');
                    if (txt && txt.trim()) upstreamTexts.push(txt.trim());
                }
            });

            // 3. 追加用户消息并更新界面状态
            // 提交历史、重绘和开始回调都可能同步切换标签。先绑定当前聊天原图。
            const source = window.captureImageSource(tab);
            snapshot.flush();
            node.messages.push({ role: 'user', content: rawText, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
            // 读取参考目录时可能又输入了文字，外部指定消息也不应替用户清空草稿。
            if (!explicit && node.chatDraft === draft) node.chatDraft = '';
            node.isGenerating = true;
            generationRuntime.trackChat(node, attempt);
            canvasTabs.recordChange(tab);
            generationView.redraw(tab, [node]);
            options.onStarted?.();

            try {
                // 4. 将所有参考图统一安全转换为 Data URL (Base64)
                // 保留引用的原图编号，统一从发起对话的画布读取。
                const visionUrls = (await Promise.all((syncedRefs || []).filter(Boolean)
                    .map(ref => prepareVisionImageUrl(ref, node, source)))).filter(Boolean);

                if (attempt.ignored) return false;
                const response = await generationRequests.chat({ node, apiConfig, currentModel, effectiveKey,
                    displayText, visionUrls, upstreamTexts, attempt });
                // 已返回的图片按原规则统计。统计失败不改写对话结果，也不重发请求。
                if (response?.metrics?.count) void generationResults.recordStats(response.metrics);
                if (attempt.ignored) return false;
                node.messages.push({ role: 'ai', content: response.reply, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
                return true;
            } catch (error) {
                if (attempt.ignored) return false;
                let errorMsg = error.message;
                if (errorMsg === 'Failed to fetch' || error.name === 'TypeError') errorMsg = "请求被拦截(CORS)或网络无效。";
                node.messages.push({ role: 'system', content: localAgent.isLocal(currentModelRef) ? `发送失败: ${errorMsg}` : `发送失败: ${errorMsg}\n\n详细信息: ${error.stack || error}`, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) });
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, "对话请求发生错误");
            } finally {
                generationRuntime.releaseChat(node);
                node.isGenerating = false;
                if (tab.owns(node)) {
                    window.canvasTabs.recordChange(tab);
                    generationView.redraw(tab, [node]);
                }
            }
        }

        function reportFolderInputFailure(tab, folder) {
            CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '文件夹读取失败或已变更，未发送请求，请检查后重试');
            generationView.redraw(tab, [folder], { edges: true });
        }

        const latestGeneration = new WeakMap();

        async function generateAIImage(nodeId, options = {}) {
            const externalRelay = options?.externalRelay || null;
            const notifyRelayFail = (msg) => {
                if (externalRelay && typeof externalRelay.onSettled === 'function') {
                    externalRelay.onSettled({ ok: false, error: String(msg || '生成失败') });
                }
            };
            const tab = externalRelay?.tab || CanvasDocument.active;
            const node = tab?.findNode(nodeId);
            if (!node) { notifyRelayFail('未找到转接节点'); return; }
            if (lovartDrawing.loadingModel(node)) {
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, { message: '模型正在加载，请稍后再生成。' });
                notifyRelayFail('模型正在加载，请稍后再生成');
                return;
            }
            const retry = options.targetPreviewId && options.imageCountOverride === 1 && options.replaceResultIndex != null
                ? { preview: tab.nodes.find(n => n.type === 'preview' && n.id === options.targetPreviewId), index: options.targetTaskIndex, resultIndex: options.replaceResultIndex }
                : null;
            const retryCurrent = () => !retry || (retry.preview && tab.owns(retry.preview) &&
                tab.edges.some(e => e.source === node.id && e.target === retry.preview.id));
            if (!retryCurrent()) { notifyRelayFail('重试目标已变更'); return; }
            debugConfirmAborted = false; // 重置调试中止状态
            const wasGenerating = !!node.isGenerating;
            if (!externalRelay && typeof syncAIPromptEditorToNode === 'function') syncAIPromptEditorToNode(nodeId);
            if (!externalRelay && !node.isRelay) saveLastAIParams(node);
            // 执行参数在点击时固定。进度、取消和写回仍使用原画布上的节点。
            const priorRun = latestGeneration.get(node);
            const currentModelRef = (externalRelay && externalRelay.modelOverride)
                ? externalRelay.modelOverride
                : (node.model || localStorage.getItem('ai_model') || aiConfig.defaultModel);
            if (!localAgent.check(currentModelRef, options.remote, 'image')) { notifyRelayFail('模型不可用'); return; }
            const apiConfig = getEffectiveApiConfig(currentModelRef);
            const currentModel = apiConfig.modelId || resolveModelIdForApi(currentModelRef);
            const effectiveKey = apiConfig.apiKey;
            const settings = {
                ...node,
                model: currentModelRef,
                ...(externalRelay ? { imageCount: '1', reverseRefEnabled: false } : {})
            };
            if (settings.reverseRefEnabled) {
                settings.reverseModel ||= localAgent.isLocal(currentModelRef) ? lovartDrawing.reverse(currentModelRef) : getDefaultReverseModel();
            }

            const { inputs, directSources, folders, stillLinked } = generationInputs.capture(node, tab);
            const layout = generationInputs.layout(directSources, inputs);
            const ids = retry?.preview.sourceNodeIds;
            const scope = generationInputs.retryScope(layout, inputs, ids);
            if (ids?.length && !scope) {
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '重试所需的输入已改变，请检查原来的连线');
                return;
            }
            // 反推需要全部有序参考图。单张重试只刷新所选分支和共享输入。
            const uniqueInputFolders = scope && !settings.reverseRefEnabled ? folders.filter(f => scope.required.has(f)) : folders;
            if (uniqueInputFolders.length > 0) {
                const failed = await generationInputs.refreshFolders(uniqueInputFolders);
                if (!stillLinked() || !retryCurrent()) return;
                if (failed) return reportFolderInputFailure(tab, failed);
                const emptyFolder = uniqueInputFolders.find(folderNode => getFolderNodeImageRefs(folderNode).length === 0);
                if (emptyFolder) {
                    CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, `文件夹节点「${emptyFolder.title || '文件夹'}」没有读取到图片`);
                    generationView.redraw(tab, [emptyFolder], { edges: true });
                    return;
                }
            }

            const baseNodePrompt = getPromptDisplayText(normalizeLegacyPromptRefs(settings.prompt ? settings.prompt.trim() : ""));

            if (!retryCurrent()) return;
            if (scope) {
                layout.groups = scope.chosen.map(source => [source]);
            }
            const plan = generationInputs.plan(node, directSources, baseNodePrompt, inputs, retry, layout);
            if (!plan) { notifyRelayFail('输入规划失败'); return; }
            let { basePrompt } = plan;
            let { tasks } = plan;
            if (externalRelay) {
                const extPrompt = String(externalRelay.prompt || '').trim();
                const extRefs = Array.isArray(externalRelay.extraRefs) ? externalRelay.extraRefs.filter(Boolean) : [];
                if (tasks.length === 0) {
                    tasks = [{ prompt: extPrompt, refs: extRefs, sourceNodeIds: [] }];
                } else {
                    const first = tasks[0];
                    const mergedPrompt = [first.prompt, extPrompt].filter(Boolean).join('\n');
                    const mergedRefs = [...(first.refs || []), ...extRefs];
                    tasks = [{ ...first, prompt: mergedPrompt, refs: mergedRefs }];
                }
                basePrompt = [basePrompt, extPrompt].filter(Boolean).join('\n');
            }

            // 反推也可能产生费用，先确认绘图凭据和输出目的地。
            if (!effectiveKey && !localAgent.isLocal(currentModelRef)) {
                const msg = apiConfig.keyError || '请先配置 API KEY';
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, { message: msg, needsApiSettings: tab === CanvasDocument.active });
                notifyRelayFail(msg);
                return;
            }
            const output = generationPreviews.captureOutput(tab, settings, options);
            if (!output) { notifyRelayFail('无法创建预览输出节点'); return; }

            // 5. 反推参考图适配
            const baseRefImages = plan.baseRefImages;
            // 同源工程可有相同图号。在让出页面前绑定原件，不能从后来激活的画布补图。
            const referenceSource = {
                filePath: tab.filePath || '',
                images: new Map()
            };
            const bindReferences = refs => {
                for (const ref of refs) {
                    const id = typeof ref === 'string' ? ref : ref?.imageRef;
                    if (id && tab.imageResources.has(id)) referenceSource.images.set(id, tab.imageResources.get(id));
                }
            };
            for (const task of tasks) bindReferences(task.refs || []);
            const uploadLovart = lovartDrawing.is(currentModelRef) && tasks.some(task => task.refs?.length);
            if (uploadLovart && (!settings.reverseRefEnabled || !baseRefImages.some(Boolean)) &&
                (tab !== CanvasDocument.active || !generationView.confirmLovartUpload())) return;
            if (settings.reverseRefEnabled) {
                const reverseRefs = baseRefImages.filter(Boolean);
                bindReferences(reverseRefs);
                if (reverseRefs.length > 0) {
                    if (!localAgent.check(settings.reverseModel, options.remote, 'reverse', tab)) return;
                    const reverseLocal = localAgent.isLocal(settings.reverseModel);
                    if ((reverseLocal || localAgent.isLocal(currentModelRef)) && settings.reverseModel !== currentModelRef) {
                        if ((uploadLovart && tab !== CanvasDocument.active) || !generationView.confirmMixedChannels(localAgent.name(settings.reverseModel), localAgent.name(currentModelRef), uploadLovart)) return;
                    }
                    CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '正在反推参考图提示词...');
                    const originalPrompt = settings.prompt;
                    const reverseRun = reverseLocal ? generationRuntime.startImageRun(node, tab) : null;
                    try {
                        if (reverseRun) generationView.redraw(tab, [node]);
                        const reversedPrompt = await reverseReferencePromptForNode(settings, reverseRefs, basePrompt || baseNodePrompt,
                            referenceSource, reverseRun?.signal);
                        if (!stillLinked() || reverseRun?.signal.aborted) return;
                        if (!reversedPrompt) throw new Error('反推模型没有返回提示词');
                        tasks = tasks.map(t => ({
                            ...t,
                            prompt: t.prompt ? `${reversedPrompt}\n${t.prompt}` : reversedPrompt
                        }));
                        // 仍按点击时的内容生成，用户随后输入的下一版提示词留在编辑器中。
                        if (node.prompt === originalPrompt) {
                            node.prompt = reversedPrompt;
                            canvasTabs.recordChange(tab);
                            generationView.redraw(tab, [node], { edges: true });
                            CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '已把反推提示词写入绘图输入框');
                        }
                    } catch (error) {
                        if (!stillLinked() || reverseRun?.signal.aborted) return;
                        CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, {
                            message: error?.message || '反推参考图失败', needsApiSettings: tab === CanvasDocument.active && error?.code === 'missing_reverse_key'
                        });
                        if (!reverseRun) generationView.redraw(tab, [node], { edges: true });
                        return;
                    } finally {
                        if (reverseRun) {
                            generationRuntime.closeImageRun(reverseRun);
                            generationView.redraw(tab, [node], { edges: true });
                        }
                    }
                } else if (tasks.every(t => !t.prompt.trim())) {
                    CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '反推参考图已开启，请先连接参考图或输入提示词');
                    return;
                }
            }

            if (tasks.length === 0 || tasks.every(t => !t.prompt)) {
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, "请先在节点输入提示词，或连接上游文本");
                notifyRelayFail('提示词为空');
                return;
            }
            if (!retryCurrent()) { notifyRelayFail('重试目标已变更'); return; }
            // Folder inputs can finish loading after the caller canceled or changed canvases.
            if (externalRelay?.canSubmit && !externalRelay.canSubmit()) {
                notifyRelayFail('转接请求已取消或画布已切换');
                return;
            }
            const previews = generationPreviews.plan(tab, settings, options, tasks, wasGenerating || latestGeneration.get(node) !== priorRun, output);
            if (!previews) { notifyRelayFail('无法规划预览输出'); return; }
            latestGeneration.set(node, {});
            return generationPipeline({ ...previews, node, settings, tab, options, directSources,
                apiConfig, currentModel, currentModelRef, basePrompt, baseRefImages, referenceSource });
        }
