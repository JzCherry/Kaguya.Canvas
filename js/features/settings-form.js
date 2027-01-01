// 只隔离不参与校验和写入的界面副作用。单项失败不改变保存结果，也不阻断其它显示。
function refreshSettingsView(effect) {
    const warn = error => console.warn('设置显示刷新失败', error?.name);
    try { Promise.resolve(effect()).catch(warn); }
    catch (error) { warn(error); }
}

// 其他窗口更新或整份恢复已经写入配置，只刷新显示，不再写回或触发第二次保存。
function refreshPreferenceViews(changed) {
    if (!changed || changed.has('debugMode')) {
        refreshSettingsView(() => window.syncDebugModeClass?.());
        refreshSettingsView(() => window.debugMonitor?.setEnabled(!!appSettings.debugMode, { persist: false }));
    }
    if (!changed || changed.has('historySidebarMode')) {
        refreshSettingsView(() => window.setHistoryDisplayMode?.(appSettings.historySidebarMode, { persist: false, toast: false }));
    }
    if (!changed || changed.has('connectionStyle')) {
        refreshSettingsView(() => window.renderEdges?.());
    }
    if (!changed || changed.has('fontSourceZh') || changed.has('fontFamilyZh') || changed.has('fontSourceEn') ||
        changed.has('fontFamilyEn') || changed.has('fontWeight')) {
        refreshSettingsView(() => window.applyCustomFonts?.());
    }
    if (!changed || changed.has('fixedCanvasBackground')) {
        refreshSettingsView(() => window.updateCanvasBackgroundPosition?.());
    }
    if (!changed || changed.has('previewRegenerateRequireHotkey') || changed.has('previewRegenerateHotkey')) {
        refreshSettingsView(() => window.updatePreviewRegenerateHotkeyState?.());
    }
    if (!changed || changed.has('showShortcutTips')) {
        refreshSettingsView(() => window.updateShortcutTips?.());
    }
}

function refreshAppSettingsView(previous) {
    if (previous.connectionStyle !== appSettings.connectionStyle) refreshSettingsView(() => window.renderEdges?.());
    const changed = new Set(['debugMode', 'historySidebarMode'].filter(key => previous[key] !== appSettings[key]));
    refreshPreferenceViews(changed);
    for (const name of ['updatePreviewRegenerateHotkeyState', 'updateCanvasBackgroundPosition',
        'updateFontPreview', 'updateShortcutTips']) refreshSettingsView(() => window[name]?.());
}

// 设置读写完成后按变更字段更新控件。通知只含字段名，不附带配置值。
function applySettingsFields({ groups, shortcuts }) {
    const names = { apiKey: 'apikey', apiType: 'apitype', baseUrl: 'baseurl', cachePath: 'path-cache',
        imgbbApiKey: 'imgbb-apikey', comflyApiKey: 'comfly-apikey' };
    const selects = [];
    for (const [group, changed] of groups) {
        const fields = window[group];
        for (const key of changed) {
            const value = fields[key];
            const input = document.getElementById('cfg-' + (names[key] || key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())));
            if (!input) continue;
            if (input.type === 'checkbox') input.checked = value;
            else input.value = value;
            if (input.tagName === 'SELECT') selects.push({ input, key, value });
        }
        if (changed.has('baseUrl')) checkServiceDraft('api', true);
        if (changed.has('webdavUrl')) checkServiceDraft('webdav', true);
        if (changed.has('previewRegenerateRequireHotkey')) {
            const mode = document.getElementById('cfg-preview-regenerate-mode-select');
            if (mode) mode.value = fields.previewRegenerateRequireHotkey ? 'hotkey' : 'hover';
        }
        for (const key of ['previewRegenerateRequireHotkey', 'previewRegenerateHotkey', 'focusRequireHotkey', 'focusHotkey']) {
            if (changed.has(key)) window[key + 'Draft'] = fields[key];
        }
    }
    // 地址和配套凭据已一起刷新。自定义下拉框失败不能打断这一步。
    for (const { input, key, value } of selects) {
        try {
            if (key === 'defaultModel' && typeof generateModelSelectHTML === 'function') {
                input.innerHTML = generateModelSelectHTML(value);
                input.value = value;
            }
            window.syncCustomSelect?.(input);
        } catch (error) { console.warn('设置选项刷新失败', key, error?.name); }
    }
    if (groups.has('appSettings')) refreshPreferenceViews(groups.get('appSettings'));
    if (shortcuts) window.renderShortcutSettings?.();
}
CanvasBus.on(CanvasEvents.SETTINGS_EDITED, applySettingsFields);

