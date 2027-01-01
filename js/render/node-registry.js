/**
 * 辉夜姬.Canvas - 节点插件化注册表 (NodeRegistry)
 * 核心职责：提供节点类型的开放插拔体系，解耦 7000+ 行的单体 render-nodes.js。
 * 设计思想：每种节点类型是一个自洽的独立插件，负责自己的数据构造、模板渲染、事件绑定与生命周期清理。
 */

(function () {
    'use strict';

    // 新建尺寸和老文件缺尺寸时的退路分别保留，最小尺寸由布局层约束。
    function pictureOutput(prefix) {
        return Object.freeze({ url: prefix + 'Url', thumb: prefix + 'Thumb',
            width: prefix + 'OrigW', height: prefix + 'OrigH', limit: prefix + 'ThumbMaxSize' });
    }

    const builtins = {
        text: { size: [340,300], legacySize: [240,120] },
        ai: { size: [560,570], generation: true, createDefaultData: (options, lastAIParams) => ({
            prompt: options.prompt || '',
            model: options.model || lastAIParams.model || aiConfig.defaultModel,
            ...(lovartDrawing.is(options.model || lastAIParams.model) ? {
                lovartSpec: options.lovartSpec || lastAIParams.lovartSpec,
                imageBackground: options.imageBackground || lastAIParams.imageBackground || 'auto'
            } : {}),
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
            orderedRefImages: null, results: options.results || [], isGenerating: false
        }) },
        chat: { size: [520,480], legacySize: [500,460], generation: true, createDefaultData: options => ({
            model: options.model || (typeof getDefaultReverseModel === 'function' &&
                (localStorage.getItem('chat_model') || getDefaultReverseModel())) || aiConfig.defaultModel,
            chatDraft: options.chatDraft || '', messages: [], historyCount: 3, orderedRefImages: null
        }) },
        preview: { size: [380,300], generation: true, createDefaultData: options => ({
            results: options.results || [], isGenerating: false,
            previewMode: options.previewMode || 'grid', activePreviewIndex: options.activePreviewIndex ?? null,
        }) },
        parallel: { size: [200,180] },
        group: { size: [220,150], legacySize: [400,300] },
        image: { size: [220,150], legacySize: [300,300] },
        compare: { size: [400,340], createDefaultData: options => ({ swapInputs: !!options.swapInputs }) },
        folder: { size: [340,200],
            isContentEqual: (a, b) => a[folderBinding]?.handle === b[folderBinding]?.handle,
            createDefaultData: options => ({
            folderPath: options.folderPath || '',
            includeSubfolders: !!options.includeSubfolders,
            folderImages: options.folderImages || [],
            folderImageCount: options.folderImageCount || 0,
            folderStatus: options.folderStatus || '',
            folderError: options.folderError || '',
        }) },
        crop: { output: pictureOutput('cropResult'), size: [420,390],
            cloneCustomData(node) {
                const copy = {};
                for (const key of ['cropBrushPaths', 'cropBrushEraserPaths', 'cropBox', 'cropRect', 'cropMeta']) {
                    if (node[key] && typeof node[key] === 'object') copy[key] = structuredClone(node[key]);
                }
                return copy;
            },
            createDefaultData: options => ({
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
        }) },
        stitch: { output: pictureOutput('stitchResult'), size: [360,310], createDefaultData: options => ({
            stitchResultUrl: options.stitchResultUrl || '',
            stitchStatus: options.stitchStatus || '',
            stitchFeatherRadius: options.stitchFeatherRadius || 0,
        }) },
        imageProcessor: { output: pictureOutput('processorResult'), size: [760,460], createDefaultData: (options, lastProcessorParams) => ({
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
            processorResultMime: options.processorResultMime || '',
            processorResultFilename: options.processorResultFilename || '',
            processorResults: options.processorResults || [],
            processorResultCodec: options.processorResultCodec || '',
            processorStatus: options.processorStatus || '请从左侧连接图片',
            processorSourceSignature: options.processorSourceSignature || '',
        }) },
        sketch: { size: [320,240], createDefaultData: options => ({
            canvasW: Number(options.canvasW) || 1280,
            canvasH: Number(options.canvasH) || 800,
            bgColor: options.bgColor || '#ffffff',
            strokes: Array.isArray(options.strokes) ? options.strokes : [],
            imageSketch: options.imageSketch || null,
        }) },
        camera: { size: [360,730], createDefaultData: options => ({
            yaw: options.yaw != null ? options.yaw : 45,
            pitch: options.pitch != null ? options.pitch : 28,
            roll: options.roll != null ? options.roll : 0,
            distance: options.distance || 'medium',
            focalLength: options.focalLength || 'standard',
            targetMode: options.targetMode || 'universal',
            lightingQuality: options.lightingQuality !== false,
            passthroughReferenceImage: options.passthroughReferenceImage != null
                ? !!options.passthroughReferenceImage
                : (typeof getCameraPassthroughMemory === 'function' ? getCameraPassthroughMemory() : true),
            generatedPrompt: options.generatedPrompt || '',
        }) }
    };

    // 只去掉历史版本误给其他类型附带的内置字段。未知扩展字段、用户参考图顺序均保留。
    const typedFields = new Map();
    for (const type of ['folder', 'crop', 'stitch', 'imageProcessor']) {
        for (const key of Object.keys(builtins[type].createDefaultData({}, {}))) typedFields.set(key, type);
    }

    class NodeRegistry {
        outputFor(node) {
            return this.get(node?.type)?.output || null;
        }

        // 原图身份、像素尺寸和派生缩略图一起更新，避免新图继续显示旧预览。
        replaceOutput(node, url, width, height, thumb = '') {
            const fields = this.outputFor(node);
            if (!fields) throw new Error('节点没有定义图片输出');
            node.imageRef = '';
            node[fields.url] = url;
            node[fields.width] = width;
            node[fields.height] = height;
            node[fields.thumb] = thumb;
            node[fields.limit] = thumb ? getCanvasPreviewImageSizeLimit() : 0;
        }

        sizeFor(type, legacy = false) {
            const def = this.get(type);
            return (legacy && def?.legacySize) || def?.size || (legacy ? [200,150] : [220,150]);
        }

        projectFields(node) {
            const clean = { ...node };
            if (!Object.hasOwn(builtins, node.type)) return clean;
            for (const key of Object.keys(clean)) {
                const owner = typedFields.get(key);
                if (owner && owner !== node.type) delete clean[key];
            }
            delete clean.isStitching;
            return clean;
        }

        constructor() {
            // 节点定义集合: Map<string, NodeDefinition>
            this._registry = new Map();
        }

        /**
         * 注册一个节点类型
         * @param {string} type 节点类型标识 (如 'camera', 'compare', 'crop' 等)
         * @param {Object} definition 节点契约定义
         */
        register(type, definition) {
            if (!type || typeof type !== 'string') {
                console.error('[NodeRegistry] Failed to register: type must be a non-empty string.');
                return;
            }
            if (!definition || typeof definition !== 'object') {
                console.error(`[NodeRegistry] Failed to register "${type}": definition must be an object.`);
                return;
            }

            // 规范化并注入默认空实现，保证契约调用安全（先透传扩展字段，再由规范化字段覆盖保障契约）
            const data = Object.hasOwn(builtins, type) ? builtins[type] : {};
            const normalized = {
                ...data,
                ...definition,
                type,
                title: definition.title || type,
                icon: definition.icon || '',
                // 默认数据生成
                createDefaultData: typeof definition.createDefaultData === 'function' 
                    ? definition.createDefaultData 
                    : data.createDefaultData || (() => ({})),
                // 模板渲染函数 (返回 HTML 字符串或 DOM 元素)
                renderContent: typeof definition.renderContent === 'function' 
                    ? definition.renderContent 
                    : null,
                // 事件绑定函数
                bindEvents: typeof definition.bindEvents === 'function' 
                    ? definition.bindEvents 
                    : null,
                // 节点销毁/移除时的清理钩子
                onDestroy: typeof definition.onDestroy === 'function' 
                    ? definition.onDestroy 
                    : null,
                // 尺寸变化响应钩子
                onResize: typeof definition.onResize === 'function' 
                    ? definition.onResize 
                    : null,
                // 自定义复杂属性深拷贝钩子 (状态机撤销重做时调用)
                cloneCustomData: typeof definition.cloneCustomData === 'function' 
                    ? definition.cloneCustomData
                    : data.cloneCustomData || null,
                // 自定义内容差异比对钩子 (历史快照差分比对时调用)
                isContentEqual: typeof definition.isContentEqual === 'function' 
                    ? definition.isContentEqual
                    : data.isContentEqual || null
            };

            this._registry.set(type, normalized);
            // 触发注册事件
            if (window.CanvasBus && typeof window.CanvasBus.emit === 'function') {
                window.CanvasBus.emit('node-registry:registered', { type, definition: normalized });
            }
        }

        /**
         * 获取某类型的节点定义
         * @param {string} type 
         * @returns {Object|null}
         */
        get(type) {
            return this._registry.get(type) || null;
        }

        /**
         * 检查某类型是否已被注册
         * @param {string} type 
         * @returns {boolean}
         */
        has(type) {
            return this._registry.has(type);
        }

        /**
         * 获取所有已注册的类型列表
         * @returns {string[]}
         */
        getAllTypes() {
            return Array.from(this._registry.keys());
        }

        /**
         * 安全渲染节点内容（带异常隔离沙箱）
         * @param {Object} node 画布节点数据对象
         * @param {Object} [options] 额外上下文选项
         * @returns {string|null} HTML 字符串或 null（若未注册或渲染失败）
         */
        safeRenderContent(node, options = {}) {
            if (!node || !node.type) return null;
            const def = this.get(node.type);
            if (!def || typeof def.renderContent !== 'function') return null;

            try {
                return def.renderContent(node, options);
            } catch (err) {
                console.error(`[NodeRegistry] Error rendering content for node "${node.id}" (type: ${node.type}):`, err);
                return `<div class="node-plugin-error" style="padding:12px; color:var(--danger, #ef4444); font-size:12px;">节点 [${node.type}] 渲染异常，请查看控制台。</div>`;
            }
        }

        /**
         * 安全绑定节点内部事件（带异常隔离沙箱）
         * @param {HTMLElement} el 节点外层卡片 DOM
         * @param {Object} node 画布节点数据对象
         */
        safeBindEvents(el, node) {
            if (!el || !node || !node.type) return false;
            const def = this.get(node.type);
            if (!def || typeof def.bindEvents !== 'function') return false;

            try {
                def.bindEvents(el, node);
                return true;
            } catch (err) {
                console.error(`[NodeRegistry] Error binding events for node "${node.id}" (type: ${node.type}):`, err);
                return false;
            }
        }

        /**
         * 安全执行节点销毁钩子
         * @param {Object} node 画布节点数据对象
         */
        safeDestroy(node) {
            if (!node || !node.type) return;
            const def = this.get(node.type);
            if (!def || typeof def.onDestroy !== 'function') return;

            try {
                def.onDestroy(node);
            } catch (err) {
                console.error(`[NodeRegistry] Error destroying node "${node.id}" (type: ${node.type}):`, err);
            }
        }

        /**
         * 安全执行节点尺寸自适应调整
         * @param {Object} node 
         * @param {number} width 
         * @param {number} height 
         */
        safeResize(node, width, height) {
            if (!node || !node.type) return;
            const def = this.get(node.type);
            if (!def || typeof def.onResize !== 'function') return;

            try {
                def.onResize(node, width, height);
            } catch (err) {
                console.error(`[NodeRegistry] Error resizing node "${node.id}" (type: ${node.type}):`, err);
            }
        }

        /**
         * 安全调用节点的自定义数据深拷贝
         * @param {Object} node 
         * @returns {Object|null}
         */
        safeCloneCustomData(node) {
            if (!node || !node.type) return null;
            const def = this.get(node.type);
            if (!def || typeof def.cloneCustomData !== 'function') return null;

            try {
                return def.cloneCustomData(node);
            } catch (err) {
                console.error(`[NodeRegistry] Error cloning custom data for node "${node.id}" (type: ${node.type}):`, err);
                return null;
            }
        }
    }

    // 挂载至全局
    window.NodeRegistry = new NodeRegistry();
})();
