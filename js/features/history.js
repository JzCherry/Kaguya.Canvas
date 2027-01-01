// 操作记录和生成历史分开。跳转与键盘撤销、重做共用文档提交入口。
CanvasBus.on(CanvasEvents.CANVAS_HISTORY_CHANGED, ({ restored, toast }) => {
    if (restored) window.renderOperationHistory?.();
    else window.refreshOperationHistoryIfVisible?.();
    if (toast) showToast(toast);
});

window.undo = function undo() {
    window.flushCanvasTextEdit();
    if (typeof window.stopActiveAlignAnimation === 'function') window.stopActiveAlignAnimation();
    if (window.historyIndex > 0) {
        // 快照名称记录生成该版本的操作，撤销提示应取离开的版本。
        const entry = window.historyStates[window.historyIndex];
        const label = entry?.label ? `撤销：${entry.label}` : '撤销操作';
        return applyCanvasHistoryIndex(window.historyIndex - 1, { toast: label, actionLabel: '撤销' });
    } else {
        showToast('已是最初记录');
        return false;
    }
};

window.redo = function redo() {
    window.flushCanvasTextEdit();
    if (typeof window.stopActiveAlignAnimation === 'function') window.stopActiveAlignAnimation();
    if (window.historyIndex < window.historyStates.length - 1) {
        const entry = window.historyStates[window.historyIndex + 1];
        const label = entry?.label ? `重做：${entry.label}` : '重做操作';
        return applyCanvasHistoryIndex(window.historyIndex + 1, { toast: label, actionLabel: '重做' });
    } else {
        showToast('已是最新记录');
        return false;
    }
};

// === 历史生成记录系统 ===
const historyKey = 'ai_generation_history';
const historyMarkerKey = 'canvas_write_' + historyKey;
let observedHistoryMarker;

// 从磁盘读回的旧图片可能超过现行压缩上限。迁移和后续编辑原样保留这些字段。
const persistedHistoryItems = new WeakSet();
function isHistoryRecord(row) {
    return row && typeof row === 'object' && !Array.isArray(row);
}

function readStoredHistory(marker, hadRecords = false) {
    const raw = localStorage.getItem(historyKey);
    // 已登记的历史即使清空也应是 []。暂时读不到时，不能用空列表覆盖原件或消费关页暂存。
    // 旧记录可能没有同步标记。已读过非空列表或键仍在时，暂时的空读不能视为首次使用。
    if (raw === null && marker === null && !hadRecords && !Object.hasOwn(localStorage, historyKey)) return [];
    const records = JSON.parse(raw);
    if (!Array.isArray(records) || !records.every(isHistoryRecord)) {
        throw new Error('历史记录格式无效');
    }
    for (const item of records) persistedHistoryItems.add(item);
    return records;
}

try {
    const marker = localStorage.getItem(historyMarkerKey);
    window.globalHistory = readStoredHistory(marker);
    observedHistoryMarker = document.hidden ? undefined : marker;
} catch {
    window.globalHistory = [];
}

let historyImageClickTimer = null;
let historySidebarMode = 'generation';
const HISTORY_SIDEBAR_DEFAULT_WIDTH = 340;
const HISTORY_SIDEBAR_MIN_WIDTH = 300;
const HISTORY_SIDEBAR_MAX_WIDTH = 540;
const PHOTOSHOP_IMPORT_ICON = '<svg class="svg-icon" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 15V9h3a2 2 0 0 1 0 4H8"/><path d="M15 15c.7.4 2 .4 2.6-.1.6-.5.3-1.3-.6-1.6l-1-.3c-.9-.3-1.2-1-.6-1.5.6-.5 1.7-.5 2.4-.1"/></svg>';

let historyDisplayMode = localStorage.getItem('sys_history_sidebar_mode') || 'autohide';
let historyEdgeHoverTimer = null;
let historyEdgeLeaveTimer = null;
let isHistoryDragging = false;
let isResizingHistorySidebar = false;

function getHistoryDisplayMode() {
    return historyDisplayMode || 'autohide';
}

function updateDockContextMenuActiveItem() {
    const menu = document.getElementById('dock-history-context-menu');
    if (!menu) return;
    const currentMode = getHistoryDisplayMode();
    menu.querySelectorAll('.menu-item').forEach(item => {
        const itemMode = item.dataset.mode;
        const isActive = itemMode === currentMode;
        item.classList.toggle('active', isActive);
        const checkEl = item.querySelector('.menu-check');
        if (checkEl) checkEl.style.visibility = isActive ? 'visible' : 'hidden';
    });
}

function setHistoryDisplayMode(mode, options = {}) {
    const nextMode = (mode === 'pinned' || mode === 'autohide' || mode === 'closed') ? mode : 'autohide';
    if (options.persist !== false && !commitAppPreference('historySidebarMode', nextMode)) return false;
    historyDisplayMode = nextMode;

    const sidebar = document.getElementById('history-sidebar');
    const pinBtn = document.getElementById('history-sidebar-pin-btn');
    const edgeTrigger = document.getElementById('history-edge-trigger');
    const settingsSelect = document.getElementById('cfg-history-sidebar-mode');

    if (sidebar) {
        sidebar.dataset.displayMode = nextMode;
    }
    if (settingsSelect && settingsSelect.value !== nextMode) {
        settingsSelect.value = nextMode;
    }

    if (pinBtn) {
        const iconPinned = pinBtn.querySelector('.icon-pinned');
        const iconAutohide = pinBtn.querySelector('.icon-autohide');
        if (nextMode === 'pinned') {
            pinBtn.classList.add('active', 'pinned');
            pinBtn.classList.remove('autohide');
            pinBtn.title = '当前为固定常驻 (点击切换为自动隐藏)';
            if (iconPinned) iconPinned.style.display = '';
            if (iconAutohide) iconAutohide.style.display = 'none';
        } else {
            pinBtn.classList.remove('active', 'pinned');
            pinBtn.classList.add('autohide');
            pinBtn.title = '当前为自动隐藏 (点击固定在侧边)';
            if (iconPinned) iconPinned.style.display = 'none';
            if (iconAutohide) iconAutohide.style.display = '';
        }
    }

    if (nextMode === 'pinned') {
        if (sidebar && !sidebar.classList.contains('show')) {
            sidebar.classList.add('show');
            renderActiveHistoryPanel();
        }
        updateHistoryKeyIndicator(true);
        if (edgeTrigger) edgeTrigger.style.pointerEvents = 'none';
        if (options.toast && typeof showToast === 'function') {
            showToast('已固定历史记录栏 (常驻显示)');
        }
    } else if (nextMode === 'autohide') {
        const isHovering = isMouseOverSidebarOrTrigger();
        if (!isHovering && sidebar && sidebar.classList.contains('show')) {
            sidebar.classList.remove('show');
            updateHistoryKeyIndicator(false);
        }
        if (edgeTrigger) edgeTrigger.style.pointerEvents = 'auto';
        if (options.toast && typeof showToast === 'function') {
            showToast('已开启自动隐藏：鼠标靠近左侧边缘即可唤出');
        }
    } else if (nextMode === 'closed') {
        if (sidebar && sidebar.classList.contains('show')) {
            sidebar.classList.remove('show');
            updateHistoryKeyIndicator(false);
        }
        if (edgeTrigger) edgeTrigger.style.pointerEvents = 'none';
        if (options.toast && typeof showToast === 'function') {
            showToast('已关闭历史记录栏');
        }
    }

    updateDockContextMenuActiveItem();
}

function isMouseOverSidebarOrTrigger(e) {
    const sidebar = document.getElementById('history-sidebar');
    const trigger = document.getElementById('history-edge-trigger');
    if (e && e.clientX !== undefined) {
        if (e.clientX <= 14) return true;
        if (sidebar && sidebar.classList.contains('show')) {
            const rect = sidebar.getBoundingClientRect();
            if (e.clientX <= rect.right + 6 && e.clientY >= rect.top && e.clientY <= rect.bottom) {
                return true;
            }
        }
        return false;
    }
    if (sidebar && sidebar.matches(':hover')) return true;
    if (trigger && trigger.matches(':hover')) return true;
    return false;
}

function showHistorySidebarTransient() {
    const sidebar = document.getElementById('history-sidebar');
    if (!sidebar) return;
    if (historyEdgeLeaveTimer) {
        clearTimeout(historyEdgeLeaveTimer);
        historyEdgeLeaveTimer = null;
    }
    if (!sidebar.classList.contains('show')) {
        sidebar.classList.add('show');
        renderActiveHistoryPanel();
        updateHistoryKeyIndicator(true);
    }
}

function scheduleHideHistorySidebarTransient(delay = 260) {
    if (historyDisplayMode !== 'autohide') return;
    if (historyEdgeLeaveTimer) {
        clearTimeout(historyEdgeLeaveTimer);
    }
    historyEdgeLeaveTimer = setTimeout(() => {
        historyEdgeLeaveTimer = null;
        if (historyDisplayMode !== 'autohide') return;
        if (isResizingHistorySidebar || isHistoryDragging) return;

        const sidebar = document.getElementById('history-sidebar');
        if (!sidebar || sidebar.matches(':hover')) return;

        const activeEl = document.activeElement;
        if (activeEl && sidebar.contains(activeEl)) return;

        const anyModalOpen = document.querySelector('.modal-overlay.show, #dock-history-context-menu[style*="display: block"]');
        if (anyModalOpen) return;

        sidebar.classList.remove('show');
        updateHistoryKeyIndicator(false);
    }, delay);
}