for (const [refresh, group] of [['fillApiSettingsForm', 'aiConfig'], ['fillStorageSettingsForm', 'storageConfig'],
    ['fillAppSettingsForm', 'appSettings']]) {
    CanvasBus.on(CanvasEvents.SETTINGS_REPLACED, () => {
        try { window[refresh](); }
        catch (error) {
            // 整个面板不可用时仍覆盖旧输入，防止下次保存把旧地址和凭据带回来。
            console.warn('设置面板未能完整显示', group, error?.name);
            applySettingsFields({ groups: new Map([[group, new Set(Object.keys(window[group]))]]) });
        }
    });
}
for (const refresh of ['refreshAppDirectoryInfo', 'resetCustomModelForm', 'updateGDriveUI', 'refreshMcpAuthorization',
    'reloadCanvasThemeFromStorage', 'reloadDockCustomizerFromStorage']) {
    CanvasBus.on(CanvasEvents.SETTINGS_REPLACED, () => window[refresh]?.());
}
CanvasBus.on(CanvasEvents.SETTINGS_REPLACED, () => {
    refreshPreferenceViews();
    refreshSettingsView(() => window.canvasTabs?.setTabsHidden?.(localStorage.getItem('canvas_tabs_hidden') === 'true', { persist: false }));
    refreshSettingsView(() => window.setCanvasStatusCollapsed?.(localStorage.getItem('canvas_status_collapsed') === 'true', { persist: false }));
    refreshSettingsView(() => window.applyHistorySidebarWidth?.(parseInt(localStorage.getItem('history_sidebar_width') || '', 10) || 340, false));
    if (document.getElementById('settings-modal')?.classList.contains('show')) {
        refreshSettingsView(() => window.refreshStorageBreakdownUI?.());
    }
});
CanvasBus.on(CanvasEvents.SETTINGS_THEME_RESTORED, theme => {
    if (typeof window.reloadCanvasThemeFromStorage === 'function') window.reloadCanvasThemeFromStorage();
    else window.applyCanvasTheme?.(theme, { persist: false, toast: false });
});

window.syncDebugModeClass = function syncDebugModeClass() {
    document.documentElement.classList.toggle('debug-mode', !!(window.appSettings && window.appSettings.debugMode));
};

syncDebugModeClass();

// 地址与协议确定凭据的适用范围。表单切换目标时先清草稿，显式载入记忆时可重新配对。
const serviceForms = {
    api: { address: 'cfg-baseurl', protocol: 'cfg-apitype', secrets: ['cfg-apikey', 'cfg-new-api-user-id', 'cfg-new-api-system-token'] },
    model: { address: 'new-model-baseurl', protocol: 'new-model-apitype', secrets: ['new-model-key'] },
    webdav: { address: 'cfg-webdav-url', secrets: ['cfg-webdav-user', 'cfg-webdav-pass'] }
};

function checkServiceDraft(name, loaded = false) {
    const form = serviceForms[name];
    const address = document.getElementById(form.address);
    if (!address) return;
    const target = serviceTarget(address.value, form.protocol && document.getElementById(form.protocol)?.value);
    if (!loaded && form.target !== target) {
        for (const id of form.secrets) {
            const input = document.getElementById(id);
            if (input) input.value = '';
        }
    }
    form.target = target;
}


function fillApiSettingsForm() {
    const apiTypeEl = document.getElementById('cfg-apitype');
    const apiKeyEl = document.getElementById('cfg-apikey');
    const baseUrlEl = document.getElementById('cfg-baseurl');
    const memoryNameInput = document.getElementById('api-memory-name');
    const defaultModelSelect = document.getElementById('cfg-default-model');
    const newApiUserIdEl = document.getElementById('cfg-new-api-user-id');
    const newApiSystemTokenEl = document.getElementById('cfg-new-api-system-token');
    if (apiTypeEl) {
        apiTypeEl.value = aiConfig.apiType;
    }
    if (apiKeyEl) apiKeyEl.value = aiConfig.apiKey;
    if (baseUrlEl) baseUrlEl.value = aiConfig.baseUrl;
    if (newApiUserIdEl) newApiUserIdEl.value = aiConfig.newApiUserId || '';
    if (newApiSystemTokenEl) newApiSystemTokenEl.value = aiConfig.newApiSystemToken || '';
    checkServiceDraft('api', true);
    if (memoryNameInput) memoryNameInput.value = '';
    if (defaultModelSelect) defaultModelSelect.innerHTML = generateModelSelectHTML(aiConfig.defaultModel);
    if (apiTypeEl) refreshSettingsView(() => window.syncCustomSelect?.(apiTypeEl));
    if (defaultModelSelect) refreshSettingsView(() => window.syncCustomSelect?.(defaultModelSelect));
    for (const name of ['renderModelCategoryTags', 'renderDrawingParamTags', 'renderModelCategoryFilterBar',
        'renderCustomModelList', 'refreshApiMemoryList']) refreshSettingsView(() => window[name]?.());
    refreshSettingsView(() => toggleCustomModelForm(false));
}

