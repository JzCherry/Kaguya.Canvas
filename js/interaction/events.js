window.pressedKeys = new Set();
window.keyIndicator = document.getElementById('key-indicator');
function updateKeyIndicator() {
    keyIndicator.innerHTML = '';
    pressedKeys.forEach(key => {
        const badge = document.createElement('div'); badge.className = 'key-badge';
        let displayKey = key; if (key === 'Control') displayKey = 'Ctrl'; if (key === ' ') displayKey = 'Space';
        badge.textContent = displayKey; keyIndicator.appendChild(badge);
    });
}

function isCanvasTextInputActive(target) {
    const el = target || document.activeElement;
    if (!el) return false;
    return !!(
        el.isContentEditable ||
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        (el.closest && el.closest('[contenteditable="true"], .rich-ref-editor, .node-ai-prompt, .node-content-text'))
    );
}
window.isCanvasTextInputActive = isCanvasTextInputActive;

function updateCanvasSpacePanState(isPressed, target) {
    const container = window.container || document.getElementById('canvas-container');
    if (!container) return;
    if (isPressed) {
        if (!isCanvasTextInputActive(target)) {
            container.classList.add('is-space-pressed');
        } else {
            container.classList.remove('is-space-pressed');
        }
    } else {
        container.classList.remove('is-space-pressed');
    }
}
window.updateCanvasSpacePanState = updateCanvasSpacePanState;

function stepPreviewNodeFocusPage(node, direction) {
    if (!node || node.type !== 'preview' || node.previewMode !== 'focus') return false;
    const imageItems = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
    if (imageItems.length <= 1) return false;
    const activeIndex = imageItems.some(item => item.index === node.activePreviewIndex)
        ? node.activePreviewIndex
        : (imageItems[0] ? imageItems[0].index : 0);
    const currentPos = imageItems.findIndex(item => item.index === activeIndex);
    if (currentPos === -1) return false;
    let nextPos = currentPos + direction;
    if (nextPos < 0) nextPos = imageItems.length - 1;
    if (nextPos >= imageItems.length) nextPos = 0;
    const nextItem = imageItems[nextPos];
    if (nextItem) {
        node.activePreviewIndex = nextItem.index;
        if (typeof fitPreviewNodeToContent === 'function') fitPreviewNodeToContent(node);
        if (typeof markNodeDirty === 'function') markNodeDirty(node.id);
        return true;
    }
    return false;
}
window.stepPreviewNodeFocusPage = stepPreviewNodeFocusPage;

window.addEventListener('keydown', (e) => {
    if (window.__sketchPadOpen || (window.SketchPad && typeof window.SketchPad.isOpen === 'function' && window.SketchPad.isOpen())) return;
    
    const isShortcutCaptureInput = e.target.closest && e.target.closest('.shortcut-key-input');
    if (isShortcutCaptureInput) return;

    // 检查焦点是否在可编辑文本框内
    const isInputTarget = !!(e.target.closest && (
        e.target.closest('.node-content-text') ||
        e.target.closest('.node-ai-prompt') ||
        e.target.closest('.rich-ref-editor') ||
        e.target.isContentEditable ||
        e.target.closest('[contenteditable="true"]') ||
        e.target.tagName === 'INPUT' ||
        e.target.tagName === 'TEXTAREA' ||
        e.target.tagName === 'SELECT'
    ));

    // 仅在非输入框内操作时，才记录全局按键状态与更新按键指示器，杜绝打字期间频繁操作 DOM
    if (!isInputTarget) {
        if (!pressedKeys.has(e.key)) { pressedKeys.add(e.key); updateKeyIndicator(); }
        if (typeof updatePreviewRegenerateHotkeyState === 'function') updatePreviewRegenerateHotkeyState();
    }

    // 过滤输入法合成态（IME Composition），输入法打字选词时绝不视为实体空格或触发拦截
    const isIME = e.isComposing || e.keyCode === 229;
    if ((e.code === 'Space' || e.key === ' ') && !isIME) {
        if (!isInputTarget && !isCanvasTextInputActive(e.target)) {
            state.keys.space = true;
            updateCanvasSpacePanState(true, e.target);
        }
    }

    // 如果焦点在输入框内，不触发快捷键（Ctrl+S / Ctrl+Shift+S 始终放行触发画布保存）
    let shouldIgnore = isInputTarget;
    if (shouldIgnore) {
        const isCtrl = e.ctrlKey || e.metaKey;
        const key = e.key ? e.key.toLowerCase() : '';
        if (isCtrl && key === 's') {
            shouldIgnore = false;
        } else {
            // 特殊处理：如果是绘图节点的提示词焦点区域，允许非编辑性快捷键（如 F 功能键，或非 A/C/V/X/Z/Y/1-9 的 Ctrl/Alt 组合键）通过
            const isDrawingNodePrompt = e.target.closest && (e.target.closest('.node-ai-prompt') || e.target.closest('.rich-ref-editor')) && (e.target.closest('.node-type-ai') || e.target.closest('.node'));
            if (isDrawingNodePrompt) {
                const isAlt = e.altKey;
                const isFKey = /^f[1-9][0-2]?$/.test(key);
                const isEditingCombo = isCtrl && ['a', 'c', 'v', 'x', 'z', 'y'].includes(key);
                const isRefImageCombo = isCtrl && /^[1-9]$/.test(key);
                if (isFKey || ((isCtrl || isAlt) && !isEditingCombo && !isRefImageCombo)) {
                    shouldIgnore = false;
                }
            }
        }
    }
    if (shouldIgnore) return;

    if (e.key === 'Escape') {
        if (state.interaction && state.interaction.mode === 'drawing_edge') {
            e.preventDefault();
            e.stopPropagation();
            if (typeof resetCanvasInteractionState === 'function') resetCanvasInteractionState();
            return;
        }
    }

    // === 选中预览节点且在大图模式下，支持左右方向键与前进/后退翻页切换图 ===
    const isFocusPrevKey = e.key === 'ArrowLeft' || 
        e.key === 'BrowserBack' || 
        (e.altKey && e.key === 'ArrowLeft') || 
        e.key === 'PageUp' || 
        (!isInputTarget && e.key === 'Backspace');
    const isFocusNextKey = e.key === 'ArrowRight' || 
        e.key === 'BrowserForward' || 
        (e.altKey && e.key === 'ArrowRight') || 
        e.key === 'PageDown';

    if (isFocusPrevKey || isFocusNextKey) {
        const elLightbox = document.getElementById('lightbox');
        if (!elLightbox || !elLightbox.classList.contains('show')) {
            const selectedPreviewNodes = (state.nodes || []).filter(node => 
                node.type === 'preview' && 
                node.previewMode === 'focus' && 
                state.selectedNodes.has(node.id)
            );
            if (selectedPreviewNodes.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                const direction = isFocusPrevKey ? -1 : 1;
                let hasChanged = false;
                selectedPreviewNodes.forEach(node => {
                    if (stepPreviewNodeFocusPage(node, direction)) {
                        hasChanged = true;
                    }
                });
                if (hasChanged) {
                    if (typeof renderNodes === 'function') renderNodes();
                    if (typeof renderEdges === 'function') renderEdges();
                }
                return;
            }
        }
    }

    const isCtrl = e.ctrlKey || e.metaKey;
    if (e.key === 'Control' || e.key === 'Meta') state.keys.ctrl = true;
    if (e.key === 'Shift') {
        state.keys.shift = true;
        if (window.container) window.container.classList.add('shift-key-pressed');
    }
    if (e.key === 'Alt') { state.keys.alt = true; e.preventDefault(); }
    if (e.code === 'Space' || e.key === ' ') {
        if (!isInputTarget && !isCanvasTextInputActive(e.target)) {
            state.keys.space = true;
            updateCanvasSpacePanState(true, e.target);
            if (window.appSettings && window.appSettings.photoshopControls) e.preventDefault();
        }
    }
    if ((e.key === 'Control' || e.key === 'Meta' || e.key === 'Shift') && typeof refreshCanvasEdgeInteractionState === 'function') {
        setTimeout(() => refreshCanvasEdgeInteractionState(), 0);
    }
    
    // === Undo & Redo ===
    if (isCtrl && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if (isCtrl && e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); redo(); return; }
    if (isCtrl && !e.shiftKey && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }

    // === F5 刷新缩略图 ===
    if (e.key === 'F5') {
        e.preventDefault();
        markAllNodesDirty();
        renderNodes();
        showToast('已刷新所有节点缩略图');
        return;
    }

    if (typeof handleConfiguredShortcut === 'function' && handleConfiguredShortcut(e)) return;

    // === 粘贴快捷键监听 ===
    if (isCtrl && e.key.toLowerCase() === 'v') {
        if (e.target.closest('.node-content-text, .node-ai-prompt, .rich-ref-editor') || e.target.isContentEditable || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
            return;
        }
        // 允许原生 paste 事件自然派发，由 drag-paste.js 统一智能识别剪贴板内容（外部图片/便签文本/结构化节点包）
        // 绝不在此处无条件 preventDefault，确保系统剪贴板中的外部图片/截图能正常触发原生 paste 导入
        window.__lastCtrlVKeyDownTime = Date.now();
    }


    if (e.key === 'Delete') {
        if (state.selectedNodes && state.selectedNodes.size > 0) {
            e.preventDefault();
            deleteSelectedCanvasNodes();
        }
    }
});

