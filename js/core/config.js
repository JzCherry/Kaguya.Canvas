// === 配置对象初始化 ===
window.aiConfig = {
    apiType: localStorage.getItem('ai_apitype') || 'openai',
    apiKey: localStorage.getItem('ai_apikey') || '',
    baseUrl: localStorage.getItem('ai_baseurl') || '',
    defaultModel: localStorage.getItem('ai_default_model') || localStorage.getItem('ai_defaultmodel') || 'gemini-3-pro-image',
    newApiUserId: localStorage.getItem('sys_new_api_user_id') || localStorage.getItem('ai_new_api_user_id') || '',
    newApiSystemToken: localStorage.getItem('sys_new_api_system_token') || localStorage.getItem('ai_new_api_system_token') || ''
};

window.AI_CONFIG_STORAGE_KEYS = {
    apiType: 'ai_apitype',
    apiKey: 'ai_apikey',
    baseUrl: 'ai_baseurl',
    defaultModel: 'ai_default_model',
    newApiUserId: 'sys_new_api_user_id',
    newApiSystemToken: 'sys_new_api_system_token'
};

const migratedTempDirectory = localStorage.getItem('sys_temp_directory') || localStorage.getItem('sys_photoshop_cache_path') || '';

window.storageConfig = {
    cachePath: localStorage.getItem('sys_path_cache') || 'okay',
    autoDownload: localStorage.getItem('sys_auto_download') === 'true',
    manualDownloadPath: localStorage.getItem('sys_manual_download_path') || '',
    autoDownloadPath: localStorage.getItem('sys_auto_download_path') || '',
    mainDataDirectory: localStorage.getItem('sys_main_data_directory') || '',
    tempDirectory: migratedTempDirectory,
    mode: localStorage.getItem('sys_storage_mode') || 'ask',
    webdavUrl: localStorage.getItem('sys_webdav_url') || '',
    webdavUser: localStorage.getItem('sys_webdav_user') || '',
    webdavPass: localStorage.getItem('sys_webdav_pass') || '',
    webdavFile: localStorage.getItem('sys_webdav_file') || 'kaguyav-canvas-config-v2.json'
};

const _oldSansPath = localStorage.getItem('sys_font_sans_path') || '';
const _defaultSource = _oldSansPath ? 'file' : 'system';

// 获取旧版的单一字体配置
const _oldSource = localStorage.getItem('sys_font_source') || _defaultSource;
const _oldFamily = localStorage.getItem('sys_font_family') || 'MiSans VF';
const _oldFilePath = localStorage.getItem('sys_font_file_path') || _oldSansPath || '';

// 获取中英文双字体配置
let _sourceZh = localStorage.getItem('sys_font_source_zh');
let _familyZh = localStorage.getItem('sys_font_family_zh');
let _filePathZh = localStorage.getItem('sys_font_file_path_zh');

let _sourceEn = localStorage.getItem('sys_font_source_en');
let _familyEn = localStorage.getItem('sys_font_family_en');
let _filePathEn = localStorage.getItem('sys_font_file_path_en');

// 兼容逻辑：如果都没有，则回退到以前的默认设置
if (_sourceZh === null && _familyZh === null && _filePathZh === null) {
    _sourceZh = _oldSource;
    _familyZh = _oldFamily;
    _filePathZh = _oldFilePath;
}
if (_sourceEn === null && _familyEn === null && _filePathEn === null) {
    _sourceEn = 'system';
    _familyEn = 'PT Serif';
    _filePathEn = '';
}

window.appSettings = {
    parallelNodeAutoChain: localStorage.getItem('sys_parallel_node_auto_chain') !== 'false',
    generationNotifications: localStorage.getItem('sys_generation_notifications') !== 'false',
    blankLineEnterGenerate: localStorage.getItem('sys_blank_line_enter_generate') === 'true',
    photoshopControls: localStorage.getItem('sys_photoshop_controls') === 'true',
    openPhotoshopAfterImport: localStorage.getItem('sys_open_photoshop_after_import') !== 'false',
    fixedCanvasBackground: localStorage.getItem('sys_fixed_canvas_background') === 'true',
    aiParamWheelCycle: localStorage.getItem('sys_ai_param_wheel_cycle') === 'true',
    generationWaitEnabled: localStorage.getItem('sys_generation_wait_enabled') !== 'false',
    generationWaitTime: parseInt(localStorage.getItem('sys_generation_wait_time') || '3', 10),
    previewRegenerateRequireHotkey: localStorage.getItem('sys_preview_regenerate_require_hotkey') !== 'false',
    previewRegenerateHotkey: localStorage.getItem('sys_preview_regenerate_hotkey') ?? 'Shift',
    focusRequireHotkey: localStorage.getItem('sys_focus_require_hotkey') !== 'false',
    focusHotkey: localStorage.getItem('sys_focus_hotkey') ?? 'Shift',
    confirmImageReplaceOnImport: localStorage.getItem('sys_confirm_image_replace_on_import') !== 'false',
    showShortcutTips: localStorage.getItem('sys_show_shortcut_tips') === 'true',
    canvasImageQuality: localStorage.getItem('sys_canvas_image_quality') || '800',
    connectionStyle: localStorage.getItem('sys_connection_style') || 'bezier',
    historySidebarMode: localStorage.getItem('sys_history_sidebar_mode') || 'autohide',
    startupRestoreMode: localStorage.getItem('sys_startup_restore_action') || 'ask',
    
    // 双字体配置
    fontSourceZh: _sourceZh || 'system',
    fontFamilyZh: _familyZh || 'MiSans VF',
    fontFilePathZh: _filePathZh || '',
    fontSourceEn: _sourceEn || 'system',
    fontFamilyEn: _familyEn || 'PT Serif',
    fontFilePathEn: _filePathEn || '',
    
    fontWeight: localStorage.getItem('sys_font_weight') || localStorage.getItem('sys_font_sans_weight') || '600',
    shortcuts: {},
    debugMode: localStorage.getItem('sys_debug_mode') === 'true',
    
    // 参考图上传图床配置
    refImageMode: localStorage.getItem('sys_ref_image_mode') || 'base64',
    imgbbApiKey: localStorage.getItem('sys_imgbb_apikey') || '',
    comflyApiKey: localStorage.getItem('sys_comfly_apikey') || '',
    v1filesEndpoint: localStorage.getItem('sys_v1files_endpoint') || '',
    v1filesApiKey: localStorage.getItem('sys_v1files_apikey') || '',
    
    // 历史记录保存张数
    maxHistoryImages: parseInt(localStorage.getItem('sys_max_history_images') || '300', 10)
};

