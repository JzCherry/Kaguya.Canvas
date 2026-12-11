// === 快捷键自定义 ===
(function() {
    const STORAGE_KEY = 'sys_shortcuts';
    const RECORDING_CLASS = 'shortcut-recording';

    const SHORTCUT_GROUPS = [
        { id: 'canvas', label: '画布' },
        { id: 'align', label: '对齐' },
        { id: 'image', label: '图片操作' },
        { id: 'generate', label: '生成与预览' },
        { id: 'lightbox', label: '全屏预览' },
        { id: 'view', label: '界面' }
    ];

    const SHORTCUT_ACTIONS = [
        { id: 'closeTab', group: 'canvas', name: '关闭标签页', desc: '关闭当前标签页，若为最后一个则关闭画布', defaultKeys: 'Ctrl+W', run: () => window.closeCurrentTabOrApp?.() },
        { id: 'save', group: 'canvas', name: '保存画布', desc: '保存当前 .kagyv 画布', defaultKeys: 'Ctrl+S', run: () => saveWorkspaceWithDialog() },
        { id: 'saveAs', group: 'canvas', name: '另存为画布', desc: '将当前画布保存为新文件', defaultKeys: 'Ctrl+Shift+S', run: () => saveWorkspaceAs() },
        { id: 'open', group: 'canvas', name: '导入画布', desc: '打开本地 .kagyv 文件', defaultKeys: 'Ctrl+O', run: () => openKagyvFile() },
        { id: 'selectAll', group: 'canvas', name: '全选节点', desc: '选中当前画布里的所有节点', defaultKeys: 'Ctrl+A', run: () => selectAllCanvasNodes() },
        { id: 'copyImage', group: 'image', name: '复制选中图片', desc: '复制选中节点中的首张图片，并保留节点粘贴内容', defaultKeys: 'Ctrl+C', run: () => copySelectedContent() },
        { id: 'download', group: 'image', name: '下载选中图片', desc: '下载选中节点中的图片结果', defaultKeys: 'Ctrl+J', run: () => downloadSelectedNodesImages() },
        { id: 'importPs', group: 'image', name: '导入 PS', desc: '把选中图片导入 Photoshop', defaultKeys: 'Alt+S', run: () => importSelectedNodesImagesToPhotoshop() },
        { id: 'generateAI', group: 'generate', name: '发送生成', desc: '对当前提示词或选中的绘图节点发送生成', defaultKeys: 'Alt+S', run: () => generateAINodesFromPromptOrSelection() },
        { id: 'regeneratePreview', group: 'generate', name: '再次生成', desc: '对选中预览节点的当前图再次生成', defaultKeys: 'Ctrl+R', run: () => regenerateSelectedPreviewNode() },
        { id: 'retryPreviewAll', group: 'generate', name: '全部重试', desc: '重试选中预览节点内全部结果', defaultKeys: 'Ctrl+Shift+R', run: () => retrySelectedPreviewNodeAll() },
        { id: 'lbPrev', group: 'lightbox', name: '上一张', desc: '全屏预览或大图查看时切换到上一张图片', defaultKeys: '', run: () => {
            const elLb = window.elLightbox || document.getElementById('lightbox');
            if (elLb && elLb.classList.contains('show')) {
                window.navLightbox?.(-1);
            } else if (typeof state !== 'undefined' && state.selectedNodes && state.selectedNodes.size > 0 && Array.isArray(state.nodes)) {
                const nodes = state.nodes.filter(n => n.type === 'preview' && n.previewMode === 'focus' && state.selectedNodes.has(n.id));
                let changed = false;
                nodes.forEach(n => { if (window.stepPreviewNodeFocusPage?.(n, -1)) changed = true; });
                if (changed) { window.renderNodes?.(); window.renderEdges?.(); }
            }
        } },
        { id: 'lbNext', group: 'lightbox', name: '下一张', desc: '全屏预览或大图查看时切换到下一张图片', defaultKeys: '', run: () => {
            const elLb = window.elLightbox || document.getElementById('lightbox');
            if (elLb && elLb.classList.contains('show')) {
                window.navLightbox?.(1);
            } else if (typeof state !== 'undefined' && state.selectedNodes && state.selectedNodes.size > 0 && Array.isArray(state.nodes)) {
                const nodes = state.nodes.filter(n => n.type === 'preview' && n.previewMode === 'focus' && state.selectedNodes.has(n.id));
                let changed = false;
                nodes.forEach(n => { if (window.stepPreviewNodeFocusPage?.(n, 1)) changed = true; });
                if (changed) { window.renderNodes?.(); window.renderEdges?.(); }
            }
        } },
        { id: 'lbCopy', group: 'lightbox', name: '复制预览图', desc: '复制全屏预览中的当前图片', defaultKeys: '', run: () => lightboxCopyImage() },
        { id: 'lbDownload', group: 'lightbox', name: '下载预览图', desc: '下载全屏预览中的当前图片', defaultKeys: '', run: () => lightboxDownloadImage() },
        { id: 'lbImportPs', group: 'lightbox', name: '预览图导入 PS', desc: '将全屏预览图导入 Photoshop', defaultKeys: '', run: () => lightboxImportPs() },
        { id: 'history', group: 'view', name: '历史记录', desc: '打开或关闭生成历史侧栏', defaultKeys: 'Ctrl+H', run: () => toggleHistorySidebar() },
        { id: 'navigator', group: 'view', name: '导航图', desc: '打开或关闭画布导航图', defaultKeys: 'Ctrl+M', run: () => toggleNavigator() },
        { id: 'settings', group: 'view', name: '设置', desc: '打开设置窗口', defaultKeys: 'Ctrl+,', run: () => openModal('settings-modal', 'shortcuts') },
        { id: 'groupNodes', group: 'canvas', name: '编组节点', desc: '将选中的多个节点进行编组', defaultKeys: 'Ctrl+G', run: () => groupSelectedNodes() },
        { id: 'ungroupNodes', group: 'canvas', name: '解除编组', desc: '解除选中组的编组关系', defaultKeys: 'Ctrl+Shift+G', run: () => ungroupSelectedNodes() },
        { id: 'alignNodes', group: 'align', name: '对齐面板', desc: '打开或关闭节点对齐面板', defaultKeys: '', run: () => {
            if (window.state && window.state.selectedNodes.size > 1) {
                const panel = window.alignPanel || document.getElementById('align-panel');
                if (panel) panel.style.display = panel.style.display === 'flex' ? 'none' : 'flex';
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } },
        { id: 'alignLeft', group: 'align', name: '左对齐', desc: '将选中节点向左对齐', defaultKeys: '', run: () => {
            if (window.state && window.state.selectedNodes.size >= 2) {
                if (typeof window.runAlignAction === 'function') window.runAlignAction('left');
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } },
        { id: 'alignCenterX', group: 'align', name: '水平居中', desc: '将选中节点水平居中对齐', defaultKeys: '', run: () => {
            if (window.state && window.state.selectedNodes.size >= 2) {
                if (typeof window.runAlignAction === 'function') window.runAlignAction('center-x');
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } },
        { id: 'alignRight', group: 'align', name: '右对齐', desc: '将选中节点向右对齐', defaultKeys: '', run: () => {
            if (window.state && window.state.selectedNodes.size >= 2) {
                if (typeof window.runAlignAction === 'function') window.runAlignAction('right');
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } },
        { id: 'alignTop', group: 'align', name: '顶对齐', desc: '将选中节点向上对齐', defaultKeys: '', run: () => {
            if (window.state && window.state.selectedNodes.size >= 2) {
                if (typeof window.runAlignAction === 'function') window.runAlignAction('top');
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } },
        { id: 'alignCenterY', group: 'align', name: '垂直居中', desc: '将选中节点垂直居中对齐', defaultKeys: '', run: () => {
            if (window.state && window.state.selectedNodes.size >= 2) {
                if (typeof window.runAlignAction === 'function') window.runAlignAction('center-y');
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } },
        { id: 'alignBottom', group: 'align', name: '底对齐', desc: '将选中节点向下对齐', defaultKeys: '', run: () => {
            if (window.state && window.state.selectedNodes.size >= 2) {
                if (typeof window.runAlignAction === 'function') window.runAlignAction('bottom');
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } },
        { id: 'alignDistH', group: 'align', name: '水平分布', desc: '将选中节点水平分布', defaultKeys: '', run: () => {
            if (window.state && window.state.selectedNodes.size >= 2) {
                if (typeof window.runAlignAction === 'function') window.runAlignAction('dist-h');
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } },
        { id: 'alignDistV', group: 'align', name: '垂直分布', desc: '将选中节点垂直分布', defaultKeys: 'Shift+MButton', run: () => {
            if (window.state && window.state.selectedNodes.size >= 2) {
                if (typeof window.runAlignAction === 'function') window.runAlignAction('dist-v');
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } },
        { id: 'alignArray', group: 'align', name: '阵列对齐', desc: '将选中节点进行阵列排版', defaultKeys: '', run: () => {
            if (window.state && window.state.selectedNodes.size >= 2) {
                if (typeof window.runAlignAction === 'function') window.runAlignAction('array');
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } },
        { id: 'alignSmart', group: 'align', name: '智能整理', desc: '对选中节点进行智能拓扑流程整理', defaultKeys: 'MButton', run: () => {
            if (window.state && window.state.selectedNodes.size >= 2) {
                if (typeof window.runAlignAction === 'function') window.runAlignAction('smart');
            } else {
                if (typeof showToast === 'function') showToast("请选中 2 个以上节点使用对齐");
            }
        } }
    ];

    function getAction(actionId) {
        return SHORTCUT_ACTIONS.find(action => action.id === actionId) || null;
    }

    function readShortcutOverrides() {
        try {
            const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        } catch (e) {
            return {};
        }
    }

    function getShortcutMap() {
        const overrides = readShortcutOverrides();
        const map = {};
        SHORTCUT_ACTIONS.forEach(action => {
            map[action.id] = normalizeShortcutLabel(overrides[action.id] ?? action.defaultKeys);
        });
        return map;
    }

    function saveShortcutMap(map) {
        const next = {};
        SHORTCUT_ACTIONS.forEach(action => {
            const value = normalizeShortcutLabel(map && map[action.id] !== undefined ? map[action.id] : action.defaultKeys);
            if (value !== normalizeShortcutLabel(action.defaultKeys)) next[action.id] = value;
        });
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        window.shortcutSettingsDraft = {};
        window.appSettings.shortcuts = getShortcutMap();
    }

    function normalizeShortcutLabel(value) {
        const text = String(value || '').trim();
        if (!text) return '';
        const parts = text.split('+').map(part => normalizeShortcutPart(part)).filter(Boolean);
        const set = new Set(parts);
        const ordered = [];
        ['Ctrl', 'Shift', 'Alt', 'Meta'].forEach(mod => { if (set.has(mod)) ordered.push(mod); });
        const main = parts.find(part => !['Ctrl', 'Shift', 'Alt', 'Meta'].includes(part));
        if (main) ordered.push(main);
        return ordered.join('+');
    }

    function normalizeShortcutPart(part) {
        const key = String(part || '').trim();
        if (!key) return '';
        const lower = key.toLowerCase();
        if (lower === 'control' || lower === 'ctrl') return 'Ctrl';
        if (lower === 'shift') return 'Shift';
        if (lower === 'alt' || lower === 'option') return 'Alt';
        if (lower === 'meta' || lower === 'cmd' || lower === 'command') return 'Meta';
        if (lower === ' ' || lower === 'space' || lower === '空格') return 'Space';
        if (lower === 'escape' || lower === 'esc') return 'Esc';
        if (lower === 'arrowup' || lower === 'up') return 'Up';
        if (lower === 'arrowdown' || lower === 'down') return 'Down';
        if (lower === 'arrowleft' || lower === 'left') return 'Left';
        if (lower === 'arrowright' || lower === 'right') return 'Right';
        if (lower === 'enter' || lower === 'return') return 'Enter';
        if (lower === 'tab') return 'Tab';
        if (lower === 'backspace') return 'Backspace';
        if (lower === 'delete' || lower === 'del') return 'Delete';
        if (lower === 'mbutton' || lower === 'middlebutton' || lower === '鼠标中键') return 'MButton';
        if (lower === 'xbutton1' || lower === 'mouseback' || lower === '侧键后退') return 'XButton1';
        if (lower === 'xbutton2' || lower === 'mouseforward' || lower === '侧键前进') return 'XButton2';
        if (key.length === 1) return key.toUpperCase();
        return key;
    }

    function eventToShortcutLabel(event) {
        const parts = [];
        if (event.ctrlKey || event.metaKey && !event.ctrlKey) parts.push(event.ctrlKey ? 'Ctrl' : 'Meta');
        if (event.shiftKey) parts.push('Shift');
        if (event.altKey) parts.push('Alt');
        if (event.metaKey && event.ctrlKey) parts.push('Meta');
        const main = normalizeEventMainKey(event);
        if (main && !['Ctrl', 'Shift', 'Alt', 'Meta'].includes(main)) parts.push(main);
        return normalizeShortcutLabel(parts.join('+'));
    }

    function normalizeEventMainKey(event) {
        if (!event) return '';
        if (event.button !== undefined && (event.type === 'mousedown' || event.type === 'mouseup' || event.type === 'click' || event.type === 'auxclick')) {
            if (event.button === 1) return 'MButton';
            if (event.button === 3) return 'XButton1';
            if (event.button === 4) return 'XButton2';
        }
        if (event.key === 'Control' || event.key === 'Meta') return 'Ctrl';
        if (event.key === 'Shift') return 'Shift';
        if (event.key === 'Alt') return 'Alt';
        if (event.key === 'Meta') return 'Meta';
        if (event.key === ' ') return 'Space';
        if (event.key === '+') return 'Plus';
        return normalizeShortcutPart(event.key);
    }

    function isShortcutEditableTarget(target) {
        return !!(target && target.closest && target.closest('.shortcut-key-input'));
    }

    function shouldIgnoreGlobalShortcut(event) {
        if (window.__sketchPadOpen || (window.SketchPad && typeof window.SketchPad.isOpen === 'function' && window.SketchPad.isOpen())) return true;
        if (window.elLightbox && window.elLightbox.classList.contains('show')) return false;
        const target = event.target;
        if (isShortcutEditableTarget(target)) return true;
        if (!target || !target.closest) return false;
        
        let shouldIgnore = target.closest('.node-content-text') || target.closest('.node-ai-prompt') || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable;
        if (shouldIgnore) {
            const isCtrl = event.ctrlKey || event.metaKey;
            const key = event.key ? event.key.toLowerCase() : '';
            // Ctrl+S / Ctrl+Shift+S 在任何界面输入框内均允许触发画布保存，杜绝浏览器默认另存为干扰
            if (isCtrl && key === 's') {
                return false;
            }
            const isDrawingNodePrompt = target.closest('.node-ai-prompt') && target.closest('.node-type-ai');
            if (isDrawingNodePrompt) {
                const isCtrl = event.ctrlKey || event.metaKey;
                const isAlt = event.altKey;
                const key = event.key.toLowerCase();
                const isFKey = /^f[1-9][0-2]?$/.test(key);
                const isEditingCombo = isCtrl && ['a', 'c', 'v', 'x', 'z', 'y'].includes(key);
                const isRefImageCombo = (isCtrl || isAlt) && /^[1-9]$/.test(key);
                if (isFKey || ((isCtrl || isAlt) && !isEditingCombo && !isRefImageCombo)) {
                    shouldIgnore = false;
                }
            }
        }
        return shouldIgnore;
    }

    function setShortcutDraft(actionId, value) {
        window.shortcutSettingsDraft = window.shortcutSettingsDraft || {};
        window.shortcutSettingsDraft[actionId] = normalizeShortcutLabel(value);
    }

    function collectVisibleShortcutDraft() {
        getShortcutInputs().forEach(input => setShortcutDraft(input.dataset.shortcutAction, input.value));
    }

    function captureShortcutInput(event) {
        if (!event) return;
        const input = event.currentTarget || event.target;
        if (!input) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Escape') {
            input.value = '';
            setShortcutDraft(input.dataset.shortcutAction, '');
            updateShortcutDuplicateState();
            if (typeof saveSettings === 'function') saveSettings({ realtime: true });
            return;
        }
        const label = eventToShortcutLabel(event);
        if (!label || ['Ctrl', 'Shift', 'Alt', 'Meta'].includes(label)) return;
        input.value = label;
        setShortcutDraft(input.dataset.shortcutAction, label);
        updateShortcutDuplicateState();
        if (typeof saveSettings === 'function') saveSettings({ realtime: true });
    }

    function captureShortcutMouseDown(event) {
        if (!event) return;
        const input = event.currentTarget || event.target;
        if (!input) return;
        
        // 仅处理中键 (1)、侧键后退 (3)、侧键前进 (4)
        if (event.button !== 1 && event.button !== 3 && event.button !== 4) return;
        
        event.preventDefault();
        event.stopPropagation();
        
        const label = eventToShortcutLabel(event);
        if (!label || ['Ctrl', 'Shift', 'Alt', 'Meta'].includes(label)) return;
        
        input.value = label;
        setShortcutDraft(input.dataset.shortcutAction, label);
        updateShortcutDuplicateState();
        if (typeof saveSettings === 'function') saveSettings({ realtime: true });
    }

    function selectAllCanvasNodes() {
        state.selectedNodes.clear();
        state.nodes.forEach(node => state.selectedNodes.add(node.id));
        refreshNodeSelectionClasses();
        updateAlignPanelVisibility();
        showToast(`已全选 ${state.selectedNodes.size} 个节点`);
    }

    function copySelectedContent() {
        if (state.selectedNodes.size > 0) {
            const nodesToCopy = new Set(state.selectedNodes);
            state.selectedNodes.forEach(id => {
                const node = state.nodes.find(n => n.id === id);
                if (node && node.type === 'group') {
                    state.nodes.forEach(n => {
                        if (n.groupId === node.id) {
                            nodesToCopy.add(n.id);
                        }
                    });
                }
            });
            state.clipboard.nodes = Array.from(nodesToCopy);
            state.clipboard.pasteCount = 0;
            state.clipboard.lastPasteMouse = null;
            state.clipboard.lastCopyToken = {
                time: Date.now(),
                nodeIds: Array.from(nodesToCopy),
                hasBlurred: false
            };
            showToast('已选中内容放入剪贴板');
            copySelectedNodesFirstImage();
            if (typeof window.copySelectedNodesPackage === 'function') {
                try { window.copySelectedNodesPackage(Array.from(nodesToCopy), { silent: true }); } catch (e) {}
            }
        }
    }

    function generateSelectedAINodes() {
        const nodes = Array.from(state.selectedNodes || [])
            .map(id => state.nodes.find(node => node.id === id && node.type === 'ai'))
            .filter(Boolean);
        if (nodes.length === 0) {
            const hasSelectedImageOrPreviewNodes = Array.from(state.selectedNodes || []).some(id => {
                const node = state.nodes.find(n => n.id === id);
                return node && ['image', 'preview', 'sketch', 'crop', 'stitch'].includes(node.type);
            });
            if (!hasSelectedImageOrPreviewNodes) {
                showToast('请先选中绘图节点');
            }
            return false;
        }
        nodes.forEach(node => generateAIImage(node.id));
        showToast(`已开始生成 ${nodes.length} 个绘图节点`);
        return true;
    }

    function generateAINodesFromPromptOrSelection() {
        const focusedPrompt = document.activeElement;
        if (focusedPrompt && focusedPrompt.closest && focusedPrompt.closest('.node-ai-prompt')) {
            const promptEl = focusedPrompt.closest('.node-ai-prompt');
            const nodeId = promptEl?.dataset?.nodeId;
            if (nodeId) {
                const node = state.nodes.find(n => n.id === nodeId && n.type === 'ai');
                if (node) {
                    generateAIImage(nodeId);
                    showToast('已发送当前提示词生成');
                    return true;
                }
            }
        }
        return generateSelectedAINodes();
    }

    function getSelectedPreviewNode() {
        return Array.from(state.selectedNodes || [])
            .map(id => state.nodes.find(node => node.id === id && node.type === 'preview'))
            .find(Boolean);
    }

    function regenerateSelectedPreviewNode() {
        const node = getSelectedPreviewNode();
        if (!node) { showToast('请先选中预览节点'); return false; }
        return regeneratePreviewNode(node.id, { replaceResultIndex: node.activePreviewIndex });
    }

    function retrySelectedPreviewNodeAll() {
        const selectedIds = Array.from(state.selectedNodes || []);
        if (selectedIds.length === 0) {
            showToast('请先选中要重试的节点');
            return false;
        }

        const previewNodes = [];
        const aiNodes = [];

        selectedIds.forEach(id => {
            const node = state.nodes.find(n => n.id === id);
            if (!node) return;
            if (node.type === 'preview') {
                previewNodes.push(node);
            } else if (node.type === 'ai') {
                aiNodes.push(node);
            }
        });

        if (previewNodes.length === 0 && aiNodes.length === 0) {
            showToast('选中节点中没有可重试的绘图或预览节点');
            return false;
        }

        let previewCount = 0;
        let aiCount = 0;

        previewNodes.forEach(node => {
            if (typeof regenerateAllPreviewNode === 'function' && regenerateAllPreviewNode(node.id)) {
                previewCount++;
            }
        });

        aiNodes.forEach(node => {
            if (typeof generateAIImage === 'function') {
                generateAIImage(node.id);
                aiCount++;
            }
        });

        if (previewCount > 0 || aiCount > 0) {
            const msgs = [];
            if (previewCount > 0) msgs.push(`重试了 ${previewCount} 个预览节点`);
            if (aiCount > 0) msgs.push(`重绘了 ${aiCount} 个绘图节点`);
            showToast(`已开始：${msgs.join('，')}`);
            return true;
        }

        return false;
    }

    function lightboxCopyImage() {
        if (!window.elLightbox || !window.elLightbox.classList.contains('show')) {
            showToast('请先打开全屏预览');
            return false;
        }
        const url = typeof getCurrentLightboxUrl === 'function' ? getCurrentLightboxUrl() : '';
        if (!url) {
            showToast('当前预览没有可复制的图片');
            return false;
        }
        if (typeof copyImageToClipboard === 'function') {
            copyImageToClipboard(url);
            return true;
        }
        showToast('复制功能未加载');
        return false;
    }

    function lightboxDownloadImage() {
        if (!window.elLightbox || !window.elLightbox.classList.contains('show')) {
            showToast('请先打开全屏预览');
            return false;
        }
        const url = typeof getCurrentLightboxUrl === 'function' ? getCurrentLightboxUrl() : '';
        const filename = typeof getCurrentLightboxFilename === 'function' ? getCurrentLightboxFilename() : `AI_Gen_${Date.now()}.png`;
        if (!url) {
            showToast('当前预览没有可下载的图片');
            return false;
        }
        if (typeof doDownloadTask === 'function') {
            doDownloadTask(url, filename);
            return true;
        }
        showToast('下载功能未加载');
        return false;
    }

    function lightboxImportPs() {
        if (!window.elLightbox || !window.elLightbox.classList.contains('show')) {
            showToast('请先打开全屏预览');
            return false;
        }
        const url = typeof getCurrentLightboxUrl === 'function' ? getCurrentLightboxUrl() : '';
        const filename = typeof getCurrentLightboxFilename === 'function' ? getCurrentLightboxFilename() : `AI_Gen_${Date.now()}.png`;
        if (!url) {
            showToast('当前预览没有可导入的图片');
            return false;
        }
        if (typeof importImagesToPhotoshop === 'function') {
            importImagesToPhotoshop([{ url, filename }]);
            return true;
        }
        showToast('PS 导入功能未加载');
        return false;
    }

    function lightboxRegeneratePreview() {
        if (!window.elLightbox || !window.elLightbox.classList.contains('show')) {
            showToast('请先打开全屏预览');
            return false;
        }
        const entry = typeof getCurrentLightboxEntry === 'function' ? getCurrentLightboxEntry() : null;
        if (!entry) {
            showToast('当前预览没有可重新生成的图片');
            return false;
        }
        if (entry.kind === 'preview' && entry.nodeId) {
            if (typeof regeneratePreviewNode === 'function') {
                if (typeof closeLightbox === 'function') {
                    closeLightbox();
                }
                const ok = regeneratePreviewNode(entry.nodeId, { replaceResultIndex: entry.resultIndex });
                if (ok) {
                    showToast('已开始重新生成当前图片');
                    return true;
                }
                return false;
            }
        }
        showToast('当前图片不支持重新生成');
        return false;
    }

    function handleConfiguredShortcut(event) {
        if (!event || shouldIgnoreGlobalShortcut(event)) return false;
        const label = eventToShortcutLabel(event);
        if (!label) return false;
        const map = window.appSettings?.shortcuts || getShortcutMap();
        const matchedActions = SHORTCUT_ACTIONS.filter(item => map[item.id] && map[item.id] === label);
        if (matchedActions.length === 0) return false;

        const isLightboxOpen = window.elLightbox && window.elLightbox.classList.contains('show');

        if (isLightboxOpen) {
            // 在全屏大图预览打开时，匹配到任何已注册的快捷键，都应该被直接拦截阻断，防止其穿透到后台画布导致撤销/保存/重做等误操作
            event.preventDefault();
            event.stopPropagation();
            if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();

            // 过滤出全屏大图预览下允许执行的代理动作、文件保存动作或全屏专属动作
            const allowedActions = matchedActions.filter(action => {
                const isProxyable = ['copyImage', 'download', 'importPs', 'regeneratePreview', 'save', 'saveAs', 'closeTab'].includes(action.id);
                const isLightboxGroup = action.group === 'lightbox';
                return isProxyable || isLightboxGroup;
            });

            // 针对允许的大图操作，在此处进行去重，防止相同底层逻辑被并发多次调用导致浏览器写剪切板或下载等被安全拦截
            const executedOps = new Set();
            allowedActions.forEach(action => {
                if (action.id === 'copyImage' || action.id === 'lbCopy') {
                    if (!executedOps.has('copy')) {
                        executedOps.add('copy');
                        lightboxCopyImage();
                    }
                } else if (action.id === 'download' || action.id === 'lbDownload') {
                    if (!executedOps.has('download')) {
                        executedOps.add('download');
                        lightboxDownloadImage();
                    }
                } else if (action.id === 'importPs' || action.id === 'lbImportPs') {
                    if (!executedOps.has('importPs')) {
                        executedOps.add('importPs');
                        lightboxImportPs();
                    }
                } else if (action.id === 'regeneratePreview') {
                    if (!executedOps.has('regeneratePreview')) {
                        executedOps.add('regeneratePreview');
                        lightboxRegeneratePreview();
                    }
                } else if (action.id === 'save') {
                    if (!executedOps.has('save')) {
                        executedOps.add('save');
                        action.run();
                    }
                } else if (action.id === 'saveAs') {
                    if (!executedOps.has('saveAs')) {
                        executedOps.add('saveAs');
                        action.run();
                    }
                } else if (action.id === 'closeTab') {
                    if (!executedOps.has('closeTab')) {
                        executedOps.add('closeTab');
                        action.run();
                    }
                } else if (action.id === 'lbPrev') {
                    if (!executedOps.has('lbPrev')) {
                        executedOps.add('lbPrev');
                        window.navLightbox?.(-1);
                    }
                } else if (action.id === 'lbNext') {
                    if (!executedOps.has('lbNext')) {
                        executedOps.add('lbNext');
                        window.navLightbox?.(1);
                    }
                } else {
                    action.run();
                }
            });
            return true;
        }

        // 普通画布状态下的执行逻辑
        event.preventDefault();
        if (event.repeat && matchedActions.some(action => action.id === 'save' || action.id === 'saveAs' || action.id === 'open')) {
            return true;
        }
        matchedActions.forEach(action => {
            action.run();
        });
        return true;
    }

    function getShortcutInputs() {
        return Array.from(document.querySelectorAll('.shortcut-key-input'));
    }

    function updateShortcutDuplicateState() {
        const inputs = getShortcutInputs();
        collectVisibleShortcutDraft();
        const map = { ...getShortcutMap(), ...(window.shortcutSettingsDraft || {}) };

        const valueToActions = {};
        SHORTCUT_ACTIONS.forEach(action => {
            const value = normalizeShortcutLabel(map[action.id]);
            if (value) {
                if (!valueToActions[value]) valueToActions[value] = [];
                valueToActions[value].push(action);
            }
        });

        const conflictActionIds = new Set();
        const conflictDetails = {};
        const duplicateGroups = [];

        Object.entries(valueToActions).forEach(([key, actions]) => {
            if (actions.length > 1) {
                duplicateGroups.push({ key, actions });
                actions.forEach(act => {
                    conflictActionIds.add(act.id);
                    conflictDetails[act.id] = actions.filter(a => a.id !== act.id);
                });
            }
        });

        // 1. 高亮输入框
        inputs.forEach(input => {
            const actionId = input.dataset.shortcutAction;
            const isDup = conflictActionIds.has(actionId);
            const value = normalizeShortcutLabel(map[actionId]);
            input.value = value;
            input.classList.toggle('duplicate', isDup);
            if (isDup) {
                input.setAttribute('title', `快捷键 ${value} 与其他动作冲突`);
            } else {
                input.removeAttribute('title');
            }
        });

        // 2. 高亮整行并展示具体的冲突动作信息
        const rows = document.querySelectorAll('.shortcut-row[data-shortcut-action]');
        rows.forEach(row => {
            const actionId = row.dataset.shortcutAction;
            const isDup = conflictActionIds.has(actionId);
            row.classList.toggle('duplicate', isDup);

            const infoEl = row.querySelector('.shortcut-info');
            if (infoEl) {
                let hintEl = infoEl.querySelector('.shortcut-conflict-hint');
                if (isDup && conflictDetails[actionId]) {
                    const others = conflictDetails[actionId].map(a => {
                        const grp = SHORTCUT_GROUPS.find(g => g.id === a.group);
                        return `【${grp ? grp.label + ' · ' : ''}${a.name}】`;
                    }).join('、');
                    if (!hintEl) {
                        hintEl = document.createElement('span');
                        hintEl.className = 'shortcut-conflict-hint';
                        infoEl.appendChild(hintEl);
                    }
                    hintEl.innerHTML = `<svg class="svg-icon" viewBox="0 0 24 24" style="width:12px;height:12px;display:inline-block;vertical-align:-1px;margin-right:2px;flex-shrink:0;"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>与 ${escapeHtml(others)} 快捷键重复`;
                } else if (hintEl) {
                    hintEl.remove();
                }
            }
        });

        // 3. 左侧二级分类标记有冲突的分类
        const categoryBtns = document.querySelectorAll('[data-shortcut-group]');
        categoryBtns.forEach(btn => {
            const groupId = btn.dataset.shortcutGroup;
            const hasConflict = SHORTCUT_ACTIONS.some(a => a.group === groupId && conflictActionIds.has(a.id));
            btn.classList.toggle('has-conflict', hasConflict);
            if (hasConflict) {
                btn.setAttribute('title', '该分类下存在重复快捷键');
            } else {
                btn.removeAttribute('title');
            }
        });

        // 4. 顶部警告框详细提示
        const warning = document.getElementById('shortcut-duplicate-warning');
        if (warning) {
            if (duplicateGroups.length > 0) {
                warning.style.display = 'block';
                const listText = duplicateGroups.map(g => `【${g.key}】(${g.actions.map(a => a.name).join(' 与 ')})`).join('；');
                warning.innerHTML = `<strong>⚠️ 存在重复快捷键：</strong>${escapeHtml(listText)}。按同一按键时将全部触发，请修改或清空。`;
            } else {
                warning.style.display = 'none';
                warning.innerHTML = '';
            }
        }
    }

    function renderShortcutSettings(activeGroup) {
        const host = document.getElementById('shortcut-settings-root');
        if (!host) return;
        collectVisibleShortcutDraft();
        const selectedGroup = activeGroup || host.dataset.activeGroup || SHORTCUT_GROUPS[0].id;
        host.dataset.activeGroup = selectedGroup;
        const map = { ...getShortcutMap(), ...(window.shortcutSettingsDraft || {}) };

        if (window.previewRegenerateRequireHotkeyDraft === undefined) {
            window.previewRegenerateRequireHotkeyDraft = !!(window.appSettings && window.appSettings.previewRegenerateRequireHotkey);
        }
        if (window.previewRegenerateHotkeyDraft === undefined) {
            window.previewRegenerateHotkeyDraft = window.appSettings ? window.appSettings.previewRegenerateHotkey : 'Shift';
        }
        if (window.focusRequireHotkeyDraft === undefined) {
            window.focusRequireHotkeyDraft = !!(window.appSettings && window.appSettings.focusRequireHotkey);
        }
        if (window.focusHotkeyDraft === undefined) {
            window.focusHotkeyDraft = window.appSettings ? window.appSettings.focusHotkey : 'Shift';
        }

        let customRowsHtml = '';
        if (selectedGroup === 'generate') {
            const requireHotkey = !!window.previewRegenerateRequireHotkeyDraft;
            const hotkeyVal = window.previewRegenerateHotkeyDraft ?? 'Shift';
            const focusRequireHotkey = !!window.focusRequireHotkeyDraft;
            const focusHotkeyVal = window.focusHotkeyDraft ?? 'Shift';
            customRowsHtml = `
                <div class="shortcut-row">
                    <div class="shortcut-info">
                        <strong>限制“悬停操作按钮”需按快捷键显示</strong>
                        <span>开启后，仅在按住设定的修饰键时显示“再次生成”、“打散”、“重试”等悬浮按钮；关闭后则为默认悬停即显示。</span>
                    </div>
                    <div style="display:flex; align-items:center; justify-content:center;">
                        <label class="toggle-switch">
                            <input type="checkbox" id="cfg-preview-regenerate-require-hotkey" ${requireHotkey ? 'checked' : ''} onchange="window.previewRegenerateRequireHotkeyDraft = this.checked; const sel = document.getElementById('cfg-preview-regenerate-mode-select'); if (sel) sel.value = this.checked ? 'hotkey' : 'hover'; if (typeof updatePreviewRegenerateHotkeyState === 'function') updatePreviewRegenerateHotkeyState(); if (typeof saveSettings === 'function') saveSettings({ realtime: true });">
                            <span class="toggle-slider"></span>
                        </label>
                    </div>
                    <div></div>
                    <div></div>
                </div>
                <div class="shortcut-row">
                    <div class="shortcut-info">
                        <strong>“悬停操作”快捷修饰键</strong>
                        <span>设置显示悬浮按钮时需按住的修饰键 (如 Shift、Ctrl 或 Alt)，开启上方限制开关后生效。</span>
                    </div>
                    <input type="text" id="cfg-preview-regenerate-hotkey" class="form-control shortcut-key-input" style="max-width:150px;" placeholder="留空则禁用入口" value="${escapeHtml(hotkeyVal || '')}" onkeydown="capturePreviewRegenerateHotkeyInput(event)" oninput="window.previewRegenerateHotkeyDraft = this.value">
                    <button type="button" class="btn btn-cancel shortcut-mini-btn" onclick="const input = document.getElementById('cfg-preview-regenerate-hotkey'); if (input) { input.value = 'Shift'; window.previewRegenerateHotkeyDraft = 'Shift'; } if (typeof saveSettings === 'function') saveSettings({ realtime: true });">默认</button>
                    <button type="button" class="btn btn-cancel shortcut-mini-btn" onclick="const input = document.getElementById('cfg-preview-regenerate-hotkey'); if (input) { input.value = ''; window.previewRegenerateHotkeyDraft = ''; } if (typeof saveSettings === 'function') saveSettings({ realtime: true });">清空</button>
                </div>
                <div class="shortcut-row">
                    <div class="shortcut-info">
                        <strong>点击图片进入大图需按修饰键</strong>
                        <span>开启后，仅在按住下方修饰键并点击图片时才将其切为大图 (聚焦模式)；关闭后，选中节点并单击图片即可直接切为大图。</span>
                    </div>
                    <div style="display:flex; align-items:center; justify-content:center;">
                        <label class="toggle-switch">
                            <input type="checkbox" id="cfg-focus-require-hotkey" ${focusRequireHotkey ? 'checked' : ''} onchange="window.focusRequireHotkeyDraft = this.checked">
                            <span class="toggle-slider"></span>
                        </label>
                    </div>
                    <div></div>
                    <div></div>
                </div>
                <div class="shortcut-row">
                    <div class="shortcut-info">
                        <strong>“进入大图”快捷修饰键</strong>
                        <span>设置进入大图 (聚焦模式) 需按住的修饰键，开启上方限制开关后生效。</span>
                    </div>
                    <input type="text" id="cfg-focus-hotkey" class="form-control shortcut-key-input" style="max-width:150px;" placeholder="留空则禁用入口" value="${escapeHtml(focusHotkeyVal || '')}" onkeydown="captureFocusHotkeyInput(event)" oninput="window.focusHotkeyDraft = this.value">
                    <button type="button" class="btn btn-cancel shortcut-mini-btn" onclick="const input = document.getElementById('cfg-focus-hotkey'); if (input) { input.value = 'Shift'; window.focusHotkeyDraft = 'Shift'; } if (typeof saveSettings === 'function') saveSettings({ realtime: true });">默认</button>
                    <button type="button" class="btn btn-cancel shortcut-mini-btn" onclick="const input = document.getElementById('cfg-focus-hotkey'); if (input) { input.value = ''; window.focusHotkeyDraft = ''; } if (typeof saveSettings === 'function') saveSettings({ realtime: true });">清空</button>
                </div>
            `;
        }

        host.innerHTML = `
            <div class="shortcut-layout">
                <div class="shortcut-sidebar">
                    ${SHORTCUT_GROUPS.map(group => `<button type="button" class="shortcut-category ${group.id === selectedGroup ? 'active' : ''}" data-shortcut-group="${group.id}">${group.label}</button>`).join('')}
                </div>
                <div class="shortcut-main">
                    <div class="shortcut-head">
                        <div>
                            <div class="shortcut-title">快捷键自定义</div>
                            <p>点击输入框后在键盘上直接按下组合键完成设置；按 Backspace / Delete 键可清空当前快捷键。</p>
                        </div>
                        <button type="button" class="btn btn-cancel" onclick="resetAllShortcutSettings()">全部恢复默认</button>
                    </div>
                    <div id="shortcut-duplicate-warning" class="shortcut-warning" style="display:none;">存在重复快捷键，按同一按键时全部触发。</div>
                    <div class="shortcut-list">
                        ${SHORTCUT_ACTIONS.filter(action => action.group === selectedGroup).map(action => `
                            <div class="shortcut-row" data-shortcut-action="${action.id}">
                                <div class="shortcut-info">
                                    <strong>${escapeHtml(action.name)}</strong>
                                    <span>${escapeHtml(action.desc)}</span>
                                </div>
                                <input class="form-control shortcut-key-input" value="${escapeHtml(map[action.id] || '')}" placeholder="未设置" data-shortcut-action="${action.id}" onkeydown="captureShortcutInput(event)" onmousedown="captureShortcutMouseDown(event)" onfocus="this.classList.add('${RECORDING_CLASS}')" onblur="this.classList.remove('${RECORDING_CLASS}'); updateShortcutDuplicateState();">
                                <button type="button" class="btn btn-cancel shortcut-mini-btn" data-shortcut-action="${action.id}" onclick="resetShortcutSetting(this.dataset.shortcutAction)">默认</button>
                                <button type="button" class="btn btn-cancel shortcut-mini-btn" data-shortcut-action="${action.id}" onclick="clearShortcutSetting(this.dataset.shortcutAction)">清空</button>
                            </div>
                        `).join('')}
                        ${customRowsHtml}
                    </div>
                </div>
            </div>`;
        host.querySelectorAll('[data-shortcut-group]').forEach(btn => {
            btn.addEventListener('click', () => {
                renderShortcutSettings(btn.dataset.shortcutGroup);
                const contentArea = host.closest('.settings-content-area');
                if (contentArea) contentArea.scrollTop = 0;
            });
        });
        updateShortcutDuplicateState();
    }

    function readShortcutSettingsFromForm() {
        collectVisibleShortcutDraft();
        return { ...getShortcutMap(), ...(window.shortcutSettingsDraft || {}) };
    }

    function hasShortcutDuplicates() {
        const map = readShortcutSettingsFromForm();
        const values = SHORTCUT_ACTIONS.map(action => normalizeShortcutLabel(map[action.id])).filter(Boolean);
        return new Set(values).size !== values.length;
    }

    function resetShortcutSetting(actionId) {
        const action = getAction(actionId);
        const value = action ? normalizeShortcutLabel(action.defaultKeys) : '';
        const input = document.querySelector(`.shortcut-key-input[data-shortcut-action="${actionId}"]`);
        if (input) input.value = value;
        setShortcutDraft(actionId, value);
        updateShortcutDuplicateState();
        if (typeof saveSettings === 'function') saveSettings({ realtime: true });
    }

    function clearShortcutSetting(actionId) {
        const input = document.querySelector(`.shortcut-key-input[data-shortcut-action="${actionId}"]`);
        if (input) input.value = '';
        setShortcutDraft(actionId, '');
        updateShortcutDuplicateState();
        if (typeof saveSettings === 'function') saveSettings({ realtime: true });
    }

    function resetAllShortcutSettings() {
        window.shortcutSettingsDraft = {};
        SHORTCUT_ACTIONS.forEach(action => setShortcutDraft(action.id, action.defaultKeys));
        getShortcutInputs().forEach(input => {
            const action = getAction(input.dataset.shortcutAction);
            input.value = action ? normalizeShortcutLabel(action.defaultKeys) : '';
        });
        window.previewRegenerateRequireHotkeyDraft = true;
        window.previewRegenerateHotkeyDraft = 'Shift';
        const requireEl = document.getElementById('cfg-preview-regenerate-require-hotkey');
        if (requireEl) requireEl.checked = true;
        const hotkeyEl = document.getElementById('cfg-preview-regenerate-hotkey');
        if (hotkeyEl) hotkeyEl.value = 'Shift';
        window.focusRequireHotkeyDraft = true;
        window.focusHotkeyDraft = 'Shift';
        const focusRequireEl = document.getElementById('cfg-focus-require-hotkey');
        if (focusRequireEl) focusRequireEl.checked = true;
        const focusHotkeyEl = document.getElementById('cfg-focus-hotkey');
        if (focusHotkeyEl) focusHotkeyEl.value = 'Shift';
        updateShortcutDuplicateState();
        if (typeof saveSettings === 'function') saveSettings({ realtime: true });
    }

    window.SHORTCUT_GROUPS = SHORTCUT_GROUPS;
    window.SHORTCUT_ACTIONS = SHORTCUT_ACTIONS;
    window.getShortcutMap = getShortcutMap;
    window.saveShortcutMap = saveShortcutMap;
    window.renderShortcutSettings = renderShortcutSettings;
    window.readShortcutSettingsFromForm = readShortcutSettingsFromForm;
    window.hasShortcutDuplicates = hasShortcutDuplicates;
    window.updateShortcutDuplicateState = updateShortcutDuplicateState;
    window.captureShortcutInput = captureShortcutInput;
    window.captureShortcutMouseDown = captureShortcutMouseDown;
    window.resetShortcutSetting = resetShortcutSetting;
    window.clearShortcutSetting = clearShortcutSetting;
    window.resetAllShortcutSettings = resetAllShortcutSettings;
    window.handleConfiguredShortcut = handleConfiguredShortcut;
    window.retrySelectedPreviewNodeAll = retrySelectedPreviewNodeAll;
    window.groupSelectedNodes = groupSelectedNodes;
    window.ungroupSelectedNodes = ungroupSelectedNodes;

    function groupSelectedNodes() {
        if (!state.selectedNodes || state.selectedNodes.size === 0) {
            showToast('请先选择要编组的节点');
            return;
        }

        // 收集所有要打组的非 group 节点，以及旧组内的子节点
        const targetNodes = [];
        state.selectedNodes.forEach(id => {
            const node = state.nodes.find(n => n.id === id);
            if (!node) return;
            if (node.type === 'group') {
                // 如果选中的是组，把组内所有的子节点抓过来
                state.nodes.forEach(n => {
                    if (n.groupId === node.id && !targetNodes.includes(n)) {
                        targetNodes.push(n);
                    }
                });
            } else {
                if (!targetNodes.includes(node)) {
                    targetNodes.push(node);
                }
            }
        });

        if (targetNodes.length === 0) {
            showToast('没有可编组的节点');
            return;
        }

        // 计算包围盒
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        targetNodes.forEach(n => {
            minX = Math.min(minX, n.x);
            minY = Math.min(minY, n.y);
            const w = Number(n.width) || 200;
            const h = Number(n.height) || 150;
            maxX = Math.max(maxX, n.x + w);
            maxY = Math.max(maxY, n.y + h);
        });

        const PADDING = 20;
        const groupId = 'group_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        const groupWidth = (maxX - minX) + PADDING * 2;
        const groupHeight = (maxY - minY) + PADDING * 2;

        const newGroup = {
            id: groupId,
            type: 'group',
            x: minX - PADDING,
            y: minY - PADDING,
            width: groupWidth,
            height: groupHeight,
            title: '新建分组'
        };

        // 解散原本被整组选中的旧空组（因为它们的子节点全被收编了）
        const oldGroupIds = new Set();
        state.selectedNodes.forEach(id => {
            const node = state.nodes.find(n => n.id === id);
            if (node && node.type === 'group') oldGroupIds.add(id);
        });

        // 给子节点重新赋予 groupId
        targetNodes.forEach(node => {
            node.groupId = groupId;
        });

        // 移除被吞掉的旧组节点与没有任何子节点的悬空空组
        const orphanedGroupIds = new Set();
        state.nodes.forEach(n => {
            if (n.type === 'group' && !oldGroupIds.has(n.id) && !state.nodes.some(child => child.groupId === n.id)) {
                orphanedGroupIds.add(n.id);
            }
        });
        const removedGroupIds = new Set([...oldGroupIds, ...orphanedGroupIds]);
        state.nodes = state.nodes.filter(n => !removedGroupIds.has(n.id));

        removedGroupIds.forEach(id => {
            state.dirtyNodes?.delete(id);
            document.getElementById(id)?.remove();
        });

        // 将新组放入 state.nodes 开头
        state.nodes.unshift(newGroup);

        // 选中这个新创建的组
        state.selectedNodes.clear();
        state.selectedNodes.add(groupId);

        // 刷新渲染与历史
        if (typeof markNodesDirtyByIds === 'function') {
            markNodesDirtyByIds([groupId, ...targetNodes.map(n => n.id)]);
        }
        if (typeof renderNodes === 'function') renderNodes();
        if (typeof recordHistory === 'function') recordHistory({ topologyChanged: true, label: '编组节点' });
        showToast('编组成功');
    }

    function ungroupSelectedNodes() {
        if (!state.selectedNodes || state.selectedNodes.size === 0) {
            showToast('请先选择要解组的组节点');
            return;
        }

        // 收集所有要解散的 groupId
        const groupIdsToUngroup = new Set();
        state.selectedNodes.forEach(id => {
            const node = state.nodes.find(n => n.id === id);
            if (!node) return;
            if (node.type === 'group') {
                groupIdsToUngroup.add(id);
            } else if (node.groupId) {
                groupIdsToUngroup.add(node.groupId);
            }
        });

        if (groupIdsToUngroup.size === 0) {
            showToast('选中的节点不属于任何分组');
            return;
        }

        // 收集受影响子节点以在解组后选中它们
        const childrenToSelect = [];
        state.nodes.forEach(n => {
            if (n.groupId && groupIdsToUngroup.has(n.groupId)) {
                childrenToSelect.push(n.id);
                delete n.groupId; // 解除编组
            }
        });

        // 删除组节点本身
        state.nodes = state.nodes.filter(n => !groupIdsToUngroup.has(n.id));
        groupIdsToUngroup.forEach(id => {
            state.dirtyNodes?.delete(id);
            const el = document.getElementById(id);
            if (typeof window.disconnectNodeAutoSize === 'function') {
                window.disconnectNodeAutoSize(el, id);
            }
            el?.remove();
        });

        // 选中所有的子节点
        state.selectedNodes.clear();
        childrenToSelect.forEach(id => state.selectedNodes.add(id));

        // 刷新渲染与历史
        if (typeof markNodesDirtyByIds === 'function') {
            markNodesDirtyByIds(childrenToSelect);
        }
        if (typeof renderNodes === 'function') renderNodes();
        if (typeof recordHistory === 'function') recordHistory({ topologyChanged: true, label: '解除编组' });
        showToast('解除编组成功');
    }

    window.addEventListener('blur', () => {
        if (state && state.clipboard && state.clipboard.lastCopyToken) {
            state.clipboard.lastCopyToken.hasBlurred = true;
        }
    });

    window.appSettings = window.appSettings || {};
    window.appSettings.shortcuts = getShortcutMap();
})();