function pasteDirectNodesAtCursor(options = {}) {
    const hasDirectClipboardNodes = state.clipboard && state.clipboard.nodes && state.clipboard.nodes.length > 0;
    const sourceNodes = hasDirectClipboardNodes
        ? state.clipboard.nodes.map(id => state.nodes.find(n => n.id === id)).filter(Boolean)
        : [];

    if (sourceNodes.length === 0) return false;

    const mouseX = options.mouseX ?? window.currentMouseX;
    const mouseY = options.mouseY ?? window.currentMouseY;
    const isMouseInWindow = typeof mouseX === 'number' && typeof mouseY === 'number' &&
        Number.isFinite(mouseX) && Number.isFinite(mouseY) &&
        mouseX >= 0 && mouseX <= window.innerWidth &&
        mouseY >= 0 && mouseY <= window.innerHeight;

    let offsetX = 0;
    let offsetY = 0;

    if (isMouseInWindow && typeof screenToWorld === 'function') {
        let minX = Infinity;
        let minY = Infinity;
        sourceNodes.forEach(node => {
            if (node.x < minX) minX = node.x;
            if (node.y < minY) minY = node.y;
        });

        const worldMouse = screenToWorld(mouseX, mouseY);
        const lastMouse = state.clipboard.lastPasteMouse;
        const isSameLocation = lastMouse && Math.hypot(mouseX - lastMouse.x, mouseY - lastMouse.y) < 15;

        if (isSameLocation) {
            state.clipboard.pasteCount = (state.clipboard.pasteCount || 0) + 1;
        } else {
            state.clipboard.pasteCount = 0;
            state.clipboard.lastPasteMouse = { x: mouseX, y: mouseY };
        }

        const cascadeStep = state.clipboard.pasteCount * 28;
        const targetX = worldMouse.x + cascadeStep;
        const targetY = worldMouse.y + cascadeStep;

        offsetX = targetX - minX;
        offsetY = targetY - minY;
    } else {
        state.clipboard.pasteCount = (state.clipboard.pasteCount || 0) + 1;
        const step = state.clipboard.pasteCount * 30;
        offsetX = step;
        offsetY = step;
    }

    const { newNodes, newEdges } = cloneNodesAndEdges(state.clipboard.nodes, offsetX, offsetY);
    if (newNodes.length > 0) {
        state.nodes.push(...newNodes);
        state.edges.push(...newEdges);
        state.selectedNodes.clear();
        newNodes.forEach(n => state.selectedNodes.add(n.id));
        renderNodes();
        renderEdges();
        recordHistory();
        updateAlignPanelVisibility();
        showToast('模块粘贴成功');
        return true;
    }
    return false;
}
window.pasteDirectNodesAtCursor = pasteDirectNodesAtCursor;

function deleteSelectedCanvasNodes() {
    if (!state.selectedNodes || state.selectedNodes.size === 0) return false;

    const toDelete = new Set(state.selectedNodes);
    // 联动删除组内子节点
    state.selectedNodes.forEach(id => {
        const node = state.nodes.find(n => n.id === id);
        if (node && node.type === 'group') {
            state.nodes.forEach(n => {
                if (n.groupId === node.id) {
                    toDelete.add(n.id);
                }
            });
        }
    });

    // 联动删除由于子节点全被删除而导致的空组
    const remainingGroups = state.nodes.filter(n => n.type === 'group' && !toDelete.has(n.id));
    remainingGroups.forEach(g => {
        const remainingChildren = state.nodes.filter(n => n.groupId === g.id && !toDelete.has(n.id));
        if (remainingChildren.length === 0) {
            toDelete.add(g.id);
        }
    });

    // 记录被移除的边与将被删除节点，用于刷新下游参考图与调用插件 destroy 生命周期
    const removedEdges = state.edges.filter(edge => toDelete.has(edge.source) || toDelete.has(edge.target));
    const deletedNodesList = state.nodes.filter(node => toDelete.has(node.id));
    if (window.NodeRegistry && typeof window.NodeRegistry.safeDestroy === 'function') {
        deletedNodesList.forEach(deletedNode => {
            window.NodeRegistry.safeDestroy(deletedNode);
        });
    }

    // 过滤连线和节点数据
    state.edges = state.edges.filter(edge => !toDelete.has(edge.source) && !toDelete.has(edge.target));
    state.nodes = state.nodes.filter(node => !toDelete.has(node.id));

    // 刷新下游节点引用状态与脏标记
    if (removedEdges.length > 0 && typeof refreshReferenceNodesAfterEdgesChanged === 'function') {
        refreshReferenceNodesAfterEdgesChanged(removedEdges);
    }
    removedEdges.forEach(edge => {
        if (!toDelete.has(edge.target) && typeof markNodeDirty === 'function') {
            markNodeDirty(edge.target);
        }
    });

    // 更新剩余非空组的包围盒
    remainingGroups.forEach(g => {
        if (!toDelete.has(g.id) && typeof updateGroupBounds === 'function') {
            updateGroupBounds(g.id);
        }
    });

    // 彻底清理被删除节点的 DOM 元素、脏标记与观察器
    toDelete.forEach(id => {
        state.dirtyNodes?.delete(id);
        const el = document.getElementById(id);
        if (typeof window.disconnectNodeAutoSize === 'function') {
            window.disconnectNodeAutoSize(el, id);
        } else if (el) {
            const obs = el.__nodeAutoSizeObservers || el._nodeAutoSizeObserver;
            if (obs) {
                obs.resizeObserver?.disconnect();
                obs.mutationObserver?.disconnect();
            }
        }
        if (el) {
            el.remove();
        }
    });

    state.selectedNodes.clear();
    renderNodes();
    if (typeof updateAlignPanelVisibility === 'function') updateAlignPanelVisibility();
    if (typeof renderEdges === 'function') renderEdges();
    if (typeof recordHistory === 'function') recordHistory({ topologyChanged: true, label: '删除节点' });
    showToast("已删除选中内容");
    return true;
}

window.deleteSelectedCanvasNodes = deleteSelectedCanvasNodes;
window.addEventListener('keyup', (e) => {
    pressedKeys.delete(e.key); updateKeyIndicator();
    if (typeof updatePreviewRegenerateHotkeyState === 'function') updatePreviewRegenerateHotkeyState();
    if (e.key === 'Control' || e.key === 'Meta') state.keys.ctrl = false;
    if (e.key === 'Shift') {
        state.keys.shift = false;
        clearSnapGuides();
        if (window.container) window.container.classList.remove('shift-key-pressed');
        if (state.interaction && state.interaction.mode === 'drawing_edge' && (e.buttons === 0 || !e.buttons)) {
            if (typeof resetCanvasInteractionState === 'function') resetCanvasInteractionState();
        }
    }
    if (e.key === 'Alt') state.keys.alt = false;
    if (e.code === 'Space' || e.key === ' ') {
        state.keys.space = false;
        updateCanvasSpacePanState(false);
    }
    if ((e.key === 'Control' || e.key === 'Meta' || e.key === 'Shift') && typeof refreshCanvasEdgeInteractionState === 'function') {
        refreshCanvasEdgeInteractionState();
    }
});
window.addEventListener('compositionstart', () => {
    state.keys.space = false;
    updateCanvasSpacePanState(false);
});
window.addEventListener('compositionend', () => {
    state.keys.space = false;
    updateCanvasSpacePanState(false);
});
window.addEventListener('blur', () => {
    pressedKeys.clear();
    updateKeyIndicator();
    state.keys.ctrl = false;
    state.keys.shift = false;
    if (window.container) window.container.classList.remove('shift-key-pressed');
    state.keys.alt = false;
    state.keys.space = false;
    updateCanvasSpacePanState(false);
    state.interaction.shouldCloneOnDrag = false;
    if (typeof updatePreviewRegenerateHotkeyState === 'function') updatePreviewRegenerateHotkeyState();
    clearSnapGuides();
    hidePromptRefTooltip();
    if (typeof resetCanvasInteractionState === 'function') {
        resetCanvasInteractionState();
    }
    if (typeof clearCanvasEdgeInteractionState === 'function') clearCanvasEdgeInteractionState({ notify: false, recordHistory: true });
});

function getLastArrayAlignColumns() {
    const value = parseInt(localStorage.getItem('canvas_array_align_columns') || '', 10);
    return [2, 4, 6, 8].includes(value) ? value : null;
}

function setLastArrayAlignColumns(columns) {
    const value = parseInt(columns, 10);
    if (![2, 4, 6, 8].includes(value)) return null;
    localStorage.setItem('canvas_array_align_columns', String(value));
    return value;
}

function buildAlignItems(nodes, boundsList) {
    return nodes.map((node, i) => {
        const b = boundsList ? (boundsList[i] || getNodeBounds(node.id)) : getNodeBounds(node.id);
        const w = Number(b?.w || node.width) || 200;
        const h = Number(b?.h || node.height) || 150;
        const x = Number(b?.x ?? node.x) || 0;
        const y = Number(b?.y ?? node.y) || 0;
        return {
            node,
            bounds: {
                x,
                y,
                w,
                h,
                right: x + w,
                bottom: y + h,
                cx: x + w / 2,
                cy: y + h / 2
            },
            originalIndex: i
        };
    }).filter(item => item.node && item.bounds);
}