function fillStorageSettingsForm() {
    const cacheEl = document.getElementById('cfg-path-cache');
    const autoEl = document.getElementById('cfg-auto-download');
    const manualDownloadPath = document.getElementById('cfg-manual-download-path');
    const autoDownloadPath = document.getElementById('cfg-auto-download-path');
    const mainDataDirectory = document.getElementById('cfg-main-data-directory');
    const tempDirectory = document.getElementById('cfg-temp-directory');
    const webdavUrl = document.getElementById('cfg-webdav-url');
    const webdavUser = document.getElementById('cfg-webdav-user');
    const webdavPass = document.getElementById('cfg-webdav-pass');
    const webdavFile = document.getElementById('cfg-webdav-file');
    if (cacheEl) cacheEl.value = storageConfig.cachePath;
    if (autoEl) autoEl.checked = !!storageConfig.autoDownload;
    if (manualDownloadPath) {
        manualDownloadPath.value = storageConfig.manualDownloadPath || '';
        const defaultManual = typeof window.getDefaultManualDownloadPath === 'function' ? window.getDefaultManualDownloadPath() : '';
        if (defaultManual) manualDownloadPath.placeholder = `默认：${defaultManual}`;
    }
    if (autoDownloadPath) {
        autoDownloadPath.value = storageConfig.autoDownloadPath || '';
        const defaultAuto = typeof window.getDefaultAutoDownloadPath === 'function' ? window.getDefaultAutoDownloadPath() : '';
        if (defaultAuto) autoDownloadPath.placeholder = `默认：${defaultAuto}`;
    }
    if (mainDataDirectory) mainDataDirectory.value = storageConfig.mainDataDirectory || '';
    if (tempDirectory) tempDirectory.value = storageConfig.tempDirectory || '';
    if (webdavUrl) webdavUrl.value = storageConfig.webdavUrl || '';
    if (webdavUser) webdavUser.value = storageConfig.webdavUser || '';
    if (webdavPass) webdavPass.value = storageConfig.webdavPass || '';
    if (webdavFile) webdavFile.value = storageConfig.webdavFile || 'kaguyav-canvas-config-v2.json';
    checkServiceDraft('webdav', true);
    refreshSettingsView(() => window.updateGDriveUI?.());
}

function readStorageSettingsFromForm() {
    if (!syncConfiguration()) return false;
    checkServiceDraft('webdav');
    const cacheEl = document.getElementById('cfg-path-cache');
    const autoEl = document.getElementById('cfg-auto-download');
    const manualDownloadPathEl = document.getElementById('cfg-manual-download-path');
    const autoDownloadPathEl = document.getElementById('cfg-auto-download-path');
    const webdavUrlEl = document.getElementById('cfg-webdav-url');
    const webdavUserEl = document.getElementById('cfg-webdav-user');
    const webdavPassEl = document.getElementById('cfg-webdav-pass');
    const webdavFileEl = document.getElementById('cfg-webdav-file');
    if (cacheEl) storageConfig.cachePath = cacheEl.value.trim();
    if (autoEl) storageConfig.autoDownload = autoEl.checked;
    if (manualDownloadPathEl) storageConfig.manualDownloadPath = manualDownloadPathEl.value.trim();
    if (autoDownloadPathEl) storageConfig.autoDownloadPath = autoDownloadPathEl.value.trim();
    if (webdavUrlEl) storageConfig.webdavUrl = webdavUrlEl.value.trim();
    if (webdavUserEl) storageConfig.webdavUser = webdavUserEl.value.trim();
    if (webdavPassEl) storageConfig.webdavPass = webdavPassEl.value.trim();
    if (webdavFileEl) storageConfig.webdavFile = webdavFileEl.value.trim() || 'kaguyav-canvas-config-v2.json';
    return true;
}

