// === 历史生成记录系统 ===
window.globalHistory = safeReadJsonArray('ai_generation_history');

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
    historyDisplayMode = nextMode;
    if (options.persist !== false) {
        safeLocalStorageSet('sys_history_sidebar_mode', nextMode);
        if (window.appSettings) window.appSettings.historySidebarMode = nextMode;
    }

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
    else renderHistoryList();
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
    const keyIndicator = document.getElementById('key-indicator');
    const shortcutTips = document.getElementById('shortcut-tips-bar');
    const visible = typeof isShowing === 'boolean' ? isShowing : !!(sidebar && sidebar.classList.contains('show'));
    // 让位量写入 CSS 变量，由样式层用 transform: translateX() 位移，
    // 避免直接改 left 触发整条 HUD 的布局回流
    const shiftX = visible ? getHistorySidebarWidth() : 0;
    if (keyIndicator) keyIndicator.style.setProperty('--hud-shift-x', `${shiftX}px`);
    if (shortcutTips) shortcutTips.style.setProperty('--hud-shift-x', `${shiftX}px`);
}

function applyHistorySidebarWidth(width, persist = false) {
    const nextWidth = clampHistorySidebarWidth(width);
    document.documentElement.style.setProperty('--history-sidebar-width', `${nextWidth}px`);
    if (persist) safeLocalStorageSet('history_sidebar_width', String(nextWidth));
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

function getHistoryGroups() {
    const groups = [];
    const groupMap = new Map();
    globalHistory.forEach(item => {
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
        const debugDragPayload = item.error ? buildHistoryDebugDragPayload(item) : '';
        return `
            <div class="history-thumb-wrap empty" onclick="handleHistoryThumbClick(event, this.dataset.id)" data-id="${escapeHtml(id)}" title="Shift+单击发送调试内容到画布">
                ${deleteHtml}
                <span style="font-weight:700; color:${statusMeta.color};">${escapeHtml(statusMeta.label)}</span>
                <span>${statusMeta.isGenerating ? '等待生成结果' : (item.status === 'failed' ? '生成失败' : '无图片返回')}</span>
            </div>
        `;
    }

    const displaySrc = thumb || url;

    const dragPayload = buildHistoryImageDragPayload(item, index);
    const filename = getHistoryImageFilename(item, index);
    const actionHtml = url && !statusMeta.isGenerating ? `
        <div class="history-thumb-actions">
            <button class="hist-btn" data-url="${escapeHtml(url)}" onclick="event.stopPropagation(); copyImageToClipboard(this.dataset.url)" title="复制图片"><svg class="svg-icon" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
            <button class="hist-btn" data-url="${escapeHtml(url)}" data-filename="${escapeHtml(filename)}" onclick="event.stopPropagation(); doDownloadTask(this.dataset.url, this.dataset.filename)" title="下载图片"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>
            <button class="hist-btn" data-url="${escapeHtml(url)}" data-filename="${escapeHtml(filename)}" onclick="event.stopPropagation(); importImagesToPhotoshop([{ url: this.dataset.url, filename: this.dataset.filename }])" title="导入 Photoshop">${PHOTOSHOP_IMPORT_ICON}</button>
        </div>
    ` : '';

    return `
        <div class="history-thumb-wrap" draggable="true"
             data-id="${escapeHtml(id)}"
             data-drag="${escapeHtml(dragPayload)}"
             ondragstart="event.stopPropagation(); event.dataTransfer.setData('text/plain', this.dataset.drag)"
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
        maxHistoryImagesEl.value = window.appSettings?.maxHistoryImages ?? 100;
        
        const handleMaxHistoryChange = () => {
            let val = parseInt(maxHistoryImagesEl.value, 10);
            if (isNaN(val)) val = 100;
            val = Math.max(0, Math.min(5000, val));
            maxHistoryImagesEl.value = val;
            
            if (window.appSettings && window.appSettings.maxHistoryImages !== val) {
                window.appSettings.maxHistoryImages = val;
                if (typeof persistAppSettings === 'function') persistAppSettings();
                
                if (globalHistory.length > val) {
                    globalHistory = globalHistory.slice(0, val);
                    saveHistory({ immediate: true });
                    renderHistoryList();
                }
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
function renderHistoryList() {
    if (!isHistorySidebarVisible() || historySidebarMode !== 'generation') return;
    const listEl = document.getElementById('history-list');
    if (!listEl) return;
    if (globalHistory.length === 0) {
        if (lastRenderedGenerationHistoryHtml !== 'empty') {
            listEl.innerHTML = '<div style="color:#94a3b8; font-size:12px; text-align:center; margin-top:20px;">暂无生成记录</div>';
            lastRenderedGenerationHistoryHtml = 'empty';
        }
        return;
    }

    let html = '';
    getHistoryGroups().forEach(group => {
        const first = group.first || group.items[0] || {};
        const prompt = first.prompt || '无提示词';
        const platform = inferHistoryApiPlatform(first);
        const statusMeta = getHistoryStatusMeta(getHistoryGroupStatus(group));
        const imageItems = group.items.filter(item => getHistoryImageUrl(item) || getHistoryThumbUrl(item));
        const batchDragPayload = buildHistoryBatchDragPayload(group);
        const batchDragHtml = imageItems.length > 1 ? `
            <div class="history-batch-drag" draggable="true"
                 data-drag="${escapeHtml(batchDragPayload)}"
                 ondragstart="event.stopPropagation(); event.dataTransfer.setData('text/plain', this.dataset.drag)"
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
                <div class="hist-error">${escapeHtml(String(errorItem.error || ''))}</div>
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
        content += `\n\n## 当前历史图片\n- 批次 ID: ${batchId || '无'}\n- 图片序号: ${item.batchIndex || 1}/${item.batchCount || 1}\n- 图片地址: ${getHistoryImageUrl(item) || getHistoryThumbUrl(item) || '无'}`;
    }
    return content;
}

function getHistoryDebugFilename(item) {
    const raw = `Kaguya_Debug_${String(item?.id || Date.now())}.txt`;
    return raw.replace(/[\\/:*?"<>|]+/g, '_');
}

function createHistoryDebugNode(item, position, options = {}) {
    return createNode({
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
    });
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
            await saveBlobWithConfiguredPath(blob, getHistoryDebugFilename(item), storageConfig.manualDownloadPath || '');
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
    compact.thumb = compactHistoryValueForStorage(compact.thumb || '', { maxLength: 80000 });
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

async function createHistoryImageNode(item, position) {
    const url = getHistoryImageUrl(item);
    const thumb = getHistoryThumbUrl(item);
    const src = url || thumb;
    if (!src) return '';
    try {
        return await createImageNodeFromSource({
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
        return createNode({
            x: position.x,
            y: position.y,
            title: getHistoryImageTitle(item),
            type: 'image',
            content: thumb || '',
            thumb: thumb || '',
            fullImage: url || thumb,
            fromAutoChain: true
        });
    }
}

function connectHistoryDebugToImage(imageNodeId, debugNodeId) {
    if (!imageNodeId || !debugNodeId) return;
    const exists = state.edges.some(edge => edge.source === imageNodeId && edge.target === debugNodeId);
    if (!exists) {
        state.edges.push({ source: imageNodeId, target: debugNodeId, sourcePort: 'output', targetPort: 'input' });
    }
}

async function sendHistoryDebugToCanvas(id) {
    const item = findHistoryItemById(id);
    if (!item) {
        showToast('未找到历史记录');
        return;
    }

    const topLeft = screenToWorld(Math.min(window.innerWidth * 0.46, window.innerWidth - 680), Math.max(80, window.innerHeight * 0.18));
    let imageNode = findHistoryImageNode(item);
    let imageNodeId = imageNode?.id || '';
    if (!imageNodeId && (getHistoryImageUrl(item) || getHistoryThumbUrl(item))) {
        imageNodeId = await createHistoryImageNode(item, topLeft);
    }

    const debugX = imageNodeId ? topLeft.x + 300 : topLeft.x;
    let debugY = topLeft.y;
    if (imageNodeId) {
        const imgNode = state.nodes.find(n => n.id === imageNodeId);
        if (imgNode) {
            const imgH = Number(imgNode.height) || 300;
            const debugH = 300;
            debugY = (Number(imgNode.y) || topLeft.y) + (imgH - debugH) / 2;
        }
    }
    const debugNodeId = createHistoryDebugNode(item, {
        x: debugX,
        y: debugY,
        debugFilename: `Kaguya_Debug_${String(item.id || Date.now())}.txt`
    });

    connectHistoryDebugToImage(imageNodeId, debugNodeId);
    state.selectedNodes.clear();
    if (imageNodeId) state.selectedNodes.add(imageNodeId);
    state.selectedNodes.add(debugNodeId);
    renderNodes();
    renderEdges();
    updateAlignPanelVisibility();
    recordHistory();
    showToast(imageNodeId ? '已把调试内容和对应图片发送到画布' : '已把调试内容发送到画布');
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
function saveHistory(options = {}) {
    const immediate = options.immediate === true;
    const execute = () => {
        saveHistoryTimeout = null;
        saveHistoryIdleId = null;
        let historyToStore = globalHistory.map(compactHistoryItemForStorage);
        while (historyToStore.length >= 0) {
            try {
                localStorage.setItem("ai_generation_history", JSON.stringify(historyToStore));
                break;
            } catch (e) {
                if (historyToStore.length === 0) break;
                historyToStore = historyToStore.slice(0, -1);
            }
        }
    };
    if (saveHistoryTimeout) {
        clearTimeout(saveHistoryTimeout);
        saveHistoryTimeout = null;
    }
    if (saveHistoryIdleId && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(saveHistoryIdleId);
        saveHistoryIdleId = null;
    }
    if (immediate) {
        execute();
    } else if (typeof requestIdleCallback === 'function') {
        // 延迟到浏览器空闲帧落盘，避免在提交请求/动画渲染峰值期同步阻塞 localStorage
        saveHistoryIdleId = requestIdleCallback(execute, { timeout: 800 });
    } else {
        saveHistoryTimeout = setTimeout(execute, 180);
    }
}

window.addEventListener('beforeunload', () => {
    if (saveHistoryTimeout || saveHistoryIdleId) {
        if (saveHistoryTimeout) {
            clearTimeout(saveHistoryTimeout);
            saveHistoryTimeout = null;
        }
        if (saveHistoryIdleId && typeof cancelIdleCallback === 'function') {
            cancelIdleCallback(saveHistoryIdleId);
            saveHistoryIdleId = null;
        }
        let historyToStore = globalHistory.map(compactHistoryItemForStorage);
        while (historyToStore.length >= 0) {
            try {
                localStorage.setItem("ai_generation_history", JSON.stringify(historyToStore));
                break;
            } catch (e) {
                if (historyToStore.length === 0) break;
                historyToStore = historyToStore.slice(0, -1);
            }
        }
    }
});

window.deleteHistoryItem = function(id) {
    globalHistory = globalHistory.filter(item => String(item.id || '') !== String(id || ''));
    saveHistory();
    renderHistoryList();
    showToast("已删除历史记录");
};

window.deleteHistoryBatch = function(batchId) {
    globalHistory = globalHistory.filter(item => getHistoryBatchId(item) !== String(batchId || ''));
    saveHistory();
    renderHistoryList();
    showToast("已删除历史记录");
};

window.clearGenerationHistoryWithLocalFolder = async function clearGenerationHistoryWithLocalFolder() {
    if (!await showCustomConfirm('⚠️ 确定要清空全部生成历史记录吗？\n\n此操作将清除历史侧栏的全部记录，并永久删除本地临时缓存文件夹中的全部历史图片。已拖入画布的图片可能在下次打开时因缓存清除而无法显示。是否继续？', '清除历史记录确认')) {
        return;
    }
    
    globalHistory = [];
    saveHistory({ immediate: true });
    renderHistoryList();
    
    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        try {
            const tempDir = window.storageConfig?.tempDirectory || '';
            await window.nativeBridge.request('clearDirectory', { kind: 'tempDirectory', path: tempDir });
            showToast('历史记录及本地缓存文件夹已全部清除');
        } catch (e) {
            console.error('[History] Clear folder failed:', e);
            showToast('历史记录已清除，但本地缓存文件夹清除失败: ' + (e.message || e));
        }
    } else {
        showToast('历史记录已清除 (Web 端不支持清除本地文件夹)');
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