function toggleHistoryPinMode() {
    if (historyDisplayMode === 'pinned') {
        setHistoryDisplayMode('autohide', { persist: true, toast: true });
    } else {
        setHistoryDisplayMode('pinned', { persist: true, toast: true });
    }
}

function closeHistorySidebar() {
    setHistoryDisplayMode('closed', { persist: true, toast: false });
}

function toggleHistorySidebar() {
    const sidebar = document.getElementById('history-sidebar');
    const isShowing = !!(sidebar && sidebar.classList.contains('show'));
    if (isShowing) {
        setHistoryDisplayMode('closed', { persist: true, toast: false });
    } else {
        const pref = localStorage.getItem('sys_history_sidebar_mode');
        const nextMode = (pref === 'pinned') ? 'pinned' : 'autohide';
        setHistoryDisplayMode(nextMode, { persist: true, toast: false });
        if (sidebar && !sidebar.classList.contains('show')) {
            sidebar.classList.add('show');
            renderActiveHistoryPanel();
            updateHistoryKeyIndicator(true);
        }
    }
}

function handleHistoryDockContextMenu(e) {
    e.preventDefault();
    e.stopPropagation();
    const menu = document.getElementById('dock-history-context-menu');
    if (!menu) return;

    updateDockContextMenuActiveItem();
    menu.style.display = 'block';

    const rect = menu.getBoundingClientRect();
    let left = e.clientX;
    let top = e.clientY - rect.height - 6;
    if (top < 10) top = e.clientY + 10;
    if (left + rect.width > window.innerWidth - 10) {
        left = window.innerWidth - rect.width - 10;
    }
    menu.style.left = `${Math.max(10, left)}px`;
    menu.style.top = `${Math.max(10, top)}px`;
}

function ensureOperationHistoryList() {
    let list = document.getElementById('operation-history-list');
    if (list) return list;
    const generationList = document.getElementById('history-list');
    if (!generationList) return null;
    list = document.createElement('div');
    list.id = 'operation-history-list';
    list.className = 'sidebar-list operation-history-list';
    list.style.display = 'none';
    generationList.insertAdjacentElement('afterend', list);
    return list;
}

function setHistorySidebarMode(mode) {
    historySidebarMode = mode === 'operation' ? 'operation' : 'generation';
    const generationList = document.getElementById('history-list');
    const operationList = ensureOperationHistoryList();
    const controlBar = document.getElementById('history-control-bar');
    document.querySelectorAll('.history-mode-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.historyMode === historySidebarMode);
    });
    if (generationList) generationList.style.display = historySidebarMode === 'generation' ? '' : 'none';
    if (operationList) operationList.style.display = historySidebarMode === 'operation' ? '' : 'none';
    if (controlBar) controlBar.style.display = historySidebarMode === 'generation' ? 'flex' : 'none';
    renderActiveHistoryPanel();
}

function renderActiveHistoryPanel() {
    if (historySidebarMode === 'operation') renderOperationHistory();
    else refreshSavedHistory({ opening: true });
}

function clampHistorySidebarWidth(value) {
    const viewportMax = Math.max(HISTORY_SIDEBAR_MIN_WIDTH, Math.min(HISTORY_SIDEBAR_MAX_WIDTH, window.innerWidth - 72));
    const width = Number(value) || HISTORY_SIDEBAR_DEFAULT_WIDTH;
    return Math.round(Math.max(HISTORY_SIDEBAR_MIN_WIDTH, Math.min(width, viewportMax)));
}

function getHistorySidebarWidth() {
    const sidebar = document.getElementById('history-sidebar');
    const width = sidebar ? parseFloat(getComputedStyle(sidebar).width) : HISTORY_SIDEBAR_DEFAULT_WIDTH;
    return clampHistorySidebarWidth(width);
}

function updateHistoryKeyIndicator(isShowing) {
    const sidebar = document.getElementById('history-sidebar');
    const versionDisplay = document.getElementById('canvas-version-display');
    const keyIndicator = document.getElementById('key-indicator');
    const shortcutTips = document.getElementById('shortcut-tips-bar');
    const visible = typeof isShowing === 'boolean' ? isShowing : !!(sidebar && sidebar.classList.contains('show'));
    // 让位量写入 CSS 变量，由样式层用 transform: translateX() 位移，
    // 避免直接改 left 触发整条 HUD 的布局回流
    const shiftX = visible ? getHistorySidebarWidth() : 0;
    if (versionDisplay) versionDisplay.style.setProperty('--hud-shift-x', `${shiftX}px`);
    if (keyIndicator) keyIndicator.style.setProperty('--hud-shift-x', `${shiftX}px`);
    if (shortcutTips) shortcutTips.style.setProperty('--hud-shift-x', `${shiftX}px`);
}

function applyHistorySidebarWidth(width, persist = false) {
    const nextWidth = clampHistorySidebarWidth(width);
    document.documentElement.style.setProperty('--history-sidebar-width', `${nextWidth}px`);
    if (persist) {
        const prev = localStorage.getItem('history_sidebar_width');
        const nextStr = String(nextWidth);
        if (safeLocalStorageSet('history_sidebar_width', nextStr) && prev !== nextStr) {
            window.scheduleGDriveAutoBackup?.();
        }
    }
    updateHistoryKeyIndicator();
    return nextWidth;
}

function initHistorySidebarResize() {
    const sidebar = document.getElementById('history-sidebar');
    const handle = sidebar ? sidebar.querySelector('.history-resize-handle') : null;
    if (!sidebar || !handle || handle.dataset.ready === 'true') return;
    handle.dataset.ready = 'true';
    applyHistorySidebarWidth(parseInt(localStorage.getItem('history_sidebar_width') || '', 10) || HISTORY_SIDEBAR_DEFAULT_WIDTH);

    handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        sidebar.classList.add('resizing');
        document.body.classList.add('history-sidebar-resizing');
        isResizingHistorySidebar = true;

        const handleMove = (moveEvent) => {
            moveEvent.preventDefault();
            applyHistorySidebarWidth(moveEvent.clientX);
        };
        const handleUp = () => {
            isResizingHistorySidebar = false;
            sidebar.classList.remove('resizing');
            document.body.classList.remove('history-sidebar-resizing');
            applyHistorySidebarWidth(getHistorySidebarWidth(), true);
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
            window.removeEventListener('pointercancel', handleUp);
            if (historyDisplayMode === 'autohide' && !isMouseOverSidebarOrTrigger()) {
                scheduleHideHistorySidebarTransient(260);
            }
        };

        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
        window.addEventListener('pointercancel', handleUp);
    });

    window.addEventListener('resize', () => applyHistorySidebarWidth(getHistorySidebarWidth()));
    initHistorySidebarInteractions();
}

function initHistorySidebarInteractions() {
    const sidebar = document.getElementById('history-sidebar');
    const edgeTrigger = document.getElementById('history-edge-trigger');
    const menu = document.getElementById('dock-history-context-menu');
    if (sidebar && sidebar.dataset.interactionReady === 'true') return;
    if (sidebar) sidebar.dataset.interactionReady = 'true';

    // 初始化时根据持久化状态设置一次模式
    setHistoryDisplayMode(getHistoryDisplayMode(), { persist: false, toast: false });

    // 边缘感应层事件
    if (edgeTrigger) {
        edgeTrigger.addEventListener('mouseenter', () => {
            if (historyDisplayMode !== 'autohide') return;
            if (historyEdgeHoverTimer) clearTimeout(historyEdgeHoverTimer);
            historyEdgeHoverTimer = setTimeout(() => {
                historyEdgeHoverTimer = null;
                showHistorySidebarTransient();
            }, 60);
        });
        edgeTrigger.addEventListener('mouseleave', () => {
            if (historyEdgeHoverTimer) {
                clearTimeout(historyEdgeHoverTimer);
                historyEdgeHoverTimer = null;
            }
            if (historyDisplayMode === 'autohide') {
                scheduleHideHistorySidebarTransient(260);
            }
        });
    }

    // 侧栏本身的进入与移出事件
    if (sidebar) {
        sidebar.addEventListener('mouseenter', () => {
            if (historyEdgeHoverTimer) {
                clearTimeout(historyEdgeHoverTimer);
                historyEdgeHoverTimer = null;
            }
            if (historyEdgeLeaveTimer) {
                clearTimeout(historyEdgeLeaveTimer);
                historyEdgeLeaveTimer = null;
            }
        });
        sidebar.addEventListener('mouseleave', () => {
            if (historyDisplayMode === 'autohide') {
                scheduleHideHistorySidebarTransient(260);
            }
        });
    }

    // 全局鼠标指针靠近左边缘的探测 (用于弥补极薄热区手感)
    window.addEventListener('pointermove', (e) => {
        if (historyDisplayMode !== 'autohide') return;
        if (e.clientX <= 14 && e.clientY > 0 && e.clientY < window.innerHeight) {
            if (sidebar && !sidebar.classList.contains('show')) {
                if (!historyEdgeHoverTimer) {
                    historyEdgeHoverTimer = setTimeout(() => {
                        historyEdgeHoverTimer = null;
                        showHistorySidebarTransient();
                    }, 60);
                }
            }
        } else {
            if (historyEdgeHoverTimer) {
                clearTimeout(historyEdgeHoverTimer);
                historyEdgeHoverTimer = null;
            }
        }
    }, { passive: true });

    // 全局拖拽保护：从历史侧栏往画布拖拽图片时绝对不收起侧栏
    window.addEventListener('dragstart', (e) => {
        if (sidebar && sidebar.contains(e.target)) {
            isHistoryDragging = true;
            if (historyEdgeLeaveTimer) {
                clearTimeout(historyEdgeLeaveTimer);
                historyEdgeLeaveTimer = null;
            }
        }
    });

    window.addEventListener('dragend', () => {
        if (isHistoryDragging) {
            isHistoryDragging = false;
            if (historyDisplayMode === 'autohide' && !isMouseOverSidebarOrTrigger()) {
                scheduleHideHistorySidebarTransient(320);
            }
        }
    });

    // 右键上下文菜单点击切换模式
    if (menu) {
        menu.addEventListener('click', (e) => {
            const item = e.target.closest('.menu-item');
            if (!item) return;
            const targetMode = item.dataset.mode;
            if (targetMode) {
                setHistoryDisplayMode(targetMode, { persist: true, toast: true });
            }
            menu.style.display = 'none';
        });

        // 点击页面其他位置关闭该右键菜单
        window.addEventListener('pointerdown', (e) => {
            if (menu.style.display === 'block' && !menu.contains(e.target)) {
                menu.style.display = 'none';
            }
        });
    }
}


