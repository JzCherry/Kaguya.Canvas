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

        function createNode(options) {
            const newNodeId = 'node_' + Math.random().toString(36).substr(2, 9);
            const lastAIParams = options.type === 'ai' ? getLastAIParams() : {};
            const lastProcessorParams = options.type === 'imageProcessor' && typeof getImageProcessorPreset === 'function'
                ? (getImageProcessorPreset() || {})
                : {};
            let actualContent = options.content || '';
            let actualPlaceholder = '';
            let actualWidth = options.width;
            let actualHeight = options.height;
            const defaultWidths = { text: 340, ai: 560, preview: 380, chat: 520, parallel: 200, folder: 340, compare: 400, crop: 420, stitch: 360, imageProcessor: 760, sketch: 320, camera: 360 };
            const defaultHeights = { text: 300, ai: 570, preview: 300, chat: 480, parallel: 180, folder: 200, compare: 340, crop: 390, stitch: 310, imageProcessor: 460, sketch: 240, camera: 730 };

            if (options.type === 'ai') {
                const rememberedWidth = Number(lastAIParams.width) || 0;
                const rememberedHeight = Number(lastAIParams.height) || 0;
                if (!actualWidth && rememberedWidth > 0) actualWidth = Math.max(AI_NODE_MIN_WIDTH, rememberedWidth);
                if (!actualHeight && rememberedHeight > 0) actualHeight = Math.max(AI_NODE_MIN_HEIGHT, rememberedHeight);
            }

            if (options.type === 'text') {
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

            const defaultChatModel = (options.type === 'chat' && typeof getDefaultReverseModel === 'function')
                ? (localStorage.getItem('chat_model') || getDefaultReverseModel() || aiConfig.defaultModel)
                : (lastAIParams.model || aiConfig.defaultModel);

            const newNode = {
                id: newNodeId, x: options.x, y: options.y,
                title: options.title || '新节点', type: options.type || 'default', content: actualContent, thumb: options.thumb || '', fullImage: options.fullImage || options.original || '',
                placeholder: actualPlaceholder,
                origW: options.origW || null, origH: options.origH || null, 
                prompt: options.prompt || '',
                chatDraft: options.chatDraft || '',
                model: options.model || defaultChatModel,
                aspectRatio: options.aspectRatio || lastAIParams.aspectRatio || 'Auto',
                imageSize: options.imageSize || lastAIParams.imageSize || 'Auto',
                imageCount: options.imageCount || lastAIParams.imageCount || '1',
                imageFormat: options.imageFormat || lastAIParams.imageFormat || 'png',
                transparentBg: options.transparentBg != null ? options.transparentBg : !!lastAIParams.transparentBg,
                imageModeration: options.imageModeration || lastAIParams.imageModeration || 'auto',
                generationMode: options.generationMode || lastAIParams.generationMode || 'async',
                imageQuality: options.imageQuality || lastAIParams.imageQuality || 'auto',
                thinking: options.thinking || lastAIParams.thinking || 'medium',
                grounding: options.grounding || lastAIParams.grounding || 'off',
                reverseRefEnabled: options.reverseRefEnabled != null ? !!options.reverseRefEnabled : !!lastAIParams.reverseRefEnabled,
                compressRefEnabled: options.compressRefEnabled != null ? !!options.compressRefEnabled : !!lastAIParams.compressRefEnabled,
                reverseModel: options.reverseModel || lastAIParams.reverseModel || '',
                reversePrompt: options.reversePrompt || lastAIParams.reversePrompt || window.DEFAULT_REVERSE_REF_PROMPT || '',
                folderPath: options.folderPath || '',
                includeSubfolders: !!options.includeSubfolders,
                folderImages: options.folderImages || [],
                folderImageCount: options.folderImageCount || 0,
                folderStatus: options.folderStatus || '',
                folderError: options.folderError || '',
                cropMode: options.cropMode || 'rect',
                cropRect: options.cropRect || null,
                cropBrushPaths: options.cropBrushPaths || [],
                cropBrushEraserPaths: options.cropBrushEraserPaths || [],
                cropBrushTool: options.cropBrushTool || 'brush',
                cropBrushSize: options.cropBrushSize || 42,
                cropEraserSize: options.cropEraserSize || 42,
                cropBrushForceSquare: !!options.cropBrushForceSquare,
                cropResultUrl: options.cropResultUrl || '',
                cropMeta: options.cropMeta || null,
                stitchResultUrl: options.stitchResultUrl || '',
                stitchStatus: options.stitchStatus || '',
                stitchFeatherRadius: options.stitchFeatherRadius || 0,
                processorFormat: (typeof normalizeImageProcessorFormat === 'function' ? normalizeImageProcessorFormat(options.processorFormat || lastProcessorParams.processorFormat || 'keep') : (options.processorFormat || lastProcessorParams.processorFormat || 'keep')),
                processorResizeEnabled: options.processorResizeEnabled != null ? !!options.processorResizeEnabled : !!lastProcessorParams.processorResizeEnabled,
                processorAspectMode: options.processorAspectMode || lastProcessorParams.processorAspectMode || 'original',
                processorWidth: options.processorWidth || lastProcessorParams.processorWidth || '',
                processorHeight: options.processorHeight || lastProcessorParams.processorHeight || '',
                processorQualityEnabled: options.processorQualityEnabled != null ? !!options.processorQualityEnabled : !!lastProcessorParams.processorQualityEnabled,
                processorQuality: options.processorQuality || lastProcessorParams.processorQuality || 100,
                processorMaxSizeEnabled: options.processorMaxSizeEnabled != null ? !!options.processorMaxSizeEnabled : !!lastProcessorParams.processorMaxSizeEnabled,
                processorMaxSizeValue: options.processorMaxSizeValue || options.processorMaxSizeKb || lastProcessorParams.processorMaxSizeValue || lastProcessorParams.processorMaxSizeKb || 1,
                processorMaxSizeKb: options.processorMaxSizeValue || options.processorMaxSizeKb || lastProcessorParams.processorMaxSizeValue || lastProcessorParams.processorMaxSizeKb || 1,
                processorMaxSizeUnit: options.processorMaxSizeUnit || lastProcessorParams.processorMaxSizeUnit || 'MB',
                processorResultUrl: options.processorResultUrl || '',
                processorResultThumb: options.processorResultThumb || '',
                processorResultOrigW: options.processorResultOrigW || null,
                processorResultOrigH: options.processorResultOrigH || null,
                processorResultBytes: options.processorResultBytes || 0,
                swapInputs: !!options.swapInputs,
                processorResultMime: options.processorResultMime || '',
                processorResultFilename: options.processorResultFilename || '',
                processorResults: options.processorResults || [],
                processorResultCodec: options.processorResultCodec || '',
                processorStatus: options.processorStatus || '请从左侧连接图片',
                processorSourceSignature: options.processorSourceSignature || '',
                processorBusy: !!options.processorBusy,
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
                results: options.results || [], isGenerating: false, orderedRefImages: null,
                debugNode: !!options.debugNode,
                debugFilename: options.debugFilename || '',
                previewMode: options.previewMode || 'grid', activePreviewIndex: options.activePreviewIndex ?? null,
                width: actualWidth || defaultWidths[options.type] || 220,
                height: actualHeight || defaultHeights[options.type] || 150
            };

            if (options.type === 'chat') {
                newNode.messages = [];
                newNode.historyCount = 3;
            }

            if (options.type === 'sketch') {
                newNode.canvasW = Number(options.canvasW) || 1280;
                newNode.canvasH = Number(options.canvasH) || 800;
                newNode.bgColor = options.bgColor || '#ffffff';
                newNode.strokes = Array.isArray(options.strokes) ? options.strokes : [];
                newNode.imageSketch = options.imageSketch || null;
            }

            if (options.type === 'camera') {
                newNode.yaw = options.yaw != null ? options.yaw : 45;
                newNode.pitch = options.pitch != null ? options.pitch : 28;
                newNode.roll = options.roll != null ? options.roll : 0;
                newNode.distance = options.distance || 'medium';
                newNode.focalLength = options.focalLength || 'standard';
                newNode.targetMode = options.targetMode || 'universal';
                newNode.lightingQuality = options.lightingQuality !== false;
                newNode.passthroughReferenceImage = options.passthroughReferenceImage != null
                    ? !!options.passthroughReferenceImage
                    : (typeof getCameraPassthroughMemory === 'function' ? getCameraPassthroughMemory() : true);
                newNode.generatedPrompt = options.generatedPrompt || '';
            }

            state.nodes.push(newNode);
            markNodeDirty(newNodeId);
            
            if (state.menu.pendingEdgeStartId && options.fromMenu && !options.fromAutoChain) {
                const sPort = state.menu.pendingEdgeStartPort || 'output';
                if (state.menu.wasShiftDown && state.selectedNodes.has(state.menu.pendingEdgeStartId)) {
                    state.selectedNodes.forEach(selectedId => {
                        const selNode = state.nodes.find(n => n.id === selectedId);
                        if (sPort === 'input') {
                            state.edges.push({ source: newNodeId, target: selectedId, sourcePort: 'output', targetPort: 'input' });
                        } else {
                            state.edges.push({ source: selectedId, target: newNodeId, sourcePort: sPort, targetPort: 'input' });
                        }
                    });
                } else {
                    if (sPort === 'input') {
                        state.edges.push({ source: newNodeId, target: state.menu.pendingEdgeStartId, sourcePort: 'output', targetPort: 'input' });
                    } else {
                        state.edges.push({ source: state.menu.pendingEdgeStartId, target: newNodeId, sourcePort: sPort, targetPort: 'input' });
                    }
                }
            }
            if (!options.deferRender) {
                renderNodes(); renderEdges();
            }
            if (options.type === 'ai') saveLastAIParams(newNode);
            if (!options.fromAutoChain) recordHistory({ changedNodeIds: [newNodeId] });
            return newNodeId;
        }

        function cloneNodesAndEdges(nodeIdsToClone, offsetX = 0, offsetY = 0) {
            const idMapping = {}; const newNodes = [];
            nodeIdsToClone.forEach(id => {
                const original = state.nodes.find(n => n.id === id);
                if (original) {
                    const newId = 'node_' + Math.random().toString(36).substr(2, 9);
                    idMapping[id] = newId;
                    
                    // 进行深拷贝以防敏感属性（如对话消息列表、手绘笔画轨迹、裁切框配置）共享引用引起状态错乱
                    const safeDeepClone = (v) => (v && typeof v === 'object') ? JSON.parse(JSON.stringify(v)) : v;
                    const clonedMessages = original.messages ? safeDeepClone(original.messages) : undefined;
                    const clonedStrokes = original.strokes ? safeDeepClone(original.strokes) : undefined;
                    const clonedResults = original.results ? safeDeepClone(original.results) : undefined;

                    const clonedNode = { 
                        ...original, 
                        id: newId, 
                        x: original.x + offsetX, 
                        y: original.y + offsetY, 
                        isGenerating: false,
                        activeGenerationCount: 0,
                        activeGenerationTokens: null,
                        activeGenerationTargets: null,
                        regeneratingSlots: null,
                        downloadStatuses: null,
                        pendingTaskInfo: null,
                        retryStatusText: '',
                        retryStatuses: null,
                        orderedRefImages: null 
                    };

                    if (clonedMessages !== undefined) clonedNode.messages = clonedMessages;
                    if (clonedStrokes !== undefined) clonedNode.strokes = clonedStrokes;
                    if (clonedResults !== undefined) clonedNode.results = clonedResults;
                    if (original.cropBox) clonedNode.cropBox = safeDeepClone(original.cropBox);
                    if (original.imageSketch) clonedNode.imageSketch = safeDeepClone(original.imageSketch);

                    newNodes.push(clonedNode);
                }
            });
            newNodes.forEach(n => {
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
            const models = getAllModels().filter(m => m.type === nodeType);
            if (models.length <= 1) return;
            let currentIndex = models.findIndex(m => m.id === node.model);
            if (currentIndex < 0) currentIndex = 0;
            const nextModel = models[(currentIndex + step + models.length) % models.length];
            if (!nextModel || nextModel.id === node.model) return;
            node.model = nextModel.id;
            if (node.type === 'ai') saveLastAIParams(node);
            markNodeDirty(nodeId);
            renderNodes();
            renderEdges();
            updateAlignPanelVisibility();
            recordHistory();
        }

        const KAGUYA_NODES_CLIPBOARD_KEY = 'kaguya_clipboard_canvas_nodes';
        const KAGUYA_NODES_CLIPBOARD_PREFIX = '<!-- KAGUYA_CANVAS_NODES -->\n';
        let inMemoryNodesClipboard = null;

        function sanitizeNodeForClipboard(node) {
            if (!node || typeof node !== 'object') return null;
            const clean = { ...node, isGenerating: false, orderedRefImages: null };

            // 过滤可能导致序列化暴涨的超大 Base64（仅在存在 imageRef 可还原原图时清理，避免截断损坏无 imageRef 的图片数据）
            if (typeof clean.fullImage === 'string' && clean.fullImage.length > 50000 && clean.fullImage.startsWith('data:image/')) {
                if (clean.imageRef) clean.fullImage = '';
            }
            if (typeof clean.thumb === 'string' && clean.thumb.length > 50000 && clean.thumb.startsWith('data:image/')) {
                if (clean.imageRef) clean.thumb = '';
            }

            if (clean.messages) clean.messages = JSON.parse(JSON.stringify(clean.messages));
            if (clean.strokes) clean.strokes = JSON.parse(JSON.stringify(clean.strokes));
            if (clean.results && Array.isArray(clean.results)) {
                clean.results = clean.results.map(res => {
                    if (!res || typeof res !== 'object') return res;
                    const cleanRes = { ...res };
                    if (typeof cleanRes.url === 'string' && cleanRes.url.length > 50000 && cleanRes.url.startsWith('data:image/')) {
                        cleanRes.url = '';
                    }
                    if (typeof cleanRes.thumb === 'string' && cleanRes.thumb.length > 50000 && cleanRes.thumb.startsWith('data:image/')) {
                        cleanRes.thumb = '';
                    }
                    return cleanRes;
                });
            }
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

        function copySelectedNodesPackage(targetNodeIds, options = {}) {
            const nodes = getNodesToCopyList(targetNodeIds);
            if (nodes.length === 0) {
                if (!options.silent) showToast('请先在画布中选中要复制的节点');
                return false;
            }

            const idSet = new Set(nodes.map(n => n.id));
            const clonedNodes = nodes.map(sanitizeNodeForClipboard).filter(Boolean);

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

            const payload = {
                type: 'kaguya-canvas-nodes',
                version: 1,
                sourceApp: 'Kaguya.Canvas',
                timestamp: Date.now(),
                nodes: clonedNodes,
                edges: internalEdges,
                bounds: { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY }
            };

            inMemoryNodesClipboard = JSON.parse(JSON.stringify(payload));
            window.__kaguyaNodesClipboardMemory = inMemoryNodesClipboard;

            try {
                const jsonStr = JSON.stringify(payload);
                localStorage.setItem(KAGUYA_NODES_CLIPBOARD_KEY, jsonStr);
            } catch (e) {
                console.warn('写入 localStorage 节点剪贴板失败:', e);
            }

            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                try {
                    navigator.clipboard.writeText(KAGUYA_NODES_CLIPBOARD_PREFIX + JSON.stringify(payload)).catch(() => {});
                } catch (e) {}
            }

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
            const payload = await getCanvasNodesClipboardPayload();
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

            payload.nodes.forEach(original => {
                const newId = 'node_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now().toString(36).substr(4);
                idMapping[original.id] = newId;

                const cloned = {
                    ...original,
                    id: newId,
                    x: Math.round(original.x + offsetX),
                    y: Math.round(original.y + offsetY),
                    isGenerating: false,
                    orderedRefImages: null
                };

                if (original.messages) cloned.messages = JSON.parse(JSON.stringify(original.messages));
                if (original.strokes) cloned.strokes = JSON.parse(JSON.stringify(original.strokes));
                if (original.results) cloned.results = JSON.parse(JSON.stringify(original.results));

                newNodes.push(cloned);
            });

            newNodes.forEach(n => {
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

            state.nodes.push(...newNodes);
            state.edges.push(...newEdges);

            state.selectedNodes.clear();
            newNodes.forEach(n => state.selectedNodes.add(n.id));

            if (typeof window.hydrateWorkspaceNodeResourceUrls === 'function') {
                try { window.hydrateWorkspaceNodeResourceUrls(newNodes); } catch (e) {}
            }

            if (typeof markNodesDirtyByIds === 'function') {
                markNodesDirtyByIds(newNodes.map(n => n.id));
            } else if (typeof markAllNodesDirty === 'function') {
                markAllNodesDirty();
            }

            renderNodes();
            renderEdges();
            if (typeof updateAlignPanelVisibility === 'function') updateAlignPanelVisibility();
            if (typeof updateCanvasStatus === 'function') updateCanvasStatus();
            if (typeof recordHistory === 'function') recordHistory();

            const edgeText = newEdges.length > 0 ? `（含 ${newEdges.length} 条连线）` : '';
            showToast(`已粘贴 ${newNodes.length} 个节点${edgeText}`);
            return true;
        }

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

