





(function () {
    'use strict';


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


    const typedFields = new Map();
    for (const type of ['folder', 'crop', 'stitch', 'imageProcessor']) {
        for (const key of Object.keys(builtins[type].createDefaultData({}, {}))) typedFields.set(key, type);
    }

    class NodeRegistry {
        outputFor(node) {
            return this.get(node?.type)?.output || null;
        }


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

            this._registry = new Map();
        }






        register(type, definition) {
            if (!type || typeof type !== 'string') {
                console.error('[NodeRegistry] Failed to register: type must be a non-empty string.');
                return;
            }
            if (!definition || typeof definition !== 'object') {
                console.error(`[NodeRegistry] Failed to register "${type}": definition must be an object.`);
                return;
            }


            const data = Object.hasOwn(builtins, type) ? builtins[type] : {};
            const normalized = {
                ...data,
                ...definition,
                type,
                title: definition.title || type,
                icon: definition.icon || '',

                createDefaultData: typeof definition.createDefaultData === 'function' 
                    ? definition.createDefaultData 
                    : data.createDefaultData || (() => ({})),

                renderContent: typeof definition.renderContent === 'function' 
                    ? definition.renderContent 
                    : null,

                bindEvents: typeof definition.bindEvents === 'function' 
                    ? definition.bindEvents 
                    : null,

                onDestroy: typeof definition.onDestroy === 'function' 
                    ? definition.onDestroy 
                    : null,

                onResize: typeof definition.onResize === 'function' 
                    ? definition.onResize 
                    : null,

                cloneCustomData: typeof definition.cloneCustomData === 'function' 
                    ? definition.cloneCustomData
                    : data.cloneCustomData || null,

                isContentEqual: typeof definition.isContentEqual === 'function' 
                    ? definition.isContentEqual
                    : data.isContentEqual || null
            };

            this._registry.set(type, normalized);

            if (window.CanvasBus && typeof window.CanvasBus.emit === 'function') {
                window.CanvasBus.emit('node-registry:registered', { type, definition: normalized });
            }
        }






        get(type) {
            return this._registry.get(type) || null;
        }






        has(type) {
            return this._registry.has(type);
        }





        getAllTypes() {
            return Array.from(this._registry.keys());
        }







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


    window.NodeRegistry = new NodeRegistry();
})();