function saveStorageSettings() {
    if (!readStorageSettingsFromForm() || !persistStorageSettings()) return;
    closeModal('settings-modal'); showToast('存储设置已保存');
}

window.readApiFormValues = function readApiFormValues() {
    syncConfiguration();
    checkServiceDraft('api');
    return {
        apiType: document.getElementById('cfg-apitype')?.value || window.aiConfig.apiType,
        apiKey: document.getElementById('cfg-apikey')?.value.trim() || '',
        baseUrl: document.getElementById('cfg-baseurl')?.value.trim() || '',
        defaultModel: document.getElementById('cfg-default-model')?.value || window.aiConfig.defaultModel
    };
};

window.readAppSettingsFromForm = function readAppSettingsFromForm({ deferDisplay = false, target = window.appSettings } = {}) {
    const previous = { connectionStyle: appSettings.connectionStyle, historySidebarMode: appSettings.historySidebarMode, debugMode: appSettings.debugMode };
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
        target.parallelNodeAutoChain = parallelNodeAutoChainEl.checked;
    }
    if (notificationEl) {
        target.generationNotifications = notificationEl.checked;
    }
    if (blankLineEl) {
        target.blankLineEnterGenerate = blankLineEl.checked;
    }
    if (photoshopControlsEl) {
        target.photoshopControls = photoshopControlsEl.checked;
    }
    if (openPhotoshopAfterImportEl) {
        target.openPhotoshopAfterImport = openPhotoshopAfterImportEl.checked;
    }
    if (fixedCanvasBackgroundEl) {
        target.fixedCanvasBackground = fixedCanvasBackgroundEl.checked;
    }
    if (aiParamWheelCycleEl) {
        target.aiParamWheelCycle = aiParamWheelCycleEl.checked;
    }
    if (showShortcutTipsEl) {
        target.showShortcutTips = showShortcutTipsEl.checked;
    }
    const generationWaitEnabledEl = document.getElementById('cfg-generation-wait-enabled');
    const generationWaitTimeEl = document.getElementById('cfg-generation-wait-time');
    if (generationWaitEnabledEl) {
        target.generationWaitEnabled = generationWaitEnabledEl.checked;
    }
    if (generationWaitTimeEl) {
        let val = parseInt(generationWaitTimeEl.value, 10);
        if (isNaN(val) || val < 1) val = 1;
        if (val > 60) val = 60;
        target.generationWaitTime = val;
    }
    const previewModeSelectEl = document.getElementById('cfg-preview-regenerate-mode-select');
    if (previewModeSelectEl) {
        target.previewRegenerateRequireHotkey = (previewModeSelectEl.value === 'hotkey');
        window.previewRegenerateRequireHotkeyDraft = target.previewRegenerateRequireHotkey;
    } else if (window.previewRegenerateRequireHotkeyDraft !== undefined) {
        target.previewRegenerateRequireHotkey = window.previewRegenerateRequireHotkeyDraft;
    } else if (previewRegenerateRequireHotkeyEl) {
        target.previewRegenerateRequireHotkey = previewRegenerateRequireHotkeyEl.checked;
    }
    if (window.previewRegenerateHotkeyDraft !== undefined) {
        target.previewRegenerateHotkey = window.previewRegenerateHotkeyDraft;
    } else if (previewRegenerateHotkeyEl) {
        target.previewRegenerateHotkey = previewRegenerateHotkeyEl.value.trim();
    }
    const focusRequireHotkeyEl = document.getElementById('cfg-focus-require-hotkey');
    const focusHotkeyEl = document.getElementById('cfg-focus-hotkey');
    if (window.focusRequireHotkeyDraft !== undefined) {
        target.focusRequireHotkey = window.focusRequireHotkeyDraft;
    } else if (focusRequireHotkeyEl) {
        target.focusRequireHotkey = focusRequireHotkeyEl.checked;
    }
    if (window.focusHotkeyDraft !== undefined) {
        target.focusHotkey = window.focusHotkeyDraft;
    } else if (focusHotkeyEl) {
        target.focusHotkey = focusHotkeyEl.value.trim();
    }
    if (confirmImageReplaceEl) {
        target.confirmImageReplaceOnImport = confirmImageReplaceEl.checked;
    }
    if (canvasImageQualityEl) {
        target.canvasImageQuality = canvasImageQualityEl.value;
    }
    if (typeof readShortcutSettingsFromForm === 'function') {
        target.shortcuts = readShortcutSettingsFromForm();
    }
    if (debugModeEl) {
        target.debugMode = debugModeEl.checked;
    }
    // 历史上限由侧栏在确认输入后单独保存，设置表单不能代为提交尚未输完的数字。

    // 双字体表单读取
    const fontSourceZhEl = document.getElementById('cfg-font-source-zh');
    const fontFamilyZhEl = document.getElementById('cfg-font-family-zh');
    const fontFilePathZhEl = document.getElementById('cfg-font-file-path-zh');
    const fontSourceEnEl = document.getElementById('cfg-font-source-en');
    const fontFamilyEnEl = document.getElementById('cfg-font-family-en');
    const fontFilePathEnEl = document.getElementById('cfg-font-file-path-en');
    const fontWeightEl = document.getElementById('cfg-font-weight');

    if (fontSourceZhEl) {
        target.fontSourceZh = fontSourceZhEl.value;
    }
    if (fontFamilyZhEl) {
        target.fontFamilyZh = fontFamilyZhEl.value.trim();
    }
    if (fontFilePathZhEl) {
        target.fontFilePathZh = fontFilePathZhEl.value.trim();
    }
    if (fontSourceEnEl) {
        target.fontSourceEn = fontSourceEnEl.value;
    }
    if (fontFamilyEnEl) {
        target.fontFamilyEn = fontFamilyEnEl.value.trim();
    }
    if (fontFilePathEnEl) {
        target.fontFilePathEn = fontFilePathEnEl.value.trim();
    }
    if (fontWeightEl) {
        target.fontWeight = fontWeightEl.value;
    }

    // 读取参考图上传配置
    const refImageModeEl = document.getElementById('cfg-ref-image-mode');
    const imgbbApiKeyEl = document.getElementById('cfg-imgbb-apikey');
    if (refImageModeEl) {
        target.refImageMode = refImageModeEl.value;
    }
    if (imgbbApiKeyEl) {
        target.imgbbApiKey = imgbbApiKeyEl.value.trim();
    }
    const comflyApiKeyEl = document.getElementById('cfg-comfly-apikey');
    if (comflyApiKeyEl) {
        target.comflyApiKey = comflyApiKeyEl.value.trim();
    }

    // 读取连线形状配置
    const connectionStyleEl = document.getElementById('cfg-connection-style');
    if (connectionStyleEl) target.connectionStyle = connectionStyleEl.value;

    // 读取历史记录侧栏模式配置
    const historySidebarModeEl = document.getElementById('cfg-history-sidebar-mode');
    if (historySidebarModeEl) target.historySidebarMode = historySidebarModeEl.value;

    // 读取启动时恢复上一次画布模式配置
    const startupRestoreModeEl = document.getElementById('cfg-startup-restore-mode');
    if (startupRestoreModeEl) {
        target.startupRestoreMode = startupRestoreModeEl.value || 'ask';
    }

    if (!deferDisplay) refreshAppSettingsView(previous);
    return previous;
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
        blankLineEl.checked = window.appSettings.blankLineEnterGenerate ?? settingsDefaults.blankLineEnterGenerate;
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
        canvasImageQualityEl.value = window.appSettings.canvasImageQuality || settingsDefaults.canvasImageQuality;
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
    if (debugModeEl) {
        debugModeEl.checked = !!window.appSettings.debugMode;
    }
    const logging = document.getElementById('cfg-operation-logging');
    if (logging) logging.checked = appSettings.operationLogging !== false;
    const maxHistoryImagesEl = document.getElementById('cfg-max-history-images');
    if (maxHistoryImagesEl) {
        maxHistoryImagesEl.value = window.appSettings.maxHistoryImages ?? settingsDefaults.maxHistoryImages;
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
        fontWeightEl.value = window.appSettings.fontWeight || settingsDefaults.fontWeight;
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

    // 所有会被下一次保存读取的字段必须先写齐。
    window.shortcutSettingsDraft = {};
    if (typeof getShortcutMap === 'function') window.appSettings.shortcuts = getShortcutMap();
    refreshSettingsView(() => window.renderShortcutSettings?.());
    if (fontWeightEl) refreshSettingsView(() => window.syncFontWeightDisplay?.(fontWeightEl.value));
    for (const lang of ['zh', 'en']) refreshSettingsView(() => window.toggleFontSourceFields?.(lang));
    refreshSettingsView(() => window.updateFontPreview?.());
    refreshSettingsView(() => window.toggleRefImageModeFields?.());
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