window.nativeBridge = (function createNativeBridge() {
    let requestSeq = 0;
    const pending = {};

    function isAvailable() {
        return !!(window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function');
    }

    function request(type, payload = {}, options = {}) {
        if (!isAvailable()) {
            return Promise.reject(new Error('nativeBridge is not available'));
        }
        const requestId = `native_${Date.now()}_${++requestSeq}`;
        return new Promise((resolve, reject) => {
            const rawTimeout = options.timeoutMs !== undefined
                ? options.timeoutMs
                : (payload.timeoutMs !== undefined ? payload.timeoutMs : 30000);
            const requestedTimeoutMs = Number(rawTimeout);
            const hasTimeout = Number.isFinite(requestedTimeoutMs) && requestedTimeoutMs > 0;
            const timer = hasTimeout
                ? setTimeout(() => {
                    delete pending[requestId];
                    reject(new Error(`request timeout: ${type}`));
                }, requestedTimeoutMs)
                : null;
            pending[requestId] = { resolve, reject, timer };
            window.chrome.webview.postMessage({ type, requestId, ...payload });
        });
    }

    function onMessage(jsonString) {
        try {
            let data = {};
            if (typeof jsonString === 'string') {
                data = JSON.parse(jsonString);
            } else {
                data = jsonString || {};
            }
            const seq = data.seq || data.requestId;
            if (seq && pending[seq]) {
                const current = pending[seq];
                clearTimeout(current.timer);
                delete pending[seq];
                if (data.error) {
                    current.reject(new Error(data.error));
                } else {
                    current.resolve(data.result !== undefined ? data.result : (data.payload || {}));
                }
            }
        } catch (e) {
            console.error('onNativeBridgeMessage parse error', e);
        }
    }

    const eventListeners = {};

    function on(eventName, handler) {
        if (!eventName || typeof handler !== 'function') return () => {};
        if (!eventListeners[eventName]) eventListeners[eventName] = [];
        eventListeners[eventName].push(handler);
        return () => off(eventName, handler);
    }

    function off(eventName, handler) {
        if (!eventName || !eventListeners[eventName]) return;
        if (!handler) {
            delete eventListeners[eventName];
            return;
        }
        eventListeners[eventName] = eventListeners[eventName].filter(h => h !== handler);
    }

    if (isAvailable()) {
        window.chrome.webview.addEventListener('message', event => {
            try {
                let data = event.data || {};
                if (typeof data === 'string') {
                    try {
                        data = JSON.parse(data);
                    } catch (e) {}
                }
                if (data.type === 'nativeEvent' && data.eventName) {
                    const list = eventListeners[data.eventName];
                    if (Array.isArray(list)) {
                        list.forEach(handler => {
                            try { handler(data.payload); } catch (e) { console.error('nativeEvent handler error', e); }
                        });
                    }
                    return;
                }
                if (data.type === 'nativeResponse' && data.requestId && pending[data.requestId]) {
                    const current = pending[data.requestId];
                    clearTimeout(current.timer);
                    delete pending[data.requestId];
                    if (data.ok) {
                        current.resolve(data.payload || {});
                    } else {
                        current.reject(new Error(data.error || '本地文件接口执行失败'));
                    }
                    return;
                }
                // 兼容可能存在的带 seq / result 的旧格式
                const seq = data.seq || data.requestId;
                if (seq && pending[seq]) {
                    const current = pending[seq];
                    clearTimeout(current.timer);
                    delete pending[seq];
                    if (data.error) {
                        current.reject(new Error(data.error));
                    } else {
                        current.resolve(data.result !== undefined ? data.result : (data.payload || {}));
                    }
                }
            } catch (err) {
                console.error('nativeBridge message listener error', err);
            }
        });
    }

    window.onNativeBridgeMessage = onMessage;

    return { isAvailable, request, on, off };
})();

window.syncDebugModeClass = function syncDebugModeClass() {
    document.documentElement.classList.toggle('debug-mode', !!(window.appSettings && window.appSettings.debugMode));
};

syncDebugModeClass();

window.persistAppSettings = function persistAppSettings() {
    safeLocalStorageSet('sys_parallel_node_auto_chain', String(window.appSettings.parallelNodeAutoChain !== false));
    safeLocalStorageSet('sys_generation_notifications', String(!!window.appSettings.generationNotifications));
    safeLocalStorageSet('sys_blank_line_enter_generate', String(window.appSettings.blankLineEnterGenerate !== false));
    safeLocalStorageSet('sys_photoshop_controls', String(!!window.appSettings.photoshopControls));
    safeLocalStorageSet('sys_open_photoshop_after_import', String(!!window.appSettings.openPhotoshopAfterImport));
    safeLocalStorageSet('sys_fixed_canvas_background', String(window.appSettings.fixedCanvasBackground !== false));
    safeLocalStorageSet('sys_ai_param_wheel_cycle', String(!!window.appSettings.aiParamWheelCycle));
    safeLocalStorageSet('sys_generation_wait_enabled', String(window.appSettings.generationWaitEnabled !== false));
    safeLocalStorageSet('sys_generation_wait_time', String(window.appSettings.generationWaitTime ?? 3));
    safeLocalStorageSet('sys_preview_regenerate_require_hotkey', String(!!window.appSettings.previewRegenerateRequireHotkey));
    safeLocalStorageSet('sys_preview_regenerate_hotkey', window.appSettings.previewRegenerateHotkey ?? '');
    safeLocalStorageSet('sys_focus_require_hotkey', String(!!window.appSettings.focusRequireHotkey));
    safeLocalStorageSet('sys_focus_hotkey', window.appSettings.focusHotkey ?? '');
    safeLocalStorageSet('sys_confirm_image_replace_on_import', String(window.appSettings.confirmImageReplaceOnImport !== false));
    safeLocalStorageSet('sys_show_shortcut_tips', String(window.appSettings.showShortcutTips !== false));
    safeLocalStorageSet('sys_canvas_image_quality', window.appSettings.canvasImageQuality || '420');
    safeLocalStorageSet('sys_connection_style', window.appSettings.connectionStyle || 'bezier');
    safeLocalStorageSet('sys_history_sidebar_mode', window.appSettings.historySidebarMode || 'autohide');
    safeLocalStorageSet('sys_startup_restore_action', window.appSettings.startupRestoreMode || 'ask');
    
    // 双字体持久化
    safeLocalStorageSet('sys_font_source_zh', window.appSettings.fontSourceZh || 'system');
    safeLocalStorageSet('sys_font_family_zh', window.appSettings.fontFamilyZh || 'Microsoft YaHei');
    safeLocalStorageSet('sys_font_file_path_zh', window.appSettings.fontFilePathZh || '');
    safeLocalStorageSet('sys_font_source_en', window.appSettings.fontSourceEn || 'system');
    safeLocalStorageSet('sys_font_family_en', window.appSettings.fontFamilyEn || 'Segoe UI');
    safeLocalStorageSet('sys_font_file_path_en', window.appSettings.fontFilePathEn || '');
    
    safeLocalStorageSet('sys_font_weight', window.appSettings.fontWeight || '400');
    if (typeof saveShortcutMap === 'function') saveShortcutMap(window.appSettings.shortcuts || {});
    safeLocalStorageSet('sys_debug_mode', String(!!window.appSettings.debugMode));
    
    // 参考图上传图床配置持久化
    safeLocalStorageSet('sys_ref_image_mode', window.appSettings.refImageMode || 'base64');
    safeLocalStorageSet('sys_imgbb_apikey', window.appSettings.imgbbApiKey || '');
    safeLocalStorageSet('sys_comfly_apikey', window.appSettings.comflyApiKey || '');
    safeLocalStorageSet('sys_v1files_endpoint', window.appSettings.v1filesEndpoint || '');
    safeLocalStorageSet('sys_v1files_apikey', window.appSettings.v1filesApiKey || '');
    
    // 历史记录保存张数持久化
    safeLocalStorageSet('sys_max_history_images', String(window.appSettings.maxHistoryImages ?? 100));
};

window.readAppSettingsFromForm = function readAppSettingsFromForm() {
    const parallelNodeAutoChainEl = document.getElementById('cfg-parallel-node-auto-chain');
    const notificationEl = document.getElementById('cfg-generation-notifications');
    const blankLineEl = document.getElementById('cfg-blank-line-enter-generate');
    const photoshopControlsEl = document.getElementById('cfg-photoshop-controls');
    const openPhotoshopAfterImportEl = document.getElementById('cfg-open-photoshop-after-import');
    const fixedCanvasBackgroundEl = document.getElementById('cfg-fixed-canvas-background');
    const aiParamWheelCycleEl = document.getElementById('cfg-ai-param-wheel-cycle');
    const previewRegenerateRequireHotkeyEl = document.getElementById('cfg-preview-regenerate-require-hotkey');
    const previewRegenerateHotkeyEl = document.getElementById('cfg-preview-regenerate-hotkey');
    const confirmImageReplaceEl = document.getElementById('cfg-confirm-image-replace-on-import');
    const showShortcutTipsEl = document.getElementById('cfg-show-shortcut-tips');
    const canvasImageQualityEl = document.getElementById('cfg-canvas-image-quality');
    const debugModeEl = document.getElementById('cfg-debug-mode');
    if (parallelNodeAutoChainEl) {
        window.appSettings.parallelNodeAutoChain = parallelNodeAutoChainEl.checked;
    }
    if (notificationEl) {
        window.appSettings.generationNotifications = notificationEl.checked;
    }
    if (blankLineEl) {
        window.appSettings.blankLineEnterGenerate = blankLineEl.checked;
    }
    if (photoshopControlsEl) {
        window.appSettings.photoshopControls = photoshopControlsEl.checked;
    }
    if (openPhotoshopAfterImportEl) {
        window.appSettings.openPhotoshopAfterImport = openPhotoshopAfterImportEl.checked;
    }
    if (fixedCanvasBackgroundEl) {
        window.appSettings.fixedCanvasBackground = fixedCanvasBackgroundEl.checked;
    }
    if (aiParamWheelCycleEl) {
        window.appSettings.aiParamWheelCycle = aiParamWheelCycleEl.checked;
    }
    if (showShortcutTipsEl) {
        window.appSettings.showShortcutTips = showShortcutTipsEl.checked;
    }
    const generationWaitEnabledEl = document.getElementById('cfg-generation-wait-enabled');
    const generationWaitTimeEl = document.getElementById('cfg-generation-wait-time');
    if (generationWaitEnabledEl) {
        window.appSettings.generationWaitEnabled = generationWaitEnabledEl.checked;
    }
    if (generationWaitTimeEl) {
        let val = parseInt(generationWaitTimeEl.value, 10);
        if (isNaN(val) || val < 1) val = 1;
        if (val > 60) val = 60;
        window.appSettings.generationWaitTime = val;
    }
    const previewModeSelectEl = document.getElementById('cfg-preview-regenerate-mode-select');
    if (previewModeSelectEl) {
        window.appSettings.previewRegenerateRequireHotkey = (previewModeSelectEl.value === 'hotkey');
        window.previewRegenerateRequireHotkeyDraft = window.appSettings.previewRegenerateRequireHotkey;
    } else if (window.previewRegenerateRequireHotkeyDraft !== undefined) {
        window.appSettings.previewRegenerateRequireHotkey = window.previewRegenerateRequireHotkeyDraft;
    } else if (previewRegenerateRequireHotkeyEl) {
        window.appSettings.previewRegenerateRequireHotkey = previewRegenerateRequireHotkeyEl.checked;
    }
    if (window.previewRegenerateHotkeyDraft !== undefined) {
        window.appSettings.previewRegenerateHotkey = window.previewRegenerateHotkeyDraft;
    } else if (previewRegenerateHotkeyEl) {
        window.appSettings.previewRegenerateHotkey = previewRegenerateHotkeyEl.value.trim();
    }
    const focusRequireHotkeyEl = document.getElementById('cfg-focus-require-hotkey');
    const focusHotkeyEl = document.getElementById('cfg-focus-hotkey');
    if (window.focusRequireHotkeyDraft !== undefined) {
        window.appSettings.focusRequireHotkey = window.focusRequireHotkeyDraft;
    } else if (focusRequireHotkeyEl) {
        window.appSettings.focusRequireHotkey = focusRequireHotkeyEl.checked;
    }
    if (window.focusHotkeyDraft !== undefined) {
        window.appSettings.focusHotkey = window.focusHotkeyDraft;
    } else if (focusHotkeyEl) {
        window.appSettings.focusHotkey = focusHotkeyEl.value.trim();
    }
    if (confirmImageReplaceEl) {
        window.appSettings.confirmImageReplaceOnImport = confirmImageReplaceEl.checked;
    }
    if (canvasImageQualityEl) {
        window.appSettings.canvasImageQuality = canvasImageQualityEl.value;
        window.CANVAS_PREVIEW_IMAGE_SIZE = window.appSettings.canvasImageQuality === 'original' ? 99999 : (Number(window.appSettings.canvasImageQuality) || 420);
    }
    if (typeof readShortcutSettingsFromForm === 'function') {
        window.appSettings.shortcuts = readShortcutSettingsFromForm();
    }
    if (debugModeEl) {
        window.appSettings.debugMode = debugModeEl.checked;
    }
    const maxHistoryImagesEl = document.getElementById('cfg-max-history-images');
    if (maxHistoryImagesEl) {
        let val = parseInt(maxHistoryImagesEl.value, 10);
        if (isNaN(val)) val = 100;
        val = Math.max(0, Math.min(5000, val));
        window.appSettings.maxHistoryImages = val;
    }
    
    // 双字体表单读取
    const fontSourceZhEl = document.getElementById('cfg-font-source-zh');
    const fontFamilyZhEl = document.getElementById('cfg-font-family-zh');
    const fontFilePathZhEl = document.getElementById('cfg-font-file-path-zh');
    const fontSourceEnEl = document.getElementById('cfg-font-source-en');
    const fontFamilyEnEl = document.getElementById('cfg-font-family-en');
    const fontFilePathEnEl = document.getElementById('cfg-font-file-path-en');
    const fontWeightEl = document.getElementById('cfg-font-weight');
    
    if (fontSourceZhEl) {
        window.appSettings.fontSourceZh = fontSourceZhEl.value;
    }
    if (fontFamilyZhEl) {
        window.appSettings.fontFamilyZh = fontFamilyZhEl.value.trim();
    }
    if (fontFilePathZhEl) {
        window.appSettings.fontFilePathZh = fontFilePathZhEl.value.trim();
    }
    if (fontSourceEnEl) {
        window.appSettings.fontSourceEn = fontSourceEnEl.value;
    }
    if (fontFamilyEnEl) {
        window.appSettings.fontFamilyEn = fontFamilyEnEl.value.trim();
    }
    if (fontFilePathEnEl) {
        window.appSettings.fontFilePathEn = fontFilePathEnEl.value.trim();
    }
    if (fontWeightEl) {
        window.appSettings.fontWeight = fontWeightEl.value;
    }
    
    // 读取参考图上传配置
    const refImageModeEl = document.getElementById('cfg-ref-image-mode');
    const imgbbApiKeyEl = document.getElementById('cfg-imgbb-apikey');
    if (refImageModeEl) {
        window.appSettings.refImageMode = refImageModeEl.value;
    }
    if (imgbbApiKeyEl) {
        window.appSettings.imgbbApiKey = imgbbApiKeyEl.value.trim();
    }
    const comflyApiKeyEl = document.getElementById('cfg-comfly-apikey');
    if (comflyApiKeyEl) {
        window.appSettings.comflyApiKey = comflyApiKeyEl.value.trim();
    }
    
    // 读取连线形状配置
    const connectionStyleEl = document.getElementById('cfg-connection-style');
    if (connectionStyleEl) {
        const prevStyle = window.appSettings.connectionStyle;
        window.appSettings.connectionStyle = connectionStyleEl.value;
        if (prevStyle !== window.appSettings.connectionStyle && typeof renderEdges === 'function') {
            renderEdges();
        }
    }
    
    // 读取历史记录侧栏模式配置
    const historySidebarModeEl = document.getElementById('cfg-history-sidebar-mode');
    if (historySidebarModeEl) {
        const prevMode = window.appSettings.historySidebarMode;
        window.appSettings.historySidebarMode = historySidebarModeEl.value;
        if (prevMode !== window.appSettings.historySidebarMode && typeof setHistoryDisplayMode === 'function') {
            setHistoryDisplayMode(window.appSettings.historySidebarMode, { persist: false, toast: false });
        }
    }
    
    // 读取启动时恢复上一次画布模式配置
    const startupRestoreModeEl = document.getElementById('cfg-startup-restore-mode');
    if (startupRestoreModeEl) {
        window.appSettings.startupRestoreMode = startupRestoreModeEl.value || 'ask';
        safeLocalStorageSet('sys_startup_restore_action', window.appSettings.startupRestoreMode);
    }
    
    syncDebugModeClass();
    if (typeof updatePreviewRegenerateHotkeyState === 'function') updatePreviewRegenerateHotkeyState();
    if (typeof updateCanvasBackgroundPosition === 'function') updateCanvasBackgroundPosition();
    if (typeof updateFontPreview === 'function') updateFontPreview();
    if (typeof updateShortcutTips === 'function') updateShortcutTips();
};

window.fillAppSettingsForm = function fillAppSettingsForm() {
    const parallelNodeAutoChainEl = document.getElementById('cfg-parallel-node-auto-chain');
    const notificationEl = document.getElementById('cfg-generation-notifications');
    const blankLineEl = document.getElementById('cfg-blank-line-enter-generate');
    const photoshopControlsEl = document.getElementById('cfg-photoshop-controls');
    const openPhotoshopAfterImportEl = document.getElementById('cfg-open-photoshop-after-import');
    const fixedCanvasBackgroundEl = document.getElementById('cfg-fixed-canvas-background');
    const aiParamWheelCycleEl = document.getElementById('cfg-ai-param-wheel-cycle');
    const previewRegenerateRequireHotkeyEl = document.getElementById('cfg-preview-regenerate-require-hotkey');
    const previewRegenerateHotkeyEl = document.getElementById('cfg-preview-regenerate-hotkey');
    const confirmImageReplaceEl = document.getElementById('cfg-confirm-image-replace-on-import');
    const showShortcutTipsEl = document.getElementById('cfg-show-shortcut-tips');
    const canvasImageQualityEl = document.getElementById('cfg-canvas-image-quality');
    const debugModeEl = document.getElementById('cfg-debug-mode');
    if (parallelNodeAutoChainEl) {
        parallelNodeAutoChainEl.checked = window.appSettings.parallelNodeAutoChain !== false;
    }
    if (notificationEl) {
        notificationEl.checked = !!window.appSettings.generationNotifications;
    }
    if (blankLineEl) {
        blankLineEl.checked = window.appSettings.blankLineEnterGenerate !== false;
    }
    if (photoshopControlsEl) {
        photoshopControlsEl.checked = !!window.appSettings.photoshopControls;
    }
    if (openPhotoshopAfterImportEl) {
        openPhotoshopAfterImportEl.checked = !!window.appSettings.openPhotoshopAfterImport;
    }
    if (fixedCanvasBackgroundEl) {
        fixedCanvasBackgroundEl.checked = window.appSettings.fixedCanvasBackground !== false;
    }
    if (aiParamWheelCycleEl) {
        aiParamWheelCycleEl.checked = !!window.appSettings.aiParamWheelCycle;
    }
    if (showShortcutTipsEl) {
        showShortcutTipsEl.checked = window.appSettings.showShortcutTips !== false;
    }
    const generationWaitEnabledEl = document.getElementById('cfg-generation-wait-enabled');
    const generationWaitTimeEl = document.getElementById('cfg-generation-wait-time');
    if (generationWaitEnabledEl) {
        generationWaitEnabledEl.checked = window.appSettings.generationWaitEnabled !== false;
    }
    if (generationWaitTimeEl) {
        generationWaitTimeEl.value = window.appSettings.generationWaitTime ?? 3;
    }
    const previewModeSelectEl = document.getElementById('cfg-preview-regenerate-mode-select');
    if (previewModeSelectEl) {
        previewModeSelectEl.value = window.appSettings.previewRegenerateRequireHotkey ? 'hotkey' : 'hover';
    }
    if (previewRegenerateRequireHotkeyEl) {
        previewRegenerateRequireHotkeyEl.checked = !!window.appSettings.previewRegenerateRequireHotkey;
    }
    if (previewRegenerateHotkeyEl) {
        previewRegenerateHotkeyEl.value = window.appSettings.previewRegenerateHotkey ?? 'Shift';
    }
    const focusRequireHotkeyEl = document.getElementById('cfg-focus-require-hotkey');
    const focusHotkeyEl = document.getElementById('cfg-focus-hotkey');
    if (focusRequireHotkeyEl) {
        focusRequireHotkeyEl.checked = !!window.appSettings.focusRequireHotkey;
    }
    if (focusHotkeyEl) {
        focusHotkeyEl.value = window.appSettings.focusHotkey ?? 'Shift';
    }
    if (confirmImageReplaceEl) {
        confirmImageReplaceEl.checked = window.appSettings.confirmImageReplaceOnImport !== false;
    }
    if (canvasImageQualityEl) {
        canvasImageQualityEl.value = window.appSettings.canvasImageQuality || '420';
    }
    const connectionStyleEl = document.getElementById('cfg-connection-style');
    if (connectionStyleEl) {
        connectionStyleEl.value = window.appSettings.connectionStyle || 'bezier';
    }
    const historySidebarModeEl = document.getElementById('cfg-history-sidebar-mode');
    if (historySidebarModeEl) {
        historySidebarModeEl.value = window.appSettings.historySidebarMode || 'autohide';
    }
    window.previewRegenerateRequireHotkeyDraft = window.appSettings.previewRegenerateRequireHotkey;
    window.previewRegenerateHotkeyDraft = window.appSettings.previewRegenerateHotkey;
    window.focusRequireHotkeyDraft = window.appSettings.focusRequireHotkey;
    window.focusHotkeyDraft = window.appSettings.focusHotkey;
    if (typeof renderShortcutSettings === 'function') {
        window.shortcutSettingsDraft = {};
        window.appSettings.shortcuts = typeof getShortcutMap === 'function' ? getShortcutMap() : (window.appSettings.shortcuts || {});
        renderShortcutSettings();
    }
    if (debugModeEl) {
        debugModeEl.checked = !!window.appSettings.debugMode;
    }
    const maxHistoryImagesEl = document.getElementById('cfg-max-history-images');
    if (maxHistoryImagesEl) {
        maxHistoryImagesEl.value = window.appSettings.maxHistoryImages ?? 100;
    }
    // 双字体表单填充
    const fontSourceZhEl = document.getElementById('cfg-font-source-zh');
    const fontFamilyZhEl = document.getElementById('cfg-font-family-zh');
    const fontFilePathZhEl = document.getElementById('cfg-font-file-path-zh');
    const fontSourceEnEl = document.getElementById('cfg-font-source-en');
    const fontFamilyEnEl = document.getElementById('cfg-font-family-en');
    const fontFilePathEnEl = document.getElementById('cfg-font-file-path-en');
    const fontWeightEl = document.getElementById('cfg-font-weight');

    if (fontSourceZhEl) {
        fontSourceZhEl.value = window.appSettings.fontSourceZh || 'system';
    }
    if (fontFamilyZhEl) {
        fontFamilyZhEl.value = window.appSettings.fontFamilyZh || '';
    }
    if (fontFilePathZhEl) {
        fontFilePathZhEl.value = window.appSettings.fontFilePathZh || '';
    }
    if (fontSourceEnEl) {
        fontSourceEnEl.value = window.appSettings.fontSourceEn || 'system';
    }
    if (fontFamilyEnEl) {
        fontFamilyEnEl.value = window.appSettings.fontFamilyEn || '';
    }
    if (fontFilePathEnEl) {
        fontFilePathEnEl.value = window.appSettings.fontFilePathEn || '';
    }
    if (fontWeightEl) {
        fontWeightEl.value = window.appSettings.fontWeight || '400';
        if (typeof window.syncFontWeightDisplay === 'function') {
            window.syncFontWeightDisplay(fontWeightEl.value);
        }
    }
    if (typeof toggleFontSourceFields === 'function') {
        toggleFontSourceFields('zh');
        toggleFontSourceFields('en');
    }
    if (typeof updateFontPreview === 'function') {
        updateFontPreview();
    }
    
    // 填充参考图上传配置表单
    const refImageModeEl = document.getElementById('cfg-ref-image-mode');
    const imgbbApiKeyEl = document.getElementById('cfg-imgbb-apikey');
    if (refImageModeEl) {
        refImageModeEl.value = window.appSettings.refImageMode || 'base64';
    }
    if (imgbbApiKeyEl) {
        imgbbApiKeyEl.value = window.appSettings.imgbbApiKey || '';
    }
    const comflyApiKeyEl = document.getElementById('cfg-comfly-apikey');
    if (comflyApiKeyEl) {
        comflyApiKeyEl.value = window.appSettings.comflyApiKey || '';
    }

    // 填充启动时恢复上一次画布模式配置
    const startupRestoreModeEl = document.getElementById('cfg-startup-restore-mode');
    if (startupRestoreModeEl) {
        startupRestoreModeEl.value = window.appSettings.startupRestoreMode || localStorage.getItem('sys_startup_restore_action') || 'ask';
    }

    if (typeof toggleRefImageModeFields === 'function') {
        toggleRefImageModeFields();
    }
};

window.toggleRefImageModeFields = function toggleRefImageModeFields() {
    const modeEl = document.getElementById('cfg-ref-image-mode');
    const imgbbFieldsEl = document.getElementById('cfg-imgbb-fields');
    const comflyFieldsEl = document.getElementById('cfg-comfly-fields');
    if (modeEl) {
        if (imgbbFieldsEl) {
            imgbbFieldsEl.style.display = modeEl.value === 'imgbb' ? 'block' : 'none';
        }
        if (comflyFieldsEl) {
            comflyFieldsEl.style.display = modeEl.value === 'comfly' ? 'block' : 'none';
        }
    }
};

window.normalizePreviewRegenerateHotkey = function normalizePreviewRegenerateHotkey(value) {
    const key = String(value ?? '').trim();
    if (!key) return '';
    const lower = key.toLowerCase();
    if (lower === 'ctrl' || lower === 'control') return 'Control';
    if (lower === 'cmd' || lower === 'command' || lower === 'meta') return 'Meta';
    if (lower === 'shift') return 'Shift';
    if (lower === 'alt' || lower === 'option') return 'Alt';
    if (lower === 'space' || lower === '空格') return ' ';
    return key.length === 1 ? key : key;
};

window.getPreviewRegenerateHotkeyLabel = function getPreviewRegenerateHotkeyLabel(value) {
    const key = window.normalizePreviewRegenerateHotkey(value);
    if (!key) return '';
    if (key === 'Control') return 'Ctrl';
    if (key === 'Meta') return 'Meta';
    if (key === ' ') return 'Space';
    return key;
};

window.isPreviewRegenerateHotkeyPressed = function isPreviewRegenerateHotkeyPressed() {
    if (!window.appSettings || !window.appSettings.previewRegenerateRequireHotkey) return true;
    const key = window.normalizePreviewRegenerateHotkey(window.appSettings.previewRegenerateHotkey);
    if (!key) return false;
    return !!(window.pressedKeys && window.pressedKeys.has(key));
};

window.updatePreviewRegenerateHotkeyState = function updatePreviewRegenerateHotkeyState() {
    const requireHotkey = !!(window.appSettings && window.appSettings.previewRegenerateRequireHotkey);
    document.documentElement.classList.toggle('preview-regenerate-hotkey-mode', requireHotkey);
    document.documentElement.classList.toggle('preview-regenerate-hotkey-active', requireHotkey && window.isPreviewRegenerateHotkeyPressed());
};

window.updatePreviewRegenerateHotkeyState();

window.capturePreviewRegenerateHotkeyInput = function capturePreviewRegenerateHotkeyInput(event) {
    if (!event) return;
    event.preventDefault();
    const input = event.currentTarget || event.target;
    if (!input) return;
    if (event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Escape') {
        input.value = '';
        window.previewRegenerateHotkeyDraft = '';
        if (typeof saveSettings === 'function') saveSettings({ realtime: true });
        return;
    }
    const key = event.key === ' ' ? 'Space' : (window.getPreviewRegenerateHotkeyLabel(event.key) || event.key);
    input.value = key;
    window.previewRegenerateHotkeyDraft = key;
    if (typeof saveSettings === 'function') saveSettings({ realtime: true });
};

window.normalizeFocusHotkey = function normalizeFocusHotkey(value) {
    const key = String(value ?? '').trim();
    if (!key) return '';
    const lower = key.toLowerCase();
    if (lower === 'ctrl' || lower === 'control') return 'Control';
    if (lower === 'cmd' || lower === 'command' || lower === 'meta') return 'Meta';
    if (lower === 'shift') return 'Shift';
    if (lower === 'alt' || lower === 'option') return 'Alt';
    if (lower === 'space' || lower === '空格') return ' ';
    return key;
};

window.getFocusHotkeyLabel = function getFocusHotkeyLabel(value) {
    const key = window.normalizeFocusHotkey(value);
    if (!key) return '';
    if (key === 'Control') return 'Ctrl';
    if (key === 'Meta') return 'Meta';
    if (key === ' ') return 'Space';
    return key;
};

window.isFocusHotkeyPressed = function isFocusHotkeyPressed(e) {
    if (!window.appSettings || !window.appSettings.focusRequireHotkey) return true;
    const key = window.normalizeFocusHotkey(window.appSettings.focusHotkey);
    if (!key) return false;
    if (e && (e.shiftKey !== undefined || e.ctrlKey !== undefined || e.altKey !== undefined || e.metaKey !== undefined)) {
        if (key === 'Shift') return !!e.shiftKey;
        if (key === 'Control') return !!e.ctrlKey;
        if (key === 'Alt') return !!e.altKey;
        if (key === 'Meta') return !!e.metaKey;
    }
    return !!(window.pressedKeys && window.pressedKeys.has(key));
};

window.captureFocusHotkeyInput = function captureFocusHotkeyInput(event) {
    if (!event) return;
    event.preventDefault();
    const input = event.currentTarget || event.target;
    if (!input) return;
    if (event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Escape') {
        input.value = '';
        window.focusHotkeyDraft = '';
        if (typeof saveSettings === 'function') saveSettings({ realtime: true });
        return;
    }
    const key = event.key === ' ' ? 'Space' : (window.getFocusHotkeyLabel(event.key) || event.key);
    input.value = key;
    window.focusHotkeyDraft = key;
    if (typeof saveSettings === 'function') saveSettings({ realtime: true });
};

window.requestGenerationNotificationPermission = async function requestGenerationNotificationPermission() {
    if (window.nativeBridge && window.nativeBridge.isAvailable()) return true;
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission !== 'default') return false;
    try {
        return await Notification.requestPermission() === 'granted';
    } catch (e) {
        return false;
    }
};