function getHistoryImageUrl(item = {}) {
    return String(item.url || '');
}

function getHistoryThumbUrl(item = {}) {
    const thumb = String(item.thumb || '').trim();
    const url = String(item.url || '').trim();
    return thumb && thumb !== url ? thumb : '';
}

function getHistoryBatchId(item = {}) {
    return String(item.batchId || item.id || '');
}

function getHistoryImageTitle(item = {}, index = 0) {
    const base = item.batchCount > 1 ? `历史图片 ${item.batchIndex || index + 1}` : '历史图片';
    return item.title || base;
}

function getHistoryImageFilename(item = {}, index = 0) {
    const fallbackBase = getHistoryImageTitle(item, index);
    const ext = typeof getImageExtensionFromUrl === 'function'
        ? getImageExtensionFromUrl(getHistoryImageUrl(item), 'png')
        : 'png';
    if (item.filename && typeof ensureImageFilenameExtension === 'function') {
        return ensureImageFilenameExtension(item.filename, ext);
    }
    if (typeof buildGeneratedImageFilenameFromReference === 'function') {
        return buildGeneratedImageFilenameFromReference(item.referenceFilename || '', Number(item.batchIndex || index + 1) - 1, {
            fallbackBase,
            fallbackExt: ext,
            extension: ext,
            usePrefix: false
        });
    }
    return `${fallbackBase}.${ext}`;
}

function getHistoryStatusMeta(status) {
    const isGenerating = status === 'generating' || status === 'pending';
    const label = status === 'failed' ? '失败' : (status === 'partial' ? '部分成功' : (isGenerating ? '生成中' : '成功'));
    const color = status === 'failed' ? '#dc2626' : (status === 'partial' ? '#d97706' : (isGenerating ? '#2563eb' : '#10b981'));
    const bg = status === 'failed' ? '#fef2f2' : (status === 'partial' ? '#fffbeb' : (isGenerating ? '#eff6ff' : '#f0fdf4'));
    const border = status === 'failed' ? '#fecaca' : (status === 'partial' ? '#fde68a' : (isGenerating ? '#bfdbfe' : '#bbf7d0'));
    return { isGenerating, label, color, bg, border };
}

function getHistoryGroupStatus(group) {
    const statuses = group.items.map(item => item.status || 'success');
    if (statuses.some(status => status === 'generating' || status === 'pending')) return 'generating';
    if (statuses.every(status => status === 'failed')) return 'failed';
    if (statuses.some(status => status === 'failed' || status === 'partial')) return 'partial';
    return 'success';
}

// 只登记这一页的增改，不能提前把超出上限的旧项标成手动删除。
function currentHistoryLimit() {
    return getHistoryLimit() ?? window.appSettings.maxHistoryImages;
}

// 生成中只属于发起任务的窗口，不写入正文、关页暂存或其他窗口的合并基线。
const runningHistoryItems = new Map();

function pushGenerationHistoryItem(item) {
    if (currentHistoryLimit() === 0) return;
    if (item.status === 'generating') runningHistoryItems.set(item.id, item);
    else globalHistory.unshift(item);
}

function finishRunningHistory(ids) {
    let changed = false;
    for (const id of ids) {
        if (runningHistoryItems.delete(id)) changed = true;
    }
    if (changed) refreshHistorySidebarIfOpen();
}

function replaceGenerationHistoryItem(id, replacementItems = []) {
    runningHistoryItems.delete(id);
    const index = globalHistory.findIndex(item => String(item.id || '') === String(id || ''));
    const items = currentHistoryLimit() === 0 ? [] : replacementItems;
    if (index >= 0) globalHistory.splice(index, 1, ...items);
    else globalHistory.unshift(...items);
}
window.replaceGenerationHistoryItem = replaceGenerationHistoryItem;

function getHistoryGroups() {
    const groups = [];
    const groupMap = new Map();
    const limit = currentHistoryLimit();
    const saved = globalHistory.length > limit ? globalHistory.slice(0, limit) : globalHistory;
    const visible = limit && runningHistoryItems.size ? [...runningHistoryItems.values()].reverse().concat(saved) : saved;
    visible.forEach(item => {
        const key = item.batchId ? `batch:${item.batchId}` : `item:${item.id}`;
        let group = groupMap.get(key);
        if (!group) {
            group = { id: key, batchId: getHistoryBatchId(item), items: [], first: item };
            groupMap.set(key, group);
            groups.push(group);
        }
        group.items.push(item);
    });
    groups.forEach(group => {
        group.items.sort((a, b) => {
            const ai = Number(a.batchIndex || 0);
            const bi = Number(b.batchIndex || 0);
            return ai && bi ? ai - bi : 0;
        });
    });
    return groups;
}

// 卡片只存编号。复制、下载和拖动时才提取原图，列表刷新不序列化整批图片。
function runHistoryImageAction(button, action) {
    const card = button.closest('.history-thumb-wrap');
    const item = findHistoryItemById(card.dataset.id);
    const url = item && getHistoryImageUrl(item);
    if (!url) return showToast('这条记录已变化，请重新选择图片');
    if (action === 'copy') return copyImageToClipboard(url);
    const filename = getHistoryImageFilename(item, Number(card.dataset.position));
    if (action === 'download') return doDownloadTask(url, filename);
    if (action === 'ps') return importImagesToPhotoshop([{ url, filename }]);
}

function startHistoryImageDrag(event, card) {
    event.stopPropagation();
    const { group, id, position } = card.dataset;
    const entry = group ? getHistoryGroups().find(item => item.id === group) : findHistoryItemById(id);
    if (!entry) return event.preventDefault();
    const data = group ? buildHistoryBatchDragPayload(entry) : buildHistoryImageDragPayload(entry, Number(position));
    event.dataTransfer.setData('text/plain', data);
}

function buildHistoryImageDragPayload(item, index = 0) {
    const filename = getHistoryImageFilename(item, index);
    return JSON.stringify({
        action: 'import_history',
        url: getHistoryImageUrl(item),
        thumb: getHistoryThumbUrl(item),
        title: filename || getHistoryImageTitle(item, index),
        filename,
        originalFilename: filename,
        origW: item.origW || 0,
        origH: item.origH || 0,
        cost: item.cost != null ? item.cost : null
    });
}

function buildHistoryBatchDragPayload(group) {
    const images = group.items
        .filter(item => getHistoryImageUrl(item) || getHistoryThumbUrl(item))
        .map((item, index) => ({
            url: getHistoryImageUrl(item),
            thumb: getHistoryThumbUrl(item),
            title: getHistoryImageFilename(item, index) || getHistoryImageTitle(item, index),
            filename: getHistoryImageFilename(item, index),
            originalFilename: getHistoryImageFilename(item, index),
            origW: item.origW || 0,
            origH: item.origH || 0,
            cost: item.cost != null ? item.cost : null
        }));
    return JSON.stringify({ action: 'import_history_batch', title: '历史批次', images });
}

function buildHistoryDebugDragPayload(item) {
    return JSON.stringify({
        action: 'import_history_debug',
        historyId: String(item.id || ''),
        title: item.error ? '报错记录' : '调试记录',
        debugFilename: `Kaguya_Debug_${String(item.id || Date.now())}.txt`
    });
}

function buildHistoryDebugActionHtml(item) {
    const id = String(item.id || '');
    const dragPayload = buildHistoryDebugDragPayload(item);
    return `
        <div class="hist-error-actions">
            <button class="hist-btn hist-debug-btn" type="button" data-id="${escapeHtml(id)}" onclick="event.stopPropagation(); copyHistoryDebugText(this.dataset.id)" title="复制完整报错记录"><svg class="svg-icon" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span>复制</span></button>
            <button class="hist-btn hist-debug-btn" type="button" data-id="${escapeHtml(id)}" onclick="event.stopPropagation(); exportHistoryDebugText(this.dataset.id)" title="导出 txt"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg><span>导出 txt</span></button>
            <div class="hist-error-drag" draggable="true" data-drag="${escapeHtml(dragPayload)}" ondragstart="event.stopPropagation(); event.dataTransfer.setData('text/plain', this.dataset.drag)" title="拖到画布显示完整报错">
                <svg class="svg-icon" viewBox="0 0 24 24"><path d="M9 6h6"/><path d="M9 12h6"/><path d="M9 18h6"/><path d="M5 6h.01"/><path d="M5 12h.01"/><path d="M5 18h.01"/><path d="M19 6h.01"/><path d="M19 12h.01"/><path d="M19 18h.01"/></svg>
                <span>拖到画布</span>
            </div>
        </div>
    `;
}

