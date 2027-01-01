// === 配置对象初始化 ===
window.AI_CONFIG_STORAGE_KEYS = {
    apiType: 'ai_apitype',
    apiKey: 'ai_apikey',
    baseUrl: 'ai_baseurl',
    defaultModel: 'ai_default_model',
    newApiUserId: 'sys_new_api_user_id',
    newApiSystemToken: 'sys_new_api_system_token'
};

// 零表示不保留历史。小数或损坏的旧字符串不能被截成零。
function parseHistoryLimit(value) {
    if (value === null) return 300;
    const count = Number(value);
    return /^\d+$/.test(value) && count <= 5000 ? count : null;
}

function getHistoryLimit() {
    try {
        // 跨页恢复尚未提交时，数量可能只是临时值，不能据此截断或消费关页暂存。
        const revision = localStorage.getItem(configRevisionKey);
        if (configurationWriteInProgress(revision)) return null;
        const limit = parseHistoryLimit(localStorage.getItem('sys_max_history_images'));
        return revision === localStorage.getItem(configRevisionKey) ? limit : null;
    } catch {
        return null;
    }
}

// 读取、写入和表单缺值都遵循首次启动的设置，图片资源的旧档缩略图尺寸另行处理。
const settingsDefaults = Object.freeze({
    blankLineEnterGenerate: false, canvasImageQuality: '800', fontWeight: '600', maxHistoryImages: 300
});

function getCanvasPreviewImageSizeLimit() {
    const quality = window.appSettings?.canvasImageQuality;
    if (quality === 'original') return 99999;
    return Math.max(1, Number(quality) || Number(settingsDefaults.canvasImageQuality));
}