window.webTabAttentionState = {
    active: false,
    title: document.title || '辉夜姬.Canvas',
    faviconHref: ''
};

window.showWebTabAttention = function showWebTabAttention() {
    if (window.nativeBridge && window.nativeBridge.isAvailable()) return;
    const state = window.webTabAttentionState;
    const favicon = document.querySelector('link[rel~="icon"]');
    if (!state.active) {
        state.title = (document.title || state.title || '辉夜姬.Canvas').replace(/^●\s*/, '');
        state.faviconHref = favicon ? favicon.getAttribute('href') || '' : '';
    }
    state.active = true;
    document.title = `● ${state.title}`;
    const dotIcon = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#102033"/><circle cx="46" cy="18" r="12" fill="#ef4444"/></svg>');
    if (favicon) {
        favicon.setAttribute('href', dotIcon);
    } else {
        const link = document.createElement('link');
        link.rel = 'icon';
        link.href = dotIcon;
        document.head.appendChild(link);
    }
};

window.clearWebTabAttention = function clearWebTabAttention() {
    const state = window.webTabAttentionState;
    if (!state.active) return;
    state.active = false;
    document.title = state.title || (document.title || '').replace(/^●\s*/, '');
    const favicon = document.querySelector('link[rel~="icon"]');
    if (favicon && state.faviconHref) favicon.setAttribute('href', state.faviconHref);
};