function buildHistoryThumbHtml(item, group, index) {
    const id = String(item.id || '');
    const url = getHistoryImageUrl(item);
    const thumb = getHistoryThumbUrl(item);
    const statusMeta = getHistoryStatusMeta(item.status || 'success');
    const deleteHtml = index === 0 ? `
        <button class="hist-btn delete history-delete-btn" data-batch-id="${escapeHtml(group.batchId)}" onclick="event.stopPropagation(); deleteHistoryBatch(this.dataset.batchId)" title="删除记录"><svg class="svg-icon" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
    ` : '';
    if (!thumb && !url) {
        return `
            <div class="history-thumb-wrap empty" onclick="handleHistoryThumbClick(event, this.dataset.id)" data-id="${escapeHtml(id)}" title="Shift+单击发送调试内容到画布">
                ${deleteHtml}
                <span style="font-weight:700; color:${statusMeta.color};">${escapeHtml(statusMeta.label)}</span>
                <span>${statusMeta.isGenerating ? '等待生成结果' : (item.status === 'failed' ? '生成失败' : '无图片返回')}</span>
            </div>
        `;
    }

    const displaySrc = thumb || url;
    const actionHtml = url && !statusMeta.isGenerating ? `
        <div class="history-thumb-actions">
            <button class="hist-btn" onclick="event.stopPropagation(); runHistoryImageAction(this, 'copy')" title="复制图片"><svg class="svg-icon" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
            <button class="hist-btn" onclick="event.stopPropagation(); runHistoryImageAction(this, 'download')" title="下载图片"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>
            <button class="hist-btn" onclick="event.stopPropagation(); runHistoryImageAction(this, 'ps')" title="导入 Photoshop">${PHOTOSHOP_IMPORT_ICON}</button>
        </div>
    ` : '';

    return `
        <div class="history-thumb-wrap" draggable="true"
             data-id="${escapeHtml(id)}"
             data-position="${index}"
             ondragstart="startHistoryImageDrag(event, this)"
             onclick="handleHistoryThumbClick(event, this.dataset.id)"
             title="拖拽单张到画布；双击预览；Shift+单击发送调试内容到画布">
            <img class="history-thumb" src="${escapeHtml(displaySrc)}" draggable="false" loading="lazy" decoding="async" alt="历史图片缩略图">
            ${group.items.length > 1 ? `<span class="history-thumb-index">${index + 1}</span>` : ''}
            ${deleteHtml}
            ${actionHtml}
        </div>
    `;
}

function isHistorySidebarVisible() {
    const sidebar = document.getElementById('history-sidebar');
    return !!(sidebar && sidebar.classList.contains('show'));
}

function isOperationHistoryPanelVisible() {
    return isHistorySidebarVisible() && historySidebarMode === 'operation';
}

function refreshOperationHistoryIfVisible() {
    if (isOperationHistoryPanelVisible()) renderOperationHistory();
}

let lastRenderedOperationHistoryHtml = '';
function renderOperationHistory() {
    if (!isOperationHistoryPanelVisible()) return;
    const listEl = ensureOperationHistoryList();
    if (!listEl) return;
    const states = Array.isArray(window.historyStates) ? window.historyStates : [];
    if (states.length === 0) {
        if (lastRenderedOperationHistoryHtml !== 'empty') {
            listEl.innerHTML = '<div class="operation-history-empty">暂无操作记录</div>';
            lastRenderedOperationHistoryHtml = 'empty';
        }
        return;
    }
    const html = states.map((entry, index) => {
        const nodeCount = Array.isArray(entry.nodes) ? entry.nodes.length : 0;
        const edgeCount = Array.isArray(entry.edges) ? entry.edges.length : 0;
        const active = index === window.historyIndex;
        return `
            <button class="operation-history-item${active ? ' active' : ''}" type="button" data-history-index="${index}">
                <span class="operation-history-index">${index + 1}</span>
                <span class="operation-history-body">
                    <b>${escapeHtml(entry.label || (index === 0 ? '初始画布' : '更新画布'))}</b>
                    <small>${escapeHtml(entry.time || '')} · ${nodeCount} 节点 · ${edgeCount} 连线</small>
                </span>
            </button>
        `;
    }).join('');
    if (lastRenderedOperationHistoryHtml !== html) {
        listEl.innerHTML = html;
        lastRenderedOperationHistoryHtml = html;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    ensureOperationHistoryList();
    document.querySelectorAll('.history-mode-tab').forEach(btn => {
        btn.addEventListener('click', () => setHistorySidebarMode(btn.dataset.historyMode));
    });
    ensureOperationHistoryList()?.addEventListener('click', event => {
        const item = event.target.closest('.operation-history-item');
        if (!item) return;
        window.applyCanvasHistoryIndex?.(Number(item.dataset.historyIndex), { toast: '已跳转到该操作记录' });
    });

    const maxHistoryImagesEl = document.getElementById('cfg-max-history-images');
    if (maxHistoryImagesEl) {
        maxHistoryImagesEl.value = window.appSettings?.maxHistoryImages ?? settingsDefaults.maxHistoryImages;
        
        const handleMaxHistoryChange = () => {
            const val = parseHistoryLimit(maxHistoryImagesEl.value);
            if (val === null || !maxHistoryImagesEl.validity.valid) {
                maxHistoryImagesEl.value = window.appSettings?.maxHistoryImages ?? settingsDefaults.maxHistoryImages;
                showToast('请输入 0 到 5000 的整数，已保留原设置和历史记录');
                return;
            }
            maxHistoryImagesEl.value = val;
            
            if (window.appSettings && window.appSettings.maxHistoryImages !== val) {
                if (!commitAppPreference('maxHistoryImages', val)) {
                    maxHistoryImagesEl.value = window.appSettings.maxHistoryImages;
                    return;
                }
                if (globalHistory.length > val) saveHistory({ immediate: true, refresh: true });
            }
        };
        
        maxHistoryImagesEl.addEventListener('change', handleMaxHistoryChange);
        maxHistoryImagesEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                handleMaxHistoryChange();
                maxHistoryImagesEl.blur();
            }
        });
    }
});

let lastRenderedGenerationHistoryHtml = '';
// 列表更新是写入完成后的显示操作。失败时保留落盘结果，下次展开仍可重画。
function redrawHistoryList() {
    try { renderHistoryList(); }
    catch (error) { console.warn('历史列表刷新失败', error?.name); }
}

function renderHistoryList() {
    if (!isHistorySidebarVisible() || historySidebarMode !== 'generation') return;
    const listEl = document.getElementById('history-list');
    if (!listEl) return;
    const groups = getHistoryGroups();
    if (groups.length === 0) {
        if (lastRenderedGenerationHistoryHtml !== 'empty') {
            listEl.innerHTML = '<div style="color:#94a3b8; font-size:12px; text-align:center; margin-top:20px;">暂无生成记录</div>';
            lastRenderedGenerationHistoryHtml = 'empty';
        }
        return;
    }

    let html = '';
    groups.forEach(group => {
        const first = group.first || group.items[0] || {};
        const prompt = first.prompt || '无提示词';
        const platform = inferHistoryApiPlatform(first);
        const statusMeta = getHistoryStatusMeta(getHistoryGroupStatus(group));
        const imageItems = group.items.filter(item => getHistoryImageUrl(item) || getHistoryThumbUrl(item));
        const batchDragHtml = imageItems.length > 1 ? `
            <div class="history-batch-drag" draggable="true"
                 data-group="${escapeHtml(group.id)}"
                 ondragstart="startHistoryImageDrag(event, this)"
                 title="拖拽整个批次到画布">
                <span>整批拖拽</span><b>${imageItems.length}</b>
            </div>
        ` : '';
        const errorItem = group.items.find(item => item.error);
        const isSingle = group.items.length === 1;
        const thumbGridClass = [
            'history-thumb-grid',
            isSingle ? 'single' : '',
            group.items.length >= 3 ? 'many' : ''
        ].filter(Boolean).join(' ');
        const metaHtml = `
            <div class="history-meta">
                <span>${escapeHtml(first.date || '')}</span>
                <span>${escapeHtml(first.timeTaken || '0')}s</span>
            </div>
        `;
        const tagsHtml = `
            <div class="history-tags">
                <div class="history-model">${escapeHtml(first.model || '')}</div>
                <div class="history-platform">${escapeHtml(platform)}</div>
                <span class="hist-status-pill" style="color:${statusMeta.color}; background:${statusMeta.bg}; border-color:${statusMeta.border};">${escapeHtml(statusMeta.label)}</span>
            </div>
        `;
        const descHtml = `<div class="history-desc" title="${escapeHtml(prompt)}">${escapeHtml(prompt)}</div>`;
        const errorHtml = errorItem ? `
            <div class="hist-error-block">
                <div class="hist-error">${escapeHtml(compactImageDebugText(errorItem.error))}</div>
                ${buildHistoryDebugActionHtml(errorItem)}
            </div>
        ` : '';
        const thumbsHtml = `
            <div class="${thumbGridClass}">
                ${group.items.map((item, index) => buildHistoryThumbHtml(item, group, index)).join('')}
            </div>
        `;

        html += isSingle ? `
            <div class="history-item single" data-batch-id="${escapeHtml(group.batchId)}">
                <div class="history-row">
                    ${thumbsHtml}
                    <div class="history-info">
                        ${metaHtml}
                        ${tagsHtml}
                        ${descHtml}
                        ${errorHtml}
                    </div>
                </div>
            </div>
        ` : `
            <div class="history-item" data-batch-id="${escapeHtml(group.batchId)}">
                <div class="history-meta">
                    <span>${escapeHtml(first.date || '')}</span>
                    <span>${escapeHtml(first.timeTaken || '0')}s</span>
                </div>
                ${batchDragHtml}
                ${thumbsHtml}
                ${tagsHtml}
                ${descHtml}
                ${errorHtml}
            </div>
        `;
    });
    if (lastRenderedGenerationHistoryHtml !== html) {
        listEl.innerHTML = html;
        lastRenderedGenerationHistoryHtml = html;
    }
}

