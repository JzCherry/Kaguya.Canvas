function notifyNodeSelectionChange() {
    // 1. 安全事件总线优先广播（沙箱隔离，绝不波及调用方）
    if (window.CanvasBus && typeof window.CanvasBus.emit === 'function') {
        window.CanvasBus.emit('node:selection-changed', window.state ? window.state.selectedNodes : null);
    }
    // 2. 保持对历史原有单点回调 window.onNodeSelectionChange 的平滑兼容
    if (typeof window.onNodeSelectionChange === 'function') {
        try { window.onNodeSelectionChange(); } catch (e) { console.error('[onNodeSelectionChange Error]', e); }
    }
}
window.notifyNodeSelectionChange = notifyNodeSelectionChange;

// 恢复整组选区时不要逐项广播半成品，之后的增删仍由 ObservableSet 通知。
function restoreNodeSelection(ids) {
    const selection = new ObservableSet();
    for (const id of ids || []) Set.prototype.add.call(selection, id);
    window.state.selectedNodes = selection;
}

class ObservableSet extends Set {
    add(value) {
        const hasBefore = this.has(value);
        super.add(value);
        if (!hasBefore) {
            if (window.state.selectedNodes === this) notifyNodeSelectionChange();
        }
        return this;
    }
    delete(value) {
        const hasBefore = this.has(value);
        const res = super.delete(value);
        if (hasBefore) {
            if (window.state.selectedNodes === this) notifyNodeSelectionChange();
        }
        return res;
    }
    clear() {
        const sizeBefore = this.size;
        super.clear();
        if (sizeBefore > 0) {
            if (window.state.selectedNodes === this) notifyNodeSelectionChange();
        }
    }
}

        // === 1. 数据状态模型 ===
        window.state = {
            nodes: [
                { id: 'node_intro', x: 100, y: 100, title: '绘图', type: 'ai', content: '', thumb: '', fullImage: '', placeholder: '', origW: null, origH: null, prompt: '', model: window.aiConfig.defaultModel, aspectRatio: 'Auto', imageSize: 'Auto', imageCount: '1', imageFormat: 'png', transparentBg: false, imageBackground: 'auto', imageModeration: 'auto', generationMode: 'async', reverseRefEnabled: false, compressRefEnabled: false, reverseModel: '', reversePrompt: '', results: [], isGenerating: false, orderedRefImages: null, previewMode: 'grid', activePreviewIndex: null, width: 560, height: 570 }
            ],
            edges: [],
            dirtyNodes: new Set(),   // 脏标记：只有标记为脏的节点才会在 renderNodes 中重建 DOM
            selectedNodes: new ObservableSet(),
            keys: { ctrl: false, shift: false, alt: false },
            clipboard: { nodes: [], pasteCount: 0 },
            zoom: 1, panX: 0, panY: 0,
            interaction: { 
                mode: 'idle', startX: 0, startY: 0, worldStartX: 0, worldStartY: 0, dragStartX: 0, dragStartY: 0,
                dragNodeStartPositions: new Map(), tempEdgeStartId: null, tempEdgeStartPort: null, panStartX: 0, panStartY: 0,
                resizeNodeId: null, resizeDirection: 'se', resizeStartW: 0, resizeStartH: 0, resizeStartNodeX: 0, resizeStartNodeY: 0,
                resizeGroupItems: [], resizeGroupBounds: null,
                dragSelectionBounds: null, dragSnapCandidates: null, dragNodeItems: [], snapGuides: [],
                dragRefIndex: null, moved: false, shouldCloneOnDrag: false
            },
            menu: { visible: false },
            navigator: {
                visible: true,
                isDragging: false,
                mapMeta: null
            }
        };

// === 历史记录系统 (Undo/Redo) ===
window.historyStates = [];
window.historyIndex = -1;
window.canvasHistoryReady = false;
window.canvasDirty = false;
let canvasHistorySeq = 0;

// 布局与运行时属性列表（内容比对时排除这些纯外观/运行时属性）
const CANVAS_HISTORY_LAYOUT_KEYS = new Set([
    'x', 'y', 'width', 'height', 'contentMinWidth', 'contentMinHeight', 'zIndex', 'selected',
    'timerId', '__thumbPersistPending', '__thumbPersistTried',
    'isGenerating', 'activeGenerationCount', 'activeGenerationStartTime', 'activeGenerationTokens', 'regeneratingSlots'
]);