window.isCanvasAppFocused = function isCanvasAppFocused() {
    try {
        return !document.hidden && (typeof document.hasFocus !== 'function' || document.hasFocus());
    } catch (e) {
        return !document.hidden;
    }
};

window.notifyGenerationResult = function notifyGenerationResult(status, detail) {
    if (!window.appSettings || !window.appSettings.generationNotifications) return;
    if (window.isCanvasAppFocused && window.isCanvasAppFocused()) return;
    const detailObj = detail || {};
    const isFailed = status === 'failed';
    const title = isFailed ? '绘图失败' : (status === 'partial' ? '绘图部分完成' : '绘图完成');
    const body = detailObj.message || (isFailed ? '有绘图任务失败，请回到画布查看原因。' : '绘图任务已结束，可以回到画布查看结果。');

    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        window.nativeBridge.request('showNotification', { title, body, flash: true }, { timeoutMs: 10000 }).catch(() => {});
        return;
    }

    if (document.hidden || !document.hasFocus()) showWebTabAttention();
    if ('Notification' in window && Notification.permission === 'granted') {
        try {
            new Notification(title, { body, tag: 'kaguya-canvas-generation', renotify: true });
        } catch (e) {}
    }
};

window.stopAppAttention = function stopAppAttention() {
    clearWebTabAttention();
    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        window.nativeBridge.request('stopFlash', {}, { timeoutMs: 3000 }).catch(() => {});
    }
};