function buildFallbackDebugText(item) {
    const clean = {};
    Object.keys(item || {}).forEach(key => {
        if (key === 'debugText') return;
        const value = item[key];
        clean[key] = typeof value === 'string' && value.length > 900
            ? value.slice(0, 900) + `... [truncated ${value.length} chars]`
            : value;
    });
    return '# 辉夜姬.Canvas 调试记录\n\n该历史记录没有完整 debugText，以下为历史条目摘要：\n\n' + JSON.stringify(clean, null, 2);
}

function resolveHistoryDebugText(item) {
    const batchId = getHistoryBatchId(item);
    const source = item.debugText
        ? item
        : globalHistory.find(entry => getHistoryBatchId(entry) === batchId && entry.debugText)
            || globalHistory.find(entry => String(entry.id || '') === String(item.debugRefId || '') && entry.debugText);
    let content = source?.debugText || buildFallbackDebugText(item);
    if (item.batchIndex || item.batchCount) {
        content += `\n\n## 当前历史图片\n- 批次 ID: ${batchId || '无'}\n- 图片序号: ${item.batchIndex || 1}/${item.batchCount || 1}\n- 图片尺寸: ${item.origW || '?'} × ${item.origH || '?'}`;
    }
    return compactImageDebugText(content);
}

function getHistoryDebugFilename(item) {
    const raw = `Kaguya_Debug_${String(item?.id || Date.now())}.txt`;
    return raw.replace(/[\\/:*?"<>|]+/g, '_');
}

function createHistoryDebugNode(item, position, options = {}) {
    return createNode(historyDebugNodeOptions(item, position, options));
}

function historyDebugNodeOptions(item, position, options = {}) {
    return {
        x: position.x,
        y: position.y,
        title: item?.error ? '报错记录' : '调试记录',
        type: 'text',
        content: resolveHistoryDebugText(item),
        _keepContent: true,
        debugNode: true,
        debugFilename: options.debugFilename || getHistoryDebugFilename(item),
        width: 800,
        height: 800,
        fromAutoChain: true
    };
}

function findHistoryItemById(id) {
    return globalHistory.find(entry => String(entry.id || '') === String(id || '')) || null;
}

async function copyHistoryDebugText(id) {
    const item = findHistoryItemById(id);
    if (!item) {
        showToast('未找到历史记录');
        return;
    }
    try {
        await navigator.clipboard.writeText(resolveHistoryDebugText(item));
        showToast('已复制完整报错记录');
    } catch (e) {
        showToast('复制失败');
    }
}

async function exportHistoryDebugText(id) {
    const item = findHistoryItemById(id);
    if (!item) {
        showToast('未找到历史记录');
        return;
    }
    const blob = new Blob([resolveHistoryDebugText(item)], { type: 'text/plain;charset=utf-8' });
    try {
        if (typeof saveBlobWithConfiguredPath === 'function') {
            await saveBlobWithConfiguredPath(blob, getHistoryDebugFilename(item), typeof window.getEffectiveManualDownloadPath === 'function' ? window.getEffectiveManualDownloadPath() : (storageConfig.manualDownloadPath || ''));
        } else {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = getHistoryDebugFilename(item);
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        showToast('报错记录已导出');
    } catch (e) {
        showToast('导出失败');
    }
}

function inferHistoryApiPlatform(item = {}) {
    if (item.apiPlatform || item.platform) return item.apiPlatform || item.platform;
    const baseUrl = String(item.baseUrl || '').toLowerCase();
    if (baseUrl.includes('mooko.ai') || baseUrl.includes('mookoapi.apifox.cn')) return '木瓜 API';
    if (baseUrl.includes('comfly.chat')) return 'Comfly';
    if (item.apiType === 'gemini') return 'Gemini 官方';
    if (item.apiType === 'openai') return 'OpenAI 兼容';
    return '未知平台';
}

function compactHistoryValueForStorage(value, options = {}) {
    if (typeof value !== 'string' || !value.startsWith('data:image/')) return value;
    const limit = Number(options.maxLength) || 2000;
    if (value.length > limit) return '';
    return value;
}

function compactHistoryItemForStorage(item) {
    const compact = { ...item };
    compact.url = compactHistoryValueForStorage(compact.url || '');
    // 旧存储需限制大小。数据库保留独立生成的缩略图，原图仍由工程管理。
    compact.thumb = historyMode === 'legacy' || item.thumb === item.url
        ? compactHistoryValueForStorage(item.thumb || '', { maxLength: 80000 })
        : (item.thumb || '');
    if (!compact.url && !compact.thumb && (item.url || item.thumb)) compact.imageDataOmitted = true;
    return compact;
}

function getHistoryComparableUrls(item = {}) {
    return [item.url, item.thumb].map(value => String(value || '').trim()).filter(Boolean);
}

function findHistoryImageNode(item) {
    const urls = getHistoryComparableUrls(item);
    if (urls.length === 0) return null;
    return state.nodes.find(node => {
        if (!node || node.type !== 'image') return false;
        const nodeUrls = [node.fullImage, node.original, node.content, node.thumb]
            .map(value => String(value || '').trim())
            .filter(Boolean);
        return urls.some(url => nodeUrls.includes(url));
    }) || null;
}

async function prepareHistoryImageNode(item, position) {
    const url = getHistoryImageUrl(item);
    const thumb = getHistoryThumbUrl(item);
    const src = url || thumb;
    if (!src) return '';
    try {
        return await prepareImageNodeOptions({
            x: position.x,
            y: position.y,
            title: getHistoryImageTitle(item),
            src,
            displaySrc: thumb && thumb !== src ? thumb : '',
            origW: item.origW || 0,
            origH: item.origH || 0,
            sourceKind: 'history',
            fromAutoChain: true
        });
    } catch (e) {
        return {
            x: position.x,
            y: position.y,
            title: getHistoryImageTitle(item),
            type: 'image',
            content: thumb || '',
            thumb: thumb || '',
            fullImage: url || thumb,
            fromAutoChain: true
        };
    }
}

async function sendHistoryDebugToCanvas(id) {
    const item = findHistoryItemById(id);
    if (!item) {
        showToast('未找到历史记录');
        return;
    }

    const topLeft = screenToWorld(Math.min(window.innerWidth * 0.46, window.innerWidth - 680), Math.max(80, window.innerHeight * 0.18));
    const owner = window.canvasTabs.getActiveTab();
    let imageNode = findHistoryImageNode(item);
    const nodes = [];
    if (!imageNode && (getHistoryImageUrl(item) || getHistoryThumbUrl(item))) {
        const options = await prepareHistoryImageNode(item, topLeft);
        if (window.canvasTabs.getActiveTab() !== owner || !findHistoryItemById(id)) return;
        // 等待缩略图时可能从别的入口放入同一图片。
        imageNode = findHistoryImageNode(item);
        if (!imageNode && options) {
            imageNode = buildCanvasNode(options);
            nodes.push(imageNode);
        }
    }
    const debug = buildCanvasNode(historyDebugNodeOptions(item, {
        x: imageNode ? topLeft.x + 300 : topLeft.x,
        y: imageNode ? (Number(imageNode.y) || topLeft.y) + ((Number(imageNode.height) || 300) - 300) / 2 : topLeft.y
    }));
    nodes.push(debug);
    const edges = imageNode ? [{ source: imageNode.id, target: debug.id, sourcePort: 'output', targetPort: 'input' }] : [];
    insertCanvasGraph(nodes, edges, { selection: imageNode ? [imageNode.id, debug.id] : [debug.id] });
    commitCanvasEdit({}, { edges: true, align: true });
    showToast(imageNode ? '已把调试内容和对应图片发送到画布' : '已把调试内容发送到画布');
}

function openHistoryImagePreview(id) {
    const item = globalHistory.find(entry => String(entry.id || '') === String(id || ''));
    if (!item) return;
    const batchId = getHistoryBatchId(item);
    const batchItems = globalHistory
        .filter(entry => getHistoryBatchId(entry) === batchId && getHistoryImageUrl(entry))
        .sort((a, b) => Number(a.batchIndex || 0) - Number(b.batchIndex || 0));
    if (batchItems.length > 1 && typeof buildLightboxEntry === 'function') {
        lbState.images = batchItems.map((entry, index) => buildLightboxEntry(getHistoryImageUrl(entry), {
            name: getHistoryImageFilename(entry, index),
            width: entry.origW,
            height: entry.origH,
            bytes: entry.sourceBytes || entry.bytes || 0
        }));
        lbState.currentIndex = Math.max(0, batchItems.findIndex(entry => String(entry.id || '') === String(id || '')));
        updateLightboxView();
        elLightbox.classList.add('show');
        return;
    }
    const url = getHistoryImageUrl(item) || getHistoryThumbUrl(item);
    if (url) openLightboxSingle(url, { name: getHistoryImageFilename(item), width: item.origW, height: item.origH, bytes: item.sourceBytes || item.bytes || 0 });
}

function handleHistoryThumbClick(event, id) {
    if (event.target.closest('.hist-btn')) return;
    event.preventDefault();
    event.stopPropagation();
    if (historyImageClickTimer) {
        clearTimeout(historyImageClickTimer);
        historyImageClickTimer = null;
    }
    if (event.shiftKey) {
        sendHistoryDebugToCanvas(id);
        return;
    }
    if (event.detail === 2) {
        historyImageClickTimer = setTimeout(() => {
            openHistoryImagePreview(id);
            historyImageClickTimer = null;
        }, 260);
    }
}

function handleHistoryItemClick(event, id) {
    if (event.target.closest('.hist-btn')) return;
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        sendHistoryDebugToCanvas(id);
    }
}

let saveHistoryTimeout = null;
let saveHistoryIdleId = null;
let historyMode = 'loading';
// 缩略图和调试文本可能很长。缓存只覆盖字段全是原始值的记录，
// 不用对象身份推断内容没变。旧格式含嵌套数据时仍走完整序列化。
const historyEncodings = new WeakMap();
function historyRowValue(item, stored, encoded) {
    const keys = Object.keys(stored);
    const last = historyEncodings.get(item);
    if (last && last.keys.length === keys.length &&
        keys.every((key, i) => key === last.keys[i] && stored[key] === last.values[i])) return last.value;
    const value = encoded ?? JSON.stringify(stored);
    if (keys.every(key => stored[key] == null || ['string','number','boolean'].includes(typeof stored[key]))) {
        historyEncodings.set(item, { keys, values: keys.map(key => stored[key]), value });
    }
    return value;
}
let historyBaseline = historyValues(indexHistory(globalHistory));
let historyPending = 0;

function historyValues(rows) {
    return new Map(Array.from(rows, ([key, row]) => [key, row.value]));
}

function indexHistory(items) {
    const rows = new Map();
    const seen = new Map();
    for (const item of items) {
        const stored = persistedHistoryItems.has(item) ? item : compactHistoryItemForStorage(item);
        const value = historyRowValue(item, stored);
        const id = item?.id == null ? 'legacy:' + value : 'id:' + item.id;
        const index = seen.get(id) || 0;
        seen.set(id, index + 1);
        rows.set(id + ':' + index, { item, stored, value });
    }
    return rows;
}

// 退出时不能等待跨页队列。每页只暂存自己的变化，独立于配置导出和备份的键名范围。
const historyPendingPrefix = 'canvas_history_pending_';
let historyRetry = false;
let historyWakeDuringSave = false;
let historySaveVersion = 0;

function pendingHistoryKeys() {
    return Object.keys(localStorage).filter(key => key.startsWith(historyPendingPrefix)).sort();
}

function hasUnwrittenHistory() {
    return !!(historyPending || historyRetry || pendingHistoryKeys().length || hasLocalHistoryEdits());
}

function stageHistoryChanges() {
    const local = indexHistory(globalHistory);
    const edits = [], removed = [];
    for (const [id, row] of local) {
        if (historyBaseline.get(id) !== row.value) edits.push([id, row.stored, !historyBaseline.has(id)]);
    }
    for (const id of historyBaseline.keys()) {
        if (!local.has(id)) removed.push(id);
    }
    if (!edits.length && !removed.length) return;
    const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    safeLocalStorageSet(historyPendingPrefix + Date.now() + '_' + token, JSON.stringify({ edits, removed }));
}

// 在同一把历史写入锁里合并。更新不能复活别的页面已删除的记录。
function readHistoryBatches(records, keys, consumed = null) {
    for (const key of keys) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        // 一份损坏的暂存不应阻止其他窗口正常保存。仅明确清空历史时一并移除。
        let batch;
        try { batch = JSON.parse(raw); } catch { continue; }
        if (!Array.isArray(batch?.edits) || !Array.isArray(batch.removed) ||
            !batch.removed.every(id => typeof id === 'string') ||
            !batch.edits.every(edit => Array.isArray(edit) && typeof edit[0] === 'string' &&
                isHistoryRecord(edit[1]) && typeof edit[2] === 'boolean')) continue;
        consumed?.add(key);
        const { edits, removed } = batch;
        const added = new Map();
        for (const id of removed) records.delete(id);
        for (const [id, item, isNew] of edits) {
            const row = { item, stored: item, value: JSON.stringify(item) };
            if (isNew && !records.has(id)) added.set(id, row);
            else if (!isNew && records.has(id)) records.set(id, row);
        }
        if (added.size) records = new Map([...added, ...records]);
    }
    return records;
}

// 旧浏览器尚未启用数据库时沿用逐页锁。已完成迁移的设备不能回写另一份历史。
const historyDatabaseMarker = 'database-v1';
let historyWriteNotice = false;
function historyWriteProblem(error) {
    if (historyWriteNotice) return;
    historyWriteNotice = true;
    const detail = error?.name === 'QuotaExceededError' ? '本机历史存储已满' : '生成历史未能保存';
    window.showToast?.(detail + '，本页记录仍在，请先保存需要的图片', 6000);
}

function databaseRows(records, local) {
    const rows = new Map();
    for (const [id, value] of records) {
        // 仅合并路径复用相同的正文。磁盘清理仍独立解析数据库快照。
        const known = local?.get(id);
        if (known && known.value === value) {
            rows.set(id, known);
            continue;
        }
        const item = JSON.parse(value);
        if (!isHistoryRecord(item)) throw new Error('历史记录无法读取');
        persistedHistoryItems.add(item);
        historyRowValue(item, item, value);
        rows.set(id, { item, stored: item, value });
    }
    return rows;
}

async function initializeHistoryStore() {
    try {
        await generationHistoryStore.open();
    } catch (error) {
        if (localStorage.getItem(historyMarkerKey) === historyDatabaseMarker) throw error;
        if (error?.name !== 'SecurityError' && error?.name !== 'NotSupportedError' && typeof indexedDB !== 'undefined') throw error;
        historyMode = 'legacy';
        return;
    }

    const initial = await generationHistoryStore.transaction((records, exists) => {
        const raw = localStorage.getItem(historyKey);
        const marker = localStorage.getItem(historyMarkerKey);
        if (marker === historyDatabaseMarker && !exists) throw new Error('未找到已迁移的历史');
        const stored = databaseRows(records);
        if (raw !== null || !exists) {
            const legacy = indexHistory(readStoredHistory(marker));
            for (const [id, row] of legacy) {
                if (exists && stored.get(id)?.value !== row.value) throw new Error('旧版历史尚有未合并改动');
                if (!exists) stored.set(id, row);
            }
        }
        return { rows: [...stored], raw };
    });
    // 已在同一事务读回所有迁移记录，提交后只释放内容未变化的旧正文。
    const latest = localStorage.getItem(historyKey);
    if (latest !== null && latest !== initial.raw) throw new Error('迁移期间旧历史发生变化');
    if (latest !== null) localStorage.removeItem(historyKey);
    try { localStorage.setItem(historyMarkerKey, historyDatabaseMarker); } catch { /* 数据已持久化，容量不足时不写小标记 */ }
    historyMode = 'database';
    if (!hasLocalHistoryEdits()) {
        historyBaseline = historyValues(initial.rows);
        window.globalHistory = initial.rows.map(([, row]) => row.item);
    } else {
        // 初次加载期间本页可能已有新结果。补齐尚未显示的旧记录，不恢复本页已移除的项目。
        const local = indexHistory(globalHistory);
        for (const [id, row] of initial.rows) {
            if (historyBaseline.has(id) || local.has(id)) continue;
            historyBaseline.set(id, row.value);
            window.globalHistory.push(row.item);
        }
    }
    listenForHistoryChanges();
    if (isHistorySidebarVisible()) redrawHistoryList();
}

function listenForHistoryChanges() {
    generationHistoryStore.listen(() => {
        if (historyRetry) retryHistoryOnReturn();
        else refreshSavedHistory();
    });
}

function hasLocalHistoryEdits() {
    const local = indexHistory(globalHistory);
    return local.size !== historyBaseline.size || [...local].some(([key, row]) => historyBaseline.get(key) !== row.value);
}

const historyReady = initializeHistoryStore().catch(error => {
    historyMode = 'unavailable';
    console.warn('[history] 历史未就绪', error?.name);
    window.showToast?.('暂时无法读取历史，已保留原数据，下次打开侧栏或保存时会重试', 6000);
});

// 首次打开失败不代表整个会话都不能读写。重试只合并可核实的历史，不执行清空。
let historyRecovery;
async function ensureHistoryStore() {
    await historyReady;
    if (historyMode !== 'unavailable') return true;
    if (!historyRecovery) {
        historyRecovery = generationHistoryStore.enqueue(initializeHistoryStore).then(() => true, () => false)
            .finally(() => { historyRecovery = null; });
    }
    return historyRecovery;
}

async function writeHistoryRows(prepare, after = () => {}) {
    if (!await ensureHistoryStore()) return false;
    if (historyMode === 'legacy') {
        return withCanvasStorageLock(historyKey, () => {
            if (!prepare()) return false;
            after();
            return true;
        });
    }
    if (historyMode !== 'database') return false;
    return generationHistoryStore.enqueue(async () => {
        const plan = await generationHistoryStore.transaction((records, exists) => {
            if (!exists) throw new Error('历史索引缺失');
            return prepare(records);
        });
        if (!plan) return false;
        publishHistory(plan);
        historyWriteNotice = false;
        after();
        return true;
    });
}

function publishHistory({ rows, consumed, before }) {
    // 事务提交等待期间新生成的结果留给下一笔写入，不能被较早的回执抹掉。
    const current = new Set(globalHistory);
    const added = globalHistory.filter(item => !before.has(item));
    const removed = [...before].some(item => !current.has(item));
    const visible = removed ? rows.filter(([, row]) => !before.has(row.item) || current.has(row.item)) : rows;
    historyBaseline = historyValues(rows);
    window.globalHistory = [...added, ...visible.map(([, row]) => row.item)];
    try {
        for (const key of consumed) localStorage.removeItem(key);
    } catch {
        window.showToast?.('历史已写入，暂存清理失败，请重试');
    }
}

// 只把本窗口相对上次读写的变化合到最新记录，另一窗口删掉的旧项不能复活。
function commitHistory(items, { clearedKeys, removing, readOnly = false, onReturn = false, records } = {}) {
    const local = indexHistory(items);
    let disk, marker;
    const consumed = new Set();
    try {
        if (!records) {
            marker = localStorage.getItem(historyMarkerKey);
            if (marker === historyDatabaseMarker) return false;
            if (readOnly && onReturn && marker !== null && marker === observedHistoryMarker) return false;
        }
        const pending = readOnly ? [] : pendingHistoryKeys();
        disk = readHistoryBatches(records ? databaseRows(records, local) : indexHistory(readStoredHistory(marker, historyBaseline.size > 0)), pending, consumed);
        for (const key of pending) {
            if (clearedKeys?.has(key)) consumed.add(key);
        }
    } catch {
        window.showToast?.('无法读取历史记录，已保留原数据');
        return false;
    }
    // 单条、整批或缓存清理排队期间，另一窗口可能已经更新目标。保留新内容并返回失败。
    if (removing) {
        for (const [key, row] of removing) {
            const current = disk.get(key);
            if (current && current.value !== row.value && current.value !== row.base) return false;
        }
    }
    if (readOnly && (local.size !== historyBaseline.size || [...local].some(([key, row]) => historyBaseline.get(key) !== row.value))) return false;
    const merged = new Map();
    for (const [key, row] of local) {
        if (!historyBaseline.has(key)) merged.set(key, row);
    }
    for (const [key, row] of disk) {
        if (clearedKeys?.has(key)) continue;
        const mine = local.get(key);
        const base = historyBaseline.get(key);
        if (base && !mine) continue;
        if (!mine || (base && mine.value === base && row.value !== base)) merged.set(key, row);
        else merged.set(key, mine);
    }
    // 取得写入锁后才按最新设置截断。写入失败时仍保留内存中的原记录。
    const limit = getHistoryLimit();
    if (limit === null && !clearedKeys) {
        if (!readOnly) window.showToast?.('暂时无法确认历史保留数量，已暂停写入');
        return false;
    }
    const rows = limit !== null && merged.size > limit ? [...merged].slice(0, limit) : [...merged];
    if (records) return { rows, consumed, before: new Set(globalHistory) };
    if (!readOnly && !safeLocalStorageSet(historyKey, JSON.stringify(rows.map(([, row]) => row.stored)))) return false;
    try {
        for (const key of consumed) localStorage.removeItem(key);
    } catch {
        window.showToast?.('历史已写入，暂存清理失败，请重试');
        return false;
    }
    if (readOnly) observedHistoryMarker = document.hidden ? undefined : marker;
    historyBaseline = historyValues(rows);
    window.globalHistory = rows.map(([, row]) => row.item);
    return true;
}

function cancelHistoryTimer() {
    clearTimeout(saveHistoryTimeout);
    if (saveHistoryIdleId !== null) window.cancelIdleCallback?.(saveHistoryIdleId);
    saveHistoryTimeout = saveHistoryIdleId = null;
}

function saveHistory(options = {}) {
    cancelHistoryTimer();
    const execute = async () => {
        saveHistoryTimeout = saveHistoryIdleId = null;
        historyPending++;
        const version = ++historySaveVersion;
        let saved;
        let refresh = options.refresh === true;
        try {
            const before = globalHistory;
            saved = await writeHistoryRows(records => commitHistory(globalHistory, { records }));
            refresh ||= before.length !== globalHistory.length ||
                globalHistory.some((item, index) => item !== before[index]);
        } catch (error) {
            if (version === historySaveVersion) historyWriteProblem(error);
            return false;
        } finally {
            // 回执顺序可能与发起顺序不同，旧成功不能抹去新失败所需的重试和关页暂存。
            if (version === historySaveVersion) historyRetry = !saved;
            historyPending--;
            if (!historyPending && historyWakeDuringSave) {
                historyWakeDuringSave = false;
                if (historyRetry && saveHistoryTimeout === null && saveHistoryIdleId === null) {
                    saveHistory({ immediate: true, refresh: true });
                }
            }
        }
        if (saved && refresh) redrawHistoryList();
        return saved;
    };
    if (options.immediate) return execute();
    if (typeof requestIdleCallback === 'function') saveHistoryIdleId = requestIdleCallback(execute, { timeout: 800 });
    else saveHistoryTimeout = setTimeout(execute, 180);
}

// 关闭可能被取消。先走跨窗口队列，真正离开且不进入缓存时才暂存。
function flushScheduledHistory() {
    if (saveHistoryTimeout !== null || saveHistoryIdleId !== null) saveHistory({ immediate: true });
}

document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        // 后台页可能收不到通知，且其他页面写入正文后同步标记仍可能被拒写。
        observedHistoryMarker = undefined;
        flushScheduledHistory();
    } else if (!retryHistoryOnReturn() && isHistorySidebarVisible() && historySidebarMode === 'generation') {
        refreshSavedHistory({ resumed: true });
    }
});
window.addEventListener('beforeunload', flushScheduledHistory);
window.addEventListener('pagehide', event => {
    if (!event.persisted && (saveHistoryTimeout !== null || saveHistoryIdleId !== null || historyPending || historyRetry)) {
        cancelHistoryTimer();
        stageHistoryChanges();
    }
});