// 纯数据轻量安全克隆单节点：属性隔离并保留不可变长字符串共享，杜绝 structuredClone 阻塞与内存膨胀
function cloneSingleNode(node) {
    if (!node || typeof node !== 'object') return node;
    const copy = { ...node };

    // 优先调用节点插件注册表定义的自定义深拷贝钩子 (实现属性完全解耦)
    if (window.NodeRegistry && typeof window.NodeRegistry.safeCloneCustomData === 'function') {
        const customClone = window.NodeRegistry.safeCloneCustomData(node);
        if (customClone && typeof customClone === 'object') {
            Object.assign(copy, customClone);
        }
    }

    for (const list of ['results', 'processorResults']) {
        if (Array.isArray(node[list])) copy[list] = node[list].map(r => (r && typeof r === 'object') ? { ...r } : r);
    }
    if (Array.isArray(node.orderedRefImages)) {
        copy.orderedRefImages = node.orderedRefImages.map(r => (r && typeof r === 'object') ? { ...r } : r);
    }
    if (Array.isArray(node.messages)) {
        copy.messages = node.messages.map(m => (m && typeof m === 'object') ? { ...m } : m);
    }
    for (const key of ['sourceNodeIds', 'sourceFolderKeys']) {
        if (Array.isArray(node[key])) copy[key] = [...node[key]];
    }
    if (Array.isArray(node.childNodeIds)) {
        copy.childNodeIds = [...node.childNodeIds];
    }
    if (Array.isArray(node.activeGenerationTokens)) {
        copy.activeGenerationTokens = [...node.activeGenerationTokens];
    }
    if (node.customTheme && typeof node.customTheme === 'object') {
        copy.customTheme = { ...node.customTheme };
    }

    return copy;
}
window.cloneSingleNode = cloneSingleNode;

// 针对画布数据结构的轻量无损克隆（替换原有的全量 structuredClone）
function cloneCanvasData(data) {
    if (!data) return data;
    if (Array.isArray(data)) {
        if (data.length > 0 && typeof data[0] === 'object' && data[0] !== null) {
            if ('source' in data[0] && 'target' in data[0]) {
                return data.map(e => ({ ...e }));
            }
            if ('id' in data[0] && 'type' in data[0]) {
                return data.map(n => cloneSingleNode(n));
            }
        }
        return data.map(item => (item && typeof item === 'object') ? cloneCanvasData(item) : item);
    }
    if (typeof data === 'object') {
        if ('id' in data && 'type' in data) {
            return cloneSingleNode(data);
        }
        return { ...data };
    }
    return data;
}

// 快速比对两个数组内容（绝不执行全量 JSON.stringify 避免大 Base64 阻塞）
function isFastArrayContentEqual(key, arr1, arr2, forHistory = false) {
    if (arr1 === arr2) return true;
    if (!Array.isArray(arr1) || !Array.isArray(arr2)) return false;
    const len = arr1.length;
    if (len !== arr2.length) return false;
    if (len === 0) return true;

    if (key === 'results') {
        for (let i = 0; i < len; i++) {
            const r1 = arr1[i];
            const r2 = arr2[i];
            if (r1 === r2) continue;
            if (!r1 || !r2) return false;
            // 原图引用不变时，渲染器异步补齐的缩略图不构成一次编辑。
            const sameOriginal = forHistory && r1.type === 'image' && r1.imageRef && r1.imageRef === r2.imageRef;
            if (r1.id !== r2.id || r1.url !== r2.url || (!sameOriginal && r1.thumb !== r2.thumb) ||
                r1.status !== r2.status || r1.seed !== r2.seed || r1.prompt !== r2.prompt ||
                r1.width !== r2.width || r1.height !== r2.height || r1.model !== r2.model ||
                r1.type !== r2.type || r1.imageRef !== r2.imageRef || r1.content !== r2.content ||
                r1.pendingTaskInfo?.taskId !== r2.pendingTaskInfo?.taskId || r1.customFilename !== r2.customFilename) {
                return false;
            }
        }
        return true;
    }

    if (key === 'orderedRefImages') {
        for (let i = 0; i < len; i++) {
            const m1 = arr1[i];
            const m2 = arr2[i];
            if (m1 === m2) continue;
            if (!m1 || !m2) return false;
            if (m1.id !== m2.id || m1.url !== m2.url || m1.type !== m2.type || m1.weight !== m2.weight ||
                getReferenceImageSourceKey(m1) !== getReferenceImageSourceKey(m2)) {
                return false;
            }
        }
        return true;
    }

    if (key === 'messages') {
        for (let i = 0; i < len; i++) {
            const m1 = arr1[i];
            const m2 = arr2[i];
            if (m1 === m2) continue;
            if (!m1 || !m2) return false;
            if (m1.role !== m2.role || m1.content !== m2.content || m1.time !== m2.time) {
                return false;
            }
        }
        return true;
    }

    for (let i = 0; i < len; i++) {
        const item1 = arr1[i];
        const item2 = arr2[i];
        if (item1 === item2) continue;
        if (item1 && item2 && typeof item1 === 'object' && typeof item2 === 'object') {
            if (!isFastObjectContentEqual(item1, item2)) return false;
        } else {
            return false;
        }
    }
    return true;
}

