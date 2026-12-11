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

class ObservableSet extends Set {
    add(value) {
        const hasBefore = this.has(value);
        super.add(value);
        if (!hasBefore) {
            notifyNodeSelectionChange();
        }
        return this;
    }
    delete(value) {
        const hasBefore = this.has(value);
        const res = super.delete(value);
        if (hasBefore) {
            notifyNodeSelectionChange();
        }
        return res;
    }
    clear() {
        const sizeBefore = this.size;
        super.clear();
        if (sizeBefore > 0) {
            notifyNodeSelectionChange();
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
    'x', 'y', 'width', 'height', 'zIndex', 'selected',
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

    if (Array.isArray(node.results)) {
        copy.results = node.results.map(r => (r && typeof r === 'object') ? { ...r } : r);
    }
    if (Array.isArray(node.orderedRefImages)) {
        copy.orderedRefImages = node.orderedRefImages.map(r => (r && typeof r === 'object') ? { ...r } : r);
    }
    if (Array.isArray(node.messages)) {
        copy.messages = node.messages.map(m => (m && typeof m === 'object') ? { ...m } : m);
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
    if (node.cropBox && typeof node.cropBox === 'object') {
        copy.cropBox = { ...node.cropBox };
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
function isFastArrayContentEqual(key, arr1, arr2) {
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
            if (r1.id !== r2.id || r1.url !== r2.url || r1.thumb !== r2.thumb ||
                r1.status !== r2.status || r1.seed !== r2.seed || r1.prompt !== r2.prompt ||
                r1.width !== r2.width || r1.height !== r2.height || r1.model !== r2.model) {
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
            if (m1.id !== m2.id || m1.url !== m2.url || m1.type !== m2.type || m1.weight !== m2.weight) {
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
function isNodeContentEqual(n1, n2) {
    if (n1 === n2) return true;
    if (!n1 || !n2) return false;
    if (n1.type !== n2.type) return false;

    for (const key in n1) {
        if (!Object.prototype.hasOwnProperty.call(n1, key)) continue;
        if (key.startsWith('_') || CANVAS_HISTORY_LAYOUT_KEYS.has(key)) continue;

        const v1 = n1[key];
        const v2 = n2[key];
        if (v1 === v2) continue;
        if (v1 == null && v2 == null) continue;
        if (v1 == null || v2 == null) return false;

        const t1 = typeof v1;
        if (t1 !== typeof v2) return false;

        if (t1 === 'object') {
            if (Array.isArray(v1)) {
                if (!isFastArrayContentEqual(key, v1, v2)) return false;
            } else {
                if (!isFastObjectContentEqual(v1, v2)) return false;
            }
            continue;
        }

        if (v1 !== v2) return false;
    }

    for (const key in n2) {
        if (!Object.prototype.hasOwnProperty.call(n2, key)) continue;
        if (key.startsWith('_') || CANVAS_HISTORY_LAYOUT_KEYS.has(key)) continue;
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

    if (nodeDelta > 0) {
        return {
            identical: false,
            changedNodeIds: null,
            edgesChanged,
            label: explicitLabel || `新增 ${nodeDelta} 个节点`
        };
    }
    if (nodeDelta < 0) {
        return {
            identical: false,
            changedNodeIds: null,
            edgesChanged,
            label: explicitLabel || `删除 ${Math.abs(nodeDelta)} 个节点`
        };
    }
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

        if (!isNodeContentEqual(pn, cn)) {
            contentChanged = true;
            changedNodeIds.add(cn.id);
        }
    }

    if (!edgesChanged && !movedOrResized && !contentChanged && changedNodeIds.size === 0) {
        return { identical: true };
    }

    let inferredLabel = '更新画布';
    if (edgeDelta > 0) {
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

// 兼容导出判定函数
function isCanvasStateIdentical(snapshot, currentState) {
    if (!snapshot || !currentState) return false;
    const diff = diffCanvasState(snapshot, currentState.nodes || [], currentState.edges || []);
    return !!diff.identical;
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

window.recordHistory = function recordHistory(options = {}) {
    const label = typeof options === 'string' ? options : (options && (options.label || options.actionLabel || options.action));
    const explicitChangedIds = (options && Array.isArray(options.changedNodeIds) && options.changedNodeIds.length > 0)
        ? new Set(options.changedNodeIds)
        : null;
    const current = window.historyStates[window.historyIndex];
    const currNodes = window.state.nodes || [];
    const currEdges = window.state.edges || [];

    // 单遍极速差分检测（< 0.1ms 完成去重、变更集收集与动作推导）
    const diff = diffCanvasState(current, currNodes, currEdges, label);
    if (diff.identical) {
        return;
    }

    // 游标非末尾时记录新操作，截断重做分支
    if (window.historyIndex < window.historyStates.length - 1) {
        window.historyStates = window.historyStates.slice(0, window.historyIndex + 1);
    }

    // 结构共享（Structural Sharing）：仅克隆发生修改的节点，未改动节点直接复用上一个快照的历史引用
    const prevMap = current ? new Map((current.nodes || []).map(n => [n.id, n])) : null;
    const changedSet = explicitChangedIds || diff.changedNodeIds;
    const nextNodes = new Array(currNodes.length);

    for (let i = 0; i < currNodes.length; i++) {
        const cn = currNodes[i];
        const pn = prevMap ? prevMap.get(cn.id) : null;
        const mustClone = !pn || !changedSet || changedSet.has(cn.id);
        nextNodes[i] = mustClone ? cloneSingleNode(cn) : pn;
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

    window.historyStates.push(nextEntry);
    if (window.historyStates.length > 30) {
        window.historyStates.shift();
    }
    window.historyIndex = window.historyStates.length - 1;
    if (window.canvasHistoryReady) window.canvasDirty = true;
    if (typeof window.refreshOperationHistoryIfVisible === 'function') {
        window.refreshOperationHistoryIfVisible();
    }
};

window.markCanvasClean = function markCanvasClean() {
    window.canvasHistoryReady = true;
    window.canvasDirty = false;
};

// === 脏标记管理 ===
window.markNodeDirty = function markNodeDirty(nodeId) {
    if (!nodeId || !window.state || !window.state.dirtyNodes) return;
    window.state.dirtyNodes.add(nodeId);
    window.invalidateEdgePortSizeCache?.(nodeId);

    if (Array.isArray(window.state.nodes) && Array.isArray(window.state.edges)) {
        // 预建索引替代 BFS 内部的 find/filter 线性扫描，
        // 并用游标代替 shift()，避免大画布长并行链上的 O(n^3) 退化
        const nodeById = new Map(window.state.nodes.map(n => [n.id, n]));
        const edgesBySource = new Map();
        window.state.edges.forEach(edge => {
            if (!edge || !edge.source) return;
            const list = edgesBySource.get(edge.source);
            if (list) list.push(edge);
            else edgesBySource.set(edge.source, [edge]);
        });

        const visited = new Set([nodeId]);
        const queue = [nodeId];
        let cursor = 0;
        while (cursor < queue.length) {
            const currId = queue[cursor++];
            const currNode = nodeById.get(currId);
            if (!currNode) continue;

            const outEdges = edgesBySource.get(currId) || [];
            outEdges.forEach(edge => {
                const targetId = edge.target;
                if (!targetId || visited.has(targetId)) return;
                visited.add(targetId);
                const targetNode = nodeById.get(targetId);
                if (!targetNode) return;

                if (currNode.type === 'parallel' || targetNode.type === 'parallel') {
                    window.state.dirtyNodes.add(targetId);
                    if ((targetNode.type === 'ai' || targetNode.type === 'chat') && typeof window.syncNodeOrderedReferenceImages === 'function') {
                        window.syncNodeOrderedReferenceImages(targetNode, { includeParallelInputs: targetNode.type === 'ai' });
                    }
                    queue.push(targetId);
                }
            });
        }
    }
};

window.markAllNodesDirty = function markAllNodesDirty() {
    window.state.nodes.forEach(n => window.state.dirtyNodes.add(n.id));
};

window.markNodesDirtyByIds = function markNodesDirtyByIds(ids) {
    if (!ids) return;
    ids.forEach(id => window.state.dirtyNodes.add(id));
};

// === 核心历史快照恢复（零闪烁 DOM 布局就地更新与局部精准重构） ===
window.applyCanvasHistoryIndex = function applyCanvasHistoryIndex(index, options = {}) {
    const nextIndex = Math.max(0, Math.min(Number(index) || 0, window.historyStates.length - 1));
    const targetEntry = window.historyStates[nextIndex];
    if (!targetEntry) return false;

    const prevNodes = window.state.nodes || [];
    const prevEdges = window.state.edges || [];
    const targetNodes = (targetEntry.nodes || []).map(n => cloneSingleNode(n));
    const targetEdges = (targetEntry.edges || []).map(e => ({ ...e }));

    // 1. 生图运行态保护：若当前画布正在进行生图，保留其进行中的任务标记与进度结果
    const generatingMap = new Map();
    prevNodes.forEach(node => {
        if (node && (node.isGenerating || Number(node.activeGenerationCount || 0) > 0 || (Array.isArray(node.activeGenerationTokens) && node.activeGenerationTokens.length > 0))) {
            generatingMap.set(node.id, {
                isGenerating: node.isGenerating,
                activeGenerationCount: node.activeGenerationCount,
                activeGenerationStartTime: node.activeGenerationStartTime,
                activeGenerationTokens: node.activeGenerationTokens,
                results: node.results
            });
        }
    });

    targetNodes.forEach(node => {
        const activeGen = generatingMap.get(node.id);
        if (activeGen) {
            node.isGenerating = activeGen.isGenerating;
            node.activeGenerationCount = activeGen.activeGenerationCount;
            node.activeGenerationStartTime = activeGen.activeGenerationStartTime;
            node.activeGenerationTokens = activeGen.activeGenerationTokens;
            if (activeGen.results && node.results) {
                node.results = Array.isArray(activeGen.results)
                    ? activeGen.results.map(r => (r && typeof r === 'object') ? { ...r } : r)
                    : [];
            }
        }
    });

    // 2. 更新全局状态指针
    window.historyIndex = nextIndex;
    window.state.nodes = targetNodes;
    window.state.edges = targetEdges;
    window.state.selectedNodes.clear();
    window.canvasDirty = true;

    // 3. 精准差异应用（零闪烁核心）：
    const prevMap = new Map(prevNodes.map(n => [n.id, n]));
    const targetMap = new Map(targetNodes.map(n => [n.id, n]));
    const mountedEls = typeof getMountedNodeElements === 'function' ? getMountedNodeElements() : [];
    const mountedMap = new Map(mountedEls.map(el => [el.id, el]));

    // 目标快照中没有、但 DOM 中存在的节点 -> 目标快照中已被删除，直接卸载
    mountedEls.forEach(el => {
        if (!targetMap.has(el.id)) {
            if (typeof window.disconnectNodeAutoSize === 'function') {
                window.disconnectNodeAutoSize(el, el.id);
            }
            el.remove();
        }
    });

    // 遍历目标节点：
    targetNodes.forEach(node => {
        const el = mountedMap.get(node.id) || document.getElementById(node.id);
        const prevNode = prevMap.get(node.id);

        if (!el || !prevNode) {
            // 新增或从已删除状态恢复的节点：标记脏节点，由 renderNodes 创建 DOM
            window.state.dirtyNodes.add(node.id);
        } else {
            // 节点元素已在 DOM 中存在：比对内容
            if (isNodeContentEqual(prevNode, node)) {
                // 内容完全一样（仅移动位置、改变尺寸、未发生内容修改）：
                // 绝对不标记脏节点！绝不销毁 DOM！直接就地应用 CSS 坐标与尺寸，图片保持原样不刷新
                window.state.dirtyNodes.delete(node.id);
                if (typeof window.applyNodeElementLayout === 'function') {
                    window.applyNodeElementLayout(el, node);
                }
            } else {
                // 内容发生实质改变（文字/参数修改等）：标记脏节点，由 renderNodes 重建
                window.state.dirtyNodes.add(node.id);
            }
        }
    });

    const edgesChanged = !areCanvasEdgesEqual(prevEdges, targetEdges);

    if (typeof renderNodes === 'function') {
        renderNodes();
    }
    if (typeof renderEdges === 'function') {
        renderEdges();
    }

    if (typeof updateAlignPanelVisibility === 'function') updateAlignPanelVisibility();
    if (typeof updateCanvasStatus === 'function') updateCanvasStatus();
    if (typeof window.renderOperationHistory === 'function') window.renderOperationHistory();
    if (options.toast) showToast(options.toast);
    return true;
};

window.undo = function undo() {
    if (typeof window.stopActiveAlignAnimation === 'function') window.stopActiveAlignAnimation();
    if (window.historyIndex > 0) {
        window.historyIndex--;
        const entry = window.historyStates[window.historyIndex];
        const label = entry?.label ? `撤销：${entry.label}` : '撤销操作';
        applyCanvasHistoryIndex(window.historyIndex, { toast: label, actionLabel: '撤销' });
    } else {
        showToast('已是最初记录');
    }
};

window.redo = function redo() {
    if (typeof window.stopActiveAlignAnimation === 'function') window.stopActiveAlignAnimation();
    if (window.historyIndex < window.historyStates.length - 1) {
        window.historyIndex++;
        const entry = window.historyStates[window.historyIndex];
        const label = entry?.label ? `重做：${entry.label}` : '重做操作';
        applyCanvasHistoryIndex(window.historyIndex, { toast: label, actionLabel: '重做' });
    } else {
        showToast('已是最新记录');
    }
};