async function readUnseenHistoryForCleanup() {
    if (!await ensureHistoryStore()) throw new Error('历史不可用');
    const disk = historyMode === 'database'
        ? await generationHistoryStore.transaction(records => [...databaseRows(records).values()].map(row => row.item), true)
        : readStoredHistory(localStorage.getItem(historyMarkerKey), historyBaseline.size > 0);
    if (!disk.length) return [];
    const current = indexHistory(globalHistory);
    const unseen = [];
    for (const [key, row] of indexHistory(disk)) {
        const local = current.get(key);
        if (local?.value === row.value) continue;
        // 同一条记录已改图。合并前两边都要保留，否则旧项会让整批历史移除被拒。
        if (local) unseen.push(local.item);
        unseen.push(row.item);
    }
    return unseen;
}

async function recoverPendingHistory() {
    if (!pendingHistoryKeys().length) return true;
    const saved = await saveHistory({ immediate: true, refresh: true });
    return saved && !pendingHistoryKeys().length;
}

// 唤醒和同步通知都可能早于失败回执。只记一次机会，最后一笔成功时不再写。
function retryHistoryOnReturn() {
    if (saveHistoryTimeout !== null || saveHistoryIdleId !== null) return false;
    if (historyPending) {
        historyWakeDuringSave = true;
        return false;
    }
    if (!historyRetry) return false;
    saveHistory({ immediate: true, refresh: true });
    return true;
}

