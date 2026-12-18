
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
        const storage = fields(input.storageConfig, ['mode', 'autoDownload', 'webdavUrl', 'webdavFile']);
        checkEndpoint(storage.webdavUrl);
        if (storage.webdavFile && /[?#:\\]/.test(storage.webdavFile)) throw new Error('WebDAV 文件名格式无效');
        result.storageConfig = storage;
    }
    if (input.appSettings != null) {
        const app = fields(input.appSettings, [
            'parallelNodeAutoChain', 'generationNotifications', 'blankLineEnterGenerate', 'photoshopControls',
            'openPhotoshopAfterImport', 'fixedCanvasBackground', 'aiParamWheelCycle', 'generationWaitEnabled',
            'generationWaitTime', 'previewRegenerateRequireHotkey', 'previewRegenerateHotkey', 'focusRequireHotkey',
            'focusHotkey', 'confirmImageReplaceOnImport', 'showShortcutTips', 'canvasImageQuality', 'connectionStyle',
            'historySidebarMode', 'startupRestoreMode', 'fontFamilyZh', 'fontFamilyEn', 'fontWeight', 'debugMode',
            'refImageMode', 'v1filesEndpoint', 'maxHistoryImages'
        ]);
        checkEndpoint(app.v1filesEndpoint);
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
    if (includeCloudAccess) {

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

    if (cloud && [...failedRecordWrites].some(key => key !== 'cached_api_models')) {
        throw new Error('本机有配置未保存，已取消云备份。请重试失败的操作，或重新加载后核对本机配置');
    }
    const config = {
        aiConfig: aiConfig,
        storageConfig: storageConfig,
        appSettings: { ...appSettings, shortcuts: getShortcutMap() },
        canvasTheme: localStorage.getItem('kaguya_canvas_theme_v1') || 'kaguya',
        coldgridThemeSettings: (() => {
            if (typeof getColdgridThemeSettings === 'function') return getColdgridThemeSettings();
            try { return JSON.parse(localStorage.getItem('kaguya_coldgrid_theme_settings_v1') || '{}'); } catch (_) { return {}; }
        })(),
    };

    for (const [name, key] of Object.entries(configListKeys)) {
        config[name] = readConfigurationList(key) ?? (name === 'customModels' ? getCustomModels() :
            name === 'favoriteAIParams' ? getFavoriteAIParams() : []);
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


function captureRestoreSettings() {
    const snapshot = new Map();
    for (const key of Object.keys(localStorage)) {
        if (/^(ai_|sys_|kaguya_)/.test(key)) snapshot.set(key, localStorage.getItem(key));
    }
    return snapshot;
}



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
        if (!cloud && next.v1filesEndpoint !== oldEndpoint) next.v1filesApiKey = '';
        writeAppSettings(next, write);
        if (incoming.shortcuts) write('sys_shortcuts', serializeShortcutMap(incoming.shortcuts));
    }
    if (config.canvasTheme) {
        if (typeof config.canvasTheme !== 'string') throw new Error('主题格式无效');
        write('kaguya_canvas_theme_v1', config.canvasTheme);
    }
    if (config.coldgridThemeSettings) write('kaguya_coldgrid_theme_settings_v1', JSON.stringify(config.coldgridThemeSettings));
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
    if (config.canvasTheme) CanvasBus.emit(CanvasEvents.SETTINGS_THEME_RESTORED, config.canvasTheme);
}