function readLocalConfiguration(localStorage = window.localStorage) {
    const aiConfig = {
        apiType: localStorage.getItem('ai_apitype') || 'openai',
        apiKey: localStorage.getItem('ai_apikey') || '',
        baseUrl: localStorage.getItem('ai_baseurl') || '',
        defaultModel: localStorage.getItem('ai_default_model') || localStorage.getItem('ai_defaultmodel') || 'gemini-3-pro-image',
        newApiUserId: localStorage.getItem('sys_new_api_user_id') ?? localStorage.getItem('ai_new_api_user_id') ?? '',
        newApiSystemToken: localStorage.getItem('sys_new_api_system_token') ?? localStorage.getItem('ai_new_api_system_token') ?? ''
    };

    const migratedTempDirectory = localStorage.getItem('sys_temp_directory') || localStorage.getItem('sys_photoshop_cache_path') || '';

    const storageConfig = {
        cachePath: localStorage.getItem('sys_path_cache') || 'okay',
        autoDownload: localStorage.getItem('sys_auto_download') === 'true',
        manualDownloadPath: localStorage.getItem('sys_manual_download_path') || '',
        autoDownloadPath: localStorage.getItem('sys_auto_download_path') || '',
        mainDataDirectory: window.__KAGUYA_MAIN_DIR__ || localStorage.getItem('sys_main_data_directory') || '',
        tempDirectory: window.__KAGUYA_TEMP_DIR__ || migratedTempDirectory,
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

    const appSettings = {
        parallelNodeAutoChain: localStorage.getItem('sys_parallel_node_auto_chain') !== 'false',
        generationNotifications: localStorage.getItem('sys_generation_notifications') !== 'false',
        blankLineEnterGenerate: (localStorage.getItem('sys_blank_line_enter_generate') ?? String(settingsDefaults.blankLineEnterGenerate)) === 'true',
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
        canvasImageQuality: localStorage.getItem('sys_canvas_image_quality') || settingsDefaults.canvasImageQuality,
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

        fontWeight: localStorage.getItem('sys_font_weight') || localStorage.getItem('sys_font_sans_weight') || settingsDefaults.fontWeight,
        shortcuts: {},
        debugMode: localStorage.getItem('sys_debug_mode') === 'true',
        operationLogging: localStorage.getItem('sys_operation_logging') !== 'false',

        // 参考图上传图床配置
        refImageMode: localStorage.getItem('sys_ref_image_mode') || 'base64',
        imgbbApiKey: localStorage.getItem('sys_imgbb_apikey') || '',
        comflyApiKey: localStorage.getItem('sys_comfly_apikey') || '',
        v1filesEndpoint: localStorage.getItem('sys_v1files_endpoint') || '',
        v1filesApiKey: localStorage.getItem('sys_v1files_apikey') || '',

        // 历史记录保存张数
        maxHistoryImages: parseHistoryLimit(localStorage.getItem('sys_max_history_images')) ?? settingsDefaults.maxHistoryImages
    };
    return { aiConfig, storageConfig, appSettings };
}

Object.assign(window, readLocalConfiguration());

const configRevisionKey = 'kaguya_config_revision';
let configRevision = localStorage.getItem(configRevisionKey);

// 整份清空/恢复会更换版本。普通编辑只同步实际改变的字段，保留其他窗口的无关草稿。
// 记录表单实际看过的原始值。提交结束时只推进本页写过的项，不能吞掉同时到达的外部变化。
const observedValues = new Map();
function observeConfiguration() {
    observedValues.clear();
    const read = key => {
        const value = localStorage.getItem(key);
        observedValues.set(key, value);
        return value;
    };
    read('sys_shortcuts');
    return readLocalConfiguration({ getItem: read });
}

let observedSettings = observeConfiguration();
let observedShortcuts = observedValues.get('sys_shortcuts');

function syncEditedSettings() {
    const saved = observeConfiguration();
    const groups = new Map();
    for (const [group, fields] of Object.entries(saved)) {
        const changed = new Set(Object.keys(fields).filter(key =>
            key !== 'shortcuts' && !Object.is(fields[key], observedSettings[group][key])));
        if (!changed.size) continue;
        // 地址与凭据成组更新，不能把旧表单的密钥拼给新目标。
        for (const keys of [
            ['apiType', 'baseUrl', 'apiKey', 'newApiUserId', 'newApiSystemToken'],
            ['webdavUrl', 'webdavUser', 'webdavPass'],
            ['v1filesEndpoint', 'v1filesApiKey']
        ]) {
            if (keys.some(key => changed.has(key))) keys.forEach(key => changed.add(key));
        }
        for (const key of changed) window[group][key] = fields[key];
        groups.set(group, changed);
    }
    observedSettings = saved;
    const shortcuts = observedValues.get('sys_shortcuts');
    const refreshShortcuts = shortcuts !== observedShortcuts && typeof getShortcutMap === 'function';
    if (refreshShortcuts) {
        observedShortcuts = shortcuts;
        window.shortcutSettingsDraft = {};
        window.appSettings.shortcuts = getShortcutMap();
    }
    if (groups.size || refreshShortcuts) CanvasBus.emit(CanvasEvents.SETTINGS_EDITED, { groups, shortcuts: refreshShortcuts });
}

// 整份替换是同步操作。窗口异常中止留下的标记不能永久禁止其他页面保存。
function configurationWriteInProgress(revision) {
    const match = /^writing:(\d+):/.exec(revision);
    return !!match && Math.abs(Date.now() - Number(match[1])) < 30000;
}

let configurationRetry;
function syncConfiguration() {
    const current = localStorage.getItem(configRevisionKey);
    if (configurationWriteInProgress(current)) {
        // 可能只收到开始写入的通知。完成前禁用旧值，同一时间只安排一次复查。
        if (!configurationRetry) configurationRetry = setTimeout(() => {
            configurationRetry = null;
            syncConfiguration();
        }, 100);
        return false;
    }
    clearTimeout(configurationRetry);
    configurationRetry = null;
    if (current === configRevision) {
        syncEditedSettings();
        return true;
    }
    clearTimeout(window._settingsSaveTimeout);
    window._settingsSaveTimeout = null;
    window._settingsSaveFailed = false;
    const loaded = observeConfiguration();
    for (const [name, values] of Object.entries(loaded)) {
        const target = window[name];
        for (const key of Object.keys(target)) delete target[key];
        Object.assign(target, values);
    }
    configRevision = current;
    failedRecordWrites.clear();
    observedSettings = loaded;
    observedShortcuts = observedValues.get('sys_shortcuts');
    window.shortcutSettingsDraft = {};
    CanvasBus.emit(CanvasEvents.SETTINGS_REPLACED);
    return false;
}

window.addEventListener('storage', event => {
    if (event.storageArea === localStorage && (!event.key || event.key === configRevisionKey ||
        /^(sys_|ai_(?:api|baseurl|default|new_api))/.test(event.key))) syncConfiguration();
});

// 浏览器原生输入框会阻塞当前任务。关闭后先让出一轮，再核对其他窗口的配置变化。
async function configurationUnchangedAfterDialog(revision) {
    await new Promise(resolve => setTimeout(resolve, 0));
    return syncConfiguration() && revision === configRevision;
}

// 整份清空或恢复先标记正在写入，其他窗口只在最终版本就绪后重读表单。
function commitConfiguration(changes, expectedRevision, { factory = false } = {}) {
    if (expectedRevision !== configRevision || expectedRevision !== localStorage.getItem(configRevisionKey) ||
        configurationWriteInProgress(expectedRevision)) {
        syncConfiguration();
        throw new Error('本地配置已更新，已取消旧操作');
    }
    changes.set(configRevisionKey, window.crypto?.randomUUID?.() || Date.now() + '-' + Math.random());
    writeConfigurationKeys(changes, false, null, factory);
    syncConfiguration();
}

// 列表、记忆和自动化配置沿用既有写入顺序与回退。拒写后不能让自动备份把旧值当成新值。
const failedRecordWrites = new Set();
const configurationListRecords = new Set([...Object.values(configListKeys), apiMemoryStorageKey, 'ai_model_categories']);

// 界面可以暂时显示空列表或预设。日常更新和备份不能把它当作完整原件。
function readConfigurationList(key, raw = localStorage.getItem(key)) {
    if (raw === null) return null;
    try {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list;
    } catch (_) {}
    throw new Error('本地配置列表损坏，已取消操作并保留原记录，请先检查本机配置');
}

// 列表草稿只在内存里留一份读入时的基线。保留对方新增及未被本次修改的条目。
// 交互入口在锁内重新读列表并同步提交。旧宿主没有 Web Locks 时保留读回和冲突检查。
function runListEdit(action) {
    if (!navigator.locks?.request) return action();
    const revision = configRevision;
    return navigator.locks.request('canvas-settings-lists', () => {
        if (!syncConfiguration() || revision !== configRevision) {
            showToast('配置已更改，请重新操作');
            return false;
        }
        return action();
    });
}

const listDrafts = new WeakMap();
function trackListDraft(key, fallback = () => []) {
    const revision = localStorage.getItem(configRevisionKey);
    const raw = localStorage.getItem(key);
    let list;
    try { list = JSON.parse(raw); } catch (_) {}
    if (!Array.isArray(list)) list = fallback();
    listDrafts.set(list, { key, revision, base: JSON.stringify(list), raw });
    return list;
}

function mergeConfigurationList(key, list, saved) {
    const draft = listDrafts.get(list);
    if (!draft || draft.key !== key) return list;
    const conflict = () => { throw new Error('其他窗口已更改同一项，已保留现有配置，请重新打开编辑'); };
    if (draft.revision !== configRevision) conflict();
    const base = JSON.parse(draft.base);
    if (saved === null && draft.raw !== null) conflict();
    const current = saved ?? base;
    const models = key === configListKeys.customModels;
    const params = key === configListKeys.favoriteAIParams;
    const id = item => models ? getCustomModelRef(item) : item?.id;
    const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
    const same = (a,b) => {
        if (params) {
            if (getAIParamFavoriteKey(a) !== getAIParamFavoriteKey(b)) return false;
            const { id: idA, createdAt: timeA, ...left } = normalizeAIParamFavoriteItem(a);
            const { id: idB, createdAt: timeB, ...right } = normalizeAIParamFavoriteItem(b);
            if (!equal(left, right)) conflict();
            return true;
        }
        if (!models) return equal(a,b);
        const {uid: uidA, ...left} = a;
        const {uid: uidB, ...right} = b;
        return equal(left, right);
    };
    const index = items => {
        const map = new Map(items.map(item => [id(item),item]));
        if (map.size !== items.length || [...map.keys()].some(k => !k)) conflict();
        return map;
    };
    if (equal(base,current)) {
        // 普通更新沿用原顺序。新增一模一样的自定义模型不制造第二份引用。
        if (!models || list.length <= base.length) return list;
        const known = new Set(base.map(id));
        return list.filter((item,i) => known.has(id(item)) || !list.some((v,j) =>
            (known.has(id(v)) || j<i) && same(item,v)));
    }
    const before = index(base), other = index(current), mine = index(list);
    const result = new Map(other);
    for (const [key, old] of before) {
        const next = mine.get(key);
        if (equal(old,next)) continue;
        if (!equal(old,other.get(key)) && !equal(next,other.get(key))) conflict();
        if (next) result.set(key,next);
        else result.delete(key);
    }
    for (const [key, item] of mine) {
        if (before.has(key)) continue;
        if (other.has(key) && !same(other.get(key),item)) conflict();
        if (![...result.values()].some(row => same(row,item))) result.set(key,item);
    }
    const survivor = k => before.has(k) && result.has(k);
    const order = rows => [...rows.keys()].filter(survivor);
    const previous = order(before), local = order(mine), remote = order(other);
    if (!equal(previous,local) && !equal(previous,remote) && !equal(local,remote)) conflict();
    const keys = equal(previous,local) ? [...other.keys(),...mine.keys()] : [...mine.keys(),...other.keys()];
    const merged = [...new Set(keys)].filter(k=>result.has(k)).map(k=>result.get(k));
    if (params && (merged.length > 30 || new Set(merged.map(getAIParamFavoriteKey)).size !== merged.length)) conflict();
    return merged;
}

function saveConfigurationRecords(records, scalarFields = []) {
    const changes = new Map(scalarFields);
    const originals = new Map();
    try {
        for (const [key, value] of records) {
            let output = value;
            if (configurationListRecords.has(key)) {
                const raw = localStorage.getItem(key);
                originals.set(key, raw);
                const saved = readConfigurationList(key, raw);
                if (Array.isArray(value)) output = mergeConfigurationList(key, value, saved);
                if (!Array.isArray(value)) throw new Error('配置列表格式不正确，未保存');
            }
            changes.set(key, JSON.stringify(output));
        }
        writeConfigurationKeys(changes, true, originals);
        for (const key of changes.keys()) failedRecordWrites.delete(key);
        return true;
    } catch (error) {
        failedRecordWrites.add(records[0][0]);
        window.showToast?.(error.message || '本机未保存，请检查存储后重试', 'error');
        return false;
    }
}

function writeConfigurationKeys(changes, verify = false, originals, factory = false) {
    const previous = new Map();
    // 先移除旧目标的授权，回退时先恢复地址，最后才恢复凭据。
    const targets = [
        [['ai_baseurl', 'ai_apitype'], ['ai_apikey', 'sys_new_api_user_id', 'sys_new_api_system_token', ...legacyApiKeys]],
        [['sys_webdav_url'], ['sys_webdav_user', 'sys_webdav_pass']],
        [['sys_v1files_endpoint'], ['sys_v1files_apikey']]
    ];
    const ordinary = !changes.has(configRevisionKey);
    const expected = ordinary ? new Map(observedValues) : null;
    if (expected && originals) for (const [key, raw] of originals) expected.set(key, raw);
    const detached = new Set();
    const authorizations = new Set(targets.flatMap(([, keys]) => keys));
    const order = key => key === configRevisionKey ? 2 : authorizations.has(key) ? 1 : 0;
    let owner = configRevision;
    function checkOwner() {
        if (localStorage.getItem(configRevisionKey) !== owner) throw new Error('配置正在变更');
    }
    function checkField(key) {
        if (expected?.has(key) && expected.get(key) !== localStorage.getItem(key)) {
            throw new Error('设置已在其他窗口变更');
        }
    }
    try {
        checkOwner();
        if (!ordinary) {
            const pending = 'writing:' + Date.now() + ':' + changes.get(configRevisionKey);
            try {
                localStorage.setItem(configRevisionKey, pending);
            } catch (error) {
                if (!factory || error.name !== 'QuotaExceededError') throw error;
                // 仅在确认恢复出厂后，用本就要清空的缓存和偏好给标记腾空间，避免拆开地址和密钥。
                const paired = new Set(targets.flat(2));
                const candidates = new Set(['cached_api_models', ...changes.keys()]);
                for (const key of candidates) {
                    if (changes.get(key) !== null || paired.has(key)) continue;
                    checkOwner();
                    const old = localStorage.getItem(key);
                    if (old === null) continue;
                    localStorage.removeItem(key);
                    previous.set(key, old);
                    try { localStorage.setItem(configRevisionKey, pending); break; }
                    catch (retry) { if (retry.name !== 'QuotaExceededError') throw retry; }
                }
                if (localStorage.getItem(configRevisionKey) !== pending) throw error;
            }
            // 回退按相反顺序，先撤销标记再恢复腾出的空间。
            previous.set(configRevisionKey, owner);
            owner = pending;
        }
        for (const [addresses, secrets] of targets) {
            if (!addresses.some(key => changes.has(key) &&
                changes.get(key) !== (ordinary ? expected.get(key) : localStorage.getItem(key)))) continue;
            for (const key of [...addresses, ...secrets]) checkField(key);
            for (const key of secrets) {
                const old = localStorage.getItem(key);
                if (old === null) continue;
                checkOwner();
                localStorage.removeItem(key);
                previous.set(key, old);
                detached.add(key);
                expected?.set(key, null);
            }
        }
        for (const [key, value] of [...changes].sort(([a], [b]) => order(a) - order(b))) {
            // 普通保存跳过未编辑的字段。写凭据前再核对服务地址，防止读取表单后目标刚好切换。
            if (expected?.has(key) && expected.get(key) === value) continue;
            checkOwner();
            checkField(key);
            if (ordinary && authorizations.has(key)) {
                const [addresses] = targets.find(([, keys]) => keys.includes(key));
                for (const address of addresses) checkField(address);
            }
            const old = localStorage.getItem(key);
            if (old === value) continue;
            if (value === null) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
            if (!previous.has(key)) previous.set(key, old);
            expected?.set(key, value);
        }
        if (verify) {
            checkOwner();
            for (const [key, value] of changes) {
                if (localStorage.getItem(key) !== value) throw new Error('配置读回不一致');
            }
        }
        if (ordinary) {
            for (const key of previous.keys()) {
                if (!verify || observedValues.has(key)) observedValues.set(key, expected.get(key));
            }
            observedSettings = readLocalConfiguration({ getItem: key => observedValues.get(key) ?? null });
            observedShortcuts = observedValues.get('sys_shortcuts');
        }
    } catch (error) {
        // 版本已被另一窗口接管时，旧窗口的回滚也不能覆盖新配置。
        if (localStorage.getItem(configRevisionKey) !== owner) {
            syncConfiguration();
            throw new Error('本地配置已更新，已取消旧操作');
        }
        let incomplete = false;
        // 同一服务被接管后，回退也不能把旧凭据装到新地址上。
        const skip = new Set();
        if (ordinary) {
            for (const [addresses, secrets] of targets) {
                const group = [...addresses, ...secrets];
                if (group.some(key => expected.has(key) && expected.get(key) !== localStorage.getItem(key))) {
                    for (const key of group) skip.add(key);
                }
            }
        }
        for (const key of detached) {
            if (skip.has(key)) continue;
            expected?.set(key, null);
            try { localStorage.removeItem(key); } catch { incomplete = true; }
        }
        for (const [key, old] of [...previous].reverse()) {
            if (skip.has(key) || (expected?.has(key) && expected.get(key) !== localStorage.getItem(key))) {
                incomplete = true;
                continue;
            }
            if (incomplete && detached.has(key)) continue;
            try {
                if (old === null) localStorage.removeItem(key);
                else localStorage.setItem(key, old);
            } catch { incomplete = true; }
        }
        if (incomplete) throw new Error('配置写入和回退均未完成，请检查本地存储后重新加载');
        if (['配置正在变更', '设置已在其他窗口变更', '本地配置已更新，已取消旧操作'].includes(error?.message)) throw error;
        const reason = error?.name === 'QuotaExceededError' ? '本机设置存储已满' : '配置写入失败';
        throw new Error(reason + '，已保留原配置', { cause: error });
    }
}

function writeAppSettings(settings, write) {
    write('sys_parallel_node_auto_chain', String(settings.parallelNodeAutoChain !== false));
    write('sys_generation_notifications', String(!!settings.generationNotifications));
    write('sys_blank_line_enter_generate', String(settings.blankLineEnterGenerate ?? settingsDefaults.blankLineEnterGenerate));
    write('sys_photoshop_controls', String(!!settings.photoshopControls));
    write('sys_open_photoshop_after_import', String(!!settings.openPhotoshopAfterImport));
    write('sys_fixed_canvas_background', String(settings.fixedCanvasBackground !== false));
    write('sys_ai_param_wheel_cycle', String(!!settings.aiParamWheelCycle));
    write('sys_generation_wait_enabled', String(settings.generationWaitEnabled !== false));
    write('sys_generation_wait_time', String(settings.generationWaitTime ?? 3));
    write('sys_preview_regenerate_require_hotkey', String(!!settings.previewRegenerateRequireHotkey));
    write('sys_preview_regenerate_hotkey', settings.previewRegenerateHotkey ?? '');
    write('sys_focus_require_hotkey', String(!!settings.focusRequireHotkey));
    write('sys_focus_hotkey', settings.focusHotkey ?? '');
    write('sys_confirm_image_replace_on_import', String(settings.confirmImageReplaceOnImport !== false));
    write('sys_show_shortcut_tips', String(settings.showShortcutTips !== false));
    write('sys_canvas_image_quality', settings.canvasImageQuality || settingsDefaults.canvasImageQuality);
    write('sys_connection_style', settings.connectionStyle || 'bezier');
    write('sys_history_sidebar_mode', settings.historySidebarMode || 'autohide');
    write('sys_startup_restore_action', settings.startupRestoreMode || 'ask');

    // 双字体持久化
    write('sys_font_source_zh', settings.fontSourceZh || 'system');
    write('sys_font_family_zh', settings.fontFamilyZh || 'Microsoft YaHei');
    write('sys_font_file_path_zh', settings.fontFilePathZh || '');
    write('sys_font_source_en', settings.fontSourceEn || 'system');
    write('sys_font_family_en', settings.fontFamilyEn || 'Segoe UI');
    write('sys_font_file_path_en', settings.fontFilePathEn || '');

    write('sys_font_weight', settings.fontWeight || settingsDefaults.fontWeight);
    write('sys_debug_mode', String(!!settings.debugMode));
    write('sys_operation_logging', String(settings.operationLogging !== false));

    // 参考图上传图床配置持久化
    write('sys_ref_image_mode', settings.refImageMode || 'base64');
    write('sys_imgbb_apikey', settings.imgbbApiKey || '');
    write('sys_comfly_apikey', settings.comflyApiKey || '');
    write('sys_v1files_endpoint', settings.v1filesEndpoint || '');
    write('sys_v1files_apikey', settings.v1filesApiKey || '');

    // 历史记录保存张数持久化
    write('sys_max_history_images', String(settings.maxHistoryImages ?? settingsDefaults.maxHistoryImages));
}

window.persistAppSettings = function persistAppSettings() {
    if (!syncConfiguration()) return false;
    return commitAppSettings(new Map());
};

// 侧栏和导入确认只提交对应选项，不顺带写入设置页当前的快捷键和其他草稿。
function commitAppPreference(field, value) {
    if (!syncConfiguration()) return false;
    const previous = observedSettings.appSettings;
    const baseline = new Map();
    writeAppSettings(previous, (key, item) => baseline.set(key, item));
    const changes = new Map();
    writeAppSettings({ ...previous, [field]: value }, (key, item) => {
        if (baseline.get(key) !== item) changes.set(key, String(item));
    });
    try {
        if (changes.size) writeConfigurationKeys(changes);
        window.appSettings[field] = value;
        return true;
    } catch (error) {
        window.showToast?.(error.message);
        return false;
    }
}

function commitShortcutPreferences(map) {
    if (!syncConfiguration()) return false;
    try {
        writeConfigurationKeys(new Map([['sys_shortcuts', serializeShortcutMap(map)]]));
        window.shortcutSettingsDraft = {};
        window.appSettings.shortcuts = getShortcutMap();
        return true;
    } catch (error) {
        window.showToast?.(error.message);
        return false;
    }
}

function commitAppSettings(changes, draft = window.appSettings) {
    writeAppSettings(draft, (key, value) => changes.set(key, String(value)));
    if (typeof serializeShortcutMap === 'function') changes.set('sys_shortcuts', serializeShortcutMap(draft.shortcuts || {}));
    try {
        writeConfigurationKeys(changes);
        Object.assign(window.appSettings, draft);
        if (typeof getShortcutMap === 'function') {
            window.shortcutSettingsDraft = {};
            window.appSettings.shortcuts = getShortcutMap();
        }
        return true;
    } catch (error) {
        Object.assign(window.appSettings, readLocalConfiguration().appSettings);
        if (typeof getShortcutMap === 'function') window.appSettings.shortcuts = getShortcutMap();
        window.showToast?.(error.message);
        return false;
    }
}

function modelServiceRoot(address) {
    const raw = String(address || '').trim().replace(/\/+$/, '');
    // OpenAI 兼容请求补 /v1，Gemini 请求会先去掉它。保留传输协议、端口和服务子路径。
    if (/^(?:https?:\/\/)?[^/:]+(?::\d+)?(?:\/[^/]+)*$/.test(raw) &&
        !/[?#\\@\s%]/.test(raw) && !/(?:^|\/)\.\.?(?:\/|$)/.test(raw)) {
        try {
            const url = new URL(/^https?:\/\//.test(raw) ? raw : 'https://' + raw);
            url.pathname = url.pathname.replace(/\/v1$/, '') || '/';
            return url;
        } catch { /* 不完整的地址不能跨协议借用密钥 */ }
    }
    return null;
}

function serviceTarget(address, protocol) {
    const root = protocol === 'openai' && modelServiceRoot(address);
    if (root) return JSON.stringify([protocol, root.origin, root.pathname]);
    const raw = String(address || '').trim().replace(/\/+$/, '');
    return JSON.stringify([String(protocol || ''), raw]);
}

const storageSettingKeys = {
    cachePath: 'sys_path_cache', autoDownload: 'sys_auto_download', manualDownloadPath: 'sys_manual_download_path',
    autoDownloadPath: 'sys_auto_download_path', mode: 'sys_storage_mode'
};
const webdavStorageKeys = {
    webdavUrl: 'sys_webdav_url', webdavUser: 'sys_webdav_user',
    webdavPass: 'sys_webdav_pass', webdavFile: 'sys_webdav_file'
};
function addStorageSettingChanges(changes) {
    for (const [name, key] of Object.entries({ ...storageSettingKeys, ...webdavStorageKeys })) {
        changes.set(key, String(storageConfig[name] ?? ''));
    }
    changes.set('sys_main_data_directory', storageConfig.mainDataDirectory || '');
    changes.set('sys_temp_directory', storageConfig.tempDirectory || '');
    changes.set('sys_photoshop_cache_path', null);
}

window.getDefaultManualDownloadPath = function getDefaultManualDownloadPath() {
    return String(window.__KAGUYA_DEFAULT_MANUAL_DOWNLOAD_DIR__ || '').trim();
};

window.getDefaultAutoDownloadPath = function getDefaultAutoDownloadPath() {
    return String(window.__KAGUYA_DEFAULT_AUTO_DOWNLOAD_DIR__ || '').trim();
};

window.getEffectiveManualDownloadPath = function getEffectiveManualDownloadPath() {
    return String(window.storageConfig?.manualDownloadPath || '').trim() || window.getDefaultManualDownloadPath();
};

window.getEffectiveAutoDownloadPath = function getEffectiveAutoDownloadPath() {
    return String(window.storageConfig?.autoDownloadPath || '').trim() || window.getDefaultAutoDownloadPath();
};

function persistStorageSettings() {
    if (!syncConfiguration()) return false;
    const before = readLocalConfiguration().storageConfig;
    const changes = new Map();
    addStorageSettingChanges(changes);
    try {
        writeConfigurationKeys(changes);
    } catch (error) {
        Object.assign(storageConfig, before);
        showToast(error.message);
        return false;
    }
    CanvasBus.emit(CanvasEvents.STORAGE_SETTINGS_SAVED);
    return true;
}

const legacyApiKeys = ['ai_new_api_user_id', 'ai_new_api_system_token'];

// 先移除旧授权再存新地址。遇到配额错误，整组恢复，防止下次启动时新旧值拼接。
window.persistAiConfigValues = function persistAiConfigValues(config) {
    if (!syncConfiguration()) throw new Error('设置已更新，请重新确认');
    writeConfigurationKeys(apiSettingChanges(config));
};

function apiSettingChanges(config) {
    const changes = new Map(legacyApiKeys.map(key => [key, null]));
    for (const [name, key] of Object.entries(window.AI_CONFIG_STORAGE_KEYS)) {
        if (config[name] !== undefined) changes.set(key, config[name] || '');
    }
    return changes;
}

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
    const serialized = JSON.stringify({
        model: node.model || window.aiConfig.defaultModel,
        ...(node.lovartSpec?.id === node.model && node.lovartSpec ? { lovartSpec: node.lovartSpec } : {}),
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
    });
    const prev = localStorage.getItem('ai_last_params');
    if (safeLocalStorageSet('ai_last_params', serialized) && prev !== serialized) {
        window.scheduleGDriveAutoBackup?.();
    }
};