// 智能检测选中节点的几何排列意图（单列竖排 / 单行横排 / 多列网格）
function detectNodeAlignmentIntent(items) {
    if (!items || items.length <= 1) return { intent: 'auto', columns: null };

    const xs = items.map(it => it.bounds.x);
    const rights = items.map(it => it.bounds.right);
    const ys = items.map(it => it.bounds.y);
    const bottoms = items.map(it => it.bounds.bottom);
    const cxs = items.map(it => it.bounds.cx);
    const cys = items.map(it => it.bounds.cy);

    const minX = Math.min(...xs);
    const maxX = Math.max(...rights);
    const minY = Math.min(...ys);
    const maxY = Math.max(...bottoms);
    const totalW = maxX - minX;
    const totalH = maxY - minY;

    const avgW = items.reduce((sum, it) => sum + it.bounds.w, 0) / items.length;
    const avgH = items.reduce((sum, it) => sum + it.bounds.h, 0) / items.length;

    const maxCxDiff = Math.max(...cxs) - Math.min(...cxs);
    const maxCyDiff = Math.max(...cys) - Math.min(...cys);

    // 1. 单列竖排意图（Vertical Single Column Intent）
    // 典型特征：所有节点的水平跨度极小（不超过单个节点平均宽度的1.6倍，或中心点横向偏差小），且纵向跨度显著
    const isNarrowColumn = totalW <= avgW * 1.6 || maxCxDiff <= avgW * 0.7;
    if (isNarrowColumn && (totalH >= avgH * 1.2 || maxCyDiff >= avgH * 0.75)) {
        return { intent: 'column', columns: 1 };
    }

    // 2. 单行横排意图（Horizontal Single Row Intent）
    // 典型特征：所有节点的垂直跨度极小（不超过单个节点平均高度的1.6倍，或中心点纵向偏差小），且横向跨度显著
    const isNarrowRow = totalH <= avgH * 1.6 || maxCyDiff <= avgH * 0.7;
    if (isNarrowRow && (totalW >= avgW * 1.2 || maxCxDiff >= avgW * 0.75)) {
        return { intent: 'row', columns: items.length };
    }

    return { intent: 'grid', columns: null };
}

// 传递性行聚类：严格按垂直重心聚类行，同时阻止水平重叠节点误并同行
function clusterItemsIntoRows(items) {
    if (!items || items.length === 0) return [];
    const sorted = [...items].sort((a, b) =>
        a.bounds.cy - b.bounds.cy ||
        a.bounds.y - b.bounds.y ||
        a.bounds.cx - b.bounds.cx ||
        a.originalIndex - b.originalIndex
    );

    const rows = [];
    for (const item of sorted) {
        if (rows.length === 0) {
            rows.push({
                items: [item],
                sumCy: item.bounds.cy,
                sumH: item.bounds.h,
                avgCy: item.bounds.cy,
                avgH: item.bounds.h
            });
            continue;
        }

        const lastRow = rows[rows.length - 1];
        const hasHorizontalOverlap = lastRow.items.some(m => {
            const overlapX = Math.min(item.bounds.right, m.bounds.right) - Math.max(item.bounds.x, m.bounds.x);
            return overlapX > Math.min(item.bounds.w, m.bounds.w) * 0.35;
        });

        const rowTop = lastRow.avgCy - lastRow.avgH / 2;
        const rowBottom = lastRow.avgCy + lastRow.avgH / 2;
        const overlapY = Math.min(item.bounds.bottom, rowBottom) - Math.max(item.bounds.y, rowTop);
        const sameRow = !hasHorizontalOverlap && (
            Math.abs(item.bounds.cy - lastRow.avgCy) <= Math.max(item.bounds.h, lastRow.avgH) * 0.55 ||
            overlapY > Math.min(item.bounds.h, lastRow.avgH) * 0.25
        );

        if (sameRow) {
            lastRow.items.push(item);
            lastRow.sumCy += item.bounds.cy;
            lastRow.sumH += item.bounds.h;
            lastRow.avgCy = lastRow.sumCy / lastRow.items.length;
            lastRow.avgH = lastRow.sumH / lastRow.items.length;
        } else {
            rows.push({
                items: [item],
                sumCy: item.bounds.cy,
                sumH: item.bounds.h,
                avgCy: item.bounds.cy,
                avgH: item.bounds.h
            });
        }
    }

    rows.forEach(row => {
        row.items.sort((a, b) =>
            a.bounds.cx - b.bounds.cx ||
            a.bounds.x - b.bounds.x ||
            a.originalIndex - b.originalIndex
        );
    });
    rows.sort((a, b) => a.avgCy - b.avgCy);
    return rows.map(r => r.items);
}

// 传递性列聚类：严格按水平重心聚类列，同时阻止垂直重叠节点误并同列
function clusterItemsIntoColumns(items) {
    if (!items || items.length === 0) return [];
    const sorted = [...items].sort((a, b) =>
        a.bounds.cx - b.bounds.cx ||
        a.bounds.x - b.bounds.x ||
        a.bounds.cy - b.bounds.cy ||
        a.originalIndex - b.originalIndex
    );

    const cols = [];
    for (const item of sorted) {
        if (cols.length === 0) {
            cols.push({
                items: [item],
                sumCx: item.bounds.cx,
                sumW: item.bounds.w,
                avgCx: item.bounds.cx,
                avgW: item.bounds.w
            });
            continue;
        }

        const lastCol = cols[cols.length - 1];
        const hasVerticalOverlap = lastCol.items.some(m => {
            const overlapY = Math.min(item.bounds.bottom, m.bounds.bottom) - Math.max(item.bounds.y, m.bounds.y);
            return overlapY > Math.min(item.bounds.h, m.bounds.h) * 0.35;
        });

        const colLeft = lastCol.avgCx - lastCol.avgW / 2;
        const colRight = lastCol.avgCx + lastCol.avgW / 2;
        const overlapX = Math.min(item.bounds.right, colRight) - Math.max(item.bounds.x, colLeft);
        const sameCol = !hasVerticalOverlap && (
            Math.abs(item.bounds.cx - lastCol.avgCx) <= Math.max(item.bounds.w, lastCol.avgW) * 0.55 ||
            overlapX > Math.min(item.bounds.w, lastCol.avgW) * 0.25
        );

        if (sameCol) {
            lastCol.items.push(item);
            lastCol.sumCx += item.bounds.cx;
            lastCol.sumW += item.bounds.w;
            lastCol.avgCx = lastCol.sumCx / lastCol.items.length;
            lastCol.avgW = lastCol.sumW / lastCol.items.length;
        } else {
            cols.push({
                items: [item],
                sumCx: item.bounds.cx,
                sumW: item.bounds.w,
                avgCx: item.bounds.cx,
                avgW: item.bounds.w
            });
        }
    }

    cols.forEach(col => {
        col.items.sort((a, b) =>
            a.bounds.cy - b.bounds.cy ||
            a.bounds.y - b.bounds.y ||
            a.originalIndex - b.originalIndex
        );
    });
    cols.sort((a, b) => a.avgCx - b.avgCx);
    return cols.map(c => c.items);
}