window.addEventListener('focus', () => {
    if (!document.hidden) stopAppAttention();
    try {
        const active = document.activeElement;
        const isEditing = active && (
            active.closest?.('.node-content-text') || 
            active.closest?.('.node-ai-prompt') || 
            active.closest?.('.rich-ref-editor') || 
            active.isContentEditable || 
            active.closest?.('[contenteditable="true"]') || 
            active.tagName === 'INPUT' || 
            active.tagName === 'TEXTAREA' || 
            active.tagName === 'SELECT'
        );
        if (active && !isEditing && active !== document.body && typeof active.blur === 'function') {
            active.blur();
        }
    } catch (e) {}
});
function handleAppVisibilityChange() {
    const isHidden = !!document.hidden;
    document.documentElement.classList.toggle('is-canvas-background', isHidden);
    if (document.body) {
        document.body.classList.toggle('is-canvas-background', isHidden);
    }
    if (!isHidden) {
        stopAppAttention();
    }
    window.dispatchEvent(new CustomEvent('canvas-visibility-change', {
        detail: { hidden: isHidden }
    }));
}
document.addEventListener('visibilitychange', handleAppVisibilityChange);
window.isCanvasHidden = function isCanvasHidden() {
    return !!document.hidden;
};
if (document.hidden) {
    handleAppVisibilityChange();
}

window.chooseNativeDownloadDirectory = async function chooseNativeDownloadDirectory(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        showToast('当前网页预览不支持选择本地目录，请在打包后的 exe 中使用');
        return;
    }
    try {
        const result = await window.nativeBridge.request('chooseFolder', { currentPath: input.value.trim() });
        if (result.path) {
            input.value = result.path;
            showToast('已选择保存目录');
            if (typeof refreshAppDirectoryInfo === 'function') refreshAppDirectoryInfo();
            if (typeof saveSettings === 'function') saveSettings({ realtime: true });
        }
    } catch (e) {
        if (e.message !== 'cancelled') showToast('选择目录失败：' + e.message);
    }
};

window.formatDirectorySize = function formatDirectorySize(bytes) {
    const value = Number(bytes || 0);
    if (!Number.isFinite(value) || value < 0) return '未知';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let size = value;
    let unitIndex = 0;
    while (size >= 1024 && unitIndex < units.length - 1) {
        size /= 1024;
        unitIndex++;
    }
    return `${size >= 10 || unitIndex === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unitIndex]}`;
};

window.getConfiguredDirectoryPath = function getConfiguredDirectoryPath(kind) {
    const inputId = kind === 'mainDataDirectory' ? 'cfg-main-data-directory' : 'cfg-temp-directory';
    const input = document.getElementById(inputId);
    if (input && input.value.trim()) return input.value.trim();
    return kind === 'mainDataDirectory'
        ? (storageConfig.mainDataDirectory || '')
        : (storageConfig.tempDirectory || window.__KAGUYA_TEMP_DIR__ || '');
};

window.refreshAppDirectoryInfo = async function refreshAppDirectoryInfo() {
    const mainSizeEl = document.getElementById('main-data-directory-size');
    const tempSizeEl = document.getElementById('temp-directory-size');
    if (!mainSizeEl && !tempSizeEl) return;
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        if (mainSizeEl) mainSizeEl.textContent = '大小：需在 exe 中查看';
        if (tempSizeEl) tempSizeEl.textContent = '大小：需在 exe 中查看';
        return;
    }
    if (mainSizeEl) mainSizeEl.textContent = '大小：统计中...';
    if (tempSizeEl) tempSizeEl.textContent = '大小：统计中...';
    try {
        const result = await window.nativeBridge.request('getAppDirectories', {
            mainDataDirectory: window.getConfiguredDirectoryPath('mainDataDirectory'),
            tempDirectory: window.getConfiguredDirectoryPath('tempDirectory')
        }, { timeoutMs: 120000 });
        const mainInfo = result.mainDataDirectory || {};
        const tempInfo = result.tempDirectory || {};
        const mainInput = document.getElementById('cfg-main-data-directory');
        const tempInput = document.getElementById('cfg-temp-directory');
        if (mainInput && !mainInput.value.trim() && mainInfo.path) mainInput.placeholder = `默认：${mainInfo.path}`;
        if (tempInput && !tempInput.value.trim() && tempInfo.path) tempInput.placeholder = `默认：${tempInfo.path}`;
        if (mainSizeEl) mainSizeEl.textContent = `大小：${window.formatDirectorySize(mainInfo.sizeBytes)}`;
        if (tempSizeEl) tempSizeEl.textContent = `大小：${window.formatDirectorySize(tempInfo.sizeBytes)}`;
    } catch (e) {
        if (mainSizeEl) mainSizeEl.textContent = '大小：统计失败';
        if (tempSizeEl) tempSizeEl.textContent = '大小：统计失败';
    }
};

window.openConfiguredDirectory = async function openConfiguredDirectory(kind) {
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        showToast('当前网页预览不支持打开本地目录，请在打包后的 exe 中使用');
        return;
    }
    try {
        await window.nativeBridge.request('openFolder', {
            kind,
            path: window.getConfiguredDirectoryPath(kind)
        }, { timeoutMs: 30000 });
        if (typeof refreshAppDirectoryInfo === 'function') refreshAppDirectoryInfo();
    } catch (e) {
        showToast('打开目录失败：' + (e.message || '未知错误'));
    }
};

window.migrateAppDirectory = async function migrateAppDirectory(kind) {
    const kindName = kind === 'mainDataDirectory' ? '主数据目录' : '临时文件目录';
    const inputId = kind === 'mainDataDirectory' ? 'cfg-main-data-directory' : 'cfg-temp-directory';
    const input = document.getElementById(inputId);
    const targetPath = input ? input.value.trim() : '';

    if (!targetPath) {
        showToast(`请先通过“选择”按钮或手动在输入框中填入新的【${kindName}】路径，再点击“迁移数据”`);
        return;
    }

    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        showToast('当前网页预览不支持迁移本地目录，请在打包后的 exe 中使用');
        return;
    }

    const confirmMsg = `⚠️ 确定要将【${kindName}】的现有数据直接迁移移动到新路径吗？\n\n新目标路径：${targetPath}\n\n系统将自动把旧目录中的全量文件和配置拷贝/移动到新路径，并更新系统配置。是否继续？`;
    if (typeof showCustomConfirm === 'function') {
        const ok = await showCustomConfirm(confirmMsg, '迁移数据确认');
        if (!ok) return;
    } else if (!confirm(confirmMsg)) {
        return;
    }

    showToast(`正在迁移【${kindName}】数据...`);
    try {
        const result = await window.nativeBridge.request('migrateAppDirectory', {
            kind,
            targetPath
        }, { timeoutMs: 300000 });

        if (result && result.ok) {
            if (kind === 'mainDataDirectory') {
                storageConfig.mainDataDirectory = result.path || targetPath;
                safeLocalStorageSet('sys_main_data_directory', storageConfig.mainDataDirectory);
            } else {
                storageConfig.tempDirectory = result.path || targetPath;
                safeLocalStorageSet('sys_temp_directory', storageConfig.tempDirectory);
            }
            if (input && result.path) input.value = result.path;
            showToast(`✅ 【${kindName}】数据已成功迁移至：${result.path}`);
            if (typeof refreshAppDirectoryInfo === 'function') refreshAppDirectoryInfo();
        } else {
            showToast(`❌ 数据迁移失败：${result.error || '未知错误'}`);
        }
    } catch (e) {
        showToast(`❌ 数据迁移过程出错：${e.message || e}`);
    }
};

window.blobChunkToBase64 = function blobChunkToBase64(chunk) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(new Error('读取图片分块失败'));
        reader.readAsDataURL(chunk);
    });
};