window.addEventListener('pageshow', event => {
    if (event.persisted && retryHistoryOnReturn()) return;
    // 从页面缓存恢复时，即使标记相同也只读核对一次正文。
    if (event.persisted) refreshSavedHistory();
    recoverPendingHistory();
});
window.addEventListener('storage', event => {
    if (event.key === historyMarkerKey && event.newValue === historyDatabaseMarker) return;
    if (event.newValue && event.key?.startsWith(historyPendingPrefix)) {
        recoverPendingHistory();
        return;
    }
    if (saveHistoryTimeout !== null || saveHistoryIdleId !== null) return;
    if (event.key === historyMarkerKey ||
        (event.key === configRevisionKey && !configurationWriteInProgress(event.newValue))) {
        // 历史同步或配置恢复结束可能早于本页的失败回执。只合并一次重试机会。
        if (historyPending) historyWakeDuringSave = true;
        else if (historyRetry) saveHistory({ immediate: true, refresh: true });
        return;
    }
    if (event.key !== historyKey) return;
    // 本页写完后，另一页可能先于本页收到回执完成新写入。只读合并会核对基线，保留本页未写的编辑。
    refreshSavedHistory();
});

// 重新展开时还需显示本页未写的编辑。恢复可见时，已有列表只在实际更新后重绘。
async function refreshSavedHistory({ opening = false, resumed = false } = {}) {
    if (opening) redrawHistoryList();
    if (historyMode === 'loading' || historyMode === 'unavailable') {
        if (!await ensureHistoryStore()) return;
    }
    if (historyMode === 'database') {
        try {
            await generationHistoryStore.enqueue(async () => {
                const plan = await generationHistoryStore.transaction((records, exists) => {
                    if (!exists) throw new Error('历史索引缺失');
                    // 先核对数据库中的顺序和正文。窗口回到前台时，无变化就保留本页及未提交编辑。
                    if (records.size === historyBaseline.size && records.size <= getHistoryLimit()) {
                        const ids = historyBaseline.keys();
                        let same = true;
                        for (const [id, value] of records) {
                            if (ids.next().value !== id || historyBaseline.get(id) !== value) { same = false; break; }
                        }
                        if (same) return;
                    }
                    return commitHistory(globalHistory, { readOnly: true, records });
                }, true);
                if (!plan || hasLocalHistoryEdits()) return;
                publishHistory(plan);
                redrawHistoryList();
            });
        } catch { window.showToast?.('无法读取历史记录，已保留本页内容'); }
        return;
    }
    const updated = commitHistory(globalHistory, { readOnly: true, onReturn: opening || resumed });
    if (updated) redrawHistoryList();
}