// 保持相对结构与原有顺序的二维空间整理
function tidySpatialItems(items, options = {}) {
    if (!items || items.length === 0) return { x: 0, y: 0, w: 0, h: 0 };

    const gap = options.gap ?? 36;
    const getLayoutW = (it) => Number.isFinite(it.layoutW) ? it.layoutW : it.bounds.w;
    const getLayoutH = (it) => Number.isFinite(it.layoutH) ? it.layoutH : it.bounds.h;
    const writeItemPos = (it, x, y) => {
        if (typeof options.applyPosition === 'function') {
            options.applyPosition(it, x, y);
        } else if (it.node) {
            it.node.x = x;
            it.node.y = y;
        }
    };

    const origMinX = Math.min(...items.map(it => it.bounds.x));
    const origMinY = Math.min(...items.map(it => it.bounds.y));
    const origMaxX = Math.max(...items.map(it => it.bounds.right));
    const origMaxY = Math.max(...items.map(it => it.bounds.bottom));
    const origW = origMaxX - origMinX;
    const origH = origMaxY - origMinY;
    const origCx = origMinX + origW / 2;
    const origCy = origMinY + origH / 2;

    const anchorX = options.startX ?? origMinX;
    const anchorY = options.startY ?? origMinY;

    if (items.length === 1) {
        const only = items[0];
        const w = getLayoutW(only);
        const h = getLayoutH(only);
        writeItemPos(only, anchorX, anchorY);
        return { x: anchorX, y: anchorY, w, h };
    }

    const avgW = items.reduce((s, it) => s + it.bounds.w, 0) / items.length;
    const avgH = items.reduce((s, it) => s + it.bounds.h, 0) / items.length;
    const avgSize = (avgW + avgH) / 2;
    const sumOrigArea = items.reduce((s, it) => s + it.bounds.w * it.bounds.h, 0);
    const sumLayoutArea = items.reduce((s, it) => s + getLayoutW(it) * getLayoutH(it), 0);

    // 严重堆叠兜底：当多个节点几乎叠在一起时才退回 1.25 紧凑网格铺开
    if (options.allowGridFallback !== false && items.length >= 4) {
        const cxs = items.map(it => it.bounds.cx);
        const cys = items.map(it => it.bounds.cy);
        const maxCxDiff = Math.max(...cxs) - Math.min(...cxs);
        const maxCyDiff = Math.max(...cys) - Math.min(...cys);
        const severelyStacked = (origW * origH < sumOrigArea * 0.45) || (maxCxDiff < avgW * 0.35 && maxCyDiff < avgH * 0.35);
        if (severelyStacked) {
            const proxyItems = items.map(it => ({
                node: { x: it.bounds.x, y: it.bounds.y },
                bounds: { ...it.bounds, w: getLayoutW(it), h: getLayoutH(it) },
                originalIndex: it.originalIndex,
                sourceItem: it
            }));
            const box = layoutItemsInGrid(proxyItems, {
                startX: anchorX,
                startY: anchorY,
                gap,
                targetRatio: 1.25,
                autoDetectIntent: false
            });
            proxyItems.forEach(p => writeItemPos(p.sourceItem, p.node.x, p.node.y));
            return box;
        }
    }

    const rowGroups = clusterItemsIntoRows(items);
    const colGroups = clusterItemsIntoColumns(items);
    const candidates = [];

    if (rowGroups.length === 1) {
        const row = rowGroups[0];
        const maxH = Math.max(...row.map(getLayoutH));
        const pos = new Map();
        let currX = 0;
        row.forEach(it => {
            const w = getLayoutW(it);
            const h = getLayoutH(it);
            pos.set(it, { x: currX, y: (maxH - h) / 2 });
            currX += w + gap;
        });
        candidates.push({ kind: 'single-row', pos, totalW: Math.max(0, currX - gap), totalH: maxH, bonus: 0 });
    } else if (colGroups.length === 1) {
        const col = colGroups[0];
        const maxW = Math.max(...col.map(getLayoutW));
        const pos = new Map();
        let currY = 0;
        col.forEach(it => {
            const w = getLayoutW(it);
            const h = getLayoutH(it);
            pos.set(it, { x: (maxW - w) / 2, y: currY });
            currY += h + gap;
        });
        candidates.push({ kind: 'single-col', pos, totalW: maxW, totalH: Math.max(0, currY - gap), bonus: 0 });
    } else {
        // 候选 1：共享列槽矩阵（对齐各行对应列，适合 4x2、2x4、上3下2 等网格阵列）
        if (rowGroups.some(r => r.length > 1)) {
            const cols = Math.max(...rowGroups.map(r => r.length));
            const colWidths = Array(cols).fill(0);
            const colMinWidths = Array(cols).fill(Infinity);
            const colCounts = Array(cols).fill(0);
            const rowHeights = rowGroups.map(r => Math.max(...r.map(getLayoutH)));

            rowGroups.forEach(row => {
                row.forEach((it, c) => {
                    const w = getLayoutW(it);
                    colWidths[c] = Math.max(colWidths[c], w);
                    colMinWidths[c] = Math.min(colMinWidths[c], w);
                    colCounts[c] += 1;
                });
            });

            const colLefts = [];
            let cx = 0;
            colWidths.forEach(w => {
                colLefts.push(cx);
                cx += w + gap;
            });

            const rowTops = [];
            let ry = 0;
            rowHeights.forEach(h => {
                rowTops.push(ry);
                ry += h + gap;
            });

            const pos = new Map();
            rowGroups.forEach((row, r) => {
                row.forEach((it, c) => {
                    const w = getLayoutW(it);
                    const h = getLayoutH(it);
                    pos.set(it, {
                        x: colLefts[c] + (colWidths[c] - w) / 2,
                        y: rowTops[r] + (rowHeights[r] - h) / 2
                    });
                });
            });

            const hasWideColumnBlowup = colWidths.some((maxW, c) => colCounts[c] > 1 && maxW > colMinWidths[c] * 2.0);
            const isRegularRows = rowGroups.slice(0, -1).every(r => r.length === cols);
            let bonus = 0;
            if (isRegularRows && !hasWideColumnBlowup) {
                bonus = -0.22;
            } else if (hasWideColumnBlowup) {
                bonus = 0.25;
            }

            candidates.push({
                kind: 'row-matrix',
                pos,
                totalW: Math.max(0, cx - gap),
                totalH: Math.max(0, ry - gap),
                bonus
            });
        }

        // 候选 2：自由行排（每行独立等距排布，保留行内顺序与整体左对齐/居中特征）
        {
            const rowMetas = rowGroups.map(row => {
                const rowW = row.reduce((s, it) => s + getLayoutW(it), 0) + gap * Math.max(0, row.length - 1);
                const rowH = Math.max(...row.map(getLayoutH));
                const origLeft = Math.min(...row.map(it => it.bounds.x));
                const origRight = Math.max(...row.map(it => it.bounds.right));
                return { row, rowW, rowH, origLeft, origMidX: (origLeft + origRight) / 2 };
            });
            const totalW = Math.max(...rowMetas.map(m => m.rowW));
            const leftSpread = Math.max(...rowMetas.map(m => m.origLeft)) - Math.min(...rowMetas.map(m => m.origLeft));
            const centerSpread = Math.max(...rowMetas.map(m => m.origMidX)) - Math.min(...rowMetas.map(m => m.origMidX));
            const useCenterAlign = rowMetas.length > 1 && centerSpread < leftSpread * 0.7;

            const pos = new Map();
            let currY = 0;
            rowMetas.forEach(m => {
                let currX = useCenterAlign ? (totalW - m.rowW) / 2 : 0;
                m.row.forEach(it => {
                    const w = getLayoutW(it);
                    const h = getLayoutH(it);
                    pos.set(it, { x: currX, y: currY + (m.rowH - h) / 2 });
                    currX += w + gap;
                });
                currY += m.rowH + gap;
            });

            candidates.push({
                kind: 'free-rows',
                pos,
                totalW,
                totalH: Math.max(0, currY - gap),
                bonus: 0
            });
        }

        // 候选 3：自由列排（每列独立等距排布，保留左大右小/多列不等高等列式结构）
        {
            const colMetas = colGroups.map(col => {
                const colH = col.reduce((s, it) => s + getLayoutH(it), 0) + gap * Math.max(0, col.length - 1);
                const colW = Math.max(...col.map(getLayoutW));
                const origTop = Math.min(...col.map(it => it.bounds.y));
                const origBottom = Math.max(...col.map(it => it.bounds.bottom));
                return { col, colW, colH, origTop, origMidY: (origTop + origBottom) / 2 };
            });
            const totalH = Math.max(...colMetas.map(m => m.colH));
            const topSpread = Math.max(...colMetas.map(m => m.origTop)) - Math.min(...colMetas.map(m => m.origTop));
            const centerSpread = Math.max(...colMetas.map(m => m.origMidY)) - Math.min(...colMetas.map(m => m.origMidY));
            const useCenterAlign = colMetas.length > 1 && centerSpread < topSpread * 0.7;

            const pos = new Map();
            let currX = 0;
            colMetas.forEach(m => {
                let currY = useCenterAlign ? (totalH - m.colH) / 2 : 0;
                m.col.forEach(it => {
                    const w = getLayoutW(it);
                    const h = getLayoutH(it);
                    pos.set(it, { x: currX + (m.colW - w) / 2, y: currY });
                    currY += h + gap;
                });
                currX += m.colW + gap;
            });

            candidates.push({
                kind: 'free-cols',
                pos,
                totalW: Math.max(0, currX - gap),
                totalH,
                bonus: 0
            });
        }
    }

    let best = candidates[0];
    let bestScore = Infinity;
    const normScale = Math.max(avgSize, 60);

    candidates.forEach(cand => {
        const dx = origCx - cand.totalW / 2;
        const dy = origCy - cand.totalH / 2;
        let dispSum = 0;
        items.forEach(it => {
            const p = cand.pos.get(it);
            dispSum += Math.hypot((p.x + dx) - it.bounds.x, (p.y + dy) - it.bounds.y);
        });
        const avgDisp = (dispSum / items.length) / normScale;
        const boxArea = Math.max(cand.totalW * cand.totalH, 1);
        const emptyPenalty = Math.max(0, (boxArea - sumLayoutArea) / boxArea) * 0.15;
        const score = avgDisp + emptyPenalty + cand.bonus;
        if (score < bestScore) {
            bestScore = score;
            best = cand;
        }
    });

    items.forEach(it => {
        const p = best.pos.get(it);
        writeItemPos(it, anchorX + p.x, anchorY + p.y);
    });

    return { x: anchorX, y: anchorY, w: best.totalW, h: best.totalH };
}