window.writeBlobToNativePath = async function writeBlobToNativePath(blob, filename, directory, options = {}) {
    let targetDir = String(directory || '').trim();
    if (!targetDir) {
        targetDir = window.getConfiguredDirectoryPath('tempDirectory') || window.__KAGUYA_TEMP_DIR__ || '';
    }
    if (!targetDir) {
        throw new Error('未配置保存目录');
    }
    const cleanDir = targetDir.replace(/[\\/]+$/, '');
    const cleanFile = String(filename || '').trim();
    const targetPath = `${cleanDir}\\${cleanFile}`;

    // 1. 优先通过本地 HTTP 直写管道，零 Base64，零内存占用，毫秒级流式直写落盘
    if (window.__KAGUYA_HTTP_PORT__ && blob instanceof Blob) {
        try {
            const fileUrl = `http://127.0.0.1:${window.__KAGUYA_HTTP_PORT__}/local-file/write?path=${encodeURIComponent(targetPath)}`;
            const response = await fetch(fileUrl, {
                method: 'POST',
                headers: { 'X-Kaguya-Token': window.__KAGUYA_HTTP_TOKEN__ || '' },
                body: blob
            });
            if (response.ok) {
                const resJson = await response.json();
                return resJson || { ok: true, path: targetPath, name: cleanFile, size: blob.size };
            }
        } catch (httpErr) {
            console.warn('[writeBlobToNativePath] HTTP 直写失败，降级走 RPC:', httpErr);
        }
    }

    // 2. 降级走原生 RPC 分块写入
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        throw new Error('当前环境不支持本地文件接口');
    }
    const chunkSize = Math.max(256 * 1024, Number(options.chunkSize || 1024 * 1024));
    const timeoutMs = Number(options.timeoutMs || 120000);
    let beginResult;
    try {
        beginResult = await window.nativeBridge.request('beginBinaryFileWrite', {
            directory: cleanDir,
            filename: cleanFile
        }, { timeoutMs });
    } catch (e) {
        const dataBase64 = await window.blobChunkToBase64(blob);
        return window.nativeBridge.request('saveFile', {
            directory: cleanDir,
            filename: cleanFile,
            dataBase64
        }, { timeoutMs });
    }

    const sessionId = beginResult.sessionId;
    try {
        for (let offset = 0; offset < blob.size; offset += chunkSize) {
            const chunk = blob.slice(offset, Math.min(offset + chunkSize, blob.size));
            const dataBase64 = await window.blobChunkToBase64(chunk);
            await window.nativeBridge.request('appendBinaryFileChunk', {
                sessionId,
                dataBase64
            }, { timeoutMs });
        }
        return window.nativeBridge.request('endBinaryFileWrite', { sessionId }, { timeoutMs });
    } catch (e) {
        try { await window.nativeBridge.request('abortBinaryFileWrite', { sessionId }, { timeoutMs: 30000 }); } catch (abortErr) {}
        throw e;
    }
};

window.saveBlobToNativePath = async function saveBlobToNativePath(blob, filename, directory) {
    return window.writeBlobToNativePath(blob, filename, directory);
};

window.persistAiConfigValues = function persistAiConfigValues(config) {
    Object.keys(window.AI_CONFIG_STORAGE_KEYS).forEach(key => {
        if (config[key] !== undefined) {
            safeLocalStorageSet(window.AI_CONFIG_STORAGE_KEYS[key], config[key] || '');
        }
    });
};

window.readApiFormValues = function readApiFormValues() {
    return {
        apiType: document.getElementById('cfg-apitype')?.value || window.aiConfig.apiType,
        apiKey: document.getElementById('cfg-apikey')?.value.trim() || '',
        baseUrl: document.getElementById('cfg-baseurl')?.value.trim() || '',
        defaultModel: document.getElementById('cfg-default-model')?.value || window.aiConfig.defaultModel
    };
};

window.getLastAIParams = function getLastAIParams() {
    const raw = localStorage.getItem('ai_last_params');
    if (raw !== null) {
        try {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') return parsed;
        } catch(e) {}
    }
    return { ...(window.DEFAULT_LAST_AI_PARAMS || {}) };
};

window.saveLastAIParams = function saveLastAIParams(node) {
    if (!node || node.type !== 'ai') return;
    safeLocalStorageSet('ai_last_params', JSON.stringify({
        model: node.model || window.aiConfig.defaultModel,
        aspectRatio: node.aspectRatio || 'Auto',
        imageSize: node.imageSize || 'Auto',
        imageCount: node.imageCount || '1',
        imageFormat: node.imageFormat || 'png',
        transparentBg: !!node.transparentBg,
        imageBackground: node.imageBackground || 'auto',
        imageModeration: node.imageModeration || 'auto',
        generationMode: node.generationMode || 'async',
        imageQuality: node.imageQuality || 'auto',
        thinking: node.thinking || 'medium',
        grounding: node.grounding || 'off',
        reverseRefEnabled: !!node.reverseRefEnabled,
        compressRefEnabled: !!node.compressRefEnabled,
        reverseModel: node.reverseModel || '',
        reversePrompt: node.reversePrompt || window.DEFAULT_REVERSE_REF_PROMPT || '',
        width: Number(node.width) || 0,
        height: Number(node.height) || 0
    }));
};

window.loadedFontPathZh = '';
window.loadedFontPathEn = '';
window.loadedFontPathZhPreview = '';
window.loadedFontPathEnPreview = '';

