// 普通文件只读写可迁移设置。只有云端读写入口能启用新版的凭据字段。
const cloudConfigVersion = 1;
function portableConfiguration(input, includeCloudAccess = false, restoring = false) {
    const result = {};
    const object = value => value && typeof value === 'object' && !Array.isArray(value);
    function fields(source, names) {
        if (!object(source)) throw new Error('配置分组格式无效');
        const output = {};
        for (const name of names) {
            if (!Object.hasOwn(source, name)) continue;
            const value = source[name];
            if (!['string', 'number', 'boolean'].includes(typeof value)) throw new Error('配置字段格式无效');
            output[name] = value;
        }
        return output;
    }
    // 拦住内嵌账号、查询授权、片段和本机路径，避免去掉地址后误用其他服务。
    function checkEndpoint(value) {
        if (value === undefined || value === '') return;
        if (typeof value === 'string' && !/[?#\\]/.test(value) && !/^(?:file:|[a-z]:\/)/i.test(value.trim())) {
            try {
                const url = new URL(/^https?:\/\//i.test(value.trim()) ? value.trim() : 'https://' + value.trim());
                if (!url.username && !url.password) return;
            } catch {}
        }
        throw new Error('服务地址含授权信息、查询参数或格式无效，请检查后再试');
    }
    function credentials(source, target, names) {
        for (const name of names) {
            // 写出时补齐未设置的空字段。读回时不能把缺失字段当成用户主动清空。
            const value = !restoring && !Object.hasOwn(source, name) ? '' : source[name];
            if (typeof value !== 'string') throw new Error('云备份中的账号或密钥缺失或格式无效');
            target[name] = value;
        }
    }
    if (input.aiConfig != null) {
        result.aiConfig = fields(input.aiConfig, ['apiType', 'baseUrl', 'defaultModel']);
        checkEndpoint(result.aiConfig.baseUrl);
    }
    if (input.storageConfig != null) {
        const storage = fields(input.storageConfig, ['mode', 'autoDownload', 'webdavUrl', 'webdavFile', 'historyRetentionDays']);
        checkEndpoint(storage.webdavUrl);
        if (storage.webdavFile && /[?#:\\]/.test(storage.webdavFile)) throw new Error('WebDAV 文件名格式无效');
        if (storage.historyRetentionDays !== undefined && !['1', '7', '30', 'permanent'].includes(storage.historyRetentionDays)) {
            throw new Error('历史保留期限格式无效');
        }
        result.storageConfig = storage;
    }
    if (input.appSettings != null) {
        const app = fields(input.appSettings, [
            'parallelNodeAutoChain', 'generationNotifications', 'blankLineEnterGenerate', 'photoshopControls',
            'openPhotoshopAfterImport', 'fixedCanvasBackground', 'aiParamWheelCycle', 'generationWaitEnabled',
            'generationWaitTime', 'previewRegenerateRequireHotkey', 'previewRegenerateHotkey', 'focusRequireHotkey',
            'focusHotkey', 'confirmImageReplaceOnImport', 'showShortcutTips', 'canvasImageQuality', 'connectionStyle',
            'historySidebarMode', 'startupRestoreMode', 'fontSourceZh', 'fontFamilyZh', 'fontSourceEn', 'fontFamilyEn',
            'fontWeight', 'debugMode', 'refImageMode', 'v1filesEndpoint', 'maxHistoryImages'
        ]);
        checkEndpoint(app.v1filesEndpoint);
        for (const key of ['fontSourceZh', 'fontSourceEn']) {
            if (app[key] !== undefined && !['system', 'file'].includes(app[key])) {
                throw new Error('字体来源格式无效');
            }
        }
        if ('shortcuts' in input.appSettings) {
            if (!object(input.appSettings.shortcuts)) throw new Error('快捷键格式无效');
            app.shortcuts = JSON.parse(serializeShortcutMap(input.appSettings.shortcuts));
        }
        result.appSettings = app;
    }
    if (input.canvasTheme != null) result.canvasTheme = fields(input, ['canvasTheme']).canvasTheme;
    if (input.coldgridThemeSettings != null) {
        const theme = input.coldgridThemeSettings;
        result.coldgridThemeSettings = fields(typeof theme === 'string' ? JSON.parse(theme) : theme,
            ['mode', 'bgGray', 'nightBgGray', 'gridOpacity']);
    }
    for (const name of Object.keys(configListKeys)) {
        if (input[name] === undefined) continue;
        if (!Array.isArray(input[name])) throw new Error('模型或收藏列表格式无效');
        if (name === 'modelCategories') {
            if (!input[name].every(item => typeof item === 'string')) throw new Error('模型分类格式无效');
            result[name] = Array.from(new Set(input[name].map(item => item.trim()).filter(Boolean)));
            continue;
        }
        result[name] = input[name].map(item => {
            if (name === 'customModels') {
                const model = fields(item, ['id', 'modelId', 'uid', 'name', 'note', 'source', 'group', 'type', 'apiType', 'baseUrl']);
                checkEndpoint(model.baseUrl);
                for (const key of ['categories', 'drawingParams']) {
                    if (item[key] == null) continue;
                    if (!Array.isArray(item[key]) || !item[key].every(x => typeof x === 'string')) throw new Error('模型参数格式无效');
                    model[key] = item[key].slice();
                }
                return model;
            }
            if (typeof item === 'string') return item;
            if (name === 'favoriteModels') throw new Error('模型收藏格式无效');
            if (name === 'favoriteAIParams') return fields(item, ['id', 'name', 'createdAt', ...window.AI_PARAM_SCHEMA.map(p => p.key)]);
            return fields(item, ['id', 'text', 'prompt', 'createdAt']);
        });
    }
    if (input.dockCustomizer != null) {
        const rawDock = typeof input.dockCustomizer === 'string' ? JSON.parse(input.dockCustomizer) : input.dockCustomizer;
        if (!object(rawDock)) throw new Error('界面布局自定义格式无效');
        const dock = {};
        if (rawDock.activeTab !== undefined) {
            if (!['dock', 'statusBar', 'canvasMenu', 'imageMenu'].includes(rawDock.activeTab)) {
                throw new Error('界面布局自定义页签无效');
            }
            dock.activeTab = rawDock.activeTab;
        }
        if (rawDock.showLabels !== undefined) {
            if (typeof rawDock.showLabels !== 'boolean') throw new Error('Dock 标签显示设置无效');
            dock.showLabels = rawDock.showLabels;
        }
        for (const layoutKey of ['dockLayout', 'statusBarLayout', 'canvasMenuLayout', 'imageMenuLayout']) {
            if (rawDock[layoutKey] === undefined) continue;
            if (!Array.isArray(rawDock[layoutKey])) throw new Error('界面布局列表格式无效');
            dock[layoutKey] = rawDock[layoutKey].map(entry => {
                if (!object(entry) || !['divider', 'expand', 'command', 'history'].includes(entry.type)) {
                    throw new Error('界面布局项格式无效');
                }
                if (entry.type === 'divider' || entry.type === 'expand') return { type: entry.type };
                if (entry.type === 'command') {
                    if (typeof entry.id !== 'string' || !entry.id.trim()) throw new Error('界面布局命令项无效');
                    const item = { type: 'command', id: entry.id };
                    if (entry.highlighted !== undefined) {
                        if (typeof entry.highlighted !== 'boolean') throw new Error('界面布局高亮状态无效');
                        item.highlighted = entry.highlighted;
                    }
                    return item;
                }
                const historyItem = { type: 'history' };
                if (entry.label !== undefined) {
                    if (typeof entry.label !== 'string') throw new Error('界面布局历史项标签无效');
                    historyItem.label = entry.label;
                }
                if (entry.highlighted !== undefined) {
                    if (typeof entry.highlighted !== 'boolean') throw new Error('界面布局高亮状态无效');
                    historyItem.highlighted = entry.highlighted;
                }
                return historyItem;
            });
        }
        if (rawDock.commandIcons !== undefined) {
            if (!object(rawDock.commandIcons)) throw new Error('命令图标配置格式无效');
            dock.commandIcons = {};
            for (const [k, v] of Object.entries(rawDock.commandIcons)) {
                if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new Error('命令图标索引无效');
                dock.commandIcons[k] = v;
            }
        }
        if (rawDock.barIcons !== undefined) {
            if (!object(rawDock.barIcons)) throw new Error('栏位图标配置格式无效');
            dock.barIcons = {};
            for (const k of ['tabs', 'status']) {
                if (rawDock.barIcons[k] === undefined) continue;
                const v = rawDock.barIcons[k];
                if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new Error('栏位图标索引无效');
                dock.barIcons[k] = v;
            }
        }
        if (rawDock.migrations !== undefined) {
            if (!object(rawDock.migrations)) throw new Error('界面布局迁移标记无效');
            dock.migrations = {};
            for (const [k, v] of Object.entries(rawDock.migrations)) {
                if (typeof v !== 'boolean') throw new Error('界面布局迁移标记无效');
                dock.migrations[k] = v;
            }
        }
        if (rawDock.positions !== undefined) {
            if (!object(rawDock.positions)) throw new Error('界面栏位吸附位置格式无效');
            dock.positions = {};
            for (const target of ['dock', 'tabs', 'status', 'navigator']) {
                if (rawDock.positions[target] === undefined) continue;
                const pos = rawDock.positions[target];
                if (!object(pos) || !['top', 'right', 'bottom', 'left'].includes(pos.edge) ||
                    !['start', 'center', 'end'].includes(pos.align)) {
                    throw new Error('界面栏位吸附位置无效');
                }
                dock.positions[target] = { edge: pos.edge, align: pos.align };
            }
        }
        result.dockCustomizer = dock;
    }
    if (input.imageProcessorPresets != null) {
        if (!Array.isArray(input.imageProcessorPresets) || input.imageProcessorPresets.length > 20) {
            throw new Error('图片处理预设格式无效');
        }
        result.imageProcessorPresets = input.imageProcessorPresets.map(item => {
            if (!object(item) || typeof item.id !== 'string' || typeof item.name !== 'string' || !object(item.params)) {
                throw new Error('图片处理预设条目无效');
            }
            return {
                id: item.id,
                name: item.name,
                params: fields(item.params, [
                    'processorFormat', 'processorResizeEnabled', 'processorAspectMode', 'processorWidth',
                    'processorHeight', 'processorQualityEnabled', 'processorQuality', 'processorMaxSizeEnabled',
                    'processorMaxSizeValue', 'processorMaxSizeKb', 'processorMaxSizeUnit'
                ])
            };
        });
    }
    if (input.uiPreferences != null) {
        if (!object(input.uiPreferences)) throw new Error('界面偏好格式无效');
        const ui = {};
        if (input.uiPreferences.tabsHidden !== undefined) {
            if (typeof input.uiPreferences.tabsHidden !== 'boolean') throw new Error('标签栏显隐设置无效');
            ui.tabsHidden = input.uiPreferences.tabsHidden;
        }
        if (input.uiPreferences.statusCollapsed !== undefined) {
            if (typeof input.uiPreferences.statusCollapsed !== 'boolean') throw new Error('信息栏折叠设置无效');
            ui.statusCollapsed = input.uiPreferences.statusCollapsed;
        }
        if (input.uiPreferences.historySidebarWidth !== undefined) {
            const w = input.uiPreferences.historySidebarWidth;
            if (typeof w !== 'number' || !Number.isFinite(w) || w < 160 || w > 1200) {
                throw new Error('历史侧栏宽度设置无效');
            }
            ui.historySidebarWidth = Math.round(w);
        }
        if (input.uiPreferences.arrayAlignColumns !== undefined) {
            const cols = input.uiPreferences.arrayAlignColumns;
            if (typeof cols !== 'number' || ![2, 4, 6, 8].includes(cols)) {
                throw new Error('网格排列列数设置无效');
            }
            ui.arrayAlignColumns = cols;
        }
        if (input.uiPreferences.cameraPassthroughRef !== undefined) {
            if (typeof input.uiPreferences.cameraPassthroughRef !== 'boolean') throw new Error('机位参考图透传设置无效');
            ui.cameraPassthroughRef = input.uiPreferences.cameraPassthroughRef;
        }
        if (input.uiPreferences.sketchPadPrefs !== undefined) {
            ui.sketchPadPrefs = fields(input.uiPreferences.sketchPadPrefs, [
                'tool', 'color', 'strokeColor', 'fillColor', 'strokeEnabled', 'fillEnabled',
                'activeColorTarget', 'size', 'opacity', 'usePressure', 'smoothing', 'hardness', 'windowMode'
            ]);
        }
        if (input.uiPreferences.lastModels !== undefined) {
            ui.lastModels = fields(input.uiPreferences.lastModels, ['aiModel', 'chatModel']);
            for (const [k, v] of Object.entries(ui.lastModels)) {
                if (typeof v !== 'string') throw new Error('上次选用模型格式无效');
                ui.lastModels[k] = v;
            }
        }
        if (input.uiPreferences.lastAIParams !== undefined) {
            const rawParams = input.uiPreferences.lastAIParams;
            const lastParams = fields(rawParams, [
                'model', 'aspectRatio', 'imageSize', 'imageCount', 'imageFormat', 'transparentBg',
                'imageBackground', 'imageModeration', 'generationMode', 'imageQuality', 'thinking',
                'grounding', 'reverseRefEnabled', 'compressRefEnabled', 'reverseModel', 'reversePrompt',
                'width', 'height'
            ]);
            if (rawParams.lovartSpec != null) {
                if (!object(rawParams.lovartSpec)) throw new Error('Lovart 模型参数缓存无效');
                const spec = {};
                for (const key of ['id', 'name', 'dimension', 'ratio', 'size', 'quality', 'transparent', 'mode', 'maxRefs', 'needsRef']) {
                    const val = rawParams.lovartSpec[key];
                    if (val === undefined || val === null) continue;
                    if (!['string', 'number', 'boolean'].includes(typeof val)) throw new Error('Lovart 模型参数格式无效');
                    spec[key] = val;
                }
                for (const key of ['ratios', 'sizes', 'qualities']) {
                    const arr = rawParams.lovartSpec[key];
                    if (arr === undefined || arr === null) continue;
                    if (!Array.isArray(arr) || !arr.every(x => typeof x === 'string')) throw new Error('Lovart 模型参数列表无效');
                    spec[key] = arr.slice();
                }
                lastParams.lovartSpec = spec;
            }
            ui.lastAIParams = lastParams;
        }
        result.uiPreferences = ui;
    }
    if (includeCloudAccess) {
        // 凭据始终与本份备份中的地址和协议配对，不能与本机旧地址拼接。
        const api = result.aiConfig, storage = result.storageConfig, app = result.appSettings;
        if (typeof api?.baseUrl !== 'string' || !['openai', 'gemini'].includes(api.apiType) ||
            typeof storage?.webdavUrl !== 'string' || typeof app?.v1filesEndpoint !== 'string' ||
            !Array.isArray(result.customModels) || !Array.isArray(input.apiMemories)) {
            throw new Error('云备份缺少服务配置，请检查原设备上的设置');
        }
        result.cloudConfigVersion = cloudConfigVersion;
        credentials(input.aiConfig, api, ['apiKey', 'newApiUserId', 'newApiSystemToken']);
        credentials(input.storageConfig, storage, ['webdavUser', 'webdavPass']);
        credentials(input.appSettings, app, ['imgbbApiKey', 'comflyApiKey', 'v1filesApiKey']);
        result.customModels.forEach((model, i) => {
            credentials(input.customModels[i], model, ['apiKey']);
            // 旧模型未指定协议时沿用源设备的协议。无地址的独立密钥只保留，不允许参与请求。
            if (model.apiKey && !restoring && !model.apiType) model.apiType = api.apiType;
            if (model.apiKey && !['openai', 'gemini'].includes(model.apiType)) {
                throw new Error('模型独立密钥的协议无效，请检查模型高级设置');
            }
        });
        result.apiMemories = input.apiMemories.map(item => {
            const record = fields(item, ['id', 'name', 'apiType', 'baseUrl', 'updatedAt']);
            if (typeof record.id !== 'string' || typeof record.name !== 'string' ||
                typeof record.baseUrl !== 'string' || !record.baseUrl.trim() ||
                !['openai', 'gemini'].includes(record.apiType)) throw new Error('接口记忆缺少地址或协议');
            checkEndpoint(record.baseUrl);
            credentials(item, record, ['apiKey', 'newApiUserId', 'newApiSystemToken']);
            return record;
        });
        if (input.mcpAuthToken != null) {
            if (typeof input.mcpAuthToken !== 'string' || !/^[a-zA-Z0-9_-]{16,128}$/.test(input.mcpAuthToken)) {
                throw new Error('MCP 访问密钥格式无效');
            }
            result.mcpAuthToken = input.mcpAuthToken;
        }
    }
    return result;
}

function restoreLocalModelKeys(models) {
    const local = getCustomModels();
    for (const model of models) {
        const matches = local.filter(item => item && item.uid && item.uid === model.uid);
        const old = matches[0];
        if (matches.length === 1 && old.apiKey && old.baseUrl && old.apiType && old.apiType === model.apiType &&
            serviceTarget(old.baseUrl, old.apiType) === serviceTarget(model.baseUrl, model.apiType) && (old.modelId || old.id) === (model.modelId || model.id)
            && models.filter(item => item.uid === model.uid).length === 1) model.apiKey = old.apiKey;
    }
}

function collectFullConfig() {
    return collectConfiguration(false);
}

function collectCloudConfig() {
    return collectConfiguration(true);
}

function readBackupRecord(key, fallback) {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    try { return JSON.parse(raw); }
    catch { throw new Error('本机接口记忆或 MCP 配置损坏，已取消操作'); }
}

function collectConfiguration(cloud) {
    if (!flushPendingSettings()) throw new Error('设置保存失败，已取消备份');
    // 模型列表缓存不进入备份，缓存写入失败不影响已保存的配置。
    if (cloud && [...failedRecordWrites].some(key => key !== 'cached_api_models')) {
        throw new Error('本机有配置未保存，已取消云备份。请重试失败的操作，或重新加载后核对本机配置');
    }
    const historyRetentionDays = typeof getHistoryRetentionDays === 'function'
        ? getHistoryRetentionDays()
        : (localStorage.getItem('sys_history_retention_days') || '7');
    const defaultThemeId = typeof window.getCurrentCanvasThemeId === 'function'
        ? window.getCurrentCanvasThemeId()
        : 'coldgrid';
    const rawDockCustomizer = localStorage.getItem('kaguya_dock_customizer_v3') ?? localStorage.getItem('kaguya_dock_customizer_v2');
    let dockCustomizer;
    if (rawDockCustomizer !== null) {
        try { dockCustomizer = JSON.parse(rawDockCustomizer); }
        catch { throw new Error('本机界面布局自定义配置损坏，已取消操作'); }
    } else if (typeof window.getDockCustomizerState === 'function') {
        dockCustomizer = window.getDockCustomizerState();
    }
    const rawProcessorPresetList = localStorage.getItem('kaguya.imageProcessorPresetList.v1');
    let imageProcessorPresets = [];
    if (rawProcessorPresetList !== null) {
        try { imageProcessorPresets = JSON.parse(rawProcessorPresetList); }
        catch { throw new Error('本机图片处理预设损坏，已取消操作'); }
    } else if (typeof getImageProcessorPresetList === 'function') {
        imageProcessorPresets = getImageProcessorPresetList();
    } else {
        const legacyPresetRaw = localStorage.getItem('kaguya.imageProcessorPreset.v1');
        if (legacyPresetRaw !== null) {
            try {
                const legacyPreset = JSON.parse(legacyPresetRaw);
                if (legacyPreset && typeof legacyPreset === 'object') {
                    imageProcessorPresets = [{ id: 'legacy', name: '常用参数', params: legacyPreset }];
                }
            } catch { throw new Error('本机图片处理预设损坏，已取消操作'); }
        }
    }
    const uiPreferences = {
        tabsHidden: localStorage.getItem('canvas_tabs_hidden') === 'true',
        statusCollapsed: localStorage.getItem('canvas_status_collapsed') === 'true',
        cameraPassthroughRef: localStorage.getItem('kaguya.camera.passthroughRef') !== 'false'
    };
    const rawSidebarWidth = parseInt(localStorage.getItem('history_sidebar_width') || '', 10);
    if (Number.isFinite(rawSidebarWidth) && rawSidebarWidth >= 160 && rawSidebarWidth <= 1200) {
        uiPreferences.historySidebarWidth = Math.round(rawSidebarWidth);
    }
    const rawAlignCols = parseInt(localStorage.getItem('canvas_array_align_columns') || '', 10);
    if ([2, 4, 6, 8].includes(rawAlignCols)) {
        uiPreferences.arrayAlignColumns = rawAlignCols;
    }
    const rawSketchPrefs = localStorage.getItem('sketch_pad_prefs_v2');
    if (rawSketchPrefs !== null) {
        try { uiPreferences.sketchPadPrefs = JSON.parse(rawSketchPrefs); }
        catch { throw new Error('本机草图画板偏好损坏，已取消操作'); }
    }
    const lastModels = {};
    const savedAiModel = localStorage.getItem('ai_model');
    const savedChatModel = localStorage.getItem('chat_model');
    if (savedAiModel) lastModels.aiModel = savedAiModel;
    if (savedChatModel) lastModels.chatModel = savedChatModel;
    if (Object.keys(lastModels).length) uiPreferences.lastModels = lastModels;
    const rawLastAIParams = localStorage.getItem('ai_last_params');
    if (rawLastAIParams !== null) {
        try { uiPreferences.lastAIParams = JSON.parse(rawLastAIParams); }
        catch { throw new Error('本机上次绘图参数损坏，已取消操作'); }
    }
    const config = {
        aiConfig: aiConfig,
        storageConfig: { ...storageConfig, historyRetentionDays },
        appSettings: { ...appSettings, shortcuts: getShortcutMap() },
        canvasTheme: localStorage.getItem('kaguya_canvas_theme_v1') || defaultThemeId,
        coldgridThemeSettings: (() => {
            if (typeof getColdgridThemeSettings === 'function') return getColdgridThemeSettings();
            try { return JSON.parse(localStorage.getItem('kaguya_coldgrid_theme_settings_v1') || '{}'); } catch (_) { return {}; }
        })(),
        ...(dockCustomizer !== undefined ? { dockCustomizer } : {}),
        imageProcessorPresets,
        uiPreferences
    };
    // 界面读取失败可以暂时显示默认列表，备份不能用默认列表覆盖可用的云端内容。
    for (const [name, key] of Object.entries(configListKeys)) {
        config[name] = readConfigurationList(key) ?? (name === 'customModels' ? getCustomModels() :
            name === 'favoriteAIParams' ? getFavoriteAIParams() :
            name === 'modelCategories' ? (typeof getModelCategories === 'function' ? getModelCategories() : []) : []);
    }
    if (cloud) {
        config.apiMemories = readConfigurationList(apiMemoryStorageKey) ?? [];
        const mcp = readBackupRecord(mcpConfigStorageKey, null);
        if (mcp !== null) {
            if (!mcp?.authToken) throw new Error('MCP 配置不完整，已取消云备份');
            config.mcpAuthToken = mcp.authToken;
        }
    }
    return { ...portableConfiguration(config, cloud), exportedAt: new Date().toISOString() };
}

function restoredServiceValues(kind, incoming, cloud) {
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return;
    const api = kind === 'api';
    const loaded = readLocalConfiguration();
    const current = api ? loaded.aiConfig : loaded.storageConfig;
    const keys = api ? window.AI_CONFIG_STORAGE_KEYS : webdavStorageKeys;
    const address = api ? 'baseUrl' : 'webdavUrl';
    const credentials = api ? ['apiKey', 'newApiUserId', 'newApiSystemToken'] : ['webdavUser', 'webdavPass'];
    const next = { ...current };
    for (const name of Object.keys(keys)) {
        if (typeof incoming[name] === 'string') next[name] = incoming[name].trim();
    }
    const target = item => serviceTarget(item[address], api && item.apiType);
    const changed = target(current) !== target(next);
    if (changed && !cloud) for (const name of credentials) next[name] = '';
    return next;
}

// 只检查本次恢复会改写的字段，避免覆盖等待期间的本地修改。
function captureRestoreSettings() {
    const snapshot = new Map();
    for (const key of Object.keys(localStorage)) {
        if (/^(?:ai_|sys_|kaguya[_.]|canvas_tabs_hidden$|canvas_status_collapsed$|canvas_array_align_columns$|history_sidebar_width$|sketch_pad_prefs_v2$|chat_model$)/.test(key)) {
            snapshot.set(key, localStorage.getItem(key));
        }
    }
    return snapshot;
}

// 文件读取和远端响应都可能早于另一个窗口的 storage 事件。先让出当前任务，再串行核对和提交。
// 普通编辑仍按待写字段比较，不能把获得整份恢复锁等同于本机内容未变。
async function finishConfigurationRestore(input, revision, before, verify, fromCloud = false) {
    await new Promise(resolve => setTimeout(resolve, 0));
    const apply = async () => {
        if (verify) await verify();
        restoreConfiguration(input, revision, before, fromCloud);
    };
    return requestCanvasLock(configRevisionKey, { ifAvailable: true }, lock => {
        if (!lock) throw new Error('另一个窗口正在恢复，已保留本机设置');
        return apply();
    }, apply);
}

function restoreConfiguration(input, expectedRevision, before = null, fromCloud = false) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('配置格式无效');
    const cloud = fromCloud && Object.hasOwn(input, 'cloudConfigVersion');
    if (cloud && input.cloudConfigVersion !== cloudConfigVersion) throw new Error('暂不支持此云备份版本，未更改本机配置');
    const config = portableConfiguration(input, cloud, true);
    if (!cloud && config.customModels) restoreLocalModelKeys(config.customModels);
    const changes = new Map();
    const write = (key, value) => changes.set(key, String(value));
    function service(kind, incoming, keys) {
        if (!incoming || !Object.keys(keys).some(name => name in incoming)) return;
        for (const name of Object.keys(keys)) {
            if (incoming[name] != null && typeof incoming[name] !== 'string') throw new Error('服务配置格式无效');
        }
        const next = restoredServiceValues(kind, incoming, cloud);
        if (kind === 'api') for (const key of legacyApiKeys) changes.set(key, null);
        for (const [name, key] of Object.entries(keys)) write(key, next[name] || '');
    }
    service('api', config.aiConfig, window.AI_CONFIG_STORAGE_KEYS);
    service('webdav', config.storageConfig, webdavStorageKeys);
    const storage = config.storageConfig || {};
    for (const [name, key] of Object.entries(storageSettingKeys)) {
        if (storage[name] === undefined) continue;
        if (typeof storage[name] !== typeof storageConfig[name]) throw new Error('存储配置格式无效');
        write(key, storage[name]);
    }
    if (storage.historyRetentionDays !== undefined) {
        write('sys_history_retention_days', storage.historyRetentionDays);
    }
    const incoming = config.appSettings;
    if (incoming && Object.keys(incoming).length) {
        const next = readLocalConfiguration().appSettings;
        const oldEndpoint = next.v1filesEndpoint;
        for (const name of Object.keys(next)) {
            if (incoming[name] === undefined) continue;
            if (typeof incoming[name] !== typeof next[name] || incoming[name] === null || Array.isArray(incoming[name])) {
                throw new Error('应用配置格式无效');
            }
            next[name] = incoming[name];
        }
        if (next.fontSourceZh === 'file' && !next.fontFilePathZh) next.fontSourceZh = 'system';
        if (next.fontSourceEn === 'file' && !next.fontFilePathEn) next.fontSourceEn = 'system';
        if (!cloud && next.v1filesEndpoint !== oldEndpoint) next.v1filesApiKey = '';
        writeAppSettings(next, write);
        if (incoming.shortcuts) write('sys_shortcuts', serializeShortcutMap(incoming.shortcuts));
    }
    if (config.canvasTheme) {
        if (typeof config.canvasTheme !== 'string') throw new Error('主题格式无效');
        write('kaguya_canvas_theme_v1', config.canvasTheme);
    }
    if (config.coldgridThemeSettings) write('kaguya_coldgrid_theme_settings_v1', JSON.stringify(config.coldgridThemeSettings));
    if (config.dockCustomizer) write('kaguya_dock_customizer_v3', JSON.stringify(config.dockCustomizer));
    if (config.imageProcessorPresets !== undefined) {
        write('kaguya.imageProcessorPresetList.v1', JSON.stringify(config.imageProcessorPresets));
    }
    if (config.uiPreferences) {
        const ui = config.uiPreferences;
        if (ui.tabsHidden !== undefined) write('canvas_tabs_hidden', String(ui.tabsHidden));
        if (ui.statusCollapsed !== undefined) write('canvas_status_collapsed', String(ui.statusCollapsed));
        if (ui.historySidebarWidth !== undefined) write('history_sidebar_width', String(ui.historySidebarWidth));
        if (ui.arrayAlignColumns !== undefined) write('canvas_array_align_columns', String(ui.arrayAlignColumns));
        if (ui.cameraPassthroughRef !== undefined) write('kaguya.camera.passthroughRef', String(ui.cameraPassthroughRef));
        if (ui.sketchPadPrefs !== undefined) write('sketch_pad_prefs_v2', JSON.stringify(ui.sketchPadPrefs));
        if (ui.lastModels?.aiModel !== undefined) write('ai_model', ui.lastModels.aiModel);
        if (ui.lastModels?.chatModel !== undefined) write('chat_model', ui.lastModels.chatModel);
        if (ui.lastAIParams !== undefined) write('ai_last_params', JSON.stringify(ui.lastAIParams));
    }
    for (const [name, key] of Object.entries(configListKeys)) {
        if (config[name] !== undefined) write(key, JSON.stringify(config[name]));
    }
    if (cloud) {
        write(apiMemoryStorageKey, JSON.stringify(config.apiMemories));
        if (config.mcpAuthToken) {
            const local = readBackupRecord(mcpConfigStorageKey, {});
            if (!local || typeof local !== 'object' || Array.isArray(local)) throw new Error('本机 MCP 配置格式无效');
            write(mcpConfigStorageKey, JSON.stringify({ ...local, authToken: config.mcpAuthToken }));
        }
    }
    if (!changes.size) throw new Error('没有可导入的配置');
    if (before) {
        const conflict = [...changes.keys()].some(key => {
            const current = localStorage.getItem(key);
            return (before.get(key) ?? null) !== current && changes.get(key) !== current;
        });
        if (conflict || window._settingsSaveTimeout || window._settingsSaveFailed) {
            throw new Error('等待恢复时本机设置已修改，已保留本机设置');
        }
    }
    if (changes.has('sys_max_history_images') && parseHistoryLimit(changes.get('sys_max_history_images')) === null) {
        throw new Error('保留历史的张数必须是 0 到 5000 之间的整数');
    }
    commitConfiguration(changes, expectedRevision);
    if (config.canvasTheme || config.coldgridThemeSettings) {
        CanvasBus.emit(CanvasEvents.SETTINGS_THEME_RESTORED, config.canvasTheme || localStorage.getItem('kaguya_canvas_theme_v1') || 'coldgrid');
    }
}