// 快速比对普通配置对象
function isFastObjectContentEqual(obj1, obj2) {
    if (obj1 === obj2) return true;
    if (!obj1 || !obj2 || typeof obj1 !== 'object' || typeof obj2 !== 'object') return false;
    const keys1 = Object.keys(obj1);
    const keys2 = Object.keys(obj2);
    if (keys1.length !== keys2.length) return false;
    for (let i = 0; i < keys1.length; i++) {
        const k = keys1[i];
        const v1 = obj1[k];
        const v2 = obj2[k];
        if (v1 === v2) continue;
        if (v1 == null && v2 == null) continue;
        if (v1 == null || v2 == null) return false;
        const t1 = typeof v1;
        if (t1 !== typeof v2) return false;
        if (t1 === 'object') {
            if (Array.isArray(v1)) {
                if (!isFastArrayContentEqual(k, v1, v2)) return false;
            } else {
                if (!isFastObjectContentEqual(v1, v2)) return false;
            }
        } else {
            return false;
        }
    }
    return true;
}

// 快速比对两个节点的内容属性是否一致（排除坐标、尺寸与运行时临时状态）
// 目录授权随内存历史快照保留，不写入工程或剪贴板 JSON。
const folderBinding = Symbol('folderBinding');

function isNodeContentEqual(n1, n2, forHistory = false) {
    if (n1 === n2) return true;
    if (!n1 || !n2) return false;
    if (n1.type !== n2.type) return false;
    const definition = NodeRegistry.get(n1.type);
    const skipRuntime = forHistory && definition?.generation;
    if (definition?.isContentEqual && !definition.isContentEqual(n1, n2)) return false;

    for (const key in n1) {
        if (!Object.prototype.hasOwnProperty.call(n1, key)) continue;
        if (key.startsWith('_') || CANVAS_HISTORY_LAYOUT_KEYS.has(key) || (skipRuntime && generationRuntimeFields.has(key))) continue;

        const v1 = n1[key];
        const v2 = n2[key];
        if (v1 === v2) continue;
        if (v1 == null && v2 == null) continue;
        if (v1 == null || v2 == null) return false;

        const t1 = typeof v1;
        if (t1 !== typeof v2) return false;

        if (t1 === 'object') {
            if (Array.isArray(v1)) {
                if (!isFastArrayContentEqual(key, v1, v2, forHistory)) return false;
            } else {
                if (!isFastObjectContentEqual(v1, v2)) return false;
            }
            continue;
        }

        if (v1 !== v2) return false;
    }

    for (const key in n2) {
        if (!Object.prototype.hasOwnProperty.call(n2, key)) continue;
        if (key.startsWith('_') || CANVAS_HISTORY_LAYOUT_KEYS.has(key) || (skipRuntime && generationRuntimeFields.has(key))) continue;
        if (!(key in n1) && n2[key] != null) return false;
    }

    return true;
}

// 快速比对两条连线列表是否一致
function areCanvasEdgesEqual(edges1, edges2) {
    if (edges1 === edges2) return true;
    if (!Array.isArray(edges1) || !Array.isArray(edges2)) return false;
    if (edges1.length !== edges2.length) return false;
    for (let i = 0; i < edges1.length; i++) {
        const e1 = edges1[i];
        const e2 = edges2[i];
        if (!e1 || !e2) return false;
        if (e1.source !== e2.source || e1.target !== e2.target ||
            (e1.sourcePort || '') !== (e2.sourcePort || '') ||
            (e1.targetPort || '') !== (e2.targetPort || '')) {
            return false;
        }
    }
    return true;
}

// 单遍极速差分比对：同时完成【去重判定】+【提取变动节点集合】+【动作标签推导】
function diffCanvasState(currentSnapshot, currNodes, currEdges, explicitLabel) {
    if (!currentSnapshot) {
        return {
            identical: false,
            changedNodeIds: new Set(currNodes.map(n => n.id)),
            edgesChanged: true,
            label: explicitLabel || '初始画布'
        };
    }

    const prevNodes = currentSnapshot.nodes || [];
    const prevEdges = currentSnapshot.edges || [];
    const nodeDelta = currNodes.length - prevNodes.length;
    const edgeDelta = currEdges.length - prevEdges.length;
    const edgesChanged = (edgeDelta !== 0) || !areCanvasEdgesEqual(prevEdges, currEdges);

    const prevMap = new Map(prevNodes.map(n => [n.id, n]));
    const changedNodeIds = new Set();
    let movedOrResized = false;
    let contentChanged = false;

    for (let i = 0; i < currNodes.length; i++) {
        const cn = currNodes[i];
        const pn = prevMap.get(cn.id);
        if (!pn) {
            changedNodeIds.add(cn.id);
            contentChanged = true;
            continue;
        }

        if (cn === pn) continue;

        const coordMoved = Math.round(cn.x) !== Math.round(pn.x) || Math.round(cn.y) !== Math.round(pn.y);
        const sizeResized = (cn.width || 0) !== (pn.width || 0) || (cn.height || 0) !== (pn.height || 0);
        if (coordMoved || sizeResized) {
            movedOrResized = true;
            changedNodeIds.add(cn.id);
        }

        if (!isNodeContentEqual(pn, cn, true)) {
            contentChanged = true;
            changedNodeIds.add(cn.id);
        }
    }

    if (!nodeDelta && !edgesChanged && !movedOrResized && !contentChanged && changedNodeIds.size === 0) {
        return { identical: true };
    }

    let inferredLabel = '更新画布';
    if (nodeDelta > 0) {
        inferredLabel = `新增 ${nodeDelta} 个节点`;
    } else if (nodeDelta < 0) {
        inferredLabel = `删除 ${-nodeDelta} 个节点`;
    } else if (edgeDelta > 0) {
        inferredLabel = `新增 ${edgeDelta} 条连线`;
    } else if (edgeDelta < 0) {
        inferredLabel = `删除 ${Math.abs(edgeDelta)} 条连线`;
    } else if (edgesChanged) {
        inferredLabel = '更新连线';
    } else if (movedOrResized && !contentChanged) {
        inferredLabel = '移动/调整节点';
    } else if (contentChanged) {
        inferredLabel = '编辑节点内容';
    }

    return {
        identical: false,
        changedNodeIds,
        edgesChanged,
        label: explicitLabel || inferredLabel
    };
}

