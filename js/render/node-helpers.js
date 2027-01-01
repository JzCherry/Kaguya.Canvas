// === 节点创建与节点辅助函数 ===
        const AUTO_TEXT_NODE_MIN_WIDTH = 240;
        const AUTO_TEXT_NODE_MIN_HEIGHT = 160;
        const AUTO_TEXT_NODE_MAX_WIDTH = 920;
        const AUTO_TEXT_NODE_MAX_HEIGHT = 720;
        const AUTO_TEXT_NODE_TARGET_RATIO = 4 / 3;
        const AUTO_TEXT_NODE_CHROME_WIDTH = 40;
        const AUTO_TEXT_NODE_CHROME_HEIGHT = 66;
        const AUTO_TEXT_NODE_CONTENT_PADDING_X = 12;
        const AUTO_TEXT_NODE_CONTENT_PADDING_Y = 12;
        const AUTO_TEXT_NODE_LINE_HEIGHT = 20;
        const AI_NODE_MIN_WIDTH = 400;
        const AI_NODE_MIN_HEIGHT = 570;
        let autoTextMeasureCanvas = null;

        function clampNumber(value, min, max) {
            return Math.max(min, Math.min(max, value));
        }

        function getAutoTextMeasureContext() {
            if (!autoTextMeasureCanvas && typeof document !== 'undefined') {
                autoTextMeasureCanvas = document.createElement('canvas');
            }
            const ctx = autoTextMeasureCanvas ? autoTextMeasureCanvas.getContext('2d') : null;
            if (ctx) ctx.font = '13px Arial, "Microsoft YaHei", sans-serif';
            return ctx;
        }

        function measureAutoTextWidth(text, ctx) {
            const value = String(text || '');
            if (ctx) return ctx.measureText(value).width;
            let width = 0;
            for (const char of value) {
                width += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(char) ? 13 : 7;
            }
            return width;
        }

        function countWrappedTextLines(text, contentWidth, ctx) {
            const maxWidth = Math.max(24, contentWidth);
            const rawLines = String(text || '').split(/\r?\n/);
            let count = 0;

            rawLines.forEach(rawLine => {
                const line = rawLine || ' ';
                let currentWidth = 0;
                let visualLines = 1;
                for (const char of line) {
                    const charWidth = Math.max(1, measureAutoTextWidth(char, ctx));
                    if (currentWidth > 0 && currentWidth + charWidth > maxWidth) {
                        visualLines++;
                        currentWidth = charWidth;
                    } else {
                        currentWidth += charWidth;
                    }
                }
                count += visualLines;
            });

            return Math.max(1, count);
        }

        function getAdaptiveTextNodeDefaultSize() {
            const baseW = 340;
            const baseH = 300;
            let screenW = 2560;
            if (typeof window !== 'undefined') {
                const winW = Number(window.innerWidth) || 0;
                const scrW = Number(window.screen?.width) || 0;
                screenW = Math.max(winW, scrW) || 2560;
            }
            const ratio = Math.max(0.7, Math.min(1.25, screenW / 2560));
            const width = Math.round((baseW * ratio) / 10) * 10;
            const height = Math.round((baseH * ratio) / 10) * 10;
            return {
                width: Math.max(240, Math.min(420, width)),
                height: Math.max(200, Math.min(380, height))
            };
        }

        function computeAutoTextNodeHeight(text, width, ctx = getAutoTextMeasureContext()) {
            const safeWidth = clampNumber(Number(width) || AUTO_TEXT_NODE_MIN_WIDTH, AUTO_TEXT_NODE_MIN_WIDTH, AUTO_TEXT_NODE_MAX_WIDTH);
            const contentWidth = safeWidth - AUTO_TEXT_NODE_CHROME_WIDTH - AUTO_TEXT_NODE_CONTENT_PADDING_X;
            const lines = countWrappedTextLines(text, contentWidth, ctx);
            const neededHeight = Math.ceil(lines * AUTO_TEXT_NODE_LINE_HEIGHT + AUTO_TEXT_NODE_CHROME_HEIGHT + AUTO_TEXT_NODE_CONTENT_PADDING_Y);
            return clampNumber(neededHeight, AUTO_TEXT_NODE_MIN_HEIGHT, AUTO_TEXT_NODE_MAX_HEIGHT);
        }

        function computeAutoTextNodeSize(text) {
            const ctx = getAutoTextMeasureContext();
            let best = null;

            for (let width = AUTO_TEXT_NODE_MIN_WIDTH; width <= AUTO_TEXT_NODE_MAX_WIDTH; width += 20) {
                const contentWidth = width - AUTO_TEXT_NODE_CHROME_WIDTH - AUTO_TEXT_NODE_CONTENT_PADDING_X;
                const lines = countWrappedTextLines(text, contentWidth, ctx);
                const neededHeight = Math.ceil(lines * AUTO_TEXT_NODE_LINE_HEIGHT + AUTO_TEXT_NODE_CHROME_HEIGHT + AUTO_TEXT_NODE_CONTENT_PADDING_Y);
                const height = clampNumber(neededHeight, AUTO_TEXT_NODE_MIN_HEIGHT, AUTO_TEXT_NODE_MAX_HEIGHT);
                const fits = neededHeight <= AUTO_TEXT_NODE_MAX_HEIGHT;
                const ratioPenalty = Math.abs((width / height) - AUTO_TEXT_NODE_TARGET_RATIO);
                const overflowPenalty = fits ? 0 : 1000 + (neededHeight - AUTO_TEXT_NODE_MAX_HEIGHT);
                const areaPenalty = (width * height) / 1000000;
                const score = overflowPenalty + ratioPenalty + areaPenalty;

                if (!best || score < best.score) {
                    best = { width, height, score };
                }
            }

            return best || { width: AUTO_TEXT_NODE_MIN_WIDTH, height: AUTO_TEXT_NODE_MIN_HEIGHT };
        }

        function buildCanvasNode(options) {
            const isRelayNode = options.type === 'relay' || options.isRelay === true;
            const effectiveType = isRelayNode ? 'ai' : options.type;
            const newNodeId = 'node_' + Math.random().toString(36).substr(2, 9);
            const lastAIParams = effectiveType === 'ai' ? getLastAIParams() : {};
            const lastProcessorParams = effectiveType === 'imageProcessor' && typeof getImageProcessorPreset === 'function'
                ? (getImageProcessorPreset() || {})
                : {};
            let actualContent = options.content || '';
            let actualPlaceholder = '';
            let actualWidth = options.width;
            let actualHeight = options.height;

            if (effectiveType === 'ai') {
                const rememberedWidth = Number(lastAIParams.width) || 0;
                const rememberedHeight = Number(lastAIParams.height) || 0;
                if (!actualWidth && rememberedWidth > 0) actualWidth = Math.max(AI_NODE_MIN_WIDTH, rememberedWidth);
                if (!actualHeight && rememberedHeight > 0) actualHeight = Math.max(AI_NODE_MIN_HEIGHT, rememberedHeight);
                if (isRelayNode) {
                    actualHeight = Math.max(actualHeight || 690, 690);
                }
            }

            if (effectiveType === 'text') {
                // 来自菜单的默认文本 → 变成 placeholder
                if (options.fromMenu && actualContent && !options._keepContent) {
                    actualPlaceholder = actualContent;
                    actualContent = '';
                }
                // 粘贴/拖入的文本 → 自动计算大小
                if (options._autoSize && actualContent) {
                    const autoSize = computeAutoTextNodeSize(actualContent);
                    actualWidth = autoSize.width;
                    actualHeight = autoSize.height;
                } else if (!actualWidth || !actualHeight) {
                    const adaptiveSize = getAdaptiveTextNodeDefaultSize();
                    if (!actualWidth) actualWidth = adaptiveSize.width;
                    if (!actualHeight) actualHeight = adaptiveSize.height;
                }
            }

            const definition = NodeRegistry.get(effectiveType);
            const [width, height] = NodeRegistry.sizeFor(effectiveType);
            let relayData = {};
            if (isRelayNode) {
                const usedPorts = new Set(
                    (Array.isArray(state?.nodes) ? state.nodes : [])
                        .filter(n => n && n.isRelay && Number.isFinite(Number(n.relayPort)))
                        .map(n => Number(n.relayPort))
                );
                let defaultPort = Number(options.relayPort);
                if (!Number.isFinite(defaultPort) || defaultPort < 1024 || defaultPort > 65535) {
                    defaultPort = 8188;
                    while (usedPorts.has(defaultPort) && defaultPort < 65535) defaultPort++;
                }
                relayData = {
                    isRelay: true,
                    relayEnabled: options.relayEnabled !== false,
                    relayPort: defaultPort,
                    relayInpaintStrategy: options.relayInpaintStrategy || 'dual',
                    relayWrapPrompt: options.relayWrapPrompt !== false,
                    relayFollowExternalModel: !!options.relayFollowExternalModel
                };
            }
            return {
                id: newNodeId, x: options.x, y: options.y,
                title: options.title || (isRelayNode ? '转接' : '新节点'), type: effectiveType || 'default', content: actualContent, thumb: options.thumb || '', fullImage: options.fullImage || options.original || '',
                placeholder: actualPlaceholder,
                origW: options.origW || null, origH: options.origH || null,
                imageRef: options.imageRef || '',
                workspaceId: options.workspaceId || '',
                sourceKind: options.sourceKind || '',
                sourceQuality: options.sourceQuality || '',
                sourceMime: options.sourceMime || options.mimeType || '',
                sourceBytes: Number(options.sourceBytes || options.bytes || 0) || 0,
                filename: options.filename || '',
                originalFilename: options.originalFilename || options.filename || '',
                customFilename: options.customFilename || '',
                imageAutoFitSignature: options.imageAutoFitSignature || '',
                debugNode: !!options.debugNode,
                debugFilename: options.debugFilename || '',
                width: actualWidth || width,
                height: actualHeight || height,
                ...definition?.createDefaultData(options, effectiveType === 'imageProcessor' ? lastProcessorParams : lastAIParams),
                ...relayData
            };
        }

        function createNode(options) {
            const newNode = buildCanvasNode(options);
            const newNodeId = newNode.id;
            const links = [];
            const { pendingEdgeStartId, pendingEdgeStartPort, wasShiftDown } = state.menu;
            if (pendingEdgeStartId && options.fromMenu && !options.fromAutoChain) {
                const port = pendingEdgeStartPort || 'output';
                const sources = wasShiftDown && state.selectedNodes.has(pendingEdgeStartId)
                    ? state.selectedNodes : [pendingEdgeStartId];
                for (const id of sources) {
                    links.push(port === 'input'
                        ? { source: newNodeId, target: id, sourcePort: 'output', targetPort: 'input' }
                        : { source: id, target: newNodeId, sourcePort: port, targetPort: 'input' });
                }
            }
            const added = insertCanvasGraph([newNode], links);
            if (added.length) markCanvasDependenciesDirty([], added);
            window.invalidateEdgePortSizeCache?.(newNodeId);
            window.KaguyaMotion?.markNodeCreated?.(newNodeId);
            commitCanvasEdit({ changedNodeIds: [newNodeId], historyGroup: options.historyGroup }, {
                nodes: !options.deferRender, edges: !options.deferRender, record: !options.fromAutoChain
            });
            if (newNode.type === 'ai' && !newNode.isRelay) saveLastAIParams(newNode);
            if (newNode.isRelay) window.syncComfyRelayWithHost?.(true);
            return newNodeId;
        }

        function remapReferenceOrder(node, idMapping) {
            if (Array.isArray(node.sourceNodeIds)) {
                node.sourceNodeIds = node.sourceNodeIds.map(id => Object.hasOwn(idMapping, id) ? idMapping[id] : id);
            }
            if (!Array.isArray(node.orderedRefImages)) return;
            node.orderedRefImages = node.orderedRefImages.filter(ref => {
                const key = ref.type === 'parallel-ref' ? 'parallelNodeId' : ref.type === 'folder-image' ? 'folderNodeId' : 'nodeId';
                if (!Object.hasOwn(idMapping, ref[key])) return false;
                ref[key] = idMapping[ref[key]];
                return true;
            });
        }

        // 手工复制产生独立作品。历史快照共享的只读笔画和嵌套结果也要隔离。
        function duplicateNodeData(node) {
            const copy = cloneSingleNode(node);
            for (const key of ['messages', 'strokes', 'imageSketch', 'results', 'processorResults']) {
                if (node[key]) copy[key] = structuredClone(node[key]);
            }
            return copy;
        }

        function cloneNodesAndEdges(nodeIdsToClone, offsetX = 0, offsetY = 0) {
            const idMapping = {}; const newNodes = [];
            nodeIdsToClone.forEach(id => {
                const original = state.nodes.find(n => n.id === id);
                if (original) {
                    const newId = 'node_' + Math.random().toString(36).substr(2, 9);
                    idMapping[id] = newId;
                    
                    const clonedNode = {
                        ...duplicateNodeData(window.detachedWorkspaceNode(original)),
                        id: newId, 
                        x: original.x + offsetX, 
                        y: original.y + offsetY, 
                        isGenerating: false,
                        activeGenerationCount: 0,
                        activeGenerationTokens: null,
                        activeGenerationTargets: null,
                        regeneratingSlots: null,
                        downloadStatuses: null,
                            retryStatusText: '',
                        retryStatuses: null
                    };


                    newNodes.push(clonedNode);
                }
            });
            newNodes.forEach(n => {
                remapReferenceOrder(n, idMapping);
                if (n.groupId) {
                    if (idMapping[n.groupId]) {
                        n.groupId = idMapping[n.groupId];
                    } else {
                        delete n.groupId;
                    }
                }
            });
            const newEdges = [];
            state.edges.forEach(edge => {
                if (idMapping[edge.source] && idMapping[edge.target]) {
                    newEdges.push({ source: idMapping[edge.source], target: idMapping[edge.target], sourcePort: edge.sourcePort, targetPort: edge.targetPort });
                }
            });
            return { newNodes, newEdges, idMapping };
        }

        function getNodeBounds(nodeId) {
            const node = state.nodes.find(n => n.id === nodeId);
            if (!node) return { x: 0, y: 0, w: 200, h: 150, right: 200, bottom: 150, cx: 100, cy: 75 };

            if (node.type === 'group') {
                const children = state.nodes.filter(n => n.groupId === node.id);
                if (children.length > 0) {
                    const minX = Math.min(...children.map(n => n.x));
                    const minY = Math.min(...children.map(n => n.y));
                    const maxX = Math.max(...children.map(n => {
                        const childW = Number(n.width) || (n.type === 'ai' ? 560 : (n.type === 'chat' ? 500 : (n.type === 'preview' ? 380 : 200)));
                        return n.x + childW;
                    }));
                    const maxY = Math.max(...children.map(n => {
                        const childH = Number(n.height) || (n.type === 'ai' ? 570 : (n.type === 'chat' ? 460 : (n.type === 'preview' ? 300 : 150)));
                        return n.y + childH;
                    }));
                    const PADDING = 20;
                    const gx = minX - PADDING;
                    const gy = minY - PADDING;
                    const gw = maxX - minX + PADDING * 2;
                    const gh = maxY - minY + PADDING * 2;
                    return { x: gx, y: gy, w: gw, h: gh, right: gx + gw, bottom: gy + gh, cx: gx + gw / 2, cy: gy + gh / 2 };
                }
            }

            const fallbackSizes = {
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
            const fallback = fallbackSizes[node.type] || { w: 200, h: 150 };
            const el = document.getElementById(node.id);
            const measuredW = (el && el.offsetWidth > 0) ? el.offsetWidth : null;
            const measuredH = (el && el.offsetHeight > 0) ? el.offsetHeight : null;
            const w = measuredW || Number(node.width) || fallback.w;
            const h = measuredH || Number(node.height) || fallback.h;
            return { x: node.x, y: node.y, w, h, right: node.x + w, bottom: node.y + h, cx: node.x + w / 2, cy: node.y + h / 2 };
        }
        function stepSelectValue(selectEl, step) {
            if (!selectEl || !selectEl.options || selectEl.options.length === 0) return;
            const options = Array.from(selectEl.options).filter(option => !option.disabled);
            if (options.length <= 1) return;
            const currentIndex = options.findIndex(option => option.value === selectEl.value);
            const safeIndex = currentIndex >= 0 ? currentIndex : 0;
            const nextIndex = (safeIndex + step + options.length) % options.length;
            if (options[nextIndex].value === selectEl.value) return;
            selectEl.value = options[nextIndex].value;
            selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        }
        function cycleNodeModel(nodeId, step) {
            const node = state.nodes.find(n => n.id === nodeId);
            if (!node) return;
            const nodeType = node.type === 'ai' ? 'image' : 'chat';
            if (localAgent.isLocal(node.model)) return;
            const models = getAllModels().filter(m => m.type === nodeType);
            if (models.length <= 1) return;
            let currentIndex = models.findIndex(m => m.id === node.model);
            if (currentIndex < 0) currentIndex = 0;
            const nextModel = models[(currentIndex + step + models.length) % models.length];
            if (!nextModel || nextModel.id === node.model) return;
            node.model = nextModel.id;
            if (node.type === 'ai') saveLastAIParams(node);
            markNodeDirty(nodeId);
            commitCanvasEdit({}, { edges: true, align: true });
        }

        const KAGUYA_NODES_CLIPBOARD_KEY = 'kaguya_clipboard_canvas_nodes';
        const KAGUYA_NODES_CLIPBOARD_PREFIX = '<!-- KAGUYA_CANVAS_NODES -->\n';
        let inMemoryNodesClipboard = null;

        let pendingClipboard = null;
        window.isCanvasClipboardPending = () => !!pendingClipboard;

        // 一次快捷键复制同时生成两种内容。画布标签共享节点快照，系统只能由一个写入者接管。
        const canvasCopySession = (() => {
            let sequence = 0;
            let preferNodes = false;
            const release = () => { preferNodes = false; };
            window.addEventListener('blur', release);
            window.addEventListener('copy', release);
            window.addEventListener('cut', release);
            return {
                begin(nodes) {
                    preferNodes = nodes;
                    const id = ++sequence;
                    return () => id === sequence;
                },
                prefersNodes: () => preferNodes,
                release
            };
        })();

        // 剪贴板属于整页。复制时就固定来源，粘贴时不能按原编号去目标画布里碰运气。
        async function clipboardImage(item, output, fromCanvas) {
            const ref = item.imageRef;
            const fields = [output, 'fullImage', 'original', 'originalUrl', 'url'];
            const inline = fields.map(key => item[key]).find(value =>
                typeof value === 'string' && /^data:image\//i.test(value) && value !== item.thumb);
            let original = inline;
            if (ref && fromCanvas) {
                const blob = await window.readWorkspaceOriginal(ref);
                if (blob?.size && blob.type.startsWith('image/')) original = await blobToDataUrl(blob);
            }
            if (!original && fromCanvas) {
                const url = fields.map(key => item[key]).find(value => typeof value === 'string' && value.startsWith('blob:'));
                if (url) {
                    const response = await fetch(url);
                    if (response.ok) original = await blobToDataUrl(await response.blob());
                }
            }
            if (!original && fromCanvas) {
                const cached = fields.map(field => window.imageBlobCache?.get(item[field])).find(blob => blob instanceof Blob);
                if (cached) original = await blobToDataUrl(cached);
            }
            const hasSource = ref || fields.some(field => item[field]);
            for (const field of [...fields, 'imageRef', 'headers', 'tempPath', 'archiveSourcePath',
                'localPath', 'sourcePath', 'filePath', 'localFilePath', 'tempUrl']) delete item[field];
            if (hasSource && !original) throw new Error('复制内容缺少原图，请在原画布重新复制');
            if (original) item[output] = original;
        }

        async function sanitizeNodeForClipboard(node, fromCanvas = false) {
            const snapshot = JSON.parse(JSON.stringify(window.detachedWorkspaceNode(node)));
            const jobs = [];
            if (snapshot.type === 'imageProcessor' && Array.isArray(snapshot.processorResults)) {
                for (const item of snapshot.processorResults) {
                    if (item && typeof item === 'object') jobs.push(clipboardImage(item, 'url', fromCanvas));
                }
            }
            if (snapshot.type === 'preview' && Array.isArray(snapshot.results)) {
                for (const item of snapshot.results) {
                    if (item?.type === 'image') jobs.push(clipboardImage(item, 'url', fromCanvas));
                }
            } else {
                const output = NodeRegistry.outputFor(snapshot)?.url ||
                    (['image', 'sketch', 'compare'].includes(snapshot.type) ? 'fullImage' : '');
                if (output) {
                    if (!snapshot[output] && typeof snapshot.content === 'string' && snapshot.content.startsWith('data:image/') &&
                        snapshot.content !== snapshot.thumb) snapshot[output] = snapshot.content;
                    jobs.push(clipboardImage(snapshot, output, fromCanvas));
                }
            }
            await Promise.all(jobs);
            const clean = await window.prepareSharedNode(snapshot);
            if (['image','sketch'].includes(clean.type)) clean.content = clean.thumb || clean.fullImage || '';
            clean.isGenerating = false;
            return clean;
        }

        function getNodesToCopyList(targetNodeIds) {
            const rawIds = targetNodeIds 
                ? (Array.isArray(targetNodeIds) ? targetNodeIds : Array.from(targetNodeIds))
                : Array.from(state.selectedNodes || []);
            if (rawIds.length === 0) return [];

            const idSet = new Set(rawIds);
            rawIds.forEach(id => {
                const node = state.nodes.find(n => n.id === id);
                if (node && node.type === 'group') {
                    state.nodes.forEach(n => {
                        if (n.groupId === node.id) idSet.add(n.id);
                    });
                }
            });
            return Array.from(idSet).map(id => state.nodes.find(n => n.id === id)).filter(Boolean);
        }

        async function copySelectedNodesPackage(targetNodeIds, options = {}) {
            const nodes = getNodesToCopyList(targetNodeIds);
            if (nodes.length === 0) {
                if (!options.silent) showToast('请先在画布中选中要复制的节点');
                return false;
            }

            const idSet = new Set(nodes.map(n => n.id));
            const isCurrent = options.isCurrent || canvasCopySession.begin(true);
            const snapshot = Promise.all(nodes.map(node => sanitizeNodeForClipboard(node, true)));

            const internalEdges = (state.edges || []).filter(e => idSet.has(e.source) && idSet.has(e.target)).map(e => ({
                source: e.source,
                target: e.target,
                sourcePort: e.sourcePort || 'output',
                targetPort: e.targetPort || 'input'
            }));

            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            nodes.forEach(n => {
                const b = typeof getNodeBounds === 'function' ? getNodeBounds(n.id) : { x: n.x, y: n.y, right: n.x + 200, bottom: n.y + 150 };
                if (b.x < minX) minX = b.x;
                if (b.y < minY) minY = b.y;
                if (b.right > maxX) maxX = b.right;
                if (b.bottom > maxY) maxY = b.bottom;
            });
            if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 200; maxY = 150; }

            let clonedNodes;
            pendingClipboard = snapshot;
            try { clonedNodes = await snapshot; }
            catch (error) {
                if (isCurrent()) {
                    canvasCopySession.release();
                    inMemoryNodesClipboard = window.__kaguyaNodesClipboardMemory = null;
                    if (!options.internal) {
                        try { localStorage.removeItem(KAGUYA_NODES_CLIPBOARD_KEY); } catch {}
                    }
                    showToast(error.message || '节点复制失败');
                }
                return false;
            } finally {
                if (pendingClipboard === snapshot) pendingClipboard = null;
            }
            if (!isCurrent()) return false;
            const payload = {
                type: 'kaguya-canvas-nodes',
                version: 1,
                sourceApp: 'Kaguya.Canvas',
                timestamp: Date.now(),
                nodes: clonedNodes,
                edges: internalEdges,
                bounds: { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY }
            };

            inMemoryNodesClipboard = payload;
            window.__kaguyaNodesClipboardMemory = inMemoryNodesClipboard;
            // 图片已占用系统剪贴板时，节点只留在本窗口，不写入系统文本或共享站点缓存。
            if (options.internal) return true;

            const jsonStr = JSON.stringify(payload);
            try {
                localStorage.removeItem(KAGUYA_NODES_CLIPBOARD_KEY);
                if (jsonStr.length < 1024 * 1024) localStorage.setItem(KAGUYA_NODES_CLIPBOARD_KEY, jsonStr);
            } catch (e) {
                console.warn('写入 localStorage 节点剪贴板失败:', e);
            }

            try {
                await navigator.clipboard.writeText(KAGUYA_NODES_CLIPBOARD_PREFIX + jsonStr);
            } catch {
                if (isCurrent()) showToast('系统剪贴板不可用，已保留画布内的副本');
                return true;
            }
            if (!isCurrent()) return false;

            if (!options.silent) {
                const edgeText = internalEdges.length > 0 ? `（含 ${internalEdges.length} 条连线）` : '';
                showToast(`已复制 ${clonedNodes.length} 个节点${edgeText}`);
            }
            return true;
        }

        function parseCanvasNodesPayload(text) {
            if (!text || typeof text !== 'string') return null;
            let raw = text.trim();
            if (raw.startsWith(KAGUYA_NODES_CLIPBOARD_PREFIX.trim())) {
                raw = raw.slice(KAGUYA_NODES_CLIPBOARD_PREFIX.trim().length).trim();
            }
            try {
                const data = JSON.parse(raw);
                if (data && data.type === 'kaguya-canvas-nodes' && Array.isArray(data.nodes) && data.nodes.length > 0) {
                    return data;
                }
            } catch (e) {}
            return null;
        }

        function hasCanvasNodesClipboardData() {
            if (inMemoryNodesClipboard && inMemoryNodesClipboard.nodes && inMemoryNodesClipboard.nodes.length > 0) return true;
            if (window.__kaguyaNodesClipboardMemory && window.__kaguyaNodesClipboardMemory.nodes) return true;
            try {
                const cached = localStorage.getItem(KAGUYA_NODES_CLIPBOARD_KEY);
                return !!parseCanvasNodesPayload(cached);
            } catch (e) {
                return false;
            }
        }

        async function getCanvasNodesClipboardPayload() {
            // 优先读取系统剪贴板文本，确保从其他画布窗口复制节点回来时不会被本窗口旧内存缓存遮挡
            if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
                try {
                    const clipboardPromise = navigator.clipboard.readText();
                    const timeoutPromise = new Promise(resolve => setTimeout(() => resolve(''), 120));
                    const text = await Promise.race([clipboardPromise, timeoutPromise]);
                    const parsed = parseCanvasNodesPayload(text);
                    if (parsed) return parsed;
                } catch (e) {}
            }

            if (inMemoryNodesClipboard && inMemoryNodesClipboard.nodes) {
                return JSON.parse(JSON.stringify(inMemoryNodesClipboard));
            }
            if (window.__kaguyaNodesClipboardMemory && window.__kaguyaNodesClipboardMemory.nodes) {
                return JSON.parse(JSON.stringify(window.__kaguyaNodesClipboardMemory));
            }

            try {
                const cached = localStorage.getItem(KAGUYA_NODES_CLIPBOARD_KEY);
                const parsed = parseCanvasNodesPayload(cached);
                if (parsed) return parsed;
            } catch (e) {}

            return null;
        }

        async function pasteNodesPackage(options = {}) {
            const owner = window.canvasTabs?.getActiveTab?.();
            const view = owner?.viewToken;
            const active = () => owner === window.canvasTabs?.getActiveTab?.() && view === owner?.viewToken;
            const internal = !options.payload && (options.internal || canvasCopySession.prefersNodes());
            if (!options.payload && pendingClipboard) {
                const snapshot = pendingClipboard;
                try {
                    const nodes = await snapshot;
                    if (nodes !== inMemoryNodesClipboard?.nodes || pendingClipboard) return false;
                } catch { return false; }
            }
            const payload = options.payload || (internal ? inMemoryNodesClipboard : await getCanvasNodesClipboardPayload());
            if (!active()) return false;
            if (!payload || !Array.isArray(payload.nodes) || payload.nodes.length === 0) {
                showToast('剪贴板中没有可粘贴的节点');
                return false;
            }

            let targetX = options.targetX;
            let targetY = options.targetY;
            if (targetX == null || targetY == null) {
                const mouseX = window.currentMouseX;
                const mouseY = window.currentMouseY;
                const isMouseInWindow = typeof mouseX === 'number' && typeof mouseY === 'number' &&
                    Number.isFinite(mouseX) && Number.isFinite(mouseY) &&
                    mouseX >= 0 && mouseX <= window.innerWidth &&
                    mouseY >= 0 && mouseY <= window.innerHeight;
                if (isMouseInWindow && typeof screenToWorld === 'function') {
                    const mouseWorld = screenToWorld(mouseX, mouseY);
                    targetX = mouseWorld.x;
                    targetY = mouseWorld.y;
                } else {
                    const screenCenter = typeof screenToWorld === 'function' 
                        ? screenToWorld(window.innerWidth / 2, window.innerHeight / 2)
                        : { x: 0, y: 0 };
                    targetX = screenCenter.x;
                    targetY = screenCenter.y;
                }
            }

            const baseMinX = payload.bounds?.minX ?? payload.nodes[0].x;
            const baseMinY = payload.bounds?.minY ?? payload.nodes[0].y;
            const offsetX = targetX - baseMinX;
            const offsetY = targetY - baseMinY;

            const idMapping = {};
            const newNodes = [];

            let portable;
            try {
                portable = await Promise.all(payload.nodes.map(node => sanitizeNodeForClipboard(node)));
            } catch (error) {
                showToast(error.message || '不能读取复制内容');
                return false;
            }
            if (!active()) return false;
            portable.forEach(original => {
                const newId = 'node_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now().toString(36).substr(4);
                idMapping[original.id] = newId;

                const cloned = {
                    ...duplicateNodeData(original),
                    id: newId,
                    x: Math.round(original.x + offsetX),
                    y: Math.round(original.y + offsetY),
                    isGenerating: false
                };


                newNodes.push(cloned);
            });

            newNodes.forEach(n => {
                remapReferenceOrder(n, idMapping);
                if (n.groupId) {
                    if (idMapping[n.groupId]) {
                        n.groupId = idMapping[n.groupId];
                    } else {
                        delete n.groupId;
                    }
                }
            });

            const newEdges = [];
            (payload.edges || []).forEach(edge => {
                if (idMapping[edge.source] && idMapping[edge.target]) {
                    newEdges.push({
                        source: idMapping[edge.source],
                        target: idMapping[edge.target],
                        sourcePort: edge.sourcePort || 'output',
                        targetPort: edge.targetPort || 'input'
                    });
                }
            });

            insertCanvasGraph(newNodes, newEdges, { selection: newNodes.map(n => n.id) });

            if (typeof window.hydrateWorkspaceNodeResourceUrls === 'function') {
                try { window.hydrateWorkspaceNodeResourceUrls(newNodes); } catch (e) {}
            }


            commitCanvasEdit({}, { edges: true, align: true });

            const edgeText = newEdges.length > 0 ? `（含 ${newEdges.length} 条连线）` : '';
            showToast(`已粘贴 ${newNodes.length} 个节点${edgeText}`);
            return true;
        }

window.buildCanvasNode = buildCanvasNode;
window.createNode = createNode;
window.getAdaptiveTextNodeDefaultSize = getAdaptiveTextNodeDefaultSize;
window.computeAutoTextNodeSize = computeAutoTextNodeSize;
window.computeAutoTextNodeHeight = computeAutoTextNodeHeight;
window.cloneNodesAndEdges = cloneNodesAndEdges;
window.getNodeBounds = getNodeBounds;
window.stepSelectValue = stepSelectValue;
window.cycleNodeModel = cycleNodeModel;
window.copySelectedNodesPackage = copySelectedNodesPackage;
window.hasCanvasNodesClipboardData = hasCanvasNodesClipboardData;
window.getCanvasNodesClipboardPayload = getCanvasNodesClipboardPayload;
window.pasteNodesPackage = pasteNodesPackage;
window.parseCanvasNodesPayload = parseCanvasNodesPayload;

