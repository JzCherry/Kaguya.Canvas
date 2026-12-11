// === Multi-tab canvas workspace ===
(function initWorkspaceTabsModule() {
    const hiddenKey = 'canvas_tabs_hidden';
    let tabs = [];
    let activeTabId = '';
    let tabSeq = 0;
    let isRestoring = false;
    const fixedTabsIcon = '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h16"/></svg>';
    const autoHideTabsIcon = '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M18 15 12 9l-6 6"/><path d="M4 19h16"/></svg>';

    // 内存中的最近关闭标签页历史记录（缓存完整 snapshot 用于恢复）
    let closedTabsInMemory = [];

    const dbName = 'kaguya_recent_handles_db';
    const storeName = 'recent_handles';

    function getDb() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(dbName, 1);
            request.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(storeName)) {
                    db.createObjectStore(storeName);
                }
            };
            request.onsuccess = (e) => resolve(e.target.result);
            request.onerror = (e) => reject(e.target.error);
        });
    }

    async function saveHandleToDb(key, handle) {
        if (!handle) return;
        try {
            const db = await getDb();
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            store.put(handle, key);
            await new Promise((resolve, reject) => {
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        } catch (err) {
            console.warn('Failed to save file handle to IndexedDB:', err);
        }
    }

    async function getHandleFromDb(key) {
        try {
            const db = await getDb();
            const tx = db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const request = store.get(key);
            return await new Promise((resolve, reject) => {
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        } catch (err) {
            console.warn('Failed to get file handle from IndexedDB:', err);
            return null;
        }
    }

    // 从 localStorage 读取最近打开的文件历史记录
    function getRecentFiles() {
        try {
            return JSON.parse(localStorage.getItem('kaguya_recent_files') || '[]');
        } catch {
            return [];
        }
    }

    // 添加到 localStorage 最近打开的文件历史记录中（去重并保留最多 10 个）
    function addToRecentFiles(title, filePath, fileHandle) {
        const key = filePath || title;
        if (!key || key === '未命名画布') return;
        let list = getRecentFiles();
        list = list.filter(item => (item.filePath || item.title) !== key);
        list.unshift({
            title: title || '未命名画布',
            filePath: filePath || '',
            timestamp: Date.now()
        });
        if (list.length > 10) list.pop();
        localStorage.setItem('kaguya_recent_files', JSON.stringify(list));

        if (fileHandle) {
            saveHandleToDb(key, fileHandle);
        }
        updateLastClosedCanvasRecord({ title, filePath });
    }

    // === 上一次关闭画布记录管理 ===
    function getLastClosedCanvasRecord() {
        try {
            const raw = localStorage.getItem('kaguya_last_closed_canvas');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && (parsed.filePath || (parsed.title && parsed.title !== '未命名画布'))) {
                    return parsed;
                }
            }
        } catch (e) {}

        // 兜底方案：从最近打开的文件中提取最新项
        const recent = getRecentFiles();
        if (recent && recent.length > 0 && recent[0].filePath) {
            return {
                title: recent[0].title || '最近编辑的画布',
                filePath: recent[0].filePath,
                timestamp: recent[0].timestamp || Date.now()
            };
        }
        return null;
    }

    function updateLastClosedCanvasRecord(info) {
        if (!info) return;
        const title = info.title || info.fileName || '';
        const filePath = info.filePath || '';
        if (!filePath && (!title || title === '未命名画布')) return;
        const record = {
            title: title || '画布文件',
            filePath: filePath || '',
            size: Number(info.size || info.lastFileSize || 0),
            timestamp: Date.now()
        };
        try {
            localStorage.setItem('kaguya_last_closed_canvas', JSON.stringify(record));
        } catch (e) {}
    }

    function getStartupRestoreAction() {
        return localStorage.getItem('sys_startup_restore_action') || 'ask';
    }

    function setStartupRestoreAction(action) {
        const valid = (action === 'never' || action === 'always') ? action : 'ask';
        localStorage.setItem('sys_startup_restore_action', valid);
        const selectEl = document.getElementById('cfg-startup-restore-mode');
        if (selectEl && selectEl.value !== valid) {
            selectEl.value = valid;
        }
        return valid;
    }

    function makeTabId() {
        tabSeq++;
        return `tab_${Date.now()}_${tabSeq}`;
    }

    function cloneJson(value, fallback) {
        try {
            if (typeof structuredClone === 'function') return structuredClone(value);
        } catch (e) {}
        try { return JSON.parse(JSON.stringify(value)); }
        catch (e) { return fallback; }
    }

    function createDefaultNode() {
        return {
            id: 'node_intro_' + Date.now(),
            x: 100,
            y: 100,
            title: '绘图',
            type: 'ai',
            content: '',
            thumb: '',
            fullImage: '',
            placeholder: '',
            origW: null,
            origH: null,
            prompt: '',
            model: window.aiConfig?.defaultModel || '',
            aspectRatio: 'Auto',
            imageSize: 'Auto',
            imageCount: '1',
            imageFormat: 'png',
            transparentBg: false,
            imageModeration: 'auto',
            generationMode: 'async',
            reverseRefEnabled: false,
            reverseModel: '',
            reversePrompt: '',
            results: [],
            isGenerating: false,
            orderedRefImages: null,
            previewMode: 'grid',
            activePreviewIndex: null,
            width: 560,
            height: 570
        };
    }

    function createBlankSnapshot() {
        return {
            nodes: [createDefaultNode()],
            edges: [],
            selectedNodes: [],
            clipboard: { nodes: [], pasteCount: 0 },
            zoom: 1,
            panX: 0,
            panY: 0,
            imageResources: new Map(),
            blobUrls: [],
            historyStates: [],
            historyIndex: -1,
            canvasHistoryReady: false,
            dirty: false,
            fileName: '',
            filePath: '',
            fileHandle: null,
            lastFileSize: 0
        };
    }

    function isInitialBlankTab(tab) {
        if (!tab) return false;
        if (tab.filePath) return false;
        if (tab.dirty) return false;
        if (tab.fileName && tab.fileName !== '未命名画布') return false;
        if (Array.isArray(tab.edges) && tab.edges.length > 0) return false;

        const nodes = Array.isArray(tab.nodes) ? tab.nodes : [];
        if (nodes.length === 0) return true;
        if (nodes.length === 1) {
            const n = nodes[0];
            const isDefaultType = n.type === 'ai' || n.title === '绘图' || String(n.id || '').startsWith('node_intro');
            if (!isDefaultType) return false;
            const hasPrompt = !!(n.prompt && String(n.prompt).trim());
            const hasResults = Array.isArray(n.results) && n.results.length > 0;
            const hasImage = !!(n.content || n.thumb || n.fullImage);
            const hasRef = Array.isArray(n.orderedRefImages) && n.orderedRefImages.length > 0;
            const hasReverse = !!(n.reversePrompt && String(n.reversePrompt).trim());
            if (!hasPrompt && !hasResults && !hasImage && !hasRef && !hasReverse) {
                return true;
            }
        }
        return false;
    }

    function captureGlobals() {
        return {
            nodes: state.nodes || [],
            edges: state.edges || [],
            selectedNodes: Array.from(state.selectedNodes || []),
            clipboard: state.clipboard || { nodes: [], pasteCount: 0 },
            zoom: state.zoom || 1,
            panX: state.panX || 0,
            panY: state.panY || 0,
            imageResources: window.canvasImageResources || new Map(),
            blobUrls: window.canvasBlobUrls || [],
            historyStates: window.historyStates || [],
            historyIndex: Number.isFinite(window.historyIndex) ? window.historyIndex : -1,
            canvasHistoryReady: !!window.canvasHistoryReady,
            dirty: !!window.canvasDirty,
            fileName: window.currentCanvasFileName || '',
            filePath: window.currentCanvasFilePath || '',
            fileHandle: window.currentCanvasFileHandle || null,
            lastFileSize: window.currentCanvasFileSize || 0
        };
    }

    function applySnapshot(snapshot) {
        const data = snapshot || createBlankSnapshot();
        isRestoring = true;
        state.nodes = data.nodes || [];
        state.edges = data.edges || [];
        state.selectedNodes = new Set(data.selectedNodes || []);
        state.clipboard = data.clipboard || { nodes: [], pasteCount: 0 };
        state.zoom = data.zoom || 1;
        state.panX = data.panX || 0;
        state.panY = data.panY || 0;
        window.canvasImageResources = data.imageResources || new Map();
        window.canvasBlobUrls = data.blobUrls || [];
        window.historyStates = data.historyStates || [];
        window.historyIndex = Number.isFinite(data.historyIndex) ? data.historyIndex : -1;
        window.canvasHistoryReady = !!data.canvasHistoryReady;
        window.canvasDirty = !!data.dirty;
        window.currentCanvasFileName = data.fileName || '';
        window.currentCanvasFilePath = data.filePath || '';
        window.currentCanvasFileHandle = data.fileHandle || null;
        window.currentCanvasFileSize = data.lastFileSize || 0;
        if (data.filePath && window.canvasImageResources && typeof window.canvasImageResources.forEach === 'function') {
            window.canvasImageResources.forEach(entry => {
                if (entry && !entry.archiveSourcePath) {
                    entry.archiveSourcePath = data.filePath;
                }
            });
        }
        window.hydrateWorkspaceNodeResourceUrls?.(state.nodes);
        window.restoreWorkspaceImageResources?.();
        window.markAllNodesDirty?.();
        window.renderViewport?.({ skipNavigatorViewport: true });
        try {
            window.renderNodes?.({ forceAll: true });
        } catch (renderErr) {
            console.error('[workspace-tabs:applySnapshot] 节点渲染异常，执行自愈降级:', renderErr);
            window.renderNodes?.({ forceAll: true });
        }
        window.renderEdges?.();
        window.updateAlignPanelVisibility?.();
        window.updateCanvasStatus?.();

        // 视口节点自愈看门狗：防止切换标签页时节点挂载遗漏导致只剩线条
        if (state.nodes.length > 0) {
            requestAnimationFrame(() => {
                const mounted = (window.viewport ? window.viewport.querySelectorAll('.node').length : 0);
                if (mounted === 0 && state.nodes.length > 0) {
                    console.warn('[workspace-tabs:applySnapshot] 检测到标签页切换后节点挂载缺失，自动触发自愈重绘');
                    window.markAllNodesDirty?.();
                    window.renderNodes?.({ forceAll: true });
                    window.renderEdges?.();
                }
            });
        }
        isRestoring = false;
    }

    function releaseTabResourceUrls(tab) {
        if (!tab) return;
        (tab.blobUrls || []).forEach(url => {
            try { URL.revokeObjectURL(url); } catch (e) {}
        });
        tab.blobUrls = [];
        if (tab.imageResources && typeof tab.imageResources.forEach === 'function') {
            tab.imageResources.forEach(entry => {
                if (entry && entry.url) {
                    if (String(entry.url).startsWith('blob:')) {
                        try { URL.revokeObjectURL(entry.url); } catch (e) {}
                    }
                    entry.url = '';
                }
            });
        }
    }

    function getActiveTab() {
        return tabs.find(tab => tab.id === activeTabId) || null;
    }

    function setButtonIconIfDockInactive(button, icon) {
        if (!button) return;
        if (button.innerHTML.trim() !== icon) {
            if (window.morphIcon && button.dataset.tabsAppliedIcon) {
                window.morphIcon(button, icon, 'snappy');
            } else {
                button.innerHTML = icon;
            }
            button.dataset.tabsAppliedIcon = icon;
        }
    }

    function updateTabsToggleButton() {
        const hideBtn = document.getElementById('canvas-tabs-toggle');
        const showBtn = document.getElementById('canvas-tabs-show');
        const hidden = document.body.classList.contains('canvas-tabs-hidden');
        if (hideBtn) {
            setButtonIconIfDockInactive(hideBtn, hidden ? fixedTabsIcon : autoHideTabsIcon);
            hideBtn.title = hidden ? '固定显示标签栏' : '自动隐藏标签栏';
            hideBtn.setAttribute('aria-pressed', hidden ? 'true' : 'false');
        }
        if (showBtn) {
            setButtonIconIfDockInactive(showBtn, fixedTabsIcon);
            showBtn.title = '固定显示标签栏';
            showBtn.setAttribute('aria-hidden', hidden ? 'false' : 'true');
        }
    }

    function setTabsHidden(hidden) {
        const nextHidden = !!hidden;
        const wasHidden = document.body.classList.contains('canvas-tabs-hidden');
        document.body.classList.toggle('canvas-tabs-hidden', nextHidden);
        if (!nextHidden) document.body.classList.remove('tabs-hover-reveal');
        if (wasHidden !== nextHidden || localStorage.getItem(hiddenKey) !== String(nextHidden)) {
            localStorage.setItem(hiddenKey, String(nextHidden));
        }
        updateTabsToggleButton();
        window.applyDockCustomizerBarIcons?.();
    }

    function toggleCanvasTabsBar() {
        setTabsHidden(!document.body.classList.contains('canvas-tabs-hidden'));
    }

    function showCanvasTabsBar() {
        setTabsHidden(false);
    }

    function isPointerNearTabsBar(event) {
        const bar = document.getElementById('canvas-tabs-bar');
        if (!bar) return false;
        const rect = bar.getBoundingClientRect();
        const revealPadding = 34;
        const x = event.clientX;
        const y = event.clientY;
        return x >= rect.left - revealPadding
            && x <= rect.right + revealPadding
            && y >= rect.top - revealPadding
            && y <= rect.bottom + revealPadding;
    }

    function syncActiveFromGlobals() {
        if (isRestoring) return;
        const tab = getActiveTab();
        if (!tab) return;
        const prevTitle = getTabTitle(tab);
        const prevDirty = !!tab.dirty;
        Object.assign(tab, captureGlobals());
        if (prevTitle !== getTabTitle(tab) || prevDirty !== !!tab.dirty) renderTabs();
    }

    function getTabTitle(tab) {
        if (!tab) return '未命名';
        return tab.fileName || tab.title || '未命名画布';
    }

    let tabCloseConfirmResolver = null;

    function openTabCloseConfirmModal(tab) {
        const modal = document.getElementById('tab-close-confirm-modal');
        const fileEl = document.getElementById('tab-close-confirm-file');
        const detailEl = document.getElementById('tab-close-confirm-detail');
        if (fileEl) fileEl.textContent = getTabTitle(tab);
        if (detailEl) {
            const nodeCount = Array.isArray(tab?.nodes) ? tab.nodes.length : 0;
            const edgeCount = Array.isArray(tab?.edges) ? tab.edges.length : 0;
            detailEl.textContent = `当前标签页包含 ${nodeCount} 个节点、${edgeCount} 条连线。关闭前保存可保留这些修改。`;
        }
        if (modal) {
            modal.classList.add('show');
            const primaryBtn = modal.querySelector('.btn-primary');
            if (primaryBtn) setTimeout(() => primaryBtn.focus(), 30);
        }
        return new Promise(resolve => { tabCloseConfirmResolver = resolve; });
    }

    function closeTabCloseConfirmModal() {
        document.getElementById('tab-close-confirm-modal')?.classList.remove('show');
    }

    function resolveTabCloseConfirm(action) {
        if (!tabCloseConfirmResolver) return;
        const resolver = tabCloseConfirmResolver;
        tabCloseConfirmResolver = null;
        closeTabCloseConfirmModal();
        resolver(action || 'cancel');
    }

    function renderTabs() {
        const list = document.getElementById('canvas-tabs-list');
        if (!list) return;
        list.innerHTML = tabs.map(tab => `
            <button class="canvas-tab${tab.id === activeTabId ? ' active' : ''}${tab.dirty ? ' dirty' : ''}" type="button" data-tab-id="${escapeHtml(tab.id)}" title="${escapeHtml(getTabTitle(tab))}">
                <span class="canvas-tab-dirty"></span>
                <span class="canvas-tab-title">${escapeHtml(getTabTitle(tab))}</span>
                <span class="canvas-tab-close" data-close-tab-id="${escapeHtml(tab.id)}" title="关闭标签">
                    <svg class="svg-icon" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                </span>
            </button>
        `).join('');
    }

    function switchToTab(tabId) {
        if (tabId === activeTabId) return;
        const next = tabs.find(tab => tab.id === tabId);
        if (!next) return;
        syncActiveFromGlobals();
        activeTabId = tabId;
        applySnapshot(next);
        renderTabs();
    }

    function createTab(options = {}) {
        syncActiveFromGlobals();
        const snapshot = options.snapshot || createBlankSnapshot();
        const tab = {
            id: makeTabId(),
            title: options.title || '',
            ...snapshot,
            fileName: options.fileName ?? snapshot.fileName ?? '',
            filePath: options.filePath ?? snapshot.filePath ?? '',
            fileHandle: options.fileHandle ?? snapshot.fileHandle ?? null,
            lastFileSize: options.lastFileSize ?? snapshot.lastFileSize ?? 0,
            dirty: options.dirty ?? snapshot.dirty ?? false
        };
        tabs.push(tab);
        activeTabId = tab.id;
        applySnapshot(tab);
        if (!window.historyStates.length) {
            window.recordHistory?.({ fullSnapshot: true, label: tab.fileName ? '打开画布' : '初始画布' });
            window.markCanvasClean?.();
            syncActiveFromGlobals();
        }
        renderTabs();
        if (tab.fileName && tab.fileName !== '未命名画布') {
            addToRecentFiles(tab.fileName || tab.title, tab.filePath, tab.fileHandle);
        }
        return tab;
    }

    function removeTab(tabId) {
        const tab = tabs.find(item => item.id === tabId);
        if (!tab) return false;

        // 存入最近关闭历史
        try {
            if (activeTabId === tabId) {
                tab.snapshot = captureGlobals();
            }
            closedTabsInMemory = closedTabsInMemory.filter(item => item.id !== tab.id && (!item.filePath || item.filePath !== tab.filePath));
            closedTabsInMemory.unshift(tab);
            if (closedTabsInMemory.length > 10) {
                const discarded = closedTabsInMemory.pop();
                releaseTabResourceUrls(discarded);
            }
            if (tab.fileName && tab.fileName !== '未命名画布') {
                addToRecentFiles(tab.fileName || tab.title, tab.filePath, tab.fileHandle);
            }
            if (tab.filePath || (tab.fileName && tab.fileName !== '未命名画布')) {
                updateLastClosedCanvasRecord({ title: tab.fileName || tab.title, filePath: tab.filePath });
            }
        } catch (err) {
            console.error('Failed to save tab to history:', err);
        }

        if (tabs.length <= 1) createTab({ title: '未命名画布' });
        const index = tabs.findIndex(item => item.id === tabId);
        tabs = tabs.filter(item => item.id !== tabId);
        if (activeTabId === tabId) {
            const next = tabs[Math.max(0, Math.min(index, tabs.length - 1))];
            activeTabId = next?.id || '';
            if (next) applySnapshot(next);
        }
        // 内存缓存以备恢复，不再立即释放
        renderTabs();
        return true;
    }

    function restoreTabFromHistory(historyTab) {
        closedTabsInMemory = closedTabsInMemory.filter(item => item.id !== historyTab.id);
        syncActiveFromGlobals();
        const initialBlankTabId = (tabs.length === 1 && isInitialBlankTab(tabs[0])) ? tabs[0].id : null;
        tabs.push(historyTab);
        activeTabId = historyTab.id;
        applySnapshot(historyTab);
        if (initialBlankTabId) {
            const blankTab = tabs.find(t => t.id === initialBlankTabId);
            if (blankTab) releaseTabResourceUrls(blankTab);
            tabs = tabs.filter(item => item.id !== initialBlankTabId);
        }
        renderTabs();
    }

    async function closeTab(tabId) {
        syncActiveFromGlobals();
        const tab = tabs.find(item => item.id === tabId);
        if (!tab) return;
        if (tab.dirty) {
            const action = await openTabCloseConfirmModal(tab);
            if (action === 'cancel') return;
            if (action === 'save') {
                const previousActiveTabId = activeTabId;
                if (activeTabId !== tabId) switchToTab(tabId);
                const saved = await window.saveWorkspaceWithDialog?.();
                syncActiveFromGlobals();
                if (!saved) {
                    if (previousActiveTabId !== tabId && tabs.some(item => item.id === previousActiveTabId)) {
                        switchToTab(previousActiveTabId);
                    }
                    return;
                }
                removeTab(tabId);
                if (previousActiveTabId !== tabId && tabs.some(item => item.id === previousActiveTabId)) {
                    switchToTab(previousActiveTabId);
                }
                return;
            }
        }
        removeTab(tabId);
    }

    async function closeCurrentTabOrApp() {
        syncActiveFromGlobals();
        const currentTabs = tabs || [];
        if (currentTabs.length <= 1) {
            const tab = currentTabs[0];
            if (tab && tab.dirty) {
                const action = await openTabCloseConfirmModal(tab);
                if (action === 'cancel') return;
                if (action === 'save') {
                    const saved = await window.saveWorkspaceWithDialog?.();
                    if (!saved) return;
                }
            }
            if (typeof window.postNativeCloseConfirmResult === 'function' && window.chrome?.webview) {
                window.postNativeCloseConfirmResult('discard');
            } else {
                window.close();
            }
            return;
        }
        if (activeTabId) {
            await closeTab(activeTabId);
        }
    }

    function makeOpenProgressReporter() {
        let lastUpdate = 0;
        return progress => {
            const now = performance.now();
            if (now - lastUpdate < 70 && progress.pct < 100) return;
            lastUpdate = now;
            window.showSaveProgress?.('正在导入画布...', progress.detail || '读取画布...', progress.pct || 0);
        };
    }

    async function openWorkspaceSourceInNewTab(source, options = {}) {
        if (!source) return null;
        const controller = options.importController || window.beginWorkspaceImportSession?.();
        const ownsController = !options.importController;
        window.showOpenWorkspacePending?.('正在读取画布...');
        try {
            window.throwIfWorkspaceImportAborted?.(controller?.signal);
            const snapshot = await window.createWorkspaceSnapshotFromSource(source, {
                name: options.name || source.name || '',
                path: options.path || source.path || '',
                fileHandle: options.fileHandle || source.handle || null,
                size: options.size || options.lastFileSize || source.size || 0,
                signal: controller?.signal || null,
                onProgress: makeOpenProgressReporter()
            });
            syncActiveFromGlobals();
            const initialBlankTabId = (tabs.length === 1 && isInitialBlankTab(tabs[0])) ? tabs[0].id : null;
            const tab = createTab({
                title: snapshot.fileName || options.title || '未命名画布',
                snapshot,
                fileName: snapshot.fileName,
                filePath: snapshot.filePath,
                fileHandle: snapshot.fileHandle,
                lastFileSize: snapshot.lastFileSize,
                dirty: false
            });
            if (tab && initialBlankTabId) {
                const blankTab = tabs.find(t => t.id === initialBlankTabId);
                if (blankTab) releaseTabResourceUrls(blankTab);
                tabs = tabs.filter(t => t.id !== initialBlankTabId);
                renderTabs();
            }
            window.showSaveProgress?.('正在导入画布...', '导入完成', 100);
            setTimeout(() => window.hideOpenWorkspacePending?.(), 160);
            if (!options.suppressImportToast) window.showToast?.('画布已导入');
            return tab;
        } catch (err) {
            window.hideOpenWorkspacePending?.();
            if (err && err.name === 'AbortError') {
                window.showToast?.('已中止画布导入');
                return null;
            }
            window.showToast?.('导入画布失败：' + (err.message || err));
            throw err;
        } finally {
            if (ownsController) window.endWorkspaceImportSession?.(controller);
        }
    }

    async function openFileInNewTab(file, options = {}) {
        return await openWorkspaceSourceInNewTab(file, {
            ...options,
            name: options.name || file?.name || '',
            path: options.path || file?.path || '',
            size: options.lastFileSize || file?.size || 0,
            fileHandle: options.fileHandle || null
        });
    }

    async function openNativePathInNewTab(path, name = '', nativeOptions = {}) {
        const normalizedPath = String(path || '').trim();
        const options = typeof nativeOptions === 'object' && nativeOptions !== null
            ? nativeOptions
            : { size: nativeOptions };
        const fileSize = Number(options.size || options.lastFileSize || 0);
        if (!normalizedPath) throw new Error('画布文件路径为空');
        if (typeof window.readNativeWorkspaceFile !== 'function') throw new Error('当前环境不支持本地文件接口');
        const controller = window.beginWorkspaceImportSession?.();
        window.showOpenWorkspacePending?.('正在读取本地画布...');
        try {
            const fileData = await window.readNativeWorkspaceFile(normalizedPath, name || options.name || '', {
                signal: controller?.signal || null,
                size: fileSize
            });
            return await openWorkspaceSourceInNewTab(fileData, {
                name: name || options.name || fileData.name || '',
                path: normalizedPath,
                size: fileData.size || fileSize || 0,
                importController: controller,
                suppressImportToast: options.suppressImportToast
            });
        } catch (err) {
            window.hideOpenWorkspacePending?.();
            if (err && err.name === 'AbortError') {
                window.showToast?.('已中止画布导入');
                return null;
            }
            window.showToast?.('导入画布失败：' + (err.message || err));
            throw err;
        } finally {
            window.endWorkspaceImportSession?.(controller);
        }
    }

    function updateActiveFileInfo(info = {}) {
        const tab = getActiveTab();
        if (!tab) return;
        if (info.name !== undefined) tab.fileName = info.name || '';
        if (info.path !== undefined) tab.filePath = info.path || '';
        if (info.handle !== undefined) tab.fileHandle = info.handle || null;
        if (info.size !== undefined) tab.lastFileSize = Number(info.size || 0);
        if (info.dirty !== undefined) tab.dirty = !!info.dirty;
        window.currentCanvasFileName = tab.fileName || '';
        window.currentCanvasFilePath = tab.filePath || '';
        window.currentCanvasFileHandle = tab.fileHandle || null;
        window.currentCanvasFileSize = tab.lastFileSize || 0;

        // 记录到最近文件历史
        if (tab.fileName && tab.fileName !== '未命名画布') {
            addToRecentFiles(tab.fileName || tab.title, tab.filePath, tab.fileHandle);
        }
        if (tab.filePath || (tab.fileName && tab.fileName !== '未命名画布')) {
            updateLastClosedCanvasRecord({ title: tab.fileName || tab.title, filePath: tab.filePath, size: tab.lastFileSize });
        }

        renderTabs();
        window.updateCanvasStatus?.();
    }

    function renderHistoryMenu() {
        const listEl = document.getElementById('canvas-tab-history-list');
        if (!listEl) return;
        listEl.innerHTML = '';
        const recentFiles = getRecentFiles();

        if (closedTabsInMemory.length === 0 && recentFiles.length === 0) {
            const emptyItem = document.createElement('div');
            emptyItem.className = 'menu-item disabled';
            emptyItem.innerHTML = '<span class="menu-item-text">无历史记录</span>';
            listEl.appendChild(emptyItem);
            return;
        }

        if (closedTabsInMemory.length > 0) {
            closedTabsInMemory.forEach(tab => {
                const item = document.createElement('div');
                item.className = 'menu-item';
                const title = tab.title || tab.fileName || '未命名画布';
                item.innerHTML = `
                    <svg class="svg-icon" viewBox="0 0 24 24" style="flex-shrink:0;"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="9" y1="9" x2="15" y2="9"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/></svg>
                    <span class="menu-item-text" title="${title}">${title}</span>
                    <span class="menu-item-tip">内存缓存</span>
                `;
                item.addEventListener('click', () => {
                    restoreTabFromHistory(tab);
                    document.getElementById('canvas-tab-history-menu').style.display = 'none';
                });
                listEl.appendChild(item);
            });
        }

        if (closedTabsInMemory.length > 0 && recentFiles.length > 0) {
            const divider = document.createElement('div');
            divider.className = 'menu-divider';
            listEl.appendChild(divider);
        }

        if (recentFiles.length > 0) {
            recentFiles.forEach(file => {
                const item = document.createElement('div');
                item.className = 'menu-item';
                const key = file.filePath || file.title;
                const fileName = file.filePath ? (file.filePath.split(/[\\/]/).pop() || file.title) : file.title;
                item.innerHTML = `
                    <svg class="svg-icon" viewBox="0 0 24 24" style="flex-shrink:0;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                    <span class="menu-item-text" title="${file.filePath || file.title}">${fileName}</span>
                    <span class="menu-item-tip" title="${file.filePath || file.title}">${file.filePath ? '本地文件' : '历史画布'}</span>
                `;
                item.addEventListener('click', async () => {
                    document.getElementById('canvas-tab-history-menu').style.display = 'none';
                    // 检查是否已经在已打开的页签中
                    const existing = tabs.find(t => (t.filePath && t.filePath === file.filePath) || (t.fileName && t.fileName === file.title && !t.filePath));
                    if (existing) {
                        switchToTab(existing.id);
                        window.showToast?.('已切换到已打开页签');
                        return;
                    }
                    // 1. 如果有 filePath，且是在宿主环境，我们直接读取路径
                    if (file.filePath && typeof window.openKagyvFileFromNativePath === 'function') {
                        try {
                            await window.openKagyvFileFromNativePath(file.filePath, fileName);
                        } catch (err) {
                            window.showToast?.('打开本地画布失败：' + (err.message || err));
                        }
                        return;
                    }
                    // 2. 如果在浏览器环境下，尝试从 IndexedDB 获取 FileHandle
                    try {
                        const handle = await getHandleFromDb(key);
                        if (handle) {
                            const permission = await handle.queryPermission({ mode: 'read' });
                            if (permission === 'granted' || (await handle.requestPermission({ mode: 'read' })) === 'granted') {
                                const fileData = await handle.getFile();
                                await openFileInNewTab(fileData, { fileHandle: handle });
                                return;
                            }
                        }
                    } catch (err) {
                        console.warn('Failed to restore handle from db:', err);
                    }
                    // 3. Fallback：如果都失败了，弹提示并引导用户重新选择
                    window.showToast?.(`安全限制：请重新选择并导入画布 ${fileName}`);
                    window.openKagyvFile?.();
                });
                listEl.appendChild(item);
            });
        }
    }

    function bindTabsUi() {
        const list = document.getElementById('canvas-tabs-list');
        const newBtn = document.getElementById('canvas-tab-new');
        const openBtn = document.getElementById('canvas-tab-open');
        const historyBtn = document.getElementById('canvas-tab-history');
        const hideBtn = document.getElementById('canvas-tabs-toggle');
        const showBtn = document.getElementById('canvas-tabs-show');

        list?.addEventListener('click', event => {
            const closeBtn = event.target.closest('[data-close-tab-id]');
            if (closeBtn) {
                event.stopPropagation();
                closeTab(closeBtn.dataset.closeTabId);
                return;
            }
            const tabBtn = event.target.closest('.canvas-tab');
            if (tabBtn) switchToTab(tabBtn.dataset.tabId);
        });
        newBtn?.addEventListener('click', () => createTab({ title: '未命名画布' }));
        openBtn?.addEventListener('click', () => window.openKagyvFile?.());

        historyBtn?.addEventListener('click', event => {
            event.stopPropagation();
            const menu = document.getElementById('canvas-tab-history-menu');
            if (!menu) return;
            if (menu.style.display === 'block') {
                menu.style.display = 'none';
                return;
            }
            renderHistoryMenu();
            const rect = historyBtn.getBoundingClientRect();
            menu.style.top = `${rect.bottom + 6}px`;
            menu.style.left = `${rect.left}px`;
            menu.style.display = 'block';
        });

        document.addEventListener('click', event => {
            const menu = document.getElementById('canvas-tab-history-menu');
            if (menu && menu.style.display === 'block') {
                if (!event.target.closest('#canvas-tab-history-menu') && !event.target.closest('#canvas-tab-history')) {
                    menu.style.display = 'none';
                }
            }
        });

        hideBtn?.addEventListener('click', toggleCanvasTabsBar);
        showBtn?.addEventListener('click', showCanvasTabsBar);
        document.body.classList.toggle('canvas-tabs-hidden', localStorage.getItem(hiddenKey) === 'true');
        updateTabsToggleButton();
        document.addEventListener('mousemove', event => {
            if (window.elLightbox && window.elLightbox.classList.contains('show')) return;
            if (!document.body.classList.contains('canvas-tabs-hidden')) return;
            document.body.classList.toggle('tabs-hover-reveal', isPointerNearTabsBar(event));
        });
    }

    // === 启动时恢复上一次画布弹窗与执行逻辑 ===
    async function promptStartupRestoreIfAvailable() {
        // 1. 如果通过命令行传入了具体文件或外部已打开启动画布，跳过询问
        if (window.startupWorkspaceOpened) return;

        // 2. 检查策略偏好
        const action = getStartupRestoreAction();
        if (action === 'never') return; // 用户已勾选“不再提示”，默认直接进入空白画布

        // 3. 读取上一次关闭的画布记录
        const lastRecord = getLastClosedCanvasRecord();
        if (!lastRecord || !lastRecord.filePath) return;

        // 4. 若配置为“总是自动恢复”
        if (action === 'always') {
            restoreLastClosedCanvas(lastRecord);
            return;
        }

        // 5. 默认 'ask' 模式：弹窗询问
        const modal = document.getElementById('startup-restore-confirm-modal');
        if (!modal) return;

        const titleEl = document.getElementById('startup-restore-file-name');
        const timeEl = document.getElementById('startup-restore-file-time');
        const pathEl = document.getElementById('startup-restore-file-path');
        const checkEl = document.getElementById('startup-restore-dont-ask-check');

        if (titleEl) titleEl.textContent = lastRecord.title || '上一次的画布';
        if (timeEl && lastRecord.timestamp) {
            const d = new Date(lastRecord.timestamp);
            const timeStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
            timeEl.textContent = `关闭于 ${timeStr}`;
        } else if (timeEl) {
            timeEl.textContent = '';
        }

        if (pathEl && lastRecord.filePath) {
            pathEl.textContent = lastRecord.filePath;
            pathEl.style.display = 'block';
        } else if (pathEl) {
            pathEl.style.display = 'none';
        }

        if (checkEl) checkEl.checked = false;

        modal.classList.add('show');
    }

    async function restoreLastClosedCanvas(record) {
        if (!record || !record.filePath) return;
        try {
            if (typeof openNativePathInNewTab === 'function') {
                syncActiveFromGlobals();
                const initialBlankTab = (tabs.length === 1 && isInitialBlankTab(tabs[0]))
                    ? tabs[0].id
                    : null;

                const newTab = await openNativePathInNewTab(record.filePath, record.title || '', {
                    size: record.size || 0,
                    suppressImportToast: true
                });
                if (newTab && initialBlankTab) {
                    const blankTab = tabs.find(t => t.id === initialBlankTab);
                    if (blankTab) releaseTabResourceUrls(blankTab);
                    tabs = tabs.filter(t => t.id !== initialBlankTab);
                    renderTabs();
                }
                if (typeof window.showToast === 'function') {
                    window.showToast(`✅ 已恢复上一次画布「${record.title || ''}」`);
                }
                return;
            }
        } catch (err) {
            console.warn('[workspace-tabs] 恢复上一次画布失败:', err);
            if (typeof window.showToast === 'function') {
                window.showToast('无法自动恢复画布，请手动打开：' + (err.message || err));
            }
        }
    }

    window.closeStartupRestoreConfirmModal = function(action) {
        const modal = document.getElementById('startup-restore-confirm-modal');
        const checkEl = document.getElementById('startup-restore-dont-ask-check');
        const dontAskAgain = checkEl ? checkEl.checked : false;

        if (dontAskAgain) {
            setStartupRestoreAction('never');
            if (typeof window.showToast === 'function') {
                window.showToast('已设为不再提示，下次启动默认打开空白画布');
            }
        }

        if (modal) modal.classList.remove('show');

        if (action === 'restore') {
            const lastRecord = getLastClosedCanvasRecord();
            if (lastRecord) {
                restoreLastClosedCanvas(lastRecord);
            }
        }
    };

    document.addEventListener('DOMContentLoaded', () => {
        bindTabsUi();
        if (!tabs.length) {
            createTab({
                title: window.currentCanvasFileName || '未命名画布',
                snapshot: captureGlobals()
            });
        }
        renderTabs();
        setTimeout(promptStartupRestoreIfAvailable, 400);
    });

    window.canvasTabs = {
        createTab,
        switchToTab,
        closeTab,
        closeCurrentTabOrApp,
        getActiveTab,
        syncActiveFromGlobals,
        openWorkspaceSourceInNewTab,
        openFileInNewTab,
        openNativePathInNewTab,
        updateActiveFileInfo,
        setTabsHidden,
        toggleTabsBar: toggleCanvasTabsBar,
        showTabsBar: showCanvasTabsBar,
        updateTabsToggleButton,
        getLastClosedCanvasRecord,
        updateLastClosedCanvasRecord,
        getStartupRestoreAction,
        setStartupRestoreAction,
        promptStartupRestoreIfAvailable
    };
    window.closeCurrentTabOrApp = closeCurrentTabOrApp;
    window.toggleCanvasTabsBar = toggleCanvasTabsBar;
    window.showCanvasTabsBar = showCanvasTabsBar;
    window.openKagyvFileInNewTab = openFileInNewTab;
    window.openKagyvFileFromNativePath = openNativePathInNewTab;
    window.updateActiveCanvasTabFileInfo = updateActiveFileInfo;
    window.resolveTabCloseConfirm = resolveTabCloseConfirm;
    window.getLastClosedCanvasRecord = getLastClosedCanvasRecord;
    window.updateLastClosedCanvasRecord = updateLastClosedCanvasRecord;
    window.getStartupRestoreAction = getStartupRestoreAction;
    window.setStartupRestoreAction = setStartupRestoreAction;
    window.promptStartupRestoreIfAvailable = promptStartupRestoreIfAvailable;

    // 标签页关闭确认弹窗及启动恢复弹窗快捷键绑定
    window.addEventListener('keydown', event => {
        const restoreModal = document.getElementById('startup-restore-confirm-modal');
        if (restoreModal && restoreModal.classList.contains('show')) {
            if (event.isComposing) return;
            const active = document.activeElement;
            const isEditing = active && (active.tagName === 'INPUT' && active.type !== 'checkbox');
            if (isEditing) return;

            if (event.key === 'Escape' || event.key.toLowerCase() === 'n') {
                event.preventDefault();
                window.closeStartupRestoreConfirmModal('cancel');
                return;
            }
            if (event.key === 'Enter' || event.key.toLowerCase() === 'y') {
                event.preventDefault();
                window.closeStartupRestoreConfirmModal('restore');
                return;
            }
        }

        const modal = document.getElementById('tab-close-confirm-modal');
        if (!modal || !modal.classList.contains('show')) return;
        if (event.isComposing) return;

        // 防御输入框输入
        const active = document.activeElement;
        const isEditing = active && (
            active.tagName === 'INPUT' || 
            (active.tagName === 'TEXTAREA' && !active.readOnly) ||
            active.isContentEditable
        );
        if (isEditing) return;

        if (event.key === 'Escape') {
            event.preventDefault();
            resolveTabCloseConfirm('cancel');
            return;
        }
        if (event.key === 'Enter') {
            if (active && modal.contains(active) && active.tagName === 'BUTTON' && !active.classList.contains('btn-primary')) {
                return;
            }
            event.preventDefault();
            resolveTabCloseConfirm('save');
            return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            resolveTabCloseConfirm('save');
            return;
        }
        if (event.key.toLowerCase() === 'y') {
            event.preventDefault();
            resolveTabCloseConfirm('save');
            return;
        }
        if (event.key.toLowerCase() === 'n') {
            event.preventDefault();
            resolveTabCloseConfirm('discard');
            return;
        }
    });
})();