window.hasActiveCanvasGeneration = function hasActiveCanvasGeneration() {
    if (typeof window.isCanvasGeneratingActive === 'function') {
        return window.isCanvasGeneratingActive();
    }
    return (window.state.nodes || []).some(node => !!(node && (node.isGenerating || Number(node.activeGenerationCount || 0) > 0)));
};

function canApplyCanvasHistory() {
    return true;
}
window.canApplyCanvasHistory = canApplyCanvasHistory;

// 输入时更新节点并立即保护未保存状态。到编辑边界再生成一份历史，避免逐字克隆画布。
// 一张打开的画布只有一组可写数据。旧脚本通过活动视图读写，不再在切页时双向搬运。
class CanvasDocument {
    static #active = null;
    static get active() { return this.#active; }

    // 只在首次启动时接管旧页面的字段。首开、切页和替换共用这一组映射。
    static #fields = [
        ...['nodes','edges','clipboard','zoom','panX','panY','selectedNodes'].map(key => [window.state, key, key]),
        ...Object.entries({
            canvasImageResources: 'imageResources', canvasBlobUrls: 'blobUrls',
            historyStates: 'historyStates', historyIndex: 'historyIndex', canvasHistoryReady: 'canvasHistoryReady',
            canvasDirty: 'dirty', currentCanvasFileName: 'fileName', currentCanvasFilePath: 'filePath',
            currentCanvasFileHandle: 'fileHandle', currentCanvasFileSize: 'lastFileSize'
        }).map(([key, field]) => [window, key, field])
    ];