function layoutItemsInGrid(items, options = {}) {
    if (!items || items.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
    const GAP = options.gap ?? 40;
    const TARGET_RATIO = options.targetRatio || 1.25;
    const startX = options.startX ?? Math.min(...items.map(item => item.bounds.x));
    const startY = options.startY ?? Math.min(...items.map(item => item.bounds.y));
    const maxCols = Math.max(1, items.length);

    let fixedCols = options.columns ? Math.max(1, Math.min(maxCols, options.columns)) : null;

    // 自动意图识别
    if (!fixedCols && options.autoDetectIntent !== false) {
        const intentResult = detectNodeAlignmentIntent(items);
        if (intentResult.intent === 'column') {
            fixedCols = 1;
            // 单列竖排严格按 Y 轴中心升序排序，保持从上到下自然顺序
            items.sort((a, b) => a.bounds.cy - b.bounds.cy || a.originalIndex - b.originalIndex);
        } else if (intentResult.intent === 'row') {
            fixedCols = items.length;
            // 单行横排严格按 X 轴中心升序排序，保持从左到右自然顺序
            items.sort((a, b) => a.bounds.cx - b.bounds.cx || a.originalIndex - b.originalIndex);
        }
    }

    // 二维网格模式下使用传递性行聚类排序，避免非传递比较器导致斜排/错落时顺序颠倒
    if (!fixedCols) {
        const ordered = clusterItemsIntoRows(items).flat();
        items.splice(0, items.length, ...ordered);
    }

    let best = null;
    let testColumns;
    if (fixedCols) {
        testColumns = [fixedCols];
    } else {
        const colSet = new Set();
        for (let c = 1; c <= maxCols; c++) {
            colSet.add(c);
        }
        testColumns = Array.from(colSet);
    }

    testColumns.forEach(cols => {
        const rows = Math.ceil(items.length / cols);
        const colWidths = Array(cols).fill(0);
        const rowHeights = Array(rows).fill(0);
        items.forEach((item, i) => {
            const row = Math.floor(i / cols);
            const col = i % cols;
            colWidths[col] = Math.max(colWidths[col], item.bounds.w);
            rowHeights[row] = Math.max(rowHeights[row], item.bounds.h);
        });

        const totalW = colWidths.reduce((sum, w) => sum + w, 0) + GAP * (cols - 1);
        const totalH = rowHeights.reduce((sum, h) => sum + h, 0) + GAP * (rows - 1);
        const aspectRatio = totalW / Math.max(totalH, 1);
        const aspectPenalty = Math.abs(Math.log(aspectRatio / TARGET_RATIO));
        const emptyCells = cols * rows - items.length;
        const emptyPenalty = (emptyCells / items.length) * 3.5;
        const perfectBonus = emptyCells === 0 ? -0.75 : 0;
        
        // 最后一行孤立单节点重度惩罚（避免 5 个排成 4+1 或 7 个排成 4+3 极其突兀的漏空格）
        const lastRowNodes = items.length - cols * (rows - 1);
        const orphanPenalty = (lastRowNodes === 1 && cols > 1 && items.length > 2) ? 1.5 : 0;

        const score = aspectPenalty + emptyPenalty + perfectBonus + orphanPenalty;

        if (!best || score < best.score || (Math.abs(score - best.score) < 0.0001 && emptyCells < best.emptyCells)) {
            best = { cols, rows, colWidths, rowHeights, totalW, totalH, score, emptyCells };
        }
    });

    const colLefts = [];
    const rowTops = [];
    let currX = startX;
    let currY = startY;
    best.colWidths.forEach(width => { colLefts.push(currX); currX += width + GAP; });
    best.rowHeights.forEach(height => { rowTops.push(currY); currY += height + GAP; });
    items.forEach((item, i) => {
        const row = Math.floor(i / best.cols);
        const col = i % best.cols;
        item.node.x = colLefts[col] + (best.colWidths[col] - item.bounds.w) / 2;
        item.node.y = rowTops[row] + (best.rowHeights[row] - item.bounds.h) / 2;
    });
    return { x: startX, y: startY, w: best.totalW, h: best.totalH };
}

function arrangeNodesInArray(nodes, boundsList, options = {}) {
    const items = buildAlignItems(nodes, boundsList);
    if (items.length === 0) return;
    const columns = options.columns || null;
    layoutItemsInGrid(items, { columns, gap: 40, targetRatio: 1.25, autoDetectIntent: !columns });
}

function getGroupBounds(nodes) {
    const bounds = nodes.map(node => ({
        x: node.x,
        y: node.y,
        right: node.x + (node.width || 200),
        bottom: node.y + (node.height || 80)
    }));
    const x = Math.min(...bounds.map(b => b.x));
    const y = Math.min(...bounds.map(b => b.y));
    const right = Math.max(...bounds.map(b => b.right));
    const bottom = Math.max(...bounds.map(b => b.bottom));
    return { x, y, w: right - x, h: bottom - y };
}

function shiftNodeGroup(nodes, dx, dy) {
    const allMoveNodes = new Set(nodes);
    nodes.forEach(node => {
        if (node.type === 'group') {
            const children = state.nodes.filter(n => n.groupId === node.id);
            children.forEach(c => allMoveNodes.add(c));
        }
    });
    allMoveNodes.forEach(node => {
        node.x += dx;
        node.y += dy;
    });
}

function getSelectedConnectedComponents(selectedIds, selectedEdges) {
    const adjacency = new Map();
    selectedIds.forEach(id => adjacency.set(id, new Set()));
    selectedEdges.forEach(edge => {
        adjacency.get(edge.source)?.add(edge.target);
        adjacency.get(edge.target)?.add(edge.source);
    });

    const visited = new Set();
    const components = [];
    selectedIds.forEach(id => {
        if (visited.has(id) || adjacency.get(id).size === 0) return;
        const stack = [id];
        const component = [];
        visited.add(id);
        while (stack.length) {
            const current = stack.pop();
            component.push(current);
            adjacency.get(current).forEach(next => {
                if (visited.has(next)) return;
                visited.add(next);
                stack.push(next);
            });
        }
        components.push(component);
    });
    return components;
}

function getGroupBoundsUsingMap(nodes, boundsMap) {
    if (nodes.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
    const bounds = nodes.map(node => {
        const b = boundsMap.get(node.id) || { w: Number(node.width) || 200, h: Number(node.height) || 150 };
        return {
            x: node.x,
            y: node.y,
            right: node.x + b.w,
            bottom: node.y + b.h
        };
    });
    const x = Math.min(...bounds.map(b => b.x));
    const y = Math.min(...bounds.map(b => b.y));
    const right = Math.max(...bounds.map(b => b.right));
    const bottom = Math.max(...bounds.map(b => b.bottom));
    return { x, y, w: right - x, h: bottom - y };
}

// 保序一维 VPSC 块合并去重叠：严格维持 layerNodes 既定顺序，仅在局部发生碰撞时向两侧居中展开
function resolveOverlapsPreserveOrder(layerNodes, boundsMap, GAP_Y) {
    if (layerNodes.length <= 1) return;

    const blocks = [];
    for (let i = 0; i < layerNodes.length; i++) {
        const node = layerNodes[i];
        const h = (boundsMap.get(node.id) || { h: Number(node.height) || 150 }).h;
        const desiredY = node.y;
        const currBlock = {
            entries: [{ node, desiredY, relOffset: 0, h }],
            totalH: h,
            top: desiredY
        };
        blocks.push(currBlock);

        while (blocks.length >= 2) {
            const right = blocks[blocks.length - 1];
            const left = blocks[blocks.length - 2];
            if (left.top + left.totalH + GAP_Y <= right.top + 0.001) break;

            blocks.pop();
            const shiftBase = left.totalH + GAP_Y;
            right.entries.forEach(entry => {
                left.entries.push({
                    node: entry.node,
                    desiredY: entry.desiredY,
                    relOffset: shiftBase + entry.relOffset,
                    h: entry.h
                });
            });
            left.totalH = shiftBase + right.totalH;

            let sumTop = 0;
            left.entries.forEach(entry => {
                sumTop += entry.desiredY - entry.relOffset;
            });
            left.top = sumTop / left.entries.length;
        }
    }

    blocks.forEach(block => {
        block.entries.forEach(entry => {
            entry.node.y = block.top + entry.relOffset;
        });
    });
}

function layoutLinkedComponent(componentNodes, componentEdges, boundsMap) {
    const ids = new Set(componentNodes.map(node => node.id));
    const edges = componentEdges.filter(edge => ids.has(edge.source) && ids.has(edge.target));
    const componentNodesMap = new Map(componentNodes.map(n => [n.id, n]));

    // 记录各节点整理前的初始中心 X/Y 与原始索引，用于保留原有上下顺序与列位置
    const initialCxMap = new Map();
    const initialCyMap = new Map();
    const originalIndexMap = new Map();
    componentNodes.forEach((node, idx) => {
        const b = boundsMap.get(node.id);
        const w = b ? (b.w || 200) : (Number(node.width) || 200);
        const h = b ? (b.h || 150) : (Number(node.height) || 150);
        const x = b ? b.x : node.x;
        const y = b ? b.y : node.y;
        initialCxMap.set(node.id, x + w / 2);
        initialCyMap.set(node.id, y + h / 2);
        originalIndexMap.set(node.id, idx);
    });

    // 1. 基于 BFS + 入度的防环拓扑分层
    const inDegree = new Map(componentNodes.map(n => [n.id, 0]));
    const adj = new Map(componentNodes.map(n => [n.id, []]));
    const revAdj = new Map(componentNodes.map(n => [n.id, []]));

    edges.forEach(e => {
        adj.get(e.source).push(e.target);
        revAdj.get(e.target).push(e.source);
        inDegree.set(e.target, inDegree.get(e.target) + 1);
    });

    const depth = new Map(componentNodes.map(n => [n.id, 0]));
    const queue = [];
    const visited = new Set();

    componentNodes.forEach(n => {
        if (inDegree.get(n.id) === 0) {
            queue.push(n.id);
        }
    });

    if (queue.length === 0 && componentNodes.length > 0) {
        queue.push(componentNodes[0].id);
    }

    while (queue.length > 0) {
        const curr = queue.shift();
        visited.add(curr);
        const currDepth = depth.get(curr) || 0;

        adj.get(curr).forEach(nxt => {
            const nextDepth = Math.max(depth.get(nxt) || 0, currDepth + 1);
            depth.set(nxt, nextDepth);

            const currentDegree = inDegree.get(nxt) - 1;
            inDegree.set(nxt, currentDegree);

            if (currentDegree <= 0 && !visited.has(nxt) && !queue.includes(nxt)) {
                queue.push(nxt);
            }
        });

        if (queue.length === 0 && visited.size < componentNodes.length) {
            const remaining = componentNodes.filter(n => !visited.has(n.id) && !queue.includes(n.id));
            if (remaining.length > 0) {
                remaining.sort((a, b) => inDegree.get(a.id) - inDegree.get(b.id));
                const nextForce = remaining[0].id;
                inDegree.set(nextForce, 0);
                queue.push(nextForce);
            }
        }
    }

    // 1.2 尊重用户原列位置的层级微调：仅在更靠右的合法层确实更贴近该节点原 X 坐标时才右移
    const layerXsAccum = new Map();
    componentNodes.forEach(node => {
        const d = depth.get(node.id) || 0;
        if (!layerXsAccum.has(d)) layerXsAccum.set(d, []);
        layerXsAccum.get(d).push(initialCxMap.get(node.id) || 0);
    });
    const layerAvgOrigX = new Map();
    layerXsAccum.forEach((xs, d) => {
        layerAvgOrigX.set(d, xs.reduce((s, v) => s + v, 0) / xs.length);
    });
    const knownLayers = Array.from(layerAvgOrigX.keys()).sort((a, b) => a - b);
    const getTargetLayerOrigX = (d) => {
        if (layerAvgOrigX.has(d)) return layerAvgOrigX.get(d);
        if (knownLayers.length === 0) return 0;
        let prevL = null;
        let nextL = null;
        for (const kl of knownLayers) {
            if (kl < d) prevL = kl;
            else if (kl > d && nextL === null) nextL = kl;
        }
        if (prevL !== null && nextL !== null) {
            const ratio = (d - prevL) / (nextL - prevL);
            return layerAvgOrigX.get(prevL) + (layerAvgOrigX.get(nextL) - layerAvgOrigX.get(prevL)) * ratio;
        }
        return layerAvgOrigX.get(prevL !== null ? prevL : nextL);
    };

    const sortedNodesForPull = [...componentNodes].sort((a, b) => (depth.get(b.id) || 0) - (depth.get(a.id) || 0));
    sortedNodesForPull.forEach(node => {
        const children = adj.get(node.id) || [];
        if (children.length === 0) return;
        const currDepth = depth.get(node.id) || 0;
        const maxAllowedDepth = Math.min(...children.map(cId => depth.get(cId) || 0)) - 1;
        if (maxAllowedDepth <= currDepth) return;

        const origCx = initialCxMap.get(node.id) || 0;
        let bestDepth = currDepth;
        let bestDiff = Math.abs(origCx - getTargetLayerOrigX(currDepth));
        for (let d = currDepth + 1; d <= maxAllowedDepth; d++) {
            const diff = Math.abs(origCx - getTargetLayerOrigX(d));
            if (diff < bestDiff) {
                bestDiff = diff;
                bestDepth = d;
            }
        }
        if (bestDepth !== currDepth) {
            depth.set(node.id, bestDepth);
        }
    });

    // 按深度对节点进行分组
    const layers = new Map();
    componentNodes.forEach(node => {
        const d = depth.get(node.id) || 0;
        if (!layers.has(d)) layers.set(d, []);
        layers.get(d).push(node);
    });

    const orderedLayerIndices = Array.from(layers.keys()).sort((a, b) => a - b);

    // 2. 同层严格保序：优先按用户原始 Y 中心排序，仅当原位置几乎重合 (<15px) 时按相邻拓扑重心打破平手
    const getNeighborInitialCy = (nodeId, fallback) => {
        const parents = revAdj.get(nodeId) || [];
        if (parents.length > 0) {
            return parents.reduce((s, pId) => s + (initialCyMap.get(pId) || 0), 0) / parents.length;
        }
        const children = adj.get(nodeId) || [];
        if (children.length > 0) {
            return children.reduce((s, cId) => s + (initialCyMap.get(cId) || 0), 0) / children.length;
        }
        return fallback;
    };

    orderedLayerIndices.forEach(layerIdx => {
        const layerNodes = layers.get(layerIdx);
        layerNodes.sort((a, b) => {
            const cyA = initialCyMap.get(a.id) || 0;
            const cyB = initialCyMap.get(b.id) || 0;
            if (Math.abs(cyA - cyB) >= 15) return cyA - cyB;

            const relA = getNeighborInitialCy(a.id, cyA);
            const relB = getNeighborInitialCy(b.id, cyB);
            if (Math.abs(relA - relB) > 0.5) return relA - relB;

            const cxDiff = (initialCxMap.get(a.id) || 0) - (initialCxMap.get(b.id) || 0);
            if (Math.abs(cxDiff) > 0.5) return cxDiff;

            return (originalIndexMap.get(a.id) || 0) - (originalIndexMap.get(b.id) || 0);
        });
    });

    // 3. 初始坐标估计与保序重叠消除
    const GAP_X = 80;
    const GAP_Y = 40;

    const layerWidths = orderedLayerIndices.map(idx => {
        const list = layers.get(idx);
        return Math.max(...list.map(node => (boundsMap.get(node.id) || { w: Number(node.width) || 200 }).w));
    });

    // 3.1 X 坐标按层居中排布
    let currentX = 0;
    orderedLayerIndices.forEach((idx, i) => {
        const list = layers.get(idx);
        list.forEach(node => {
            const bounds = boundsMap.get(node.id) || { w: Number(node.width) || 200 };
            node.x = currentX + (layerWidths[i] - bounds.w) / 2;
        });
        currentX += layerWidths[i] + GAP_X;
    });

    const getCenterY = (nodeId) => {
        const n = componentNodesMap.get(nodeId);
        const b = boundsMap.get(nodeId) || { y: 0, h: 150 };
        const y = n ? n.y : b.y;
        return y + b.h / 2;
    };

    // 3.2 正向 Y 坐标估计（从左到右，有父节点时对齐父重心，无父节点时保留原始垂直位置）
    orderedLayerIndices.forEach(idx => {
        const list = layers.get(idx);
        list.forEach(node => {
            const h = (boundsMap.get(node.id) || { h: Number(node.height) || 150 }).h;
            const parents = revAdj.get(node.id) || [];
            if (parents.length > 0) {
                const sumCy = parents.reduce((sum, pId) => sum + getCenterY(pId), 0);
                node.y = (sumCy / parents.length) - h / 2;
            } else {
                node.y = (initialCyMap.get(node.id) || 0) - h / 2;
            }
        });
        resolveOverlapsPreserveOrder(list, boundsMap, GAP_Y);
    });

    // 3.3 反向微调 Y 坐标（从右往左，对齐子重心并保持既有上下顺序）
    for (let i = orderedLayerIndices.length - 2; i >= 0; i--) {
        const idx = orderedLayerIndices[i];
        const list = layers.get(idx);
        list.forEach(node => {
            const children = adj.get(node.id) || [];
            if (children.length > 0) {
                const h = (boundsMap.get(node.id) || { h: Number(node.height) || 150 }).h;
                const sumCy = children.reduce((sum, cId) => sum + getCenterY(cId), 0);
                node.y = (sumCy / children.length) - h / 2;
            }
        });
        resolveOverlapsPreserveOrder(list, boundsMap, GAP_Y);
    }

    // 3.4 末端叶子层轻量补对齐：确保下游无子节点的输出节点对齐已更新后的父重心
    for (let i = 1; i < orderedLayerIndices.length; i++) {
        const idx = orderedLayerIndices[i];
        const list = layers.get(idx);
        let updated = false;
        list.forEach(node => {
            const children = adj.get(node.id) || [];
            const parents = revAdj.get(node.id) || [];
            if (children.length === 0 && parents.length > 0) {
                const h = (boundsMap.get(node.id) || { h: Number(node.height) || 150 }).h;
                const sumCy = parents.reduce((sum, pId) => sum + getCenterY(pId), 0);
                node.y = (sumCy / parents.length) - h / 2;
                updated = true;
            }
        });
        if (updated) resolveOverlapsPreserveOrder(list, boundsMap, GAP_Y);
    }

    return getGroupBoundsUsingMap(componentNodes, boundsMap);
}

function segmentIntersectsRect(x1, y1, x2, y2, rect) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const p = [-dx, dx, -dy, dy];
    const q = [x1 - rect.x, rect.right - x1, y1 - rect.y, rect.bottom - y1];
    let t0 = 0;
    let t1 = 1;
    for (let i = 0; i < 4; i++) {
        if (Math.abs(p[i]) < 1e-8) {
            if (q[i] < 0) return false;
        } else {
            const t = q[i] / p[i];
            if (p[i] < 0) {
                if (t > t1) return false;
                if (t > t0) t0 = t;
            } else {
                if (t < t0) return false;
                if (t < t1) t1 = t;
            }
        }
    }
    return t0 <= t1;
}

function clusterIsolatedNodes(nodes, boundsMap, linkedOriginalBounds = []) {
    if (nodes.length === 0) return [];

    // 纯孤立节点选区：直接作为一个整体交由空间保结构引擎整理
    if (!linkedOriginalBounds || linkedOriginalBounds.length === 0) {
        return [{
            nodes: [...nodes],
            bounds: getGroupBoundsUsingMap(nodes, boundsMap)
        }];
    }

    const items = nodes.map(node => {
        const b = boundsMap.get(node.id) || { x: node.x, y: node.y, w: Number(node.width) || 200, h: Number(node.height) || 150 };
        return {
            node,
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            right: b.x + b.w,
            bottom: b.y + b.h,
            cx: b.x + b.w / 2,
            cy: b.y + b.h / 2
        };
    });

    const avgSize = items.reduce((s, it) => s + (it.w + it.h) / 2, 0) / items.length;
    const threshold = Math.max(200, Math.min(480, avgSize * 1.15));

    // 单链接聚类：距离贴近且中间不被任何连线工作流包围盒阻隔的散点才聚为一簇
    const visited = new Array(items.length).fill(false);
    const clusters = [];

    for (let i = 0; i < items.length; i++) {
        if (visited[i]) continue;
        visited[i] = true;
        const queue = [i];
        const clusterNodes = [];

        while (queue.length > 0) {
            const currIdx = queue.shift();
            const a = items[currIdx];
            clusterNodes.push(a.node);

            for (let j = 0; j < items.length; j++) {
                if (visited[j]) continue;
                const b = items[j];
                const dx = Math.max(0, a.x - b.right, b.x - a.right);
                const dy = Math.max(0, a.y - b.bottom, b.y - a.bottom);
                if (Math.hypot(dx, dy) > threshold) continue;

                const blockedByWorkflow = linkedOriginalBounds.some(rect =>
                    segmentIntersectsRect(a.cx, a.cy, b.cx, b.cy, rect)
                );
                if (blockedByWorkflow) continue;

                visited[j] = true;
                queue.push(j);
            }
        }

        clusters.push({
            nodes: clusterNodes,
            bounds: getGroupBoundsUsingMap(clusterNodes, boundsMap)
        });
    }

    return clusters;
}

function smartArrangeNodes(nodes, boundsList) {
    const selectedIds = new Set(nodes.map(node => node.id));
    const selectedGroupIds = new Set(nodes.filter(n => n.type === 'group').map(n => n.id));
    
    // 记录所有 Group 及子节点在整理前的初始绝对坐标
    const initialGroupPositions = new Map();
    const initialChildPositions = new Map();
    state.nodes.forEach(node => {
        if (node.type === 'group') {
            initialGroupPositions.set(node.id, { x: node.x, y: node.y });
        }
        if (node.groupId) {
            initialChildPositions.set(node.id, { x: node.x, y: node.y });
        }
    });

    // 1. 过滤掉被选中的 Group 下属的子节点，避免它们被打散拽出 Group 容器
    const layoutNodes = nodes.filter(node => !node.groupId || !selectedGroupIds.has(node.groupId));
    const boundsMap = new Map();
    layoutNodes.forEach(node => {
        const idx = nodes.findIndex(n => n.id === node.id);
        const b = idx >= 0 ? boundsList[idx] : null;
        boundsMap.set(node.id, b || getNodeBounds(node.id));
    });

    // 2. 映射子节点连接到其父 Group，使 Group 能整体参与外部拓扑排列
    const nodeToLayoutId = new Map();
    nodes.forEach(node => {
        if (node.groupId && selectedGroupIds.has(node.groupId)) {
            nodeToLayoutId.set(node.id, node.groupId);
        } else {
            nodeToLayoutId.set(node.id, node.id);
        }
    });

    const rawEdges = state.edges.filter(edge => selectedIds.has(edge.source) && selectedIds.has(edge.target));
    const layoutEdges = [];
    const seenEdges = new Set();

    rawEdges.forEach(edge => {
        const src = nodeToLayoutId.get(edge.source);
        const tgt = nodeToLayoutId.get(edge.target);
        if (src && tgt && src !== tgt) {
            const key = `${src}->${tgt}`;
            if (!seenEdges.has(key)) {
                seenEdges.add(key);
                layoutEdges.push({ source: src, target: tgt });
            }
        }
    });

    // 3. 计算有连接的连通分量
    const linkedIdsSet = new Set();
    layoutEdges.forEach(edge => {
        linkedIdsSet.add(edge.source);
        linkedIdsSet.add(edge.target);
    });

    if (boundsMap.size === 0) return;
    const originX = Math.min(...Array.from(boundsMap.values()).map(b => b.x));
    const originY = Math.min(...Array.from(boundsMap.values()).map(b => b.y));
    const groups = [];
    const linkedOriginalBounds = [];

    const computeOriginalBounds = (groupNodes) => {
        const origList = groupNodes.map(n => boundsMap.get(n.id) || { x: n.x, y: n.y, w: Number(n.width) || 200, h: Number(n.height) || 150 });
        const minX = Math.min(...origList.map(b => b.x));
        const minY = Math.min(...origList.map(b => b.y));
        const maxX = Math.max(...origList.map(b => b.x + b.w));
        const maxY = Math.max(...origList.map(b => b.y + b.h));
        const w = maxX - minX;
        const h = maxY - minY;
        return { x: minX, y: minY, w, h, right: maxX, bottom: maxY, cx: minX + w / 2, cy: minY + h / 2 };
    };

    // 对每个弱连通分量进行拓扑布局
    getSelectedConnectedComponents(Array.from(linkedIdsSet), layoutEdges).forEach(componentIds => {
        const componentNodes = componentIds.map(id => layoutNodes.find(node => node.id === id)).filter(Boolean);
        const origRect = computeOriginalBounds(componentNodes);
        linkedOriginalBounds.push(origRect);
        const bounds = layoutLinkedComponent(componentNodes, layoutEdges, boundsMap);
        groups.push({ nodes: componentNodes, bounds, originalBounds: origRect, kind: 'linked' });
    });

    // 4. 对孤立节点进行空间邻近聚类与保结构二维整理
    const isolatedNodes = layoutNodes.filter(node => !linkedIdsSet.has(node.id));
    const isolatedClusters = clusterIsolatedNodes(isolatedNodes, boundsMap, linkedOriginalBounds);

    isolatedClusters.forEach(cluster => {
        const origRect = computeOriginalBounds(cluster.nodes);
        if (cluster.nodes.length > 1) {
            const items = buildAlignItems(cluster.nodes, cluster.nodes.map(n => boundsMap.get(n.id)));
            tidySpatialItems(items, { startX: 0, startY: 0, gap: 36 });
        } else {
            const node = cluster.nodes[0];
            node.x = 0;
            node.y = 0;
        }
        const bounds = getGroupBoundsUsingMap(cluster.nodes, boundsMap);
        groups.push({ nodes: cluster.nodes, bounds, originalBounds: origRect, kind: 'isolated' });
    });

    if (groups.length === 0) return;

    // 5. 大组相对位置保持排布：基于各组整理前的原空间结构，按整理后真实尺寸规整铺开
    if (groups.length === 1) {
        const onlyGroup = groups[0];
        const shiftDx = originX - onlyGroup.bounds.x;
        const shiftDy = originY - onlyGroup.bounds.y;
        onlyGroup.nodes.forEach(node => {
            node.x += shiftDx;
            node.y += shiftDy;
        });
    } else {
        const superItems = groups.map((group, idx) => ({
            group,
            bounds: { ...group.originalBounds },
            layoutW: group.bounds.w,
            layoutH: group.bounds.h,
            originalIndex: idx
        }));

        tidySpatialItems(superItems, {
            startX: originX,
            startY: originY,
            gap: 80,
            allowGridFallback: false,
            applyPosition: (superItem, targetX, targetY) => {
                const shiftDx = targetX - superItem.group.bounds.x;
                const shiftDy = targetY - superItem.group.bounds.y;
                superItem.group.nodes.forEach(node => {
                    node.x += shiftDx;
                    node.y += shiftDy;
                });
            }
        });
    }

    // 7. 统一结算所有受影响编组（Group）内子节点的相对坐标，防止子节点错位与飞散
    selectedGroupIds.forEach(gid => {
        const groupNode = state.nodes.find(n => n.id === gid);
        const origPos = initialGroupPositions.get(gid);
        if (groupNode && origPos) {
            const dGx = groupNode.x - origPos.x;
            const dGy = groupNode.y - origPos.y;
            const children = state.nodes.filter(n => n.groupId === gid);
            children.forEach(c => {
                const origChild = initialChildPositions.get(c.id);
                if (origChild) {
                    c.x = origChild.x + dGx;
                    c.y = origChild.y + dGy;
                }
            });
        }
    });
}

// === 节点对齐/整理平滑补间动画控制器 ===
let _alignAnimationRAF = null;
let _alignAnimationFinalizer = null;

function stopActiveAlignAnimation() {
    if (_alignAnimationRAF) {
        cancelAnimationFrame(_alignAnimationRAF);
        _alignAnimationRAF = null;
    }
    if (typeof _alignAnimationFinalizer === 'function') {
        const finalizer = _alignAnimationFinalizer;
        _alignAnimationFinalizer = null;
        finalizer();
    }
}
window.stopActiveAlignAnimation = stopActiveAlignAnimation;

function runAlignAction(action, options = {}) {
    stopActiveAlignAnimation();

    const selectedIds = Array.from(state.selectedNodes);
    if (selectedIds.length < 2) return;
    const nodes = selectedIds.map(id => state.nodes.find(n => n.id === id)).filter(Boolean);
    if (nodes.length < 2) return;

    // 1. 批量获取选中节点尺寸与边界
    const boundsList = selectedIds.map(id => getNodeBounds(id));
    const minX = Math.min(...boundsList.map(b => b.x));
    const maxX = Math.max(...boundsList.map(b => b.right));
    const minY = Math.min(...boundsList.map(b => b.y));
    const maxY = Math.max(...boundsList.map(b => b.bottom));

    // 2. 记录所有受影响节点（选中节点、编组节点及编组内子节点）在对齐前的初始绝对坐标与尺寸
    const initialPositions = new Map();
    const collectNodePos = (n) => {
        if (!n || initialPositions.has(n.id)) return;
        initialPositions.set(n.id, {
            x: n.x,
            y: n.y,
            width: Number(n.width) || null,
            height: Number(n.height) || null
        });
    };
    nodes.forEach(n => {
        collectNodePos(n);
        if (n.type === 'group') {
            state.nodes.filter(child => child.groupId === n.id).forEach(collectNodePos);
        }
        if (n.groupId) {
            const parent = state.nodes.find(p => p.id === n.groupId);
            if (parent) {
                collectNodePos(parent);
                state.nodes.filter(child => child.groupId === parent.id).forEach(collectNodePos);
            }
        }
    });

    // 3. 执行对齐算法（计算最终目标坐标）
    switch(action) {
        case 'left': nodes.forEach((n, i) => n.x = minX); break;
        case 'right': nodes.forEach((n, i) => n.x = maxX - boundsList[i].w); break;
        case 'center-x': const cx = (minX + maxX) / 2; nodes.forEach((n, i) => n.x = cx - boundsList[i].w / 2); break;
        case 'top': nodes.forEach((n, i) => n.y = minY); break;
        case 'bottom': nodes.forEach((n, i) => n.y = maxY - boundsList[i].h); break;
        case 'center-y': const cy = (minY + maxY) / 2; nodes.forEach((n, i) => n.y = cy - boundsList[i].h / 2); break;
        case 'array': arrangeNodesInArray(nodes, boundsList, { columns: options.columns || getLastArrayAlignColumns() }); break;
        case 'smart': smartArrangeNodes(nodes, boundsList); break;
        case 'dist-h': {
            const gap = 40;
            const sortedNodes = [...nodes].sort((a, b) => a.x - b.x);
            const sortedBounds = sortedNodes.map(n => getNodeBounds(n.id));
            const avgCenterY = sortedBounds.reduce((sum, b) => sum + b.cy, 0) / sortedBounds.length;
            let currX = sortedNodes[0].x;
            sortedNodes.forEach((n, i) => { n.x = currX; n.y = avgCenterY - sortedBounds[i].h / 2; currX += sortedBounds[i].w + gap; });
            break;
        }
        case 'dist-v': {
            const gap = 40;
            const sortedNodes = [...nodes].sort((a, b) => a.y - b.y);
            const sortedBounds = sortedNodes.map(n => getNodeBounds(n.id));
            const avgCenterX = sortedBounds.reduce((sum, b) => sum + b.cx, 0) / sortedBounds.length;
            let currY = sortedNodes[0].y;
            sortedNodes.forEach((n, i) => { n.y = currY; n.x = avgCenterX - sortedBounds[i].w / 2; currY += sortedBounds[i].h + gap; });
            break;
        }
    }

    // 非 smart 对齐仅移动了编组外壳坐标，需要同步平移组内子节点，避免随后 updateGroupBounds 把编组拉回原位
    if (action !== 'smart') {
        nodes.forEach(n => {
            if (n.type !== 'group') return;
            const initPos = initialPositions.get(n.id);
            if (!initPos) return;
            const dx = n.x - initPos.x;
            const dy = n.y - initPos.y;
            if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
                state.nodes.forEach(child => {
                    if (child && child.groupId === n.id) {
                        child.x += dx;
                        child.y += dy;
                    }
                });
            }
        });
    }

    // 重新更新所有受影响的编组边框数据与最终尺寸
    const affectedGroupIds = new Set();
    nodes.forEach(n => {
        if (n.type === 'group') affectedGroupIds.add(n.id);
        if (n.groupId) affectedGroupIds.add(n.groupId);
    });
    affectedGroupIds.forEach(gid => {
        if (typeof updateGroupBounds === 'function') updateGroupBounds(gid);
    });

    // 4. 收集真正产生位移或尺寸变化的补间目标
    const tweenItems = [];
    initialPositions.forEach((start, id) => {
        const node = state.nodes.find(n => n.id === id);
        if (!node) return;
        const targetX = node.x;
        const targetY = node.y;
        const targetW = Number(node.width) || null;
        const targetH = Number(node.height) || null;
        const moved = Math.abs(targetX - start.x) > 0.5 || Math.abs(targetY - start.y) > 0.5;
        const resized = (targetW !== null && start.width !== null && Math.abs(targetW - start.width) > 0.5) ||
                        (targetH !== null && start.height !== null && Math.abs(targetH - start.height) > 0.5);
        if (moved || resized) {
            const el = document.getElementById(id);
            tweenItems.push({
                id,
                node,
                el,
                startX: start.x,
                startY: start.y,
                startW: start.width,
                startH: start.height,
                targetX,
                targetY,
                targetW,
                targetH,
                moved,
                resized
            });
        }
    });

    if (alignPanel) alignPanel.style.display = 'none';
    showToast(action === 'array' ? "阵列对齐成功" : (action === 'smart' ? "智能整理成功" : "对齐成功"));

    // 坐标已立即生效，立刻提交历史快照，避免补间动画期间按 Ctrl+Z 导致撤销错位或覆盖历史栈
    if (typeof recordHistory === 'function') recordHistory();

    const finalizeAlignLayout = () => {
        tweenItems.forEach(item => {
            if (item.el && item.el.isConnected) {
                applyNodeElementLayout(item.el, item.node);
            }
        });
        if (typeof renderEdges === 'function') renderEdges();
        window.scheduleNavigatorUpdate?.();
    };

    if (tweenItems.length === 0) {
        finalizeAlignLayout();
        return;
    }

    // 5. 启动轻量高性能 FLIP 补间位移动画 (~180ms，彻底消除 DOM 重建阻塞)
    const DURATION = 180;
    const startTime = performance.now();
    const easeOutCubic = t => 1 - Math.pow(1 - t, 3);

    _alignAnimationFinalizer = () => {
        finalizeAlignLayout();
    };

    const animateStep = (now) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, Math.max(0, elapsed / DURATION));
        const easeP = easeOutCubic(progress);

        tweenItems.forEach(item => {
            if (!item.el) return;
            const currX = item.startX + (item.targetX - item.startX) * easeP;
            const currY = item.startY + (item.targetY - item.startY) * easeP;
            item.el.style.left = `${currX}px`;
            item.el.style.top = `${currY}px`;
            if (item.resized && item.startW !== null && item.targetW !== null) {
                const currW = item.startW + (item.targetW - item.startW) * easeP;
                const currH = item.startH + (item.targetH - item.startH) * easeP;
                item.el.style.width = `${currW}px`;
                item.el.style.height = `${currH}px`;
            }
        });

        if (typeof scheduleRenderEdgesThrottled === 'function') {
            scheduleRenderEdgesThrottled();
        } else if (typeof renderEdges === 'function') {
            renderEdges();
        }

        if (progress < 1) {
            _alignAnimationRAF = requestAnimationFrame(animateStep);
        } else {
            _alignAnimationRAF = null;
            _alignAnimationFinalizer = null;
            finalizeAlignLayout();
        }
    };

    _alignAnimationRAF = requestAnimationFrame(animateStep);
}