async function deleteHistoryRows(keep) {
    const running = [...runningHistoryItems.values()].filter(item => !keep(item));
    const saved = await window.replaceGenerationHistory(globalHistory.filter(keep));
    if (saved) finishRunningHistory(running.map(item => item.id));
    if (!saved && !historyPending && !historyRetry) refreshSavedHistory();
    showToast(saved ? '已删除历史记录' : '删除失败，已保留历史记录');
    return saved;
}

window.deleteHistoryItem = function(id) {
    return deleteHistoryRows(item => String(item.id || '') !== String(id || ''));
};

window.deleteHistoryBatch = function(batchId) {
    return deleteHistoryRows(item => getHistoryBatchId(item) !== String(batchId || ''));
};

// 清理时必须一次写入完整的保留列表。写入失败不截断、不丢失内存中的历史。
window.replaceGenerationHistory = async function replaceGenerationHistory(items, clear = false) {
    const retained = new Set(items);
    const removing = new Map();
    for (const [key, row] of indexHistory(globalHistory)) {
        if (!retained.has(row.item)) removing.set(key, { value: row.value, base: historyBaseline.get(key) });
    }
    // 只清除确认时已有的项目，锁排队期间追加的结果要保留。
    const running = clear ? [...runningHistoryItems.keys()] : [];
    const pending = clear ? pendingHistoryKeys() : [];
    const clearedKeys = clear ? new Set([
        ...pending,
        ...removing.keys(),
        ...readHistoryBatches(indexHistory(window.safeReadJsonArray(historyKey)), pending).keys()
    ]) : null;
    if (clear && historyMode === 'database') {
        // 确认时先读取持久化的编号，补上广播还没送达的记录。排队期间的新结果不在此集合内。
        try {
            const ids = await generationHistoryStore.transaction(records => [...records.keys()], true);
            for (const id of ids) clearedKeys.add(id);
        } catch (error) {
            historyWriteProblem(error);
            return false;
        }
    }
    return writeHistoryRows(records => {
        const kept = [];
        for (const [key, row] of indexHistory(globalHistory)) {
            const target = removing.get(key);
            if (!target) kept.push(row.item);
            else if (!clear && target.value !== row.value) return false;
        }
        return commitHistory(kept, { records, clearedKeys, removing: clear ? null : removing });
    }, () => {
        historySaveVersion++;
        historyRetry = false;
        if (!hasLocalHistoryEdits()) cancelHistoryTimer();
        for (const id of running) runningHistoryItems.delete(id);
        redrawHistoryList();
    }).catch(error => { historyWriteProblem(error); return false; });
};

let clearingHistory = false;
async function prepareHistoryClear() {
    // 索引损坏仍可在确认后重建。整个库不可访问时不能退回旧存储假装清空成功。
    if (!await ensureHistoryStore()) await generationHistoryStore.open();
}

async function clearConfirmedHistory() {
    const pending = pendingHistoryKeys();
    const raw = localStorage.getItem(historyKey);
    let repair = historyMode === 'unavailable';
    if (historyMode === 'legacy') {
        try { readStoredHistory(localStorage.getItem(historyMarkerKey)); }
        catch { repair = true; }
    }
    if (!repair) {
        if (!await window.replaceGenerationHistory([], true)) {
            // 资料库也可能在启动后失效，下次操作要重新核实，不能一直沿用旧连接状态。
            if (historyMode === 'database') historyMode = 'unavailable';
            throw new Error('历史写入失败');
        }
        if (historyMode === 'database' && raw !== null && localStorage.getItem(historyKey) === raw) {
            localStorage.removeItem(historyKey);
        }
    } else {
        const before = new Set(globalHistory);
        const running = [...runningHistoryItems.keys()];
        const finish = () => {
            historySaveVersion++;
            historyRetry = historyWriteNotice = false;
            cancelHistoryTimer();
            for (const id of running) runningHistoryItems.delete(id);
            publishHistory({ rows: [], consumed: pending, before });
            if (globalHistory.length) saveHistory();
            redrawHistoryList();
        };
        if (historyMode === 'legacy') {
            const saved = await withCanvasStorageLock(historyKey, () =>
                localStorage.getItem(historyKey) === raw && localStorage.getItem(historyMarkerKey) !== historyDatabaseMarker &&
                safeLocalStorageSet(historyKey, '[]'));
            if (!saved) throw new Error('历史写入失败');
            finish();
        } else {
            await generationHistoryStore.enqueue(async () => {
                if (historyMode !== 'unavailable' || localStorage.getItem(historyKey) !== raw) throw new Error('历史已变化');
                await generationHistoryStore.reset();
                if (localStorage.getItem(historyKey) !== raw) throw new Error('历史已变化');
                localStorage.removeItem(historyKey);
                localStorage.setItem(historyMarkerKey, historyDatabaseMarker);
                historyMode = 'database';
                listenForHistoryChanges();
                finish();
            });
        }
    }
    if (pending.some(key => localStorage.getItem(key) !== null)) throw new Error('历史暂存未清除');
}

window.clearGenerationHistory = async function clearGenerationHistory() {
    if (clearingHistory) return;
    clearingHistory = true;
    try {
        try {
            if (historyMode === 'loading' || historyMode === 'unavailable') await prepareHistoryClear();
        }
        catch { showToast('无法打开历史数据库，未执行清除，请稍后重试'); return; }
        const warning = historyMode === 'unavailable' ? '历史读取异常，将一并清除无法读取的旧记录。' : '';
        if (!await showCustomConfirm(warning + '仅清除生成记录和暂存记录，保留画布、操作记录和磁盘文件。', '清除历史记录确认')) return;
        await clearConfirmedHistory();
        showToast('历史记录已清除，磁盘文件已保留');
    } catch {
        showToast('历史记录未能全部清除，请稍后重试');
    } finally {
        clearingHistory = false;
    }
};

window.toggleHistorySidebar = toggleHistorySidebar;
window.initHistorySidebarResize = initHistorySidebarResize;
window.initHistorySidebarInteractions = initHistorySidebarInteractions;
window.getHistoryDisplayMode = getHistoryDisplayMode;
window.setHistoryDisplayMode = setHistoryDisplayMode;
window.toggleHistoryPinMode = toggleHistoryPinMode;
window.closeHistorySidebar = closeHistorySidebar;
window.handleHistoryDockContextMenu = handleHistoryDockContextMenu;
window.renderHistoryList = renderHistoryList;
window.renderOperationHistory = renderOperationHistory;
window.refreshOperationHistoryIfVisible = refreshOperationHistoryIfVisible;
window.setHistorySidebarMode = setHistorySidebarMode;
window.saveHistory = saveHistory;
window.handleHistoryItemClick = handleHistoryItemClick;
window.handleHistoryThumbClick = handleHistoryThumbClick;
window.sendHistoryDebugToCanvas = sendHistoryDebugToCanvas;
window.inferHistoryApiPlatform = inferHistoryApiPlatform;
window.copyHistoryDebugText = copyHistoryDebugText;
window.exportHistoryDebugText = exportHistoryDebugText;
window.findHistoryItemById = findHistoryItemById;
window.createHistoryDebugNode = createHistoryDebugNode;

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        if (typeof initHistorySidebarInteractions === 'function') initHistorySidebarInteractions();
    });
} else {
    setTimeout(() => {
        if (typeof initHistorySidebarInteractions === 'function') initHistorySidebarInteractions();
    }, 0);
}

let _deferredHistoryRefreshId = null;
function scheduleHistorySidebarRefreshIdle() {
    if (!document.getElementById('history-sidebar')?.classList.contains('show')) return;
    if (_deferredHistoryRefreshId !== null) return;
    const run = () => {
        _deferredHistoryRefreshId = null;
        refreshHistorySidebarIfOpen();
    };
    if (typeof requestIdleCallback === 'function') {
        _deferredHistoryRefreshId = requestIdleCallback(run, { timeout: 600 });
    } else {
        _deferredHistoryRefreshId = setTimeout(run, 120);
    }
}

function refreshHistorySidebarIfOpen() {
    if (document.getElementById('history-sidebar')?.classList.contains('show')) redrawHistoryList();
}