    static initialSnapshot() {
        return Object.fromEntries(this.#fields.map(([target, key, field]) => [field, target[key]]));
    }

    constructor(snapshot = {}) {
        this.id = snapshot.id;
        this.title = snapshot.title || '';
        this.nodes = snapshot.nodes || [];
        this.edges = snapshot.edges || [];
        this.selectedNodes = snapshot.selectedNodes || [];
        this.clipboard = snapshot.clipboard || { nodes: [], pasteCount: 0 };
        this.zoom = snapshot.zoom || 1;
        this.panX = snapshot.panX || 0;
        this.panY = snapshot.panY || 0;
        this.imageResources = snapshot.imageResources || new Map();
        this.blobUrls = snapshot.blobUrls || [];
        this.historyStates = snapshot.historyStates || [];
        this.historyIndex = Number.isFinite(snapshot.historyIndex) ? snapshot.historyIndex : -1;
        this.canvasHistoryReady = !!snapshot.canvasHistoryReady;
        this.pendingText = null;
        this.dirty = !!snapshot.dirty;
        this.filePath = snapshot.filePath || '';
        this.fileName = snapshot.fileName || '';
        this.fileHandle = snapshot.fileHandle || null;
        this.lastFileSize = Number(snapshot.lastFileSize || 0);
        this.fileVersion = snapshot.fileVersion || '';
        this.taskRevision = snapshot.taskRevision || 0;
    }

    activate() {
        if (!CanvasDocument.#active) {
            for (const [target, key, field] of CanvasDocument.#fields) {
                Object.defineProperty(target, key, {
                    enumerable: true, configurable: true,
                    get: () => CanvasDocument.#active[field],
                    set: value => { CanvasDocument.#active[field] = value; }
                });
            }
        }
        CanvasDocument.#active = this;
        if (!(this.selectedNodes instanceof ObservableSet)) restoreNodeSelection(this.selectedNodes);
    }

    findNode(id) { return this.nodes.find(item => item.id === id); }
    owns(node) { return this.nodes.includes(node); }
    isCurrent(node) { return this === CanvasDocument.active && this.owns(node); }

    acceptTask() {
        this.taskRevision++;
        this.dirty = true;
        // 接单可能发生在文字编辑中途。撤回这次输入不能抹掉新任务的未保存状态。
        if (this.pendingText) this.pendingText.wasDirty = true;
        CanvasBus.emit(CanvasEvents.CANVAS_DIRTY, { background: this !== CanvasDocument.active });
    }

    record(options) {
        const changed = appendCanvasHistory(this, this, options);
        if (changed && this.canvasHistoryReady) this.dirty = true;
        return changed;
    }
}

const textOwner = () => CanvasDocument.active || window.state;

window.flushCanvasTextEdit = function flushCanvasTextEdit(editor) {
    const edit = textOwner().pendingText;
    if (!edit || (editor && edit.editor !== editor)) return;
    if (window.state.nodes.includes(edit.node) && edit.node[edit.field] !== edit.before) {
        window.recordHistory({ changedNodeIds: [edit.node.id] });
    } else textOwner().pendingText = null;
};

window.hasPendingCanvasTextEdit = () => !!textOwner().pendingText;

window.updateCanvasTextEdit = function updateCanvasTextEdit(editor, nodeId, field, value, finalize) {
    if (!editor?.isConnected) return;
    // 撤销可能保留了相同内容的 DOM，但节点对象已换成历史副本。
    const node = window.state.nodes.find(item => item.id === nodeId);
    if (!node || (node[field] ?? '') === value) return;
    if (textOwner().pendingText && (textOwner().pendingText.node !== node || textOwner().pendingText.editor !== editor)) {
        window.flushCanvasTextEdit();
    }
    if (!textOwner().pendingText) {
        textOwner().pendingText = { editor, node, field, finalize, before: node[field] ?? '', wasDirty: window.canvasDirty };
    }
    node[field] = value;
    const prevDirty = window.canvasDirty;
    if (value === textOwner().pendingText.before) {
        window.canvasDirty = textOwner().pendingText.wasDirty;
        textOwner().pendingText = null;
    } else {
        window.canvasDirty = true;
    }
    if (prevDirty !== window.canvasDirty) publishCurrentCanvasState();
};

// 在发起文档自己的历史栈上记录修改。后台任务不得临时切换全局画布。
const generationRuntimeFields = new Set([
    'isGenerating', 'activeGenerationCount', 'activeGenerationStartTime', 'activeGenerationStarts',
    'activeGenerationTokens', 'activeGenerationTargets', 'generationPhase', 'aiGenerationPhase',
    'regeneratingSlots', 'downloadStatuses', 'retryStatusText', 'retryStatuses', 'pendingStartTime'
]);

function cloneHistoryNode(node, previous) {
    const copy = cloneSingleNode(node);
    if (!['ai', 'preview', 'chat'].includes(node.type)) return copy;
    for (const key of generationRuntimeFields) delete copy[key];
    if (copy.results?.some(item => item?.type === 'pending')) {
        copy.results = copy.results.map((item, i) => item?.type === 'pending' ? previous?.results?.[i] : item).filter(Boolean);
    }
    return copy;
}

function appendCanvasHistory(history, documentState, options = {}) {
    const label = typeof options === 'string' ? options : (options && (options.label || options.actionLabel || options.action));
    const explicitChangedIds = (options && Array.isArray(options.changedNodeIds) && options.changedNodeIds.length > 0)
        ? new Set(options.changedNodeIds)
        : null;
    const owner = history === window ? textOwner() : history;
    const current = history.historyStates[history.historyIndex];
    const currNodes = documentState.nodes || [];
    const currEdges = documentState.edges || [];

    // 保存、切页和其他操作都可能先于控件失焦。联动值要和输入一起写入同一份快照。
    const edit = owner.pendingText;
    if (edit?.finalize && currNodes.includes(edit.node)) edit.finalize(edit.node);

    // 调用方能提示直接编辑的节点，联动更新的下游节点仍由差分识别。
    const diff = diffCanvasState(current, currNodes, currEdges, label);
    if (diff.identical) {
        owner.pendingText = null;
        return;
    }

    // 结构共享（Structural Sharing）：仅克隆发生修改的节点，未改动节点直接复用上一个快照的历史引用
    const prevMap = current ? new Map((current.nodes || []).map(n => [n.id, n])) : null;
    const changedSet = diff.changedNodeIds;
    if (explicitChangedIds) for (const id of explicitChangedIds) changedSet.add(id);
    const nextNodes = new Array(currNodes.length);

    for (let i = 0; i < currNodes.length; i++) {
        const cn = currNodes[i];
        const pn = prevMap ? prevMap.get(cn.id) : null;
        const mustClone = !pn || !changedSet || changedSet.has(cn.id);
        nextNodes[i] = mustClone ? cloneHistoryNode(cn, pn) : pn;
    }

    // 连线结构共享
    const nextEdges = (diff.edgesChanged || !current)
        ? currEdges.map(e => ({ ...e }))
        : (current.edges || []);

    const nextEntry = {
        id: `hist_${Date.now()}_${++canvasHistorySeq}`,
        label: diff.label || '更新画布',
        nodes: nextNodes,
        edges: nextEdges,
        time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    };

    // 快照构造成功后再结束编辑、截断重做，失败仍能回到旧分支。
    owner.pendingText = null;
    const retiredVersions = history.historyStates.splice(history.historyIndex + 1);
    // 一次连续导入或自动接线只占一格历史。已经保存或插入了别的操作时，保留那一版。
    const group = options?.historyGroup;
    const dirty = history === window ? window.canvasDirty : history.dirty;
    if (group && current && group.entry === current && dirty) retiredVersions.push(history.historyStates.pop());
    if (group) group.entry = nextEntry;
    history.historyStates.push(nextEntry);
    if (history.historyStates.length > 30) {
        retiredVersions.push(history.historyStates.shift());
    }
    history.historyIndex = history.historyStates.length - 1;
    if (retiredVersions.length) {
        const resources = history === window ? window.canvasImageResources : history.imageResources;
        window.canvasTabs?.retireHistoryImages(resources, retiredVersions, nextNodes);
    }
    return true;
}

// 历史与标签状态在数据层提交。状态栏只观察结果，不替换写入函数。
function publishCurrentCanvasState() {
    CanvasBus.emit(CanvasEvents.CANVAS_DIRTY);
}

// 一次编辑只提交到一个文档。保留启动时尚未挂载标签的初始快照。
window.recordHistory = function recordHistory(options = {}, owner = CanvasDocument.active) {
    const background = owner !== CanvasDocument.active;
    if (background && (!owner || !window.canvasTabs?.isRetained(owner))) return false;
    const wasDirty = owner?.dirty;
    const changed = owner ? owner.record(options) : appendCanvasHistory(window, window.state, options);
    if (background) {
        if (changed && !wasDirty && owner.dirty) CanvasBus.emit(CanvasEvents.CANVAS_DIRTY, { background: true });
    } else {
        if (!owner && changed && window.canvasHistoryReady) window.canvasDirty = true;
        publishCurrentCanvasState();
        if (changed && owner === CanvasDocument.active) CanvasBus.emit(CanvasEvents.CANVAS_HISTORY_CHANGED, { restored: false });
    }
    return !!changed;
};

// 先记撤销再请求刷新。交互只改当前页，延后完成的操作显式传入发起文档及仍须存在的节点。
function commitCanvasEdit(options = {}, view = {}) {
    const { owner = CanvasDocument.active, node, record = true } = view;
    if (node && !owner?.owns(node)) return;
    if (record) window.recordHistory(options, owner);
    if (owner === CanvasDocument.active) workspaceView.refreshEdit(owner, view);
}

// 覆盖文件与回收内存都要保留可撤销和可重做的原图。
window.getCanvasHistoryImageRefs = function getCanvasHistoryImageRefs() {
    const refs = new Set();
    for (const version of window.historyStates || []) {
        for (const node of version.nodes || []) {
            if (node.imageRef) refs.add(node.imageRef);
            for (const list of [node.results, node.processorResults]) {
                if (!Array.isArray(list)) continue;
                for (const result of list) if (result?.imageRef) refs.add(result.imageRef);
            }
        }
    }
    return refs;
};

window.markCanvasClean = function markCanvasClean() {
    window.canvasHistoryReady = true;
    window.canvasDirty = false;
    publishCurrentCanvasState();
};

// === 脏标记管理 ===
// 每次读取只建一次临时索引，保持连线顺序和旧工程重复编号时的首项行为。
function indexCanvasNodes(nodes) {
    const byId = new Map();
    for (const node of nodes) if (!byId.has(node.id)) byId.set(node.id, node);
    return byId;
}

// 活动画布上的一批新增。先按最终节点集合核对端点，再一起落入画布。
// 选区传入空数组表示清空，省略表示沿用。是否结束一次撤销由发起动作决定。
function insertCanvasGraph(nodes, edges, { selection, prepend = false, graph = state } = {}) {
    const known = edges.length ? new Set(graph.nodes.map(n => n.id)) : null;
    for (const node of nodes) known?.add(node.id);
    const connected = edges.filter(edge => known.has(edge.source) && known.has(edge.target));
    if (prepend) graph.nodes.unshift(...nodes);
    else for (const node of nodes) graph.nodes.push(node);
    for (const edge of connected) graph.edges.push(edge);
    if (selection && (graph === state || graph === CanvasDocument.active)) {
        state.selectedNodes.clear();
        for (const id of selection) state.selectedNodes.add(id);
    }
    if (graph === state || graph === CanvasDocument.active) {
        for (const node of nodes) state.dirtyNodes.add(node.id);
    }
    return connected;
}

// 交互连线按节点对去重，MCP 还要区分端口。两种入口都在写入后同步下游引用。
function appendCanvasEdges(candidates) {
    if (!candidates.length) return false;
    const added = insertCanvasGraph([], candidates);
    if (!added.length) return false;
    markCanvasDependenciesDirty(added.flatMap(edge => [edge.source, edge.target]), added);
    return true;
}

function connectCanvasEdges(candidates) {
    const pairs = new Map();
    function remember(edge) {
        let targets = pairs.get(edge.source);
        if (!targets) {
            targets = new Set();
            pairs.set(edge.source, targets);
        }
        if (targets.has(edge.target)) return false;
        targets.add(edge.target);
        return true;
    }
    for (const edge of state.edges) remember(edge);
    return appendCanvasEdges(candidates.filter(edge => edge.source !== edge.target && remember(edge)));
}

function detachCanvasEdges(matches) {
    const removed = [];
    const remaining = state.edges.filter(edge => {
        if (!matches(edge)) return true;
        removed.push(edge);
        return false;
    });
    if (removed.length) state.edges = remaining;
    return { removed, referencesChanged: removed.length > 0 && markCanvasDependenciesDirty([], removed) };
}

// 调用方确定删除范围和撤销边界。保留的子节点、连线及下游引用在同一处维护。
function removeCanvasGraphNodes(graph, ids) {
    const detached = [];
    const affected = new Set();
    let deletedCount = 0;
    if (!ids.size) return { detached, affected, deletedCount };
    const active = graph === window.state || graph === CanvasDocument.active;
    if (Array.isArray(graph.selectedNodes)) graph.selectedNodes = graph.selectedNodes.filter(id => !ids.has(id));
    graph.nodes = graph.nodes.filter(node => {
        if (ids.has(node.id)) {
            if (active) workspaceView.unmount(node);
            graph.selectedNodes?.delete?.(node.id);
            if (active) state.dirtyNodes.delete(node.id);
            deletedCount++;
            return false;
        }
        if (node.groupId && ids.has(node.groupId)) {
            delete node.groupId;
            detached.push(node.id);
            affected.add(node.id);
        }
        return true;
    });
    const removed = [];
    graph.edges = graph.edges.filter(edge => {
        if (!ids.has(edge.source) && !ids.has(edge.target)) return true;
        removed.push(edge);
        if (!ids.has(edge.target)) affected.add(edge.target);
        return false;
    });
    if (active) markCanvasDependenciesDirty(affected, removed);
    return { detached, affected, deletedCount };
}

function getCanvasEdgeSources(edges, nodes = state.nodes) {
    if (!edges.length) return [];
    if (edges.length === 1) {
        const node = nodes.find(item => item.id === edges[0].source);
        return node ? [node] : [];
    }
    const byId = indexCanvasNodes(nodes);
    return edges.map(edge => byId.get(edge.source)).filter(Boolean);
}

// 只在一次同步操作内使用。按连线和分组成员原有顺序建立输入表，切画布或改线后不复用。
function indexCanvasInputs(byId, graph = state) {
    byId ??= indexCanvasNodes(graph.nodes);
    const sources = new Map();
    const children = new Map();
    function append(map, key, node) {
        const list = map.get(key);
        if (list) list.push(node);
        else map.set(key, [node]);
    }
    for (const edge of graph.edges) {
        const source = byId.get(edge?.source);
        if (source) append(sources, edge.target, source);
    }
    for (const node of graph.nodes) {
        if (node.groupId) append(children, node.groupId, node);
    }
    return { sources: id => sources.get(id) || [], children: id => children.get(id) || [] };
}

// 批量连线变更与单节点更新共用一次传播。只有通过并行节点的路径会继续向下游传播。
function markCanvasDependenciesDirty(ids, changedEdges = [], outputChanged = false) {
    const roots = new Set(ids);
    if (!roots.size && !changedEdges.length) return false;
    const byId = indexCanvasNodes(state.nodes);
    const sync = new Set();
    function needsReferences(node) {
        return node.type === 'ai' || node.type === 'chat';
    }
    for (const edge of changedEdges) {
        const target = byId.get(edge.target);
        if (!target || (target.type !== 'parallel' && !needsReferences(target))) continue;
        roots.add(target.id);
        if (needsReferences(target)) sync.add(target);
    }
    if (!roots.size) return false;
    const outgoing = new Map();
    for (const edge of state.edges) {
        if (!edge?.source) continue;
        const list = outgoing.get(edge.source);
        if (list) list.push(edge.target);
        else outgoing.set(edge.source, [edge.target]);
    }

    // 只有实际输出变化才传播到普通连线。位置、选框、缩略图重绘不触发业务更新。
    if (outputChanged) {
        for (const id of roots) {
            const group = byId.get(id)?.groupId;
            if (group) roots.add(group);
        }
    }
    const pending = new Set(roots);
    for (const id of pending) {
        state.dirtyNodes.add(id);
        if (roots.has(id)) window.invalidateEdgePortSizeCache?.(id);
        const source = byId.get(id);
        if (!source) continue;
        for (const targetId of outgoing.get(id) || []) {
            const target = byId.get(targetId);
            if (!target) continue;
            const propagate = outputChanged && (roots.has(id) || source.type === 'camera');
            if (!propagate && source.type !== 'parallel' && target.type !== 'parallel') continue;
            if (needsReferences(target)) sync.add(target);
            pending.add(targetId);
        }
    }
    const inputs = sync.size > 1 ? indexCanvasInputs(byId) : null;
    for (const node of sync) {
        if (typeof window.syncNodeOrderedReferenceImages === 'function') {
            window.syncNodeOrderedReferenceImages(node, { inputs, includeParallelInputs: node.type === 'ai' });
        } else {
            node.orderedRefImages = null;
        }
    }
    return true;
}

function markCanvasOutputsChanged(ids) {
    return markCanvasDependenciesDirty(ids, [], true);
}

window.markNodeDirty = function markNodeDirty(nodeId) {
    if (!nodeId || !window.state?.dirtyNodes) return;
    if (Array.isArray(state.nodes) && state.edges?.some(edge => edge?.source === nodeId)) {
        markCanvasDependenciesDirty([nodeId]);
    } else {
        state.dirtyNodes.add(nodeId);
        window.invalidateEdgePortSizeCache?.(nodeId);
    }
};

window.markAllNodesDirty = function markAllNodesDirty() {
    window.state.nodes.forEach(n => window.state.dirtyNodes.add(n.id));
};

window.markNodesDirtyByIds = function markNodesDirtyByIds(ids) {
    if (!ids) return;
    ids.forEach(id => window.state.dirtyNodes.add(id));
};

// 同步准备完快照和原图后才改变活动对象与历史位置。准备失败可以重试同一步。
window.applyCanvasHistoryIndex = function applyCanvasHistoryIndex(index, options = {}) {
    window.flushCanvasTextEdit();
    const nextIndex = Math.max(0, Math.min(Number(index) || 0, window.historyStates.length - 1));
    const targetEntry = window.historyStates[nextIndex];
    if (!targetEntry) return false;
    const previous = new Map(window.state.nodes.map(node => [node.id, node]));
    const targetNodes = (targetEntry.nodes || []).map(n => cloneSingleNode(n));
    const targetEdges = (targetEntry.edges || []).map(e => ({ ...e }));
    window.hydrateWorkspaceNodeResourceUrls?.(targetNodes);
    const view = workspaceView.prepareHistory();
    const retained = new Set();
    const liveNodes = window.getLiveGenerationNodes?.() || new Map();
    for (const node of targetNodes) {
        const old = previous.get(node.id);
        if (old && !liveNodes.has(node.id) && view.has(node.id) && isNodeContentEqual(old, node)) retained.add(old);
    }

    window.stopWorkspaceImageImport?.(CanvasDocument.active);
    // 同内容节点沿用原对象及编辑器绑定。运行中的对象只恢复可撤销内容，历史不能启动任务。
    targetNodes.forEach((target, index) => {
        const old = previous.get(target.id);
        if (retained.has(old)) {
            for (const key of CANVAS_HISTORY_LAYOUT_KEYS) {
                if (Object.hasOwn(target, key)) old[key] = target[key];
                else if (Object.hasOwn(old, key)) delete old[key];
            }
            targetNodes[index] = old;
            window.state.dirtyNodes.delete(target.id);
            return;
        }
        window.state.dirtyNodes.add(target.id);
        const live = liveNodes.get(target.id);
        if (!live || target.type !== live.type) return;
        if (live.type === 'chat' && !isFastArrayContentEqual('messages', live.messages, target.messages)) return;
        const keep = key => generationRuntimeFields.has(key) ||
            (live.type === 'preview' && ['results', 'startTime', 'pendingTaskInfo', 'lastTaskId', 'errorMessages'].includes(key));
        for (const key of Object.keys(live)) if (!keep(key) && !(key in target)) delete live[key];
        for (const [key, value] of Object.entries(target)) if (!keep(key)) live[key] = value;
        targetNodes[index] = live;
    });

    window.state.nodes = targetNodes;
    window.state.edges = targetEdges;
    window.historyIndex = nextIndex;
    window.canvasDirty = true;
    window.state.selectedNodes.clear();
    try {
        view.paint(previous, targetNodes, retained);
    } finally {
        publishCurrentCanvasState();
    }
    CanvasBus.emit(CanvasEvents.CANVAS_HISTORY_CHANGED, { restored: true, toast: options.toast });
    return true;
};