window.applyCustomFonts = async function applyCustomFonts() {
    const { fontSourceZh, fontFamilyZh, fontFilePathZh, fontSourceEn, fontFamilyEn, fontFilePathEn, fontWeight } = window.appSettings;
    const root = document.documentElement;

    root.style.setProperty('--font-global-weight', fontWeight || '400');

    // 检查中英文字体是否为空以执行互借兜底逻辑
    const isZhEmpty = (fontSourceZh === 'system' && !fontFamilyZh) || (fontSourceZh === 'file' && !fontFilePathZh);
    const isEnEmpty = (fontSourceEn === 'system' && !fontFamilyEn) || (fontSourceEn === 'file' && !fontFilePathEn);

    let actualSourceZh = fontSourceZh;
    let actualFamilyZh = fontFamilyZh;
    let actualFilePathZh = fontFilePathZh;

    let actualSourceEn = fontSourceEn;
    let actualFamilyEn = fontFamilyEn;
    let actualFilePathEn = fontFilePathEn;

    if (isZhEmpty && !isEnEmpty) {
        actualSourceZh = fontSourceEn;
        actualFamilyZh = fontFamilyEn;
        actualFilePathZh = fontFilePathEn;
    } else if (isEnEmpty && !isZhEmpty) {
        actualSourceEn = fontSourceZh;
        actualFamilyEn = fontFamilyZh;
        actualFilePathEn = fontFilePathZh;
    }

    // 1. 加载中文本地字体
    if (actualSourceZh === 'file' && actualFilePathZh && window.nativeBridge && window.nativeBridge.isAvailable()) {
        if (actualFilePathZh !== window.loadedFontPathZh) {
            try {
                const res = await window.nativeBridge.request('readLocalFont', { path: actualFilePathZh });
                if (res && res.dataBase64) {
                    const fontFace = new FontFace('CustomFontZh', `url(data:${res.mimeType || 'font/ttf'};base64,${res.dataBase64})`);
                    const loadedFace = await fontFace.load();
                    document.fonts.forEach(face => {
                        if (face.family === 'CustomFontZh') document.fonts.delete(face);
                    });
                    document.fonts.add(loadedFace);
                    window.loadedFontPathZh = actualFilePathZh;
                }
            } catch (e) {
                console.warn('Failed to load custom Chinese font file:', e);
            }
        }
    }

    // 2. 加载英文本地字体
    if (actualSourceEn === 'file' && actualFilePathEn && window.nativeBridge && window.nativeBridge.isAvailable()) {
        if (actualFilePathEn !== window.loadedFontPathEn) {
            try {
                const res = await window.nativeBridge.request('readLocalFont', { path: actualFilePathEn });
                if (res && res.dataBase64) {
                    const fontFace = new FontFace('CustomFontEn', `url(data:${res.mimeType || 'font/ttf'};base64,${res.dataBase64})`);
                    const loadedFace = await fontFace.load();
                    document.fonts.forEach(face => {
                        if (face.family === 'CustomFontEn') document.fonts.delete(face);
                    });
                    document.fonts.add(loadedFace);
                    window.loadedFontPathEn = actualFilePathEn;
                }
            } catch (e) {
                console.warn('Failed to load custom English font file:', e);
            }
        }
    }

    // 3. 拼接中英文字体样式，实现中英文混排
    let zhPart = (actualSourceZh === 'system' && actualFamilyZh) ? `"${actualFamilyZh}"` : (actualSourceZh === 'file' ? '"CustomFontZh"' : '"Microsoft YaHei"');
    let enPart = (actualSourceEn === 'system' && actualFamilyEn) ? `"${actualFamilyEn}"` : (actualSourceEn === 'file' ? '"CustomFontEn"' : '"Segoe UI"');
    
    const fontValue = `${enPart}, ${zhPart}, "Microsoft YaHei", "微软雅黑", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;

    root.style.setProperty('--font-global', fontValue);
    root.style.setProperty('--font-sans', fontValue);
    root.style.setProperty('--font-serif', fontValue);
};

window.updateFontPreview = async function updateFontPreview() {
    const previewBox = document.getElementById('font-preview-box');
    if (!previewBox) return;

    const fontSourceZh = document.getElementById('cfg-font-source-zh')?.value || 'system';
    const fontFamilyZh = document.getElementById('cfg-font-family-zh')?.value || '';
    const fontFilePathZh = document.getElementById('cfg-font-file-path-zh')?.value || '';

    const fontSourceEn = document.getElementById('cfg-font-source-en')?.value || 'system';
    const fontFamilyEn = document.getElementById('cfg-font-family-en')?.value || '';
    const fontFilePathEn = document.getElementById('cfg-font-file-path-en')?.value || '';

    const fontWeight = document.getElementById('cfg-font-weight')?.value || '400';

    // 互借兜底逻辑
    const isZhEmpty = (fontSourceZh === 'system' && !fontFamilyZh) || (fontSourceZh === 'file' && !fontFilePathZh);
    const isEnEmpty = (fontSourceEn === 'system' && !fontFamilyEn) || (fontSourceEn === 'file' && !fontFilePathEn);

    let actualSourceZh = fontSourceZh;
    let actualFamilyZh = fontFamilyZh;
    let actualFilePathZh = fontFilePathZh;

    let actualSourceEn = fontSourceEn;
    let actualFamilyEn = fontFamilyEn;
    let actualFilePathEn = fontFilePathEn;

    if (isZhEmpty && !isEnEmpty) {
        actualSourceZh = fontSourceEn;
        actualFamilyZh = fontFamilyEn;
        actualFilePathZh = fontFilePathEn;
    } else if (isEnEmpty && !isZhEmpty) {
        actualSourceEn = fontSourceZh;
        actualFamilyEn = fontFamilyZh;
        actualFilePathEn = fontFilePathZh;
    }

    // 载入中文预览字体
    if (actualSourceZh === 'file' && actualFilePathZh && window.nativeBridge && window.nativeBridge.isAvailable()) {
        if (actualFilePathZh !== window.loadedFontPathZhPreview) {
            try {
                const res = await window.nativeBridge.request('readLocalFont', { path: actualFilePathZh });
                if (res && res.dataBase64) {
                    const fontFace = new FontFace('CustomFontZhPreview', `url(data:${res.mimeType || 'font/ttf'};base64,${res.dataBase64})`);
                    const loadedFace = await fontFace.load();
                    document.fonts.forEach(face => {
                        if (face.family === 'CustomFontZhPreview') document.fonts.delete(face);
                    });
                    document.fonts.add(loadedFace);
                    window.loadedFontPathZhPreview = actualFilePathZh;
                }
            } catch (e) {}
        }
    }

    // 载入英文预览字体
    if (actualSourceEn === 'file' && actualFilePathEn && window.nativeBridge && window.nativeBridge.isAvailable()) {
        if (actualFilePathEn !== window.loadedFontPathEnPreview) {
            try {
                const res = await window.nativeBridge.request('readLocalFont', { path: actualFilePathEn });
                if (res && res.dataBase64) {
                    const fontFace = new FontFace('CustomFontEnPreview', `url(data:${res.mimeType || 'font/ttf'};base64,${res.dataBase64})`);
                    const loadedFace = await fontFace.load();
                    document.fonts.forEach(face => {
                        if (face.family === 'CustomFontEnPreview') document.fonts.delete(face);
                    });
                    document.fonts.add(loadedFace);
                    window.loadedFontPathEnPreview = actualFilePathEn;
                }
            } catch (e) {}
        }
    }

    let zhPart = (actualSourceZh === 'system' && actualFamilyZh) ? `"${actualFamilyZh}"` : (actualSourceZh === 'file' ? '"CustomFontZhPreview"' : '"Microsoft YaHei"');
    let enPart = (actualSourceEn === 'system' && actualFamilyEn) ? `"${actualFamilyEn}"` : (actualSourceEn === 'file' ? '"CustomFontEnPreview"' : '"Segoe UI"');
    const previewFontVal = `${enPart}, ${zhPart}, sans-serif`;

    const numericWeight = parseInt(fontWeight, 10) || 400;
    if (typeof window.syncFontWeightDisplay === 'function') {
        window.syncFontWeightDisplay(numericWeight);
    }

    previewBox.style.fontFamily = previewFontVal;
    previewBox.style.fontWeight = fontWeight;

    // 多层级对照样张渲染联动：大标题自动加粗阶梯、正文保持基准字重
    const specimenTitle = previewBox.querySelector('.specimen-title');
    const specimenBody = previewBox.querySelector('.specimen-body');
    const specimenMeta = previewBox.querySelector('.specimen-meta');
    if (specimenTitle) {
        specimenTitle.style.fontFamily = previewFontVal;
        specimenTitle.style.fontWeight = String(Math.min(900, numericWeight + 200));
    }
    if (specimenBody) {
        specimenBody.style.fontFamily = previewFontVal;
        specimenBody.style.fontWeight = String(numericWeight);
    }
    if (specimenMeta) {
        specimenMeta.style.fontFamily = previewFontVal;
        specimenMeta.style.fontWeight = String(numericWeight);
    }
};

window.getFontWeightLabel = function getFontWeightLabel(weight) {
    const w = parseInt(weight, 10);
    if (isNaN(w)) return `${weight} · 常规`;
    if (w <= 150) return `${w} · 极细 (Thin)`;
    if (w <= 250) return `${w} · 特细 (Extra Light)`;
    if (w <= 350) return `${w} · 细体 (Light)`;
    if (w <= 450) return `${w} · 常规 (Regular)`;
    if (w <= 550) return `${w} · 中黑 (Medium)`;
    if (w <= 650) return `${w} · 半粗 (SemiBold)`;
    if (w <= 750) return `${w} · 粗体 (Bold)`;
    if (w <= 850) return `${w} · 特粗 (Extra Bold)`;
    return `${w} · 黑体 (Black)`;
};

window.syncFontWeightDisplay = function syncFontWeightDisplay(val) {
    const display = document.getElementById('cfg-font-weight-display');
    if (display && typeof window.getFontWeightLabel === 'function') {
        display.innerText = window.getFontWeightLabel(val);
    }
    const numericVal = parseInt(val, 10);
    const pills = document.querySelectorAll('.font-weight-pill-btn');
    pills.forEach(btn => {
        const btnVal = parseInt(btn.getAttribute('data-weight'), 10);
        btn.classList.toggle('active', btnVal === numericVal);
    });
};

window.selectFontWeightPreset = function selectFontWeightPreset(val) {
    const input = document.getElementById('cfg-font-weight');
    if (input) {
        input.value = val;
    }
    if (typeof window.syncFontWeightDisplay === 'function') {
        window.syncFontWeightDisplay(val);
    }
    if (typeof window.updateFontPreview === 'function') {
        window.updateFontPreview();
    }
};

window.toggleFontSourceFields = function toggleFontSourceFields(lang) {
    if (!lang) {
        toggleFontSourceFields('zh');
        toggleFontSourceFields('en');
        return;
    }
    const fontSource = document.getElementById(`cfg-font-source-${lang}`)?.value || 'system';
    const systemGroup = document.getElementById(`group-font-system-${lang}`);
    const fileGroup = document.getElementById(`group-font-file-${lang}`);
    if (systemGroup) {
        systemGroup.style.display = fontSource === 'system' ? 'flex' : 'none';
    }
    if (fileGroup) {
        fileGroup.style.display = fontSource === 'file' ? 'flex' : 'none';
    }

    // 同步分段按钮的 active 状态
    const tabs = document.querySelectorAll(`#segmented-font-source-${lang} .font-source-tab`);
    tabs.forEach(tab => {
        tab.classList.toggle('active', tab.getAttribute('data-value') === fontSource);
    });
};

window.selectFontSource = function selectFontSource(lang, value) {
    const input = document.getElementById(`cfg-font-source-${lang}`);
    if (!input) return;
    input.value = value;

    if (typeof toggleFontSourceFields === 'function') {
        toggleFontSourceFields(lang);
    }

    if (typeof readAppSettingsFromForm === 'function') {
        readAppSettingsFromForm();
    }
};

window.initSystemFontsList = async function initSystemFontsList() {
    if (window.systemFonts && window.systemFonts.length > 0) {
        // 已经获取并缓存过系统字体列表，直接刷新下拉渲染，无需重新发起耗时请求
        if (typeof window.initCustomFontSelect === 'function') {
            window.initCustomFontSelect('custom-font-select-container-zh', 'cfg-font-family-zh', 'custom-fonts-dropdown-zh');
            window.initCustomFontSelect('custom-font-select-container-en', 'cfg-font-family-en', 'custom-fonts-dropdown-en');
        }
        return;
    }

    let fonts = [];
    
    // 1. 尝试通过 nativeBridge 获取本地打包的系统字体，设置 500 毫秒硬超时以防客户端挂起
    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        try {
            const res = await window.nativeBridge.request('getSystemFonts', {}, { timeoutMs: 500 });
            if (res && res.fonts) {
                fonts = res.fonts;
            }
        } catch (e) {
            console.warn('Failed to fetch system fonts via native bridge (timeout or unsupported):', e);
        }
    }
    
    // 2. 如果 nativeBridge 未获取到，或者在网页预览模式下，尝试使用 Web 端的 queryLocalFonts API
    if ((!fonts || fonts.length === 0) && typeof window.queryLocalFonts === 'function') {
        try {
            const localFonts = await window.queryLocalFonts();
            if (localFonts && localFonts.length > 0) {
                const uniqueFamilies = Array.from(new Set(localFonts.map(f => f.family)));
                if (uniqueFamilies.length > 0) {
                    fonts = uniqueFamilies;
                }
            }
        } catch (e) {
            console.warn('Failed to query local fonts via web API:', e);
        }
    }
    
    // 3. 如果依然没有获取到，使用一个覆盖全面的中英文常见系统字体兜底列表
    if (!fonts || fonts.length === 0) {
        fonts = [
            // 中文字体 (Chinese Fonts)
            "Microsoft YaHei", "微软雅黑", "PingFang SC", "苹方", "Heiti SC", "黑体", 
            "SimSun", "宋体", "SimHei", "KaiTi", "楷体", "FangSong", "仿宋",
            "MiSans", "HarmonyOS Sans", "OPPO Sans", "Source Han Sans", "思源黑体",
            "Source Han Serif", "思源宋体", "Noto Sans CJK SC", "STXihei", "华文细黑",
            "STKaiti", "华文楷体", "STSong", "华文宋体", "STFangsong", "华文仿宋",
            "YouYuan", "幼圆", "LiSu", "隶书", "FZShuTi", "方正舒体", "FZYaoti", "方正姚体",
            
            // 英文字体 (English Fonts)
            "Segoe UI", "Arial", "Helvetica", "Times New Roman", "Georgia", "Verdana",
            "Courier New", "Consolas", "Calibri", "Trebuchet MS", "Garamond", "Impact",
            "Comic Sans MS", "Inter", "Roboto", "SF Pro", "SF Pro Display", "SF Pro Text",
            "Ubuntu", "Droid Sans", "Fira Code", "JetBrains Mono", "Monaco", "Lucida Console"
        ];
    }
    
    window.systemFonts = Array.from(new Set(fonts)).sort();
    
    // 分别初始化中文和英文字体下拉列表
    if (typeof window.initCustomFontSelect === 'function') {
        window.initCustomFontSelect('custom-font-select-container-zh', 'cfg-font-family-zh', 'custom-fonts-dropdown-zh');
        window.initCustomFontSelect('custom-font-select-container-en', 'cfg-font-family-en', 'custom-fonts-dropdown-en');
    }
};