alignPanel.addEventListener('click', (e) => {
    const colBtn = e.target.closest('.align-array-col-btn');
    if (colBtn) {
        e.stopPropagation();
        const columns = setLastArrayAlignColumns(colBtn.dataset.arrayCols);
        if (columns) runAlignAction('array', { columns });
        return;
    }
    const btn = e.target.closest('.align-btn'); if (!btn) return;
    runAlignAction(btn.dataset.align);
});

// === 拖拽与粘贴图片/文本/历史导入 ===

window.updateKeyIndicator = updateKeyIndicator;
window.runAlignAction = runAlignAction;

// === 鼠标快捷键监听及侧键防导航 ===
window.addEventListener('mousedown', (e) => {
    if (e.button !== 1 && e.button !== 3 && e.button !== 4) return;
    
    // 如果是在快捷键录入框中，不作为全局快捷键触发
    if (e.target && e.target.closest && e.target.closest('.shortcut-key-input')) return;

    // 侧键总是阻止默认行为，防止浏览器前进/后退
    if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
    }
    
    if (typeof handleConfiguredShortcut === 'function') {
        const handled = handleConfiguredShortcut(e);
        if (handled) {
            // 如果成功触发了快捷键动作，中键也要阻止默认行为（侧键已阻止）
            if (e.button === 1) {
                e.preventDefault();
                e.stopPropagation();
            }
            return;
        }
    }

    // 侧键未绑定自定义快捷键时的默认前进/后退翻页行为
    if (e.button === 3 || e.button === 4) {
        const dir = (e.button === 3) ? -1 : 1;

        // 若全屏大图预览处于打开状态，交由全屏大图翻页
        const elLightbox = window.elLightbox || document.getElementById('lightbox');
        if (elLightbox && elLightbox.classList.contains('show')) {
            if (typeof navLightbox === 'function') {
                navLightbox(dir);
            }
            return;
        }

        // 若全屏未打开，检查是否在大图查看（Focus 模式）预览节点上
        let handledFocusPage = false;
        const hoveredNodeEl = e.target && e.target.closest ? e.target.closest('.node') : null;
        const hoveredNodeId = hoveredNodeEl ? (hoveredNodeEl.dataset?.id || hoveredNodeEl.id) : '';
        if (hoveredNodeId && typeof state !== 'undefined' && Array.isArray(state.nodes)) {
            const hoveredNode = state.nodes.find(n => n.id === hoveredNodeId);
            if (hoveredNode && hoveredNode.type === 'preview' && hoveredNode.previewMode === 'focus') {
                if (stepPreviewNodeFocusPage(hoveredNode, dir)) {
                    handledFocusPage = true;
                }
            }
        }

        if (!handledFocusPage && typeof state !== 'undefined' && state.selectedNodes && state.selectedNodes.size > 0 && Array.isArray(state.nodes)) {
            const selectedFocusNodes = state.nodes.filter(n => n.type === 'preview' && n.previewMode === 'focus' && state.selectedNodes.has(n.id));
            selectedFocusNodes.forEach(node => {
                if (stepPreviewNodeFocusPage(node, dir)) {
                    handledFocusPage = true;
                }
            });
        }

        if (handledFocusPage) {
            if (typeof renderNodes === 'function') renderNodes();
            if (typeof renderEdges === 'function') renderEdges();
            return;
        }
    }
});

window.addEventListener('mouseup', (e) => {
    if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
    }
});

window.addEventListener('click', (e) => {
    if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
    }
});

window.addEventListener('auxclick', (e) => {
    if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
    }
});