window.initCustomFontSelect = function initCustomFontSelect(containerId, inputId, dropdownId) {
    const container = document.getElementById(containerId);
    const input = document.getElementById(inputId);
    const dropdown = document.getElementById(dropdownId);
    if (!container || !input || !dropdown) return;

    // 避免重复事件绑定
    if (input.dataset.customSelectInitialized === 'true') {
        if (dropdown.style.display === 'block') {
            const filtered = filterFonts();
            renderDropdown(filtered);
        }
        return;
    }
    input.dataset.customSelectInitialized = 'true';

    let activeIndex = -1;

    function renderDropdown(filteredFonts) {
        dropdown.innerHTML = '';
        if (filteredFonts.length === 0) {
            const noResult = document.createElement('div');
            noResult.className = 'custom-font-dropdown-item';
            noResult.style.color = 'var(--text-soft)';
            noResult.style.cursor = 'default';
            noResult.style.justifyContent = 'center';
            noResult.textContent = '未找到匹配的字体';
            dropdown.appendChild(noResult);
            return;
        }

        filteredFonts.forEach((font, idx) => {
            const item = document.createElement('div');
            item.className = 'custom-font-dropdown-item';
            if (font === input.value) {
                item.classList.add('active');
            }
            item.setAttribute('data-value', font);
            item.style.fontFamily = `"${font}", sans-serif`;
            
            const previewSpan = document.createElement('span');
            previewSpan.className = 'font-preview-name';
            previewSpan.textContent = font;
            item.appendChild(previewSpan);

            item.addEventListener('mousedown', (e) => {
                e.preventDefault();
                input.value = font;
                closeDropdown();
                if (typeof readAppSettingsFromForm === 'function') {
                    readAppSettingsFromForm();
                }
            });

            dropdown.appendChild(item);
        });
    }

    function filterFonts() {
        const query = input.value.trim().toLowerCase();
        if (!query) {
            return window.systemFonts || [];
        }
        return (window.systemFonts || []).filter(font => 
            font.toLowerCase().includes(query)
        );
    }

    function showDropdown() {
        const filtered = filterFonts();
        renderDropdown(filtered);
        dropdown.style.display = 'block';
        container.classList.add('open');
        activeIndex = -1;
    }

    function closeDropdown() {
        dropdown.style.display = 'none';
        container.classList.remove('open');
    }

    input.addEventListener('focus', () => {
        showDropdown();
    });

    input.addEventListener('input', () => {
        showDropdown();
    });

    input.addEventListener('blur', () => {
        setTimeout(closeDropdown, 200);
    });

    input.addEventListener('keydown', (e) => {
        const items = dropdown.querySelectorAll('.custom-font-dropdown-item[data-value]');
        if (dropdown.style.display === 'none') {
            if (e.key === 'ArrowDown' || e.key === 'Enter') {
                showDropdown();
                e.preventDefault();
            }
            return;
        }

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!items.length) return;
            activeIndex = (activeIndex + 1) % items.length;
            updateActiveItem(items);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (!items.length) return;
            activeIndex = (activeIndex - 1 + items.length) % items.length;
            updateActiveItem(items);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (activeIndex >= 0 && activeIndex < items.length) {
                input.value = items[activeIndex].getAttribute('data-value');
                closeDropdown();
                if (typeof readAppSettingsFromForm === 'function') {
                    readAppSettingsFromForm();
                }
            }
        } else if (e.key === 'Escape') {
            closeDropdown();
            input.blur();
        }
    });

    function updateActiveItem(items) {
        items.forEach((item, idx) => {
            if (idx === activeIndex) {
                item.classList.add('active');
                item.scrollIntoView({ block: 'nearest' });
            } else {
                item.classList.remove('active');
            }
        });
    }

    const arrow = container.querySelector('.custom-font-select-arrow');
    if (arrow) {
        arrow.style.cursor = 'pointer';
        arrow.addEventListener('click', (e) => {
            e.stopPropagation();
            if (dropdown.style.display === 'block') {
                input.blur();
            } else {
                input.focus();
            }
        });
    }
};

window.chooseNativeFontFile = async function chooseNativeFontFile(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        showToast('当前网页预览不支持选择本地字体文件，请在打包后的 exe 中使用');
        return;
    }
    try {
        const result = await window.nativeBridge.request('chooseFontFile', { currentPath: input.value.trim() });
        if (result.path) {
            input.value = result.path;
            showToast('已选择字体文件');
            if (typeof readAppSettingsFromForm === 'function') {
                readAppSettingsFromForm();
            }
        }
    } catch (e) {
        if (e.message !== 'cancelled') showToast('选择文件失败：' + e.message);
    }
};

// 统一的自定义 select 包装与联动逻辑
window.initAllCustomSelects = function initAllCustomSelects() {
    const selects = document.querySelectorAll('#settings-modal select.form-control');
    selects.forEach(select => {
        window.createCustomSelect(select);
    });
};

window.createCustomSelect = function createCustomSelect(select) {
    if (!select) return;
    
    let container = document.getElementById(`custom-select-for-${select.id}`);
    if (container) {
        window.syncCustomSelect(select);
        return;
    }

    container = document.createElement('div');
    container.className = 'custom-select-container';
    container.id = `custom-select-for-${select.id}`;
    
    if (select.style.maxWidth) {
        container.style.maxWidth = select.style.maxWidth;
    }

    const trigger = document.createElement('div');
    trigger.className = 'custom-select-trigger';

    const textSpan = document.createElement('span');
    textSpan.className = 'custom-select-text';
    
    const arrow = document.createElement('div');
    arrow.className = 'custom-select-arrow';
    arrow.innerHTML = `<svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>`;

    trigger.appendChild(textSpan);
    trigger.appendChild(arrow);

    const dropdown = document.createElement('div');
    dropdown.className = 'custom-select-dropdown';

    container.appendChild(trigger);
    container.appendChild(dropdown);

    select.style.display = 'none';
    select.parentNode.insertBefore(container, select.nextSibling);

    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = container.classList.contains('open');
        
        document.querySelectorAll('.custom-select-container').forEach(c => {
            c.classList.remove('open');
            c.classList.remove('dropup');
            const card = c.closest('.settings-group-card');
            if (card) card.classList.remove('has-open-select');
            const d = c.querySelector('.custom-select-dropdown');
            if (d) d.style.display = 'none';
        });

        if (!isOpen) {
            container.classList.add('open');
            const card = container.closest('.settings-group-card');
            if (card) card.classList.add('has-open-select');

            // 智能感知可用空间：当下方剩余空间不足且上方空间更大时自动向上展开 (dropup)
            const rect = trigger.getBoundingClientRect();
            const spaceBelow = window.innerHeight - rect.bottom;
            const spaceAbove = rect.top;
            const isDropup = spaceBelow < 180 && spaceAbove > spaceBelow;
            container.classList.toggle('dropup', isDropup);

            dropdown.style.display = 'block';
            
            const activeItem = dropdown.querySelector('.custom-select-item.active');
            if (activeItem) {
                activeItem.scrollIntoView({ block: 'nearest' });
            }
        }
    });

    // 全局仅注册一次的“点击外部收起”委托：
    // 避免每个下拉都往 document 挂一份监听，容器被弹窗重建后旧监听还持有已脱离 DOM 的引用
    if (!window.__customSelectOutsideCloseBound) {
        window.__customSelectOutsideCloseBound = true;
        document.addEventListener('click', (e) => {
            document.querySelectorAll('.custom-select-container.open').forEach(c => {
                if (c.contains(e.target)) return;
                c.classList.remove('open');
                c.classList.remove('dropup');
                const card = c.closest('.settings-group-card');
                if (card) card.classList.remove('has-open-select');
                const d = c.querySelector('.custom-select-dropdown');
                if (d) d.style.display = 'none';
            });
        });
    }

    window.syncCustomSelect(select);
};

window.syncCustomSelect = function syncCustomSelect(select) {
    if (!select) return;
    const container = document.getElementById(`custom-select-for-${select.id}`);
    if (!container) return;

    const textSpan = container.querySelector('.custom-select-text');
    const dropdown = container.querySelector('.custom-select-dropdown');
    if (!textSpan || !dropdown) return;

    dropdown.innerHTML = '';
    const options = Array.from(select.options);

    options.forEach(opt => {
        const item = document.createElement('div');
        item.className = 'custom-select-item';
        item.textContent = opt.textContent;
        item.setAttribute('data-value', opt.value);

        if (opt.value === select.value) {
            item.classList.add('active');
            textSpan.textContent = opt.textContent;
        }

        item.addEventListener('click', (e) => {
            e.stopPropagation();
            
            const oldVal = select.value;
            select.value = opt.value;
            
            dropdown.querySelectorAll('.custom-select-item').forEach(i => i.classList.remove('active'));
            item.classList.add('active');
            textSpan.textContent = opt.textContent;
            
            container.classList.remove('open');
            container.classList.remove('dropup');
            const card = container.closest('.settings-group-card');
            if (card) card.classList.remove('has-open-select');
            dropdown.style.display = 'none';

            if (oldVal !== opt.value) {
                select.dispatchEvent(new Event('change', { bubbles: true }));
                select.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });

        dropdown.appendChild(item);
    });

    const activeItem = dropdown.querySelector('.custom-select-item.active');
    if (!activeItem && options.length > 0) {
        const firstOpt = options[0];
        const firstItem = Array.from(dropdown.querySelectorAll('.custom-select-item')).find(el => el.getAttribute('data-value') === firstOpt.value);
        if (firstItem) firstItem.classList.add('active');
        textSpan.textContent = firstOpt.textContent;
    } else if (options.length === 0) {
        textSpan.textContent = '';
    } else if (activeItem) {
        textSpan.textContent = activeItem.textContent;
    }
};

// 页面加载时自动应用字体
window.applyCustomFonts();
