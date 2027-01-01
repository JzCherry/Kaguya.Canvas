// === 预设包导出与拖入导入对比覆盖模块 ===
(function initPresetPackageModule() {
    const PRESET_FORMAT = 'kaguya-preset-package';
    const PRESET_VERSION = 1;
    const PRESET_EXT = '.kagycfg';
    const MAX_PRESET_BYTES = 10 * 1024 * 1024;
    const MAX_IMAGE_PROCESSOR_PRESETS = 20;

    // 强制排除字段清单（文档提示与双端过滤双重兜底）
    const FORCED_EXCLUSION_SUMMARY = [
        '本机路径（主数据目录、临时目录、手动/自动下载目录、缓存路径、本地字体文件路径）',
        '云同步与登录态（Google Drive、WebDAV 地址/账号/密码/文件名）',
        'MCP 密钥与服务配置、本机 Agent / Lovart CLI',
        '生成历史记录、生图统计、最近打开记录、本机运行日志'
    ];

    const FORCED_EXCLUDED_TOP_KEYS = new Set([
        'mcpAuthToken', 'mcpConfig', 'kaguya_mcp_config_v1',
        'generationHistory', 'history', 'genStats', 'stats',
        'recentFiles', 'operationLog', 'operationLogging',
        'localAgent', 'gdrive', 'googleDrive'
    ]);

    const FORCED_EXCLUDED_STORAGE_KEYS = new Set([
        'cachePath', 'manualDownloadPath', 'autoDownloadPath',
        'mainDataDirectory', 'tempDirectory',
        'webdavUrl', 'webdavUser', 'webdavPass', 'webdavFile'
    ]);

    const FORCED_EXCLUDED_APP_KEYS = new Set([
        'fontFilePathZh', 'fontFilePathEn', 'operationLogging'
    ]);

    const DEFAULT_AI_PARAM_KEYS = [
        'model', 'aspectRatio', 'imageSize', 'imageCount', 'imageFormat', 'transparentBg',
        'imageBackground', 'imageModeration', 'generationMode', 'imageQuality', 'thinking',
        'grounding', 'reverseRefEnabled', 'compressRefEnabled', 'reverseModel', 'reversePrompt',
        'width', 'height'
    ];

    // 图标路径（Morphicons 24×24 描边标准）
    const ICONS = {
        chevronDown: '<path d="m6 9 6 6 6-6"/>',
        eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
        eyeOff: '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.52 13.52 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/>',
        shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
        key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
        warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>'
    };

    function svgIcon(name, cls = 'svg-icon') {
        const body = ICONS[name] || '';
        return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
    }

    function isPlainObject(v) {
        return !!v && typeof v === 'object' && !Array.isArray(v);
    }

    function deepClone(v) {
        if (v === undefined) return undefined;
        return JSON.parse(JSON.stringify(v));
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function getParamSchemaKeys() {
        if (Array.isArray(window.AI_PARAM_SCHEMA) && window.AI_PARAM_SCHEMA.length) {
            return window.AI_PARAM_SCHEMA.map(p => p.key).filter(Boolean);
        }
        return DEFAULT_AI_PARAM_KEYS.slice();
    }

    function getConfigListKeyMap() {
        if (typeof configListKeys === 'object' && configListKeys) return configListKeys;
        return {
            customModels: 'ai_custom_models',
            favoriteModels: 'ai_favorite_models',
            favoriteAIParams: 'ai_favorite_params',
            favoritePrompts: 'ai_favorite_prompts',
            favoriteReversePrompts: 'ai_favorite_reverse_prompts',
            modelCategories: 'ai_model_categories'
        };
    }

    function getApiMemoryKey() {
        return typeof apiMemoryStorageKey === 'string' ? apiMemoryStorageKey : 'ai_api_memory_list';
    }

    function getAiConfigStorageKeys() {
        return window.AI_CONFIG_STORAGE_KEYS || {
            apiType: 'ai_apitype',
            apiKey: 'ai_apikey',
            baseUrl: 'ai_baseurl',
            defaultModel: 'ai_default_model',
            newApiUserId: 'sys_new_api_user_id',
            newApiSystemToken: 'sys_new_api_system_token'
        };
    }

    function validatePresetEndpoint(value, label = '服务地址') {
        if (value === undefined || value === null || value === '') return;
        if (typeof value !== 'string') throw new Error(`${label}格式无效`);
        const trimmed = value.trim();
        if (!trimmed) return;
        if (!/[?#\\]/.test(trimmed) && !/^(?:file:|[a-z]:\/)/i.test(trimmed)) {
            try {
                const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : 'https://' + trimmed);
                if (!parsed.username && !parsed.password) return;
            } catch {}
        }
        throw new Error(`${label}含授权信息、查询参数或格式无效，请检查后再试`);
    }

    function stableStringify(val) {
        if (val === undefined) return 'undefined';
        if (val === null || typeof val !== 'object') return JSON.stringify(val);
        if (Array.isArray(val)) return '[' + val.map(stableStringify).join(',') + ']';
        const keys = Object.keys(val).filter(k => val[k] !== undefined).sort();
        return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(val[k])).join(',') + '}';
    }

    function valuesEqual(a, b) {
        if (a === b) return true;
        if ((a === undefined || a === null || a === '') && (b === undefined || b === null || b === '')) return true;
        return stableStringify(a) === stableStringify(b);
    }

    function maskSecret(val) {
        const s = String(val ?? '');
        if (!s) return '（空）';
        if (s.length <= 8) return `${'*'.repeat(s.length)} (${s.length} 字符)`;
        return `${s.slice(0, 4)}****${s.slice(-4)} (${s.length} 字符)`;
    }

    function isPresetPackageFile(file) {
        return !!file && /\.kagycfg$/i.test(String(file.name || ''));
    }

    // === 枚举中文标签 ===
    const VALUE_LABELS = {
        apiType: { openai: 'OpenAI 兼容', gemini: 'Gemini 原生' },
        canvasTheme: { kaguya: '默认蓝白', bumblebee: '大黄蜂', comic: '粗漫画', coldgrid: '冷峻田字格' },
        connectionStyle: { bezier: '贝塞尔曲线', circuit: '电路折线', straight: '直线' },
        historySidebarMode: { autohide: '自动隐藏', fixed: '固定展开', collapsed: '默认收起' },
        startupRestoreMode: { ask: '启动时询问', never: '打开新画布', always: '自动恢复上次画布' },
        canvasImageQuality: { original: '原图质量', '1600': '高清 (1600px)', '1200': '清晰 (1200px)', '800': '均衡 (800px)', '600': '流畅 (600px)' },
        refImageMode: { base64: 'Base64 内嵌', imgbb: 'ImgBB 图床', comfly: 'Comfly 图床', v1files: 'v1/files 接口' },
        storageMode: { ask: '每次询问', cache: '缓存目录', local: '本地目录' },
        historyRetentionDays: { '1': '1 天', '7': '7 天', '30': '30 天', permanent: '永久保留' },
        coldgridMode: { day: '日间', night: '夜间' },
        fontSource: { system: '系统字体', file: '本地字体文件（已排除）' }
    };

    function formatEnumValue(kind, val) {
        if (val === undefined || val === null || val === '') return '（空）';
        const map = VALUE_LABELS[kind];
        return map && Object.hasOwn(map, String(val)) ? map[String(val)] : String(val);
    }

    function formatBool(val) {
        return val ? '开启' : '关闭';
    }

    function formatDisplayValue(spec, value, revealSecrets) {
        if (value === undefined || value === null || value === '') return '（空）';
        if (spec.secret) return revealSecrets ? String(value) : maskSecret(value);
        if (spec.formatter) return spec.formatter(value);
        if (typeof value === 'boolean') return formatBool(value);
        if (typeof value === 'number') return String(value);
        if (typeof value === 'string') return value;
        return summarizeObject(value);
    }

    function summarizeObject(obj) {
        if (!isPlainObject(obj)) return String(obj ?? '（空）');
        const keys = Object.keys(obj).filter(k => obj[k] !== undefined);
        if (!keys.length) return '（空对象）';
        return `${keys.length} 项设置`;
    }

    function formatColdgridSummary(val) {
        if (!isPlainObject(val)) return '（空）';
        const parts = [];
        if (val.mode !== undefined) parts.push(`模式：${formatEnumValue('coldgridMode', val.mode)}`);
        if (val.bgGray !== undefined) parts.push(`日间灰阶：${val.bgGray}`);
        if (val.nightBgGray !== undefined) parts.push(`夜间灰阶：${val.nightBgGray}`);
        if (val.gridOpacity !== undefined) parts.push(`网格透明度：${val.gridOpacity}%`);
        return parts.join(' / ') || '（空）';
    }

    function formatDockSummary(val) {
        if (!isPlainObject(val)) return '（空）';
        const parts = [];
        if (val.showLabels !== undefined) parts.push(`显示标签：${formatBool(val.showLabels)}`);
        if (Array.isArray(val.dockLayout)) parts.push(`Dock ${val.dockLayout.length} 项`);
        if (Array.isArray(val.statusBarLayout)) parts.push(`状态栏 ${val.statusBarLayout.length} 项`);
        if (Array.isArray(val.canvasMenuLayout)) parts.push(`画布菜单 ${val.canvasMenuLayout.length} 项`);
        if (Array.isArray(val.imageMenuLayout)) parts.push(`图片菜单 ${val.imageMenuLayout.length} 项`);
        if (isPlainObject(val.positions)) parts.push(`栏位吸附 ${Object.keys(val.positions).length} 项`);
        if (isPlainObject(val.commandIcons)) parts.push(`命令图标 ${Object.keys(val.commandIcons).length} 项`);
        return parts.join(' · ') || '（空）';
    }

    function formatShortcutsSummary(val) {
        if (!isPlainObject(val)) return '（空）';
        const entries = Object.entries(val);
        if (!entries.length) return '（默认快捷键）';
        return `自定义 ${entries.length} 项快捷键`;
    }

    function formatLastModelsSummary(val) {
        if (!isPlainObject(val)) return '（空）';
        const parts = [];
        if (val.aiModel) parts.push(`绘图：${val.aiModel}`);
        if (val.chatModel) parts.push(`对话：${val.chatModel}`);
        return parts.join(' / ') || '（空）';
    }

    function formatLastAIParamsSummary(val) {
        if (!isPlainObject(val)) return '（空）';
        const parts = [];
        if (val.model) parts.push(val.model);
        if (val.aspectRatio) parts.push(val.aspectRatio);
        if (val.imageSize) parts.push(val.imageSize);
        if (val.imageCount) parts.push(`${val.imageCount}张`);
        if (val.imageFormat) parts.push(String(val.imageFormat).toUpperCase());
        return parts.join(' · ') || `${Object.keys(val).length} 项参数`;
    }

    function formatSketchPrefsSummary(val) {
        if (!isPlainObject(val)) return '（空）';
        const parts = [];
        if (val.tool) parts.push(`工具：${val.tool}`);
        if (val.size !== undefined) parts.push(`字号/粗细：${val.size}`);
        if (val.opacity !== undefined) parts.push(`不透明度：${val.opacity}`);
        if (val.color) parts.push(`颜色：${val.color}`);
        return parts.join(' · ') || `${Object.keys(val).length} 项偏好`;
    }

    // === 6 大配置分组定义 ===
    const GROUPS = [
        { id: 'api', title: '主 AI 接口与密钥', desc: '服务地址、协议、主 API Key、默认模型及接口记忆（均支持取消后手动自定义）' },
        { id: 'models', title: '模型与绘图预设', desc: '自定义模型（支持独立 Key 自定义）、分类、收藏及常用绘图参数' },
        { id: 'prompts', title: '提示词与图片处理预设', desc: '常用提示词、反推提示词及图片处理参数预设' },
        { id: 'imageHost', title: '参考图图床与密钥', desc: '参考图传输方式、v1/files 地址与 ImgBB / Comfly / v1/files 密钥' },
        { id: 'appearance', title: '主题、布局与界面偏好', desc: '画布主题、冷峻田字格、Dock/右键菜单布局及草图画板偏好' },
        { id: 'behavior', title: '快捷键、字体与画布行为', desc: '全局快捷键、系统字体（自动排除本地字体文件）、画布交互及非路径存储开关' }
    ];

    // 标量/对象/集合项规范（列表项单独用 list 配置描述）
    const FIELD_SPECS = [
        // Group 1: api
        { id: 'aiConfig.apiType', group: 'api', section: 'aiConfig', key: 'apiType', label: '接口协议', kind: 'scalar', formatter: v => formatEnumValue('apiType', v) },
        { id: 'aiConfig.baseUrl', group: 'api', section: 'aiConfig', key: 'baseUrl', label: '主服务地址 (Base URL)', kind: 'scalar', customizable: true, endpoint: true, placeholder: '留空不导出；填写则导出自定义地址，如 https://api.example.com/v1' },
        { id: 'aiConfig.apiKey', group: 'api', section: 'aiConfig', key: 'apiKey', label: '主 API Key', kind: 'scalar', secret: true, customizable: true, placeholder: '留空不导出；填写则导出自定义 Key（不改本机）' },
        { id: 'aiConfig.defaultModel', group: 'api', section: 'aiConfig', key: 'defaultModel', label: '默认模型', kind: 'scalar' },
        { id: 'aiConfig.newApiUserId', group: 'api', section: 'aiConfig', key: 'newApiUserId', label: 'New API 用户 ID', kind: 'scalar', customizable: true, placeholder: '留空不导出；填写则导出自定义用户 ID' },
        { id: 'aiConfig.newApiSystemToken', group: 'api', section: 'aiConfig', key: 'newApiSystemToken', label: 'New API 系统访问令牌', kind: 'scalar', secret: true, customizable: true, placeholder: '留空不导出；填写则导出自定义令牌' },
        { id: 'apiMemories', group: 'api', topKey: 'apiMemories', label: '接口记忆列表', kind: 'list', listType: 'apiMemories' },

        // Group 2: models
        { id: 'customModels', group: 'models', topKey: 'customModels', label: '自定义模型列表', kind: 'list', listType: 'customModels' },
        { id: 'modelCategories', group: 'models', topKey: 'modelCategories', label: '模型分类', kind: 'stringList' },
        { id: 'favoriteModels', group: 'models', topKey: 'favoriteModels', label: '收藏模型', kind: 'stringList' },
        { id: 'favoriteAIParams', group: 'models', topKey: 'favoriteAIParams', label: '常用绘图参数预设', kind: 'list', listType: 'favoriteAIParams' },
        { id: 'uiPreferences.lastModels', group: 'models', section: 'uiPreferences', key: 'lastModels', label: '上次选用模型', kind: 'object', formatter: formatLastModelsSummary },
        { id: 'uiPreferences.lastAIParams', group: 'models', section: 'uiPreferences', key: 'lastAIParams', label: '上次绘图参数', kind: 'object', formatter: formatLastAIParamsSummary },

        // Group 3: prompts
        { id: 'favoritePrompts', group: 'prompts', topKey: 'favoritePrompts', label: '常用提示词收藏', kind: 'list', listType: 'favoritePrompts' },
        { id: 'favoriteReversePrompts', group: 'prompts', topKey: 'favoriteReversePrompts', label: '反推提示词收藏', kind: 'list', listType: 'favoriteReversePrompts' },
        { id: 'imageProcessorPresets', group: 'prompts', topKey: 'imageProcessorPresets', label: '图片处理预设', kind: 'list', listType: 'imageProcessorPresets' },

        // Group 4: imageHost
        { id: 'appSettings.refImageMode', group: 'imageHost', section: 'appSettings', key: 'refImageMode', label: '参考图传输方式', kind: 'scalar', formatter: v => formatEnumValue('refImageMode', v) },
        { id: 'appSettings.v1filesEndpoint', group: 'imageHost', section: 'appSettings', key: 'v1filesEndpoint', label: 'v1/files 接口地址', kind: 'scalar', customizable: true, endpoint: true, placeholder: '留空不导出；填写则导出自定义地址' },
        { id: 'appSettings.imgbbApiKey', group: 'imageHost', section: 'appSettings', key: 'imgbbApiKey', label: 'ImgBB API Key', kind: 'scalar', secret: true, customizable: true, placeholder: '留空不导出；填写则导出自定义 Key' },
        { id: 'appSettings.comflyApiKey', group: 'imageHost', section: 'appSettings', key: 'comflyApiKey', label: 'Comfly API Key', kind: 'scalar', secret: true, customizable: true, placeholder: '留空不导出；填写则导出自定义 Key' },
        { id: 'appSettings.v1filesApiKey', group: 'imageHost', section: 'appSettings', key: 'v1filesApiKey', label: 'v1/files API Key', kind: 'scalar', secret: true, customizable: true, placeholder: '留空不导出；填写则导出自定义 Key' },

        // Group 5: appearance
        { id: 'canvasTheme', group: 'appearance', topKey: 'canvasTheme', label: '画布主题', kind: 'scalar', formatter: v => formatEnumValue('canvasTheme', v) },
        { id: 'coldgridThemeSettings', group: 'appearance', topKey: 'coldgridThemeSettings', label: '冷峻田字格参数', kind: 'object', formatter: formatColdgridSummary },
        { id: 'dockCustomizer', group: 'appearance', topKey: 'dockCustomizer', label: 'Dock / 状态栏 / 右键菜单布局', kind: 'object', formatter: formatDockSummary },
        { id: 'uiPreferences.tabsHidden', group: 'appearance', section: 'uiPreferences', key: 'tabsHidden', label: '隐藏顶部标签栏', kind: 'scalar' },
        { id: 'uiPreferences.statusCollapsed', group: 'appearance', section: 'uiPreferences', key: 'statusCollapsed', label: '折叠底部信息栏', kind: 'scalar' },
        { id: 'uiPreferences.historySidebarWidth', group: 'appearance', section: 'uiPreferences', key: 'historySidebarWidth', label: '历史侧栏宽度', kind: 'scalar', formatter: v => `${v} px` },
        { id: 'uiPreferences.arrayAlignColumns', group: 'appearance', section: 'uiPreferences', key: 'arrayAlignColumns', label: '网格排列列数', kind: 'scalar', formatter: v => `${v} 列` },
        { id: 'uiPreferences.cameraPassthroughRef', group: 'appearance', section: 'uiPreferences', key: 'cameraPassthroughRef', label: '机位参考图透传', kind: 'scalar' },
        { id: 'uiPreferences.sketchPadPrefs', group: 'appearance', section: 'uiPreferences', key: 'sketchPadPrefs', label: '草图画板偏好', kind: 'object', formatter: formatSketchPrefsSummary },

        // Group 6: behavior
        { id: 'appSettings.shortcuts', group: 'behavior', section: 'appSettings', key: 'shortcuts', label: '全局快捷键映射', kind: 'object', formatter: formatShortcutsSummary },
        { id: 'appSettings.parallelNodeAutoChain', group: 'behavior', section: 'appSettings', key: 'parallelNodeAutoChain', label: '并行节点自动接线', kind: 'scalar' },
        { id: 'appSettings.generationNotifications', group: 'behavior', section: 'appSettings', key: 'generationNotifications', label: '生图系统通知', kind: 'scalar' },
        { id: 'appSettings.blankLineEnterGenerate', group: 'behavior', section: 'appSettings', key: 'blankLineEnterGenerate', label: '空行回车直接生图', kind: 'scalar' },
        { id: 'appSettings.photoshopControls', group: 'behavior', section: 'appSettings', key: 'photoshopControls', label: '显示 Photoshop 控件', kind: 'scalar' },
        { id: 'appSettings.openPhotoshopAfterImport', group: 'behavior', section: 'appSettings', key: 'openPhotoshopAfterImport', label: '导入后自动打开 PS', kind: 'scalar' },
        { id: 'appSettings.fixedCanvasBackground', group: 'behavior', section: 'appSettings', key: 'fixedCanvasBackground', label: '固定画布背景网格', kind: 'scalar' },
        { id: 'appSettings.aiParamWheelCycle', group: 'behavior', section: 'appSettings', key: 'aiParamWheelCycle', label: '滚轮切换绘图参数', kind: 'scalar' },
        { id: 'appSettings.generationWaitEnabled', group: 'behavior', section: 'appSettings', key: 'generationWaitEnabled', label: '生图等待倒计时开关', kind: 'scalar' },
        { id: 'appSettings.generationWaitTime', group: 'behavior', section: 'appSettings', key: 'generationWaitTime', label: '生图等待秒数', kind: 'scalar', formatter: v => `${v} 秒` },
        { id: 'appSettings.previewRegenerateRequireHotkey', group: 'behavior', section: 'appSettings', key: 'previewRegenerateRequireHotkey', label: '再次生成需按住热键', kind: 'scalar' },
        { id: 'appSettings.previewRegenerateHotkey', group: 'behavior', section: 'appSettings', key: 'previewRegenerateHotkey', label: '再次生成热键', kind: 'scalar' },
        { id: 'appSettings.focusRequireHotkey', group: 'behavior', section: 'appSettings', key: 'focusRequireHotkey', label: '聚焦预览需按住热键', kind: 'scalar' },
        { id: 'appSettings.focusHotkey', group: 'behavior', section: 'appSettings', key: 'focusHotkey', label: '聚焦预览热键', kind: 'scalar' },
        { id: 'appSettings.confirmImageReplaceOnImport', group: 'behavior', section: 'appSettings', key: 'confirmImageReplaceOnImport', label: '等量替换图片前确认', kind: 'scalar' },
        { id: 'appSettings.showShortcutTips', group: 'behavior', section: 'appSettings', key: 'showShortcutTips', label: '显示底部快捷键提示', kind: 'scalar' },
        { id: 'appSettings.canvasImageQuality', group: 'behavior', section: 'appSettings', key: 'canvasImageQuality', label: '画布预览图质量', kind: 'scalar', formatter: v => formatEnumValue('canvasImageQuality', v) },
        { id: 'appSettings.connectionStyle', group: 'behavior', section: 'appSettings', key: 'connectionStyle', label: '连线样式', kind: 'scalar', formatter: v => formatEnumValue('connectionStyle', v) },
        { id: 'appSettings.historySidebarMode', group: 'behavior', section: 'appSettings', key: 'historySidebarMode', label: '历史侧栏显示模式', kind: 'scalar', formatter: v => formatEnumValue('historySidebarMode', v) },
        { id: 'appSettings.startupRestoreMode', group: 'behavior', section: 'appSettings', key: 'startupRestoreMode', label: '启动时恢复上次画布', kind: 'scalar', formatter: v => formatEnumValue('startupRestoreMode', v) },
        { id: 'appSettings.fontSourceZh', group: 'behavior', section: 'appSettings', key: 'fontSourceZh', label: '中文字体来源', kind: 'scalar', fontLang: 'Zh', formatter: v => formatEnumValue('fontSource', v) },
        { id: 'appSettings.fontFamilyZh', group: 'behavior', section: 'appSettings', key: 'fontFamilyZh', label: '中文字体名称', kind: 'scalar', fontLang: 'Zh' },
        { id: 'appSettings.fontSourceEn', group: 'behavior', section: 'appSettings', key: 'fontSourceEn', label: '英文字体来源', kind: 'scalar', fontLang: 'En', formatter: v => formatEnumValue('fontSource', v) },
        { id: 'appSettings.fontFamilyEn', group: 'behavior', section: 'appSettings', key: 'fontFamilyEn', label: '英文字体名称', kind: 'scalar', fontLang: 'En' },
        { id: 'appSettings.fontWeight', group: 'behavior', section: 'appSettings', key: 'fontWeight', label: '全局字重', kind: 'scalar' },
        { id: 'appSettings.debugMode', group: 'behavior', section: 'appSettings', key: 'debugMode', label: '调试模式', kind: 'scalar' },
        { id: 'appSettings.maxHistoryImages', group: 'behavior', section: 'appSettings', key: 'maxHistoryImages', label: '历史记录保留张数', kind: 'scalar', formatter: v => `${v} 张` },
        { id: 'storageConfig.mode', group: 'behavior', section: 'storageConfig', key: 'mode', label: '图片保存模式', kind: 'scalar', formatter: v => formatEnumValue('storageMode', v) },
        { id: 'storageConfig.autoDownload', group: 'behavior', section: 'storageConfig', key: 'autoDownload', label: '生图自动下载开关', kind: 'scalar' },
        { id: 'storageConfig.historyRetentionDays', group: 'behavior', section: 'storageConfig', key: 'historyRetentionDays', label: '历史保留期限', kind: 'scalar', formatter: v => formatEnumValue('historyRetentionDays', v) }
    ];

    const SPEC_BY_ID = new Map(FIELD_SPECS.map(s => [s.id, s]));

    // === 读取当前本机白名单快照（严格排除强制排除项） ===
    function readSafeJsonFromStorage(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            if (raw === null) return fallback;
            const parsed = JSON.parse(raw);
            return parsed;
        } catch {
            return fallback;
        }
    }

    function readCurrentSnapshot() {
        const local = typeof readLocalConfiguration === 'function'
            ? readLocalConfiguration()
            : { aiConfig: {}, storageConfig: {}, appSettings: {} };
        const listKeys = getConfigListKeyMap();

        const aiConfig = {
            apiType: String(local.aiConfig?.apiType || 'openai'),
            baseUrl: String(local.aiConfig?.baseUrl || ''),
            apiKey: String(local.aiConfig?.apiKey || ''),
            defaultModel: String(local.aiConfig?.defaultModel || ''),
            newApiUserId: String(local.aiConfig?.newApiUserId || ''),
            newApiSystemToken: String(local.aiConfig?.newApiSystemToken || '')
        };

        const rawHistoryRetention = typeof getHistoryRetentionDays === 'function'
            ? getHistoryRetentionDays()
            : (localStorage.getItem('sys_history_retention_days') || '7');
        const storageConfig = {
            mode: String(local.storageConfig?.mode || 'ask'),
            autoDownload: !!local.storageConfig?.autoDownload,
            historyRetentionDays: ['1', '7', '30', 'permanent'].includes(rawHistoryRetention) ? rawHistoryRetention : '7'
        };

        const rawShortcuts = typeof getShortcutMap === 'function'
            ? getShortcutMap()
            : (readSafeJsonFromStorage('sys_shortcuts', {}) || {});
        const appSettings = {
            parallelNodeAutoChain: local.appSettings?.parallelNodeAutoChain !== false,
            generationNotifications: local.appSettings?.generationNotifications !== false,
            blankLineEnterGenerate: !!local.appSettings?.blankLineEnterGenerate,
            photoshopControls: !!local.appSettings?.photoshopControls,
            openPhotoshopAfterImport: local.appSettings?.openPhotoshopAfterImport !== false,
            fixedCanvasBackground: !!local.appSettings?.fixedCanvasBackground,
            aiParamWheelCycle: !!local.appSettings?.aiParamWheelCycle,
            generationWaitEnabled: local.appSettings?.generationWaitEnabled !== false,
            generationWaitTime: Number.isFinite(Number(local.appSettings?.generationWaitTime)) ? Number(local.appSettings.generationWaitTime) : 3,
            previewRegenerateRequireHotkey: local.appSettings?.previewRegenerateRequireHotkey !== false,
            previewRegenerateHotkey: String(local.appSettings?.previewRegenerateHotkey ?? 'Shift'),
            focusRequireHotkey: local.appSettings?.focusRequireHotkey !== false,
            focusHotkey: String(local.appSettings?.focusHotkey ?? 'Shift'),
            confirmImageReplaceOnImport: local.appSettings?.confirmImageReplaceOnImport !== false,
            showShortcutTips: !!local.appSettings?.showShortcutTips,
            canvasImageQuality: String(local.appSettings?.canvasImageQuality || '800'),
            connectionStyle: String(local.appSettings?.connectionStyle || 'bezier'),
            historySidebarMode: String(local.appSettings?.historySidebarMode || 'autohide'),
            startupRestoreMode: String(local.appSettings?.startupRestoreMode || 'ask'),
            fontSourceZh: String(local.appSettings?.fontSourceZh || 'system'),
            fontFamilyZh: String(local.appSettings?.fontFamilyZh || ''),
            fontSourceEn: String(local.appSettings?.fontSourceEn || 'system'),
            fontFamilyEn: String(local.appSettings?.fontFamilyEn || ''),
            fontWeight: String(local.appSettings?.fontWeight || '600'),
            debugMode: !!local.appSettings?.debugMode,
            refImageMode: String(local.appSettings?.refImageMode || 'base64'),
            imgbbApiKey: String(local.appSettings?.imgbbApiKey || ''),
            comflyApiKey: String(local.appSettings?.comflyApiKey || ''),
            v1filesEndpoint: String(local.appSettings?.v1filesEndpoint || ''),
            v1filesApiKey: String(local.appSettings?.v1filesApiKey || ''),
            maxHistoryImages: Number.isFinite(Number(local.appSettings?.maxHistoryImages)) ? Number(local.appSettings.maxHistoryImages) : 300,
            shortcuts: isPlainObject(rawShortcuts) ? deepClone(rawShortcuts) : {}
        };

        const canvasTheme = localStorage.getItem('kaguya_canvas_theme_v1')
            || (typeof window.getCurrentCanvasThemeId === 'function' ? window.getCurrentCanvasThemeId() : 'coldgrid');

        let coldgridThemeSettings = readSafeJsonFromStorage('kaguya_coldgrid_theme_settings_v1', null);
        if (!isPlainObject(coldgridThemeSettings) && typeof getColdgridThemeSettings === 'function') {
            coldgridThemeSettings = getColdgridThemeSettings();
        }
        coldgridThemeSettings = sanitizeColdgrid(isPlainObject(coldgridThemeSettings) ? coldgridThemeSettings : {});

        let dockCustomizer = readSafeJsonFromStorage('kaguya_dock_customizer_v3', null);
        if (!isPlainObject(dockCustomizer)) dockCustomizer = readSafeJsonFromStorage('kaguya_dock_customizer_v2', null);
        if (!isPlainObject(dockCustomizer) && typeof window.getDockCustomizerState === 'function') {
            dockCustomizer = window.getDockCustomizerState();
        }
        dockCustomizer = isPlainObject(dockCustomizer) ? sanitizeDockCustomizer(dockCustomizer) : undefined;

        let imageProcessorPresets = readSafeJsonFromStorage('kaguya.imageProcessorPresetList.v1', null);
        if (!Array.isArray(imageProcessorPresets) && typeof getImageProcessorPresetList === 'function') {
            imageProcessorPresets = getImageProcessorPresetList();
        }
        imageProcessorPresets = Array.isArray(imageProcessorPresets) ? imageProcessorPresets.map(sanitizeProcessorPreset).filter(Boolean) : [];

        const uiPreferences = {
            tabsHidden: localStorage.getItem('canvas_tabs_hidden') === 'true',
            statusCollapsed: localStorage.getItem('canvas_status_collapsed') === 'true',
            cameraPassthroughRef: localStorage.getItem('kaguya.camera.passthroughRef') !== 'false'
        };
        const rawSidebarW = parseInt(localStorage.getItem('history_sidebar_width') || '', 10);
        if (Number.isFinite(rawSidebarW) && rawSidebarW >= 160 && rawSidebarW <= 1200) {
            uiPreferences.historySidebarWidth = Math.round(rawSidebarW);
        }
        const rawAlignCols = parseInt(localStorage.getItem('canvas_array_align_columns') || '', 10);
        if ([2, 4, 6, 8].includes(rawAlignCols)) {
            uiPreferences.arrayAlignColumns = rawAlignCols;
        }
        const rawSketch = readSafeJsonFromStorage('sketch_pad_prefs_v2', null);
        if (isPlainObject(rawSketch)) uiPreferences.sketchPadPrefs = sanitizeSketchPrefs(rawSketch);
        const lastModels = {};
        const lmAi = localStorage.getItem('ai_model');
        const lmChat = localStorage.getItem('chat_model');
        if (lmAi) lastModels.aiModel = lmAi;
        if (lmChat) lastModels.chatModel = lmChat;
        if (Object.keys(lastModels).length) uiPreferences.lastModels = lastModels;
        const rawLastParams = readSafeJsonFromStorage('ai_last_params', null);
        if (isPlainObject(rawLastParams)) uiPreferences.lastAIParams = sanitizeLastAIParams(rawLastParams);

        const customModelsRaw = readSafeJsonFromStorage(listKeys.customModels, null);
        const customModels = (Array.isArray(customModelsRaw) ? customModelsRaw : (typeof getCustomModels === 'function' ? getCustomModels() : []))
            .map(m => sanitizeCustomModel(m, true)).filter(Boolean);

        const apiMemoriesRaw = readSafeJsonFromStorage(getApiMemoryKey(), null);
        const apiMemories = (Array.isArray(apiMemoriesRaw) ? apiMemoriesRaw : (typeof getApiMemoryList === 'function' ? getApiMemoryList() : []))
            .map(m => sanitizeApiMemory(m, true)).filter(Boolean);

        const favoriteModelsRaw = readSafeJsonFromStorage(listKeys.favoriteModels, []);
        const favoriteModels = Array.isArray(favoriteModelsRaw) ? favoriteModelsRaw.filter(x => typeof x === 'string') : [];

        const modelCategoriesRaw = readSafeJsonFromStorage(listKeys.modelCategories, null);
        const modelCategories = Array.isArray(modelCategoriesRaw)
            ? Array.from(new Set(modelCategoriesRaw.filter(x => typeof x === 'string').map(x => x.trim()).filter(Boolean)))
            : (typeof getModelCategories === 'function' ? getModelCategories() : []);

        const favoriteAIParamsRaw = readSafeJsonFromStorage(listKeys.favoriteAIParams, null);
        const favoriteAIParams = (Array.isArray(favoriteAIParamsRaw) ? favoriteAIParamsRaw : (typeof getFavoriteAIParams === 'function' ? getFavoriteAIParams() : []))
            .map(sanitizeFavoriteAIParam).filter(Boolean);

        const favoritePromptsRaw = readSafeJsonFromStorage(listKeys.favoritePrompts, []);
        const favoritePrompts = Array.isArray(favoritePromptsRaw) ? favoritePromptsRaw.map(sanitizePromptItem).filter(x => x !== null) : [];

        const favoriteReversePromptsRaw = readSafeJsonFromStorage(listKeys.favoriteReversePrompts, []);
        const favoriteReversePrompts = Array.isArray(favoriteReversePromptsRaw) ? favoriteReversePromptsRaw.map(sanitizePromptItem).filter(x => x !== null) : [];

        return {
            aiConfig,
            storageConfig,
            appSettings,
            canvasTheme,
            coldgridThemeSettings,
            ...(dockCustomizer !== undefined ? { dockCustomizer } : {}),
            imageProcessorPresets,
            uiPreferences,
            customModels,
            apiMemories,
            favoriteModels,
            modelCategories,
            favoriteAIParams,
            favoritePrompts,
            favoriteReversePrompts
        };
    }

    function pickFields(source, keys, allowTypes = ['string', 'number', 'boolean']) {
        const out = {};
        if (!isPlainObject(source)) return out;
        for (const k of keys) {
            if (!Object.hasOwn(source, k)) continue;
            const v = source[k];
            if (allowTypes.includes(typeof v)) out[k] = v;
        }
        return out;
    }

    function sanitizeColdgrid(obj) {
        return pickFields(obj, ['mode', 'bgGray', 'nightBgGray', 'gridOpacity']);
    }

    function sanitizeSketchPrefs(obj) {
        return pickFields(obj, [
            'tool', 'color', 'strokeColor', 'fillColor', 'strokeEnabled', 'fillEnabled',
            'activeColorTarget', 'size', 'opacity', 'usePressure', 'smoothing', 'hardness', 'windowMode'
        ]);
    }

    function sanitizeLastAIParams(obj) {
        const out = pickFields(obj, DEFAULT_AI_PARAM_KEYS);
        if (isPlainObject(obj.lovartSpec)) {
            const spec = pickFields(obj.lovartSpec, ['id', 'name', 'dimension', 'ratio', 'size', 'quality', 'transparent', 'mode', 'maxRefs', 'needsRef']);
            for (const key of ['ratios', 'sizes', 'qualities']) {
                if (Array.isArray(obj.lovartSpec[key]) && obj.lovartSpec[key].every(x => typeof x === 'string')) {
                    spec[key] = obj.lovartSpec[key].slice();
                }
            }
            out.lovartSpec = spec;
        }
        return out;
    }

    function sanitizeDockCustomizer(rawDock) {
        if (!isPlainObject(rawDock)) return undefined;
        const dock = {};
        if (['dock', 'statusBar', 'canvasMenu', 'imageMenu'].includes(rawDock.activeTab)) {
            dock.activeTab = rawDock.activeTab;
        }
        if (typeof rawDock.showLabels === 'boolean') dock.showLabels = rawDock.showLabels;
        for (const layoutKey of ['dockLayout', 'statusBarLayout', 'canvasMenuLayout', 'imageMenuLayout']) {
            if (!Array.isArray(rawDock[layoutKey])) continue;
            dock[layoutKey] = rawDock[layoutKey].map(entry => {
                if (!isPlainObject(entry) || !['divider', 'expand', 'command', 'history'].includes(entry.type)) return null;
                if (entry.type === 'divider' || entry.type === 'expand') return { type: entry.type };
                if (entry.type === 'command') {
                    if (typeof entry.id !== 'string' || !entry.id.trim()) return null;
                    const item = { type: 'command', id: entry.id };
                    if (typeof entry.highlighted === 'boolean') item.highlighted = entry.highlighted;
                    return item;
                }
                const hist = { type: 'history' };
                if (typeof entry.label === 'string') hist.label = entry.label;
                if (typeof entry.highlighted === 'boolean') hist.highlighted = entry.highlighted;
                return hist;
            }).filter(Boolean);
        }
        if (isPlainObject(rawDock.commandIcons)) {
            dock.commandIcons = {};
            for (const [k, v] of Object.entries(rawDock.commandIcons)) {
                if (typeof v === 'number' && Number.isInteger(v) && v >= 0) dock.commandIcons[k] = v;
            }
        }
        if (isPlainObject(rawDock.barIcons)) {
            dock.barIcons = {};
            for (const k of ['tabs', 'status']) {
                const v = rawDock.barIcons[k];
                if (typeof v === 'number' && Number.isInteger(v) && v >= 0) dock.barIcons[k] = v;
            }
        }
        if (isPlainObject(rawDock.migrations)) {
            dock.migrations = {};
            for (const [k, v] of Object.entries(rawDock.migrations)) {
                if (typeof v === 'boolean') dock.migrations[k] = v;
            }
        }
        if (isPlainObject(rawDock.positions)) {
            dock.positions = {};
            for (const target of ['dock', 'tabs', 'status', 'navigator']) {
                const pos = rawDock.positions[target];
                if (isPlainObject(pos) && ['top', 'right', 'bottom', 'left'].includes(pos.edge) && ['start', 'center', 'end'].includes(pos.align)) {
                    dock.positions[target] = { edge: pos.edge, align: pos.align };
                }
            }
        }
        return dock;
    }

    function sanitizeCustomModel(item, keepEmptyKey = false) {
        if (!isPlainObject(item)) return null;
        const keys = ['id', 'modelId', 'uid', 'name', 'note', 'source', 'group', 'type', 'apiType', 'baseUrl'];
        if (keepEmptyKey) keys.push('apiKey');
        const model = pickFields(item, keys);
        if (!keepEmptyKey && typeof item.apiKey === 'string') model.apiKey = item.apiKey;
        if (!model.modelId && !model.id) return null;
        for (const k of ['categories', 'drawingParams']) {
            if (Array.isArray(item[k]) && item[k].every(x => typeof x === 'string')) {
                model[k] = item[k].slice();
            }
        }
        return model;
    }

    function sanitizeApiMemory(item, keepEmptyCreds = false) {
        if (!isPlainObject(item)) return null;
        const record = pickFields(item, ['id', 'name', 'apiType', 'baseUrl', 'updatedAt']);
        if (typeof record.baseUrl !== 'string' || !record.baseUrl.trim()) return null;
        if (!['openai', 'gemini'].includes(record.apiType)) return null;
        if (typeof record.id !== 'string' || !record.id.trim()) {
            record.id = 'mem_' + Math.random().toString(36).slice(2, 10);
        }
        if (typeof record.name !== 'string') record.name = record.baseUrl;
        for (const credKey of ['apiKey', 'newApiUserId', 'newApiSystemToken']) {
            if (keepEmptyCreds) {
                if (typeof item[credKey] === 'string') record[credKey] = item[credKey];
            } else if (typeof item[credKey] === 'string' && item[credKey] !== '') {
                record[credKey] = item[credKey];
            }
        }
        return record;
    }

    function sanitizeFavoriteAIParam(item) {
        if (!isPlainObject(item)) return null;
        return pickFields(item, ['id', 'name', 'createdAt', ...getParamSchemaKeys()]);
    }

    function sanitizePromptItem(item) {
        if (typeof item === 'string') return item;
        if (!isPlainObject(item)) return null;
        return pickFields(item, ['id', 'text', 'prompt', 'createdAt']);
    }

    function sanitizeProcessorPreset(item) {
        if (!isPlainObject(item) || typeof item.id !== 'string' || typeof item.name !== 'string' || !isPlainObject(item.params)) return null;
        return {
            id: item.id,
            name: item.name,
            params: pickFields(item.params, [
                'processorFormat', 'processorResizeEnabled', 'processorAspectMode', 'processorWidth',
                'processorHeight', 'processorQualityEnabled', 'processorQuality', 'processorMaxSizeEnabled',
                'processorMaxSizeValue', 'processorMaxSizeKb', 'processorMaxSizeUnit'
            ])
        };
    }

    function sanitizeShortcuts(obj) {
        if (!isPlainObject(obj)) return {};
        if (typeof serializeShortcutMap === 'function') {
            try { return JSON.parse(serializeShortcutMap(obj)); } catch {}
        }
        const out = {};
        for (const [k, v] of Object.entries(obj)) {
            if (typeof v === 'string') out[k] = v;
        }
        return out;
    }

    function getSnapshotValue(snapshot, spec) {
        if (spec.topKey) return snapshot[spec.topKey];
        return snapshot[spec.section]?.[spec.key];
    }

    function getListItemLabel(listType, item) {
        if (typeof item === 'string') return item.length > 60 ? item.slice(0, 60) + '…' : item;
        if (!isPlainObject(item)) return '（未知项）';
        if (listType === 'customModels') return item.name || item.modelId || item.id || '未命名模型';
        if (listType === 'apiMemories') return item.name || item.baseUrl || '未命名记忆';
        if (listType === 'favoriteAIParams' || listType === 'imageProcessorPresets') return item.name || item.id || '未命名预设';
        const text = String(item.text || item.prompt || '').trim();
        return text.length > 60 ? text.slice(0, 60) + '…' : (text || '（空提示词）');
    }

    function getListItemSubtext(listType, item) {
        if (typeof item === 'string') return '';
        if (!isPlainObject(item)) return '';
        if (listType === 'customModels') {
            const parts = [item.modelId || item.id];
            if (item.apiType) parts.push(formatEnumValue('apiType', item.apiType));
            if (item.baseUrl) parts.push(item.baseUrl);
            if (Array.isArray(item.categories) && item.categories.length) parts.push(item.categories.join('/'));
            return parts.filter(Boolean).join(' · ');
        }
        if (listType === 'apiMemories') {
            return [formatEnumValue('apiType', item.apiType), item.baseUrl].filter(Boolean).join(' · ');
        }
        if (listType === 'favoriteAIParams') {
            return formatLastAIParamsSummary(item);
        }
        if (listType === 'imageProcessorPresets') {
            const p = item.params || {};
            const parts = [];
            if (p.processorFormat) parts.push(String(p.processorFormat).toUpperCase());
            if (p.processorResizeEnabled && (p.processorWidth || p.processorHeight)) parts.push(`${p.processorWidth || '自动'}×${p.processorHeight || '自动'}`);
            if (p.processorQualityEnabled && p.processorQuality !== undefined) parts.push(`质量 ${p.processorQuality}`);
            if (p.processorMaxSizeEnabled && p.processorMaxSizeValue !== undefined) parts.push(`≤${p.processorMaxSizeValue}${p.processorMaxSizeUnit || 'KB'}`);
            return parts.join(' · ') || '默认参数';
        }
        return '';
    }

    // === 列表条目匹配 ===
    function matchListItem(listType, localList, incomingItem) {
        if (!Array.isArray(localList)) return { index: -1, item: null };
        const find = fn => {
            const idx = localList.findIndex(fn);
            return idx >= 0 ? { index: idx, item: localList[idx] } : { index: -1, item: null };
        };
        if (listType === 'customModels') {
            if (incomingItem.uid) {
                const byUid = find(m => m && m.uid && m.uid === incomingItem.uid);
                if (byUid.index >= 0) return byUid;
            }
            const realId = String(incomingItem.modelId || incomingItem.id || '').trim();
            return find(m => m && String(m.modelId || m.id || '').trim() === realId
                && String(m.baseUrl || '').trim() === String(incomingItem.baseUrl || '').trim()
                && String(m.apiType || '').trim() === String(incomingItem.apiType || '').trim());
        }
        if (listType === 'apiMemories') {
            if (incomingItem.id) {
                const byId = find(m => m && m.id && m.id === incomingItem.id);
                if (byId.index >= 0) return byId;
            }
            return find(m => m && String(m.name || '').trim() === String(incomingItem.name || '').trim()
                && String(m.baseUrl || '').trim() === String(incomingItem.baseUrl || '').trim()
                && String(m.apiType || '').trim() === String(incomingItem.apiType || '').trim());
        }
        if (listType === 'favoritePrompts' || listType === 'favoriteReversePrompts') {
            const txt = typeof incomingItem === 'string' ? incomingItem : String(incomingItem.text || incomingItem.prompt || '');
            if (isPlainObject(incomingItem) && incomingItem.id) {
                const byId = find(p => isPlainObject(p) && p.id === incomingItem.id);
                if (byId.index >= 0) return byId;
            }
            return find(p => (typeof p === 'string' ? p : String(p?.text || p?.prompt || '')) === txt);
        }
        if (listType === 'favoriteAIParams' || listType === 'imageProcessorPresets') {
            if (incomingItem.id) {
                const byId = find(p => isPlainObject(p) && p.id === incomingItem.id);
                if (byId.index >= 0) return byId;
            }
            return find(p => isPlainObject(p) && String(p.name || '').trim() === String(incomingItem.name || '').trim());
        }
        return { index: -1, item: null };
    }

    // === 导出数据结构构造（纯函数，便于测试） ===
    function buildExportPayload(snapshot, exportState, meta = {}) {
        const data = {};
        let secretCount = 0;

        for (const spec of FIELD_SPECS) {
            if (spec.kind === 'list') {
                const listState = exportState.lists[spec.id];
                if (!listState) continue;
                const sourceList = Array.isArray(snapshot[spec.topKey]) ? snapshot[spec.topKey] : [];
                const outList = [];
                sourceList.forEach((rawItem, idx) => {
                    const entryState = listState.items[idx];
                    if (!entryState || !entryState.checked) return;
                    if (spec.listType === 'customModels') {
                        const model = sanitizeCustomModel(rawItem, false);
                        if (!model) return;
                        delete model.apiKey;
                        delete model.baseUrl;
                        const urlState = entryState.fields?.baseUrl;
                        if (urlState?.checked) {
                            if (rawItem.baseUrl) {
                                validatePresetEndpoint(rawItem.baseUrl, `模型「${model.name || model.modelId}」地址`);
                                model.baseUrl = String(rawItem.baseUrl).trim();
                            }
                        } else if (urlState?.customValue?.trim()) {
                            const customUrl = urlState.customValue.trim();
                            validatePresetEndpoint(customUrl, `模型「${model.name || model.modelId}」自定义地址`);
                            model.baseUrl = customUrl;
                        }
                        const keyState = entryState.fields?.apiKey;
                        if (keyState?.checked) {
                            if (typeof rawItem.apiKey === 'string' && rawItem.apiKey !== '') {
                                model.apiKey = rawItem.apiKey;
                                secretCount++;
                            }
                        } else if (keyState?.customValue?.trim()) {
                            model.apiKey = keyState.customValue.trim();
                            secretCount++;
                        }
                        outList.push(model);
                    } else if (spec.listType === 'apiMemories') {
                        const mem = sanitizeApiMemory(rawItem, false);
                        if (!mem) return;
                        delete mem.apiKey;
                        delete mem.newApiUserId;
                        delete mem.newApiSystemToken;
                        const urlState = entryState.fields?.baseUrl;
                        if (urlState?.checked) {
                            validatePresetEndpoint(rawItem.baseUrl, `接口记忆「${mem.name}」地址`);
                            mem.baseUrl = String(rawItem.baseUrl).trim();
                        } else if (urlState?.customValue?.trim()) {
                            const customUrl = urlState.customValue.trim();
                            validatePresetEndpoint(customUrl, `接口记忆「${mem.name}」自定义地址`);
                            mem.baseUrl = customUrl;
                        } else {
                            // 接口记忆必须有有效 baseUrl；若取消勾选且留空则保留原地址以外无解，跳过导出该条
                            return;
                        }
                        for (const extra of ['apiKey', 'newApiUserId', 'newApiSystemToken']) {
                            const fState = entryState.fields?.[extra];
                            const isSecret = extra === 'apiKey' || extra === 'newApiSystemToken';
                            if (fState?.checked) {
                                if (typeof rawItem[extra] === 'string' && rawItem[extra] !== '') {
                                    mem[extra] = rawItem[extra];
                                    if (isSecret) secretCount++;
                                }
                            } else if (fState?.customValue?.trim()) {
                                mem[extra] = fState.customValue.trim();
                                if (isSecret) secretCount++;
                            }
                        }
                        outList.push(mem);
                    } else if (spec.listType === 'favoriteAIParams') {
                        const item = sanitizeFavoriteAIParam(rawItem);
                        if (item) outList.push(item);
                    } else if (spec.listType === 'imageProcessorPresets') {
                        const item = sanitizeProcessorPreset(rawItem);
                        if (item) outList.push(item);
                    } else {
                        const item = sanitizePromptItem(rawItem);
                        if (item !== null) outList.push(item);
                    }
                });
                if (listState.checked || outList.length > 0) {
                    if (outList.length > 0 || listState.includeEmpty) {
                        data[spec.topKey] = outList;
                    }
                }
                continue;
            }

            const fState = exportState.fields[spec.id];
            if (!fState) continue;

            // 本地字体文件来源与字体名称强制排除
            if (spec.fontLang) {
                const srcKey = spec.fontLang === 'Zh' ? 'fontSourceZh' : 'fontSourceEn';
                if (snapshot.appSettings?.[srcKey] === 'file') continue;
            }

            let shouldWrite = false;
            let valueToWrite;

            if (fState.checked) {
                shouldWrite = true;
                valueToWrite = deepClone(getSnapshotValue(snapshot, spec));
            } else if (spec.customizable && typeof fState.customValue === 'string' && fState.customValue.trim() !== '') {
                shouldWrite = true;
                valueToWrite = fState.customValue.trim();
            }

            if (!shouldWrite || valueToWrite === undefined) continue;

            if (spec.endpoint) {
                validatePresetEndpoint(valueToWrite, spec.label);
            }
            if (spec.secret && typeof valueToWrite === 'string' && valueToWrite !== '') {
                secretCount++;
            }

            if (spec.topKey) {
                data[spec.topKey] = valueToWrite;
            } else {
                if (!data[spec.section]) data[spec.section] = {};
                data[spec.section][spec.key] = valueToWrite;
            }
        }

        // 二次安全剥离：杜绝任何强制排除键进入导出体
        stripForcedExclusions(data);

        const payload = {
            format: PRESET_FORMAT,
            version: PRESET_VERSION,
            name: String(meta.name || '辉夜姬画布预设包').trim() || '辉夜姬画布预设包',
            note: String(meta.note || '').trim(),
            appVersion: window.CANVAS_VERSION || 'v9.3.11',
            exportedAt: new Date().toISOString(),
            data
        };
        return { payload, secretCount };
    }

    function stripForcedExclusions(data) {
        if (!isPlainObject(data)) return data;
        for (const k of Object.keys(data)) {
            if (FORCED_EXCLUDED_TOP_KEYS.has(k)) delete data[k];
        }
        if (isPlainObject(data.storageConfig)) {
            for (const k of Object.keys(data.storageConfig)) {
                if (FORCED_EXCLUDED_STORAGE_KEYS.has(k)) delete data.storageConfig[k];
            }
            if (!Object.keys(data.storageConfig).length) delete data.storageConfig;
        }
        if (isPlainObject(data.appSettings)) {
            for (const k of Object.keys(data.appSettings)) {
                if (FORCED_EXCLUDED_APP_KEYS.has(k)) delete data.appSettings[k];
            }
            if (data.appSettings.fontSourceZh === 'file') {
                delete data.appSettings.fontSourceZh;
                delete data.appSettings.fontFamilyZh;
            }
            if (data.appSettings.fontSourceEn === 'file') {
                delete data.appSettings.fontSourceEn;
                delete data.appSettings.fontFamilyEn;
            }
            if (!Object.keys(data.appSettings).length) delete data.appSettings;
        }
        return data;
    }

    // === 解析并严格校验导入的预设包（剥离强制排除字段） ===
    function parsePresetPackage(rawInput) {
        const parsed = typeof rawInput === 'string' ? JSON.parse(rawInput) : deepClone(rawInput);
        if (!isPlainObject(parsed)) throw new Error('预设包格式无效：根节点必须是对象');
        if (parsed.format !== PRESET_FORMAT) {
            throw new Error('不是有效的辉夜姬预设包文件（.kagycfg）');
        }
        if (parsed.version !== PRESET_VERSION) {
            throw new Error(`暂不支持此预设包版本（v${parsed.version ?? '未知'}）`);
        }
        if (!isPlainObject(parsed.data)) {
            throw new Error('预设包缺少有效的 data 配置内容');
        }

        const src = parsed.data;
        const clean = {};
        let strippedCount = 0;

        for (const k of Object.keys(src)) {
            if (FORCED_EXCLUDED_TOP_KEYS.has(k)) strippedCount++;
        }

        if (isPlainObject(src.aiConfig)) {
            const ai = pickFields(src.aiConfig, ['apiType', 'baseUrl', 'apiKey', 'defaultModel', 'newApiUserId', 'newApiSystemToken'], ['string']);
            if (ai.apiType !== undefined && !['openai', 'gemini'].includes(ai.apiType)) {
                throw new Error('预设包中的接口协议无效');
            }
            validatePresetEndpoint(ai.baseUrl, '主服务地址');
            if (Object.keys(ai).length) clean.aiConfig = ai;
        }

        if (isPlainObject(src.storageConfig)) {
            for (const k of Object.keys(src.storageConfig)) {
                if (FORCED_EXCLUDED_STORAGE_KEYS.has(k)) strippedCount++;
            }
            const st = pickFields(src.storageConfig, ['mode', 'autoDownload', 'historyRetentionDays']);
            if (st.mode !== undefined && typeof st.mode !== 'string') delete st.mode;
            if (st.autoDownload !== undefined && typeof st.autoDownload !== 'boolean') delete st.autoDownload;
            if (st.historyRetentionDays !== undefined && !['1', '7', '30', 'permanent'].includes(st.historyRetentionDays)) {
                throw new Error('预设包中的历史保留期限无效');
            }
            if (Object.keys(st).length) clean.storageConfig = st;
        }

        if (isPlainObject(src.appSettings)) {
            for (const k of Object.keys(src.appSettings)) {
                if (FORCED_EXCLUDED_APP_KEYS.has(k)) strippedCount++;
            }
            const app = pickFields(src.appSettings, [
                'parallelNodeAutoChain', 'generationNotifications', 'blankLineEnterGenerate', 'photoshopControls',
                'openPhotoshopAfterImport', 'fixedCanvasBackground', 'aiParamWheelCycle', 'generationWaitEnabled',
                'generationWaitTime', 'previewRegenerateRequireHotkey', 'previewRegenerateHotkey', 'focusRequireHotkey',
                'focusHotkey', 'confirmImageReplaceOnImport', 'showShortcutTips', 'canvasImageQuality', 'connectionStyle',
                'historySidebarMode', 'startupRestoreMode', 'fontSourceZh', 'fontFamilyZh', 'fontSourceEn', 'fontFamilyEn',
                'fontWeight', 'debugMode', 'refImageMode', 'v1filesEndpoint', 'imgbbApiKey', 'comflyApiKey',
                'v1filesApiKey', 'maxHistoryImages'
            ]);
            validatePresetEndpoint(app.v1filesEndpoint, 'v1/files 接口地址');
            if (app.fontSourceZh === 'file') { delete app.fontSourceZh; delete app.fontFamilyZh; strippedCount++; }
            if (app.fontSourceEn === 'file') { delete app.fontSourceEn; delete app.fontFamilyEn; strippedCount++; }
            if (app.fontSourceZh !== undefined && app.fontSourceZh !== 'system') delete app.fontSourceZh;
            if (app.fontSourceEn !== undefined && app.fontSourceEn !== 'system') delete app.fontSourceEn;
            if (app.maxHistoryImages !== undefined) {
                const n = Number(app.maxHistoryImages);
                if (!Number.isInteger(n) || n < 0 || n > 5000) throw new Error('预设包中的历史保留张数无效');
                app.maxHistoryImages = n;
            }
            if (isPlainObject(src.appSettings.shortcuts)) {
                app.shortcuts = sanitizeShortcuts(src.appSettings.shortcuts);
            }
            if (Object.keys(app).length) clean.appSettings = app;
        }

        if (typeof src.canvasTheme === 'string' && src.canvasTheme.trim()) {
            clean.canvasTheme = src.canvasTheme.trim();
        }
        if (isPlainObject(src.coldgridThemeSettings)) {
            const cg = sanitizeColdgrid(src.coldgridThemeSettings);
            if (Object.keys(cg).length) clean.coldgridThemeSettings = cg;
        }
        if (isPlainObject(src.dockCustomizer)) {
            const dock = sanitizeDockCustomizer(src.dockCustomizer);
            if (dock && Object.keys(dock).length) clean.dockCustomizer = dock;
        }
        if (Array.isArray(src.imageProcessorPresets)) {
            clean.imageProcessorPresets = src.imageProcessorPresets
                .slice(0, MAX_IMAGE_PROCESSOR_PRESETS)
                .map(sanitizeProcessorPreset)
                .filter(Boolean);
        }
        if (isPlainObject(src.uiPreferences)) {
            const ui = {};
            const rawUi = src.uiPreferences;
            if (typeof rawUi.tabsHidden === 'boolean') ui.tabsHidden = rawUi.tabsHidden;
            if (typeof rawUi.statusCollapsed === 'boolean') ui.statusCollapsed = rawUi.statusCollapsed;
            if (typeof rawUi.cameraPassthroughRef === 'boolean') ui.cameraPassthroughRef = rawUi.cameraPassthroughRef;
            if (typeof rawUi.historySidebarWidth === 'number' && Number.isFinite(rawUi.historySidebarWidth) && rawUi.historySidebarWidth >= 160 && rawUi.historySidebarWidth <= 1200) {
                ui.historySidebarWidth = Math.round(rawUi.historySidebarWidth);
            }
            if ([2, 4, 6, 8].includes(rawUi.arrayAlignColumns)) ui.arrayAlignColumns = rawUi.arrayAlignColumns;
            if (isPlainObject(rawUi.sketchPadPrefs)) {
                const sp = sanitizeSketchPrefs(rawUi.sketchPadPrefs);
                if (Object.keys(sp).length) ui.sketchPadPrefs = sp;
            }
            if (isPlainObject(rawUi.lastModels)) {
                const lm = pickFields(rawUi.lastModels, ['aiModel', 'chatModel'], ['string']);
                if (Object.keys(lm).length) ui.lastModels = lm;
            }
            if (isPlainObject(rawUi.lastAIParams)) {
                const lp = sanitizeLastAIParams(rawUi.lastAIParams);
                if (Object.keys(lp).length) ui.lastAIParams = lp;
            }
            if (Object.keys(ui).length) clean.uiPreferences = ui;
        }

        if (Array.isArray(src.customModels)) {
            clean.customModels = src.customModels.map(item => {
                const m = sanitizeCustomModel(item, false);
                if (!m) return null;
                validatePresetEndpoint(m.baseUrl, `模型「${m.name || m.modelId}」地址`);
                return m;
            }).filter(Boolean);
        }
        if (Array.isArray(src.apiMemories)) {
            clean.apiMemories = src.apiMemories.map(item => {
                const mem = sanitizeApiMemory(item, false);
                if (!mem) return null;
                validatePresetEndpoint(mem.baseUrl, `接口记忆「${mem.name}」地址`);
                return mem;
            }).filter(Boolean);
        }
        if (Array.isArray(src.modelCategories)) {
            clean.modelCategories = Array.from(new Set(src.modelCategories.filter(x => typeof x === 'string').map(x => x.trim()).filter(Boolean)));
        }
        if (Array.isArray(src.favoriteModels)) {
            clean.favoriteModels = src.favoriteModels.filter(x => typeof x === 'string');
        }
        if (Array.isArray(src.favoriteAIParams)) {
            clean.favoriteAIParams = src.favoriteAIParams.map(sanitizeFavoriteAIParam).filter(Boolean);
        }
        if (Array.isArray(src.favoritePrompts)) {
            clean.favoritePrompts = src.favoritePrompts.map(sanitizePromptItem).filter(x => x !== null);
        }
        if (Array.isArray(src.favoriteReversePrompts)) {
            clean.favoriteReversePrompts = src.favoriteReversePrompts.map(sanitizePromptItem).filter(x => x !== null);
        }

        stripForcedExclusions(clean);

        return {
            meta: {
                name: typeof parsed.name === 'string' ? parsed.name.trim() : '未命名预设包',
                note: typeof parsed.note === 'string' ? parsed.note.trim() : '',
                appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : '',
                exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : '',
                strippedCount
            },
            data: clean
        };
    }

    // === 双端差异计算（纯函数） ===
    function computeImportDiff(snapshot, incomingData) {
        const entries = [];
        for (const spec of FIELD_SPECS) {
            const exists = spec.topKey
                ? Object.hasOwn(incomingData, spec.topKey)
                : (isPlainObject(incomingData[spec.section]) && Object.hasOwn(incomingData[spec.section], spec.key));
            if (!exists) continue;

            const currentVal = getSnapshotValue(snapshot, spec);
            const incomingVal = spec.topKey ? incomingData[spec.topKey] : incomingData[spec.section][spec.key];

            if (spec.kind === 'list') {
                const localList = Array.isArray(currentVal) ? currentVal : [];
                const incList = Array.isArray(incomingVal) ? incomingVal : [];
                const items = incList.map((incItem, idx) => {
                    const matched = matchListItem(spec.listType, localList, incItem);
                    let status = 'added';
                    let diffFields = [];
                    if (matched.index >= 0) {
                        if (valuesEqual(matched.item, incItem)) {
                            status = 'same';
                        } else {
                            status = 'changed';
                            if (isPlainObject(matched.item) && isPlainObject(incItem)) {
                                const keys = new Set([...Object.keys(matched.item), ...Object.keys(incItem)]);
                                for (const k of keys) {
                                    if (!valuesEqual(matched.item[k], incItem[k])) diffFields.push(k);
                                }
                            }
                        }
                    }
                    return {
                        idx,
                        status,
                        diffFields,
                        localItem: matched.item,
                        incomingItem: incItem,
                        checked: true
                    };
                });
                const hasDiff = items.some(it => it.status !== 'same') || localList.length !== incList.length;
                const summaryStatus = items.some(it => it.status === 'changed')
                    ? 'changed'
                    : (items.some(it => it.status === 'added') ? 'added' : 'same');
                entries.push({
                    spec,
                    status: summaryStatus,
                    hasDiff,
                    currentVal: localList,
                    incomingVal: incList,
                    items,
                    mode: 'replace',
                    checked: true
                });
                continue;
            }

            if (spec.kind === 'stringList') {
                const localArr = Array.isArray(currentVal) ? currentVal : [];
                const incArr = Array.isArray(incomingVal) ? incomingVal : [];
                const added = incArr.filter(x => !localArr.includes(x));
                const removed = localArr.filter(x => !incArr.includes(x));
                const status = (added.length || removed.length)
                    ? (localArr.length === 0 && added.length > 0 ? 'added' : 'changed')
                    : 'same';
                entries.push({
                    spec,
                    status,
                    hasDiff: status !== 'same',
                    currentVal: localArr,
                    incomingVal: incArr,
                    added,
                    removed,
                    mode: 'replace',
                    checked: true
                });
                continue;
            }

            const isEmptyCurrent = currentVal === undefined || currentVal === null || currentVal === '';
            const isEmptyIncoming = incomingVal === undefined || incomingVal === null || incomingVal === '';
            let status = 'same';
            if (!valuesEqual(currentVal, incomingVal)) {
                status = (isEmptyCurrent && !isEmptyIncoming) ? 'added' : 'changed';
            }

            const subDiffs = [];
            if (spec.kind === 'object' && isPlainObject(incomingVal)) {
                const localObj = isPlainObject(currentVal) ? currentVal : {};
                const keys = new Set([...Object.keys(localObj), ...Object.keys(incomingVal)]);
                for (const k of keys) {
                    const lv = localObj[k];
                    const rv = incomingVal[k];
                    if (Object.hasOwn(incomingVal, k) || Object.hasOwn(localObj, k)) {
                        subDiffs.push({
                            key: k,
                            current: lv,
                            incoming: Object.hasOwn(incomingVal, k) ? rv : undefined,
                            status: valuesEqual(lv, rv) ? 'same' : ((lv === undefined || lv === '') ? 'added' : 'changed')
                        });
                    }
                }
            }

            entries.push({
                spec,
                status,
                hasDiff: status !== 'same',
                currentVal,
                incomingVal,
                subDiffs,
                checked: true
            });
        }
        return entries;
    }

    // === 构造局部覆盖的 localStorage changes Map（纯函数，便于测试） ===
    function buildImportChanges(entries, localConfig) {
        const changes = new Map();
        const aiKeys = getAiConfigStorageKeys();
        const listKeys = getConfigListKeyMap();
        const legacyKeys = typeof legacyApiKeys !== 'undefined' && Array.isArray(legacyApiKeys)
            ? legacyApiKeys
            : ['ai_new_api_user_id', 'ai_new_api_system_token'];

        const currentAi = localConfig.aiConfig || {};
        const selectedAi = {};
        const selectedApp = {};
        let hasAppScalar = false;
        let hasThemeChange = false;
        let nextThemeValue = '';

        for (const entry of entries) {
            const { spec } = entry;
            if (spec.kind === 'list') {
                const selectedItems = entry.items.filter(it => it.checked);
                if (entry.mode === 'replace' && !entry.checked && selectedItems.length === 0) continue;
                if (entry.mode === 'merge' && selectedItems.length === 0) continue;

                const storageKey = spec.topKey === 'apiMemories'
                    ? getApiMemoryKey()
                    : (spec.topKey === 'imageProcessorPresets'
                        ? 'kaguya.imageProcessorPresetList.v1'
                        : listKeys[spec.topKey]);

                let resultList;
                if (entry.mode === 'replace') {
                    resultList = selectedItems.map(it => deepClone(it.incomingItem));
                } else {
                    resultList = deepClone(Array.isArray(entry.currentVal) ? entry.currentVal : []);
                    for (const it of selectedItems) {
                        const incCopy = deepClone(it.incomingItem);
                        const matched = matchListItem(spec.listType, resultList, incCopy);
                        if (matched.index >= 0) {
                            // 合并模式下，如果导入的模型/接口记忆未携带独立密钥字段，保留本机原独立密钥
                            if ((spec.listType === 'customModels' || spec.listType === 'apiMemories')
                                && isPlainObject(matched.item) && isPlainObject(incCopy)) {
                                if (spec.listType === 'customModels' && !Object.hasOwn(incCopy, 'apiKey') && matched.item.apiKey) {
                                    // 仅在地址与协议未变时才保留本机旧独立 Key，防串号
                                    if (String(matched.item.baseUrl || '') === String(incCopy.baseUrl || '')
                                        && String(matched.item.apiType || '') === String(incCopy.apiType || '')) {
                                        incCopy.apiKey = matched.item.apiKey;
                                    }
                                }
                                if (spec.listType === 'apiMemories'
                                    && String(matched.item.baseUrl || '') === String(incCopy.baseUrl || '')
                                    && String(matched.item.apiType || '') === String(incCopy.apiType || '')) {
                                    for (const ck of ['apiKey', 'newApiUserId', 'newApiSystemToken']) {
                                        if (!Object.hasOwn(incCopy, ck) && matched.item[ck]) incCopy[ck] = matched.item[ck];
                                    }
                                }
                            }
                            resultList[matched.index] = incCopy;
                        } else {
                            resultList.push(incCopy);
                        }
                    }
                }
                if (spec.topKey === 'imageProcessorPresets') resultList = resultList.slice(0, MAX_IMAGE_PROCESSOR_PRESETS);
                changes.set(storageKey, JSON.stringify(resultList));
                continue;
            }

            if (!entry.checked) continue;

            if (spec.kind === 'stringList') {
                const storageKey = listKeys[spec.topKey];
                const localArr = Array.isArray(entry.currentVal) ? entry.currentVal : [];
                const incArr = Array.isArray(entry.incomingVal) ? entry.incomingVal : [];
                const merged = entry.mode === 'replace'
                    ? Array.from(new Set(incArr))
                    : Array.from(new Set([...localArr, ...incArr]));
                changes.set(storageKey, JSON.stringify(merged));
                continue;
            }

            if (spec.section === 'aiConfig') {
                selectedAi[spec.key] = entry.incomingVal;
                continue;
            }
            if (spec.section === 'storageConfig') {
                if (spec.key === 'mode') changes.set('sys_storage_mode', String(entry.incomingVal));
                else if (spec.key === 'autoDownload') changes.set('sys_auto_download', String(!!entry.incomingVal));
                else if (spec.key === 'historyRetentionDays') changes.set('sys_history_retention_days', String(entry.incomingVal));
                continue;
            }
            if (spec.section === 'appSettings') {
                if (spec.key === 'shortcuts') {
                    changes.set('sys_shortcuts', typeof serializeShortcutMap === 'function'
                        ? serializeShortcutMap(entry.incomingVal)
                        : JSON.stringify(entry.incomingVal));
                } else {
                    selectedApp[spec.key] = entry.incomingVal;
                    hasAppScalar = true;
                }
                continue;
            }
            if (spec.section === 'uiPreferences') {
                if (spec.key === 'tabsHidden') changes.set('canvas_tabs_hidden', String(!!entry.incomingVal));
                else if (spec.key === 'statusCollapsed') changes.set('canvas_status_collapsed', String(!!entry.incomingVal));
                else if (spec.key === 'historySidebarWidth') changes.set('history_sidebar_width', String(Math.round(Number(entry.incomingVal))));
                else if (spec.key === 'arrayAlignColumns') changes.set('canvas_array_align_columns', String(entry.incomingVal));
                else if (spec.key === 'cameraPassthroughRef') changes.set('kaguya.camera.passthroughRef', String(!!entry.incomingVal));
                else if (spec.key === 'sketchPadPrefs') changes.set('sketch_pad_prefs_v2', JSON.stringify(entry.incomingVal));
                else if (spec.key === 'lastModels') {
                    if (isPlainObject(entry.incomingVal)) {
                        if (entry.incomingVal.aiModel !== undefined) changes.set('ai_model', String(entry.incomingVal.aiModel));
                        if (entry.incomingVal.chatModel !== undefined) changes.set('chat_model', String(entry.incomingVal.chatModel));
                    }
                } else if (spec.key === 'lastAIParams') {
                    changes.set('ai_last_params', JSON.stringify(entry.incomingVal));
                }
                continue;
            }
            if (spec.topKey === 'canvasTheme') {
                changes.set('kaguya_canvas_theme_v1', String(entry.incomingVal));
                hasThemeChange = true;
                nextThemeValue = String(entry.incomingVal);
            } else if (spec.topKey === 'coldgridThemeSettings') {
                changes.set('kaguya_coldgrid_theme_settings_v1', JSON.stringify(entry.incomingVal));
                hasThemeChange = true;
            } else if (spec.topKey === 'dockCustomizer') {
                changes.set('kaguya_dock_customizer_v3', JSON.stringify(entry.incomingVal));
            }
        }

        // 处理 aiConfig 地址与凭据配对规则
        const aiKeysSelected = Object.keys(selectedAi);
        if (aiKeysSelected.length) {
            const nextType = Object.hasOwn(selectedAi, 'apiType') ? selectedAi.apiType : (currentAi.apiType || 'openai');
            const nextUrl = Object.hasOwn(selectedAi, 'baseUrl') ? selectedAi.baseUrl : (currentAi.baseUrl || '');
            const targetFn = typeof serviceTarget === 'function'
                ? serviceTarget
                : (u, p) => JSON.stringify([String(p || ''), String(u || '').trim().replace(/\/+$/, '')]);
            const targetChanged = targetFn(currentAi.baseUrl, currentAi.apiType) !== targetFn(nextUrl, nextType);
            for (const key of legacyKeys) changes.set(key, null);
            for (const [k, v] of Object.entries(selectedAi)) {
                if (aiKeys[k]) changes.set(aiKeys[k], String(v ?? ''));
            }
            if (targetChanged) {
                for (const cred of ['apiKey', 'newApiUserId', 'newApiSystemToken']) {
                    if (!Object.hasOwn(selectedAi, cred) && aiKeys[cred]) {
                        changes.set(aiKeys[cred], '');
                    }
                }
            }
        }

        // 处理 appSettings：从本机最新配置出发，只覆写勾选字段，保留本机字体路径与运行日志开关
        if (hasAppScalar) {
            const nextApp = { ...(localConfig.appSettings || {}) };
            const oldV1Endpoint = nextApp.v1filesEndpoint || '';
            Object.assign(nextApp, selectedApp);
            if (Object.hasOwn(selectedApp, 'v1filesEndpoint')
                && selectedApp.v1filesEndpoint !== oldV1Endpoint
                && !Object.hasOwn(selectedApp, 'v1filesApiKey')) {
                nextApp.v1filesApiKey = '';
            }
            // 安全兜底：确保本地字体路径绝不因预设包被修改
            nextApp.fontFilePathZh = localConfig.appSettings?.fontFilePathZh || '';
            nextApp.fontFilePathEn = localConfig.appSettings?.fontFilePathEn || '';
            nextApp.operationLogging = localConfig.appSettings?.operationLogging !== false;
            if (typeof writeAppSettings === 'function') {
                writeAppSettings(nextApp, (k, v) => changes.set(k, String(v)));
            }
        }

        return { changes, hasThemeChange, nextThemeValue };
    }

    // === 导出弹窗状态与渲染 ===
    let exportCtx = null;

    const DEFAULT_EXPORT_UNCHECKED_IDS = new Set([
        'aiConfig.apiKey',
        'aiConfig.newApiUserId',
        'aiConfig.newApiSystemToken',
        'apiMemories'
    ]);

    function createExportState(snapshot) {
        const fields = {};
        const lists = {};
        for (const spec of FIELD_SPECS) {
            const uncheckedByDefault = DEFAULT_EXPORT_UNCHECKED_IDS.has(spec.id);
            if (spec.kind === 'list') {
                const rawList = Array.isArray(snapshot[spec.topKey]) ? snapshot[spec.topKey] : [];
                const items = rawList.map(item => {
                    if (spec.listType === 'customModels') {
                        return {
                            checked: !uncheckedByDefault,
                            fields: {
                                baseUrl: { checked: true, customValue: '' },
                                apiKey: { checked: !!(item?.apiKey), customValue: '' }
                            }
                        };
                    }
                    if (spec.listType === 'apiMemories') {
                        return {
                            checked: !uncheckedByDefault,
                            fields: {
                                baseUrl: { checked: true, customValue: '' },
                                apiKey: { checked: !!(item?.apiKey), customValue: '' },
                                newApiUserId: { checked: !!(item?.newApiUserId), customValue: '' },
                                newApiSystemToken: { checked: !!(item?.newApiSystemToken), customValue: '' }
                            }
                        };
                    }
                    return { checked: !uncheckedByDefault };
                });
                lists[spec.id] = {
                    checked: !uncheckedByDefault && rawList.length > 0,
                    includeEmpty: false,
                    expanded: spec.listType === 'customModels' || spec.listType === 'apiMemories' ? false : false,
                    items
                };
            } else {
                let lockedExcluded = false;
                if (spec.fontLang) {
                    const srcKey = spec.fontLang === 'Zh' ? 'fontSourceZh' : 'fontSourceEn';
                    if (snapshot.appSettings?.[srcKey] === 'file') lockedExcluded = true;
                }
                const val = getSnapshotValue(snapshot, spec);
                const hasVal = !(val === undefined || val === null || val === '');
                fields[spec.id] = {
                    checked: !lockedExcluded && !uncheckedByDefault && (spec.secret ? hasVal : val !== undefined),
                    customValue: '',
                    lockedExcluded,
                    reveal: false
                };
            }
        }
        return {
            name: '团队共享预设包',
            note: '',
            revealAll: false,
            expandedGroups: new Set(['api', 'models']),
            fields,
            lists
        };
    }

    function openPresetExportModal() {
        if (typeof flushPendingSettings === 'function' && !flushPendingSettings()) return;
        const modal = document.getElementById('preset-export-modal');
        if (!modal) {
            window.showToast?.('未找到导出预设包弹窗');
            return;
        }
        const snapshot = readCurrentSnapshot();
        exportCtx = {
            snapshot,
            state: createExportState(snapshot)
        };
        const nameInput = document.getElementById('preset-export-name');
        const noteInput = document.getElementById('preset-export-note');
        if (nameInput) nameInput.value = exportCtx.state.name;
        if (noteInput) noteInput.value = exportCtx.state.note;

        renderExportModalBody();
        showModal(modal);
    }

    function closePresetExportModal() {
        const modal = document.getElementById('preset-export-modal');
        if (modal) hideModal(modal);
        exportCtx = null;
    }

    function countExportStats() {
        if (!exportCtx) return { selected: 0, custom: 0, secrets: 0 };
        const { snapshot, state } = exportCtx;
        let selected = 0, custom = 0, secrets = 0;
        for (const spec of FIELD_SPECS) {
            if (spec.kind === 'list') {
                const ls = state.lists[spec.id];
                const rawList = Array.isArray(snapshot[spec.topKey]) ? snapshot[spec.topKey] : [];
                ls.items.forEach((it, idx) => {
                    if (!it.checked) return;
                    selected++;
                    const raw = rawList[idx];
                    if (spec.listType === 'customModels') {
                        if (it.fields.baseUrl.checked === false && it.fields.baseUrl.customValue.trim()) custom++;
                        if (it.fields.apiKey.checked && raw?.apiKey) secrets++;
                        else if (!it.fields.apiKey.checked && it.fields.apiKey.customValue.trim()) { custom++; secrets++; }
                    } else if (spec.listType === 'apiMemories') {
                        if (it.fields.baseUrl.checked === false && it.fields.baseUrl.customValue.trim()) custom++;
                        for (const k of ['apiKey', 'newApiSystemToken']) {
                            if (it.fields[k].checked && raw?.[k]) secrets++;
                            else if (!it.fields[k].checked && it.fields[k].customValue.trim()) { custom++; secrets++; }
                        }
                        if (!it.fields.newApiUserId.checked && it.fields.newApiUserId.customValue.trim()) custom++;
                    }
                });
            } else {
                const fs = state.fields[spec.id];
                if (fs.lockedExcluded) continue;
                const val = getSnapshotValue(snapshot, spec);
                if (fs.checked) {
                    selected++;
                    if (spec.secret && val) secrets++;
                } else if (spec.customizable && fs.customValue.trim()) {
                    selected++;
                    custom++;
                    if (spec.secret) secrets++;
                }
            }
        }
        return { selected, custom, secrets };
    }

    function updateExportFooter() {
        const stats = countExportStats();
        const statEl = document.getElementById('preset-export-stats');
        if (statEl) {
            statEl.textContent = `已选 ${stats.selected} 项` + (stats.custom ? ` · 自定义 ${stats.custom} 项` : '');
        }
        const warnEl = document.getElementById('preset-export-secret-warn');
        if (warnEl) {
            if (stats.secrets > 0) {
                warnEl.innerHTML = `${svgIcon('key')}<span>当前导出包包含 <strong>${stats.secrets}</strong> 项非空密钥，请仅通过内部可信渠道分发。</span>`;
                warnEl.hidden = false;
            } else {
                warnEl.hidden = true;
            }
        }
        const btn = document.getElementById('preset-export-confirm-btn');
        if (btn) btn.disabled = stats.selected === 0;
    }

    function getGroupExportCheckState(groupId) {
        const { state } = exportCtx;
        const specs = FIELD_SPECS.filter(s => s.group === groupId);
        let total = 0, checked = 0;
        for (const spec of specs) {
            if (spec.kind === 'list') {
                const ls = state.lists[spec.id];
                if (ls.items.length === 0) continue;
                total += ls.items.length;
                checked += ls.items.filter(i => i.checked).length;
            } else {
                const fs = state.fields[spec.id];
                if (fs.lockedExcluded) continue;
                total++;
                if (fs.checked) checked++;
            }
        }
        if (total === 0) return { checked: false, indeterminate: false, count: 0, total: 0 };
        return { checked: checked === total, indeterminate: checked > 0 && checked < total, count: checked, total };
    }

    function renderExportModalBody() {
        const body = document.getElementById('preset-export-body');
        if (!body || !exportCtx) return;
        const prevScrollTop = body.scrollTop;
        const { snapshot, state } = exportCtx;

        const html = GROUPS.map(group => {
            const gState = getGroupExportCheckState(group.id);
            const expanded = state.expandedGroups.has(group.id);
            const specs = FIELD_SPECS.filter(s => s.group === group.id);
            const rowsHtml = specs.map(spec => spec.kind === 'list'
                ? renderExportListRow(spec, snapshot, state)
                : renderExportFieldRow(spec, snapshot, state)
            ).join('');

            return `
            <section class="preset-group ${expanded ? 'is-expanded' : ''}" data-group-id="${group.id}">
                <div class="preset-group-header" data-export-toggle-group="${group.id}">
                    <label class="preset-check-wrap" onclick="event.stopPropagation()">
                        <input type="checkbox" class="preset-checkbox" data-export-group-check="${group.id}" ${gState.checked ? 'checked' : ''}>
                    </label>
                    <div class="preset-group-title-wrap">
                        <div class="preset-group-title">${escapeHtml(group.title)} <span class="preset-count">${gState.count}/${gState.total}</span></div>
                        <div class="preset-group-desc">${escapeHtml(group.desc)}</div>
                    </div>
                    <button type="button" class="preset-expand-btn" aria-label="展开或收起">${svgIcon('chevronDown')}</button>
                </div>
                <div class="preset-group-body">
                    ${rowsHtml}
                </div>
            </section>`;
        }).join('');

        body.innerHTML = html;

        // 同步三态 checkbox
        for (const group of GROUPS) {
            const el = body.querySelector(`[data-export-group-check="${group.id}"]`);
            if (el) el.indeterminate = getGroupExportCheckState(group.id).indeterminate;
        }
        updateExportFooter();
        bindExportBodyEvents(body);
        body.scrollTop = prevScrollTop;
    }

    function renderExportFieldRow(spec, snapshot, state) {
        const fs = state.fields[spec.id];
        const rawVal = getSnapshotValue(snapshot, spec);
        const reveal = state.revealAll || fs.reveal;
        const displayVal = fs.lockedExcluded
            ? '当前使用本地字体文件（已强制排除）'
            : formatDisplayValue(spec, rawVal, reveal);
        const isEmpty = rawVal === undefined || rawVal === null || rawVal === '';
        const hasCustom = !fs.checked && spec.customizable && fs.customValue.trim() !== '';

        const badges = [];
        if (spec.secret) badges.push('<span class="preset-badge is-secret">密钥</span>');
        if (fs.lockedExcluded) badges.push('<span class="preset-badge is-excluded">强制排除</span>');
        else if (hasCustom) badges.push('<span class="preset-badge is-custom">自定义导出</span>');
        else if (isEmpty && fs.checked) badges.push('<span class="preset-badge is-muted">当前为空</span>');

        const eyeBtn = spec.secret && !fs.lockedExcluded && !isEmpty
            ? `<button type="button" class="preset-mini-icon-btn" data-export-reveal="${spec.id}" title="${reveal ? '隐藏明文' : '显示明文'}">${svgIcon(reveal ? 'eyeOff' : 'eye')}</button>`
            : '';

        const customInputHtml = spec.customizable && !fs.lockedExcluded && !fs.checked
            ? `<div class="preset-custom-input-wrap">
                   <span class="preset-custom-label">手动自定义：</span>
                   <input type="${spec.secret && !reveal ? 'password' : 'text'}" class="preset-custom-input" data-export-custom="${spec.id}" value="${escapeHtml(fs.customValue)}" placeholder="${escapeHtml(spec.placeholder || '留空则不导出；填写则导出此自定义值')}">
                   ${spec.secret ? `<button type="button" class="preset-mini-icon-btn" data-export-reveal="${spec.id}" title="${reveal ? '隐藏明文' : '显示明文'}">${svgIcon(reveal ? 'eyeOff' : 'eye')}</button>` : ''}
               </div>`
            : '';

        return `
        <div class="preset-item-row ${fs.lockedExcluded ? 'is-disabled' : ''} ${hasCustom ? 'is-custom' : ''}" data-field-row="${spec.id}">
            <div class="preset-item-main">
                <label class="preset-check-wrap">
                    <input type="checkbox" class="preset-checkbox" data-export-field="${spec.id}" ${fs.checked ? 'checked' : ''} ${fs.lockedExcluded ? 'disabled' : ''}>
                    <span class="preset-item-label">${escapeHtml(spec.label)}</span>
                </label>
                <div class="preset-item-badges">${badges.join('')}</div>
                <div class="preset-item-value" title="${escapeHtml(spec.secret && !reveal ? '已脱敏显示' : displayVal)}">${escapeHtml(displayVal)}</div>
                ${eyeBtn}
            </div>
            ${customInputHtml}
        </div>`;
    }

    function renderExportListRow(spec, snapshot, state) {
        const ls = state.lists[spec.id];
        const rawList = Array.isArray(snapshot[spec.topKey]) ? snapshot[spec.topKey] : [];
        const checkedCount = ls.items.filter(i => i.checked).length;
        const canExpand = rawList.length > 0;
        const expanded = ls.expanded && canExpand;

        const sublistHtml = expanded
            ? `<div class="preset-sublist">${rawList.map((item, idx) => renderExportListItem(spec, item, idx, ls.items[idx], state)).join('')}</div>`
            : '';

        return `
        <div class="preset-list-block ${expanded ? 'is-expanded' : ''}" data-export-list="${spec.id}">
            <div class="preset-item-main preset-list-head" ${canExpand ? `data-export-toggle-list="${spec.id}"` : ''}>
                <label class="preset-check-wrap" onclick="event.stopPropagation()">
                    <input type="checkbox" class="preset-checkbox" data-export-list-check="${spec.id}" ${checkedCount === rawList.length && rawList.length > 0 ? 'checked' : ''} ${rawList.length === 0 ? 'disabled' : ''}>
                    <span class="preset-item-label">${escapeHtml(spec.label)}</span>
                </label>
                <div class="preset-item-badges">
                    <span class="preset-badge ${rawList.length ? 'is-neutral' : 'is-muted'}">${checkedCount}/${rawList.length} 项</span>
                </div>
                <div class="preset-item-value">${rawList.length ? (expanded ? '点击收起逐条勾选' : '点击展开逐条勾选与自定义 Key/URL') : '本机暂无条目'}</div>
                ${canExpand ? `<button type="button" class="preset-expand-btn" aria-label="展开列表">${svgIcon('chevronDown')}</button>` : ''}
            </div>
            ${sublistHtml}
        </div>`;
    }

    function renderExportListItem(spec, item, idx, itemState, state) {
        const title = getListItemLabel(spec.listType, item);
        const sub = getListItemSubtext(spec.listType, item);
        let extraHtml = '';
        if (itemState.checked && (spec.listType === 'customModels' || spec.listType === 'apiMemories')) {
            const subFields = spec.listType === 'customModels'
                ? [
                    { key: 'baseUrl', label: '独立地址', secret: false, placeholder: '留空不带地址；填写则覆写为自定义地址' },
                    { key: 'apiKey', label: '独立 Key', secret: true, placeholder: '留空不带 Key；填写则导出自定义 Key' }
                ]
                : [
                    { key: 'baseUrl', label: '服务地址', secret: false, placeholder: '填写自定义服务地址（留空则跳过该条记忆）' },
                    { key: 'apiKey', label: 'API Key', secret: true, placeholder: '留空不带 Key；填写则导出自定义 Key' },
                    { key: 'newApiUserId', label: '用户 ID', secret: false, placeholder: '留空不带用户 ID；填写则导出自定义值' },
                    { key: 'newApiSystemToken', label: '系统令牌', secret: true, placeholder: '留空不带令牌；填写则导出自定义令牌' }
                ];
            extraHtml = `<div class="preset-subfields">${subFields.map(sf => {
                const sfState = itemState.fields[sf.key];
                const rawVal = item?.[sf.key] || '';
                const shown = sf.secret ? (state.revealAll ? rawVal : maskSecret(rawVal)) : (rawVal || '（空）');
                return `
                <div class="preset-subfield-row">
                    <label class="preset-check-wrap">
                        <input type="checkbox" class="preset-checkbox" data-export-subcheck="${spec.id}:${idx}:${sf.key}" ${sfState.checked ? 'checked' : ''}>
                        <span>${sf.label}</span>
                    </label>
                    ${sfState.checked
                        ? `<span class="preset-subfield-val" title="${escapeHtml(sf.secret && !state.revealAll ? '已脱敏' : shown)}">${escapeHtml(shown)}</span>`
                        : `<input type="${sf.secret && !state.revealAll ? 'password' : 'text'}" class="preset-custom-input is-compact" data-export-subcustom="${spec.id}:${idx}:${sf.key}" value="${escapeHtml(sfState.customValue)}" placeholder="${escapeHtml(sf.placeholder)}">`
                    }
                </div>`;
            }).join('')}</div>`;
        }
        return `
        <div class="preset-subitem">
            <label class="preset-check-wrap">
                <input type="checkbox" class="preset-checkbox" data-export-list-item="${spec.id}:${idx}" ${itemState.checked ? 'checked' : ''}>
                <span class="preset-subitem-title">${escapeHtml(title)}</span>
            </label>
            ${sub ? `<span class="preset-subitem-sub" title="${escapeHtml(sub)}">${escapeHtml(sub)}</span>` : ''}
            ${extraHtml}
        </div>`;
    }

    function bindExportBodyEvents(body) {
        body.querySelectorAll('[data-export-toggle-group]').forEach(el => {
            el.addEventListener('click', () => {
                const gid = el.dataset.exportToggleGroup;
                if (exportCtx.state.expandedGroups.has(gid)) exportCtx.state.expandedGroups.delete(gid);
                else exportCtx.state.expandedGroups.add(gid);
                renderExportModalBody();
            });
        });

        body.querySelectorAll('[data-export-group-check]').forEach(cb => {
            cb.addEventListener('change', () => {
                const gid = cb.dataset.exportGroupCheck;
                const checked = cb.checked;
                for (const spec of FIELD_SPECS.filter(s => s.group === gid)) {
                    if (spec.kind === 'list') {
                        const ls = exportCtx.state.lists[spec.id];
                        ls.checked = checked && ls.items.length > 0;
                        ls.items.forEach(it => { it.checked = checked; });
                    } else {
                        const fs = exportCtx.state.fields[spec.id];
                        if (!fs.lockedExcluded) fs.checked = checked;
                    }
                }
                renderExportModalBody();
            });
        });

        body.querySelectorAll('[data-export-field]').forEach(cb => {
            cb.addEventListener('change', () => {
                const id = cb.dataset.exportField;
                exportCtx.state.fields[id].checked = cb.checked;
                renderExportModalBody();
            });
        });

        body.querySelectorAll('[data-export-custom]').forEach(input => {
            input.addEventListener('input', () => {
                const id = input.dataset.exportCustom;
                exportCtx.state.fields[id].customValue = input.value;
                const row = input.closest('.preset-item-row');
                const badges = row?.querySelector('.preset-item-badges');
                const spec = SPEC_BY_ID.get(id);
                const hasCustom = input.value.trim() !== '';
                if (row) row.classList.toggle('is-custom', hasCustom);
                if (badges && spec) {
                    badges.innerHTML = [
                        spec.secret ? '<span class="preset-badge is-secret">密钥</span>' : '',
                        hasCustom ? '<span class="preset-badge is-custom">自定义导出</span>' : ''
                    ].join('');
                }
                updateExportFooter();
            });
        });

        body.querySelectorAll('[data-export-reveal]').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.exportReveal;
                exportCtx.state.fields[id].reveal = !exportCtx.state.fields[id].reveal;
                renderExportModalBody();
            });
        });

        body.querySelectorAll('[data-export-toggle-list]').forEach(el => {
            el.addEventListener('click', () => {
                const id = el.dataset.exportToggleList;
                exportCtx.state.lists[id].expanded = !exportCtx.state.lists[id].expanded;
                renderExportModalBody();
            });
        });

        body.querySelectorAll('[data-export-list-check]').forEach(cb => {
            cb.addEventListener('change', () => {
                const id = cb.dataset.exportListCheck;
                const ls = exportCtx.state.lists[id];
                ls.checked = cb.checked;
                ls.items.forEach(it => { it.checked = cb.checked; });
                renderExportModalBody();
            });
        });

        body.querySelectorAll('[data-export-list-item]').forEach(cb => {
            cb.addEventListener('change', () => {
                const [id, idxStr] = cb.dataset.exportListItem.split(':');
                const ls = exportCtx.state.lists[id];
                ls.items[Number(idxStr)].checked = cb.checked;
                ls.checked = ls.items.some(i => i.checked);
                renderExportModalBody();
            });
        });

        body.querySelectorAll('[data-export-subcheck]').forEach(cb => {
            cb.addEventListener('change', () => {
                const [id, idxStr, fieldKey] = cb.dataset.exportSubcheck.split(':');
                exportCtx.state.lists[id].items[Number(idxStr)].fields[fieldKey].checked = cb.checked;
                renderExportModalBody();
            });
        });

        body.querySelectorAll('[data-export-subcustom]').forEach(input => {
            input.addEventListener('input', () => {
                const [id, idxStr, fieldKey] = input.dataset.exportSubcustom.split(':');
                exportCtx.state.lists[id].items[Number(idxStr)].fields[fieldKey].customValue = input.value;
                updateExportFooter();
            });
        });

        body.querySelectorAll('[data-export-list-check]').forEach(cb => {
            const id = cb.dataset.exportListCheck;
            const ls = exportCtx.state.lists[id];
            const c = ls.items.filter(i => i.checked).length;
            cb.indeterminate = c > 0 && c < ls.items.length;
        });
    }

    function setAllExportChecked(checked) {
        if (!exportCtx) return;
        for (const spec of FIELD_SPECS) {
            if (spec.kind === 'list') {
                const ls = exportCtx.state.lists[spec.id];
                ls.checked = checked && ls.items.length > 0;
                ls.items.forEach(it => { it.checked = checked; });
            } else {
                const fs = exportCtx.state.fields[spec.id];
                if (!fs.lockedExcluded) fs.checked = checked;
            }
        }
        renderExportModalBody();
    }

    function setAllExportExpanded(expanded) {
        if (!exportCtx) return;
        if (expanded) GROUPS.forEach(g => exportCtx.state.expandedGroups.add(g.id));
        else exportCtx.state.expandedGroups.clear();
        renderExportModalBody();
    }

    function formatFileStamp() {
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
    }

    async function confirmExportPreset() {
        if (!exportCtx) return;
        const nameInput = document.getElementById('preset-export-name');
        const noteInput = document.getElementById('preset-export-note');
        const name = (nameInput?.value || '').trim() || '团队共享预设包';
        const note = (noteInput?.value || '').trim();

        let built;
        try {
            built = buildExportPayload(exportCtx.snapshot, exportCtx.state, { name, note });
        } catch (err) {
            window.showToast?.('导出校验失败：' + err.message, 4000);
            return;
        }
        if (!Object.keys(built.payload.data).length) {
            window.showToast?.('请至少选择一项要导出的配置（或填写自定义值）');
            return;
        }

        const safeBase = name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 48) || 'KaguyaPreset';
        const filename = `${safeBase}_${formatFileStamp()}${PRESET_EXT}`;
        const json = JSON.stringify(built.payload, null, 2);

        if (window.nativeBridge?.isAvailable()) {
            try {
                const res = await window.nativeBridge.request('savePresetPackage', { content: json, filename }, { timeoutMs: 0 });
                window.showToast?.(`预设包已导出：${res?.name || filename}`, 3500);
                closePresetExportModal();
            } catch (err) {
                if (err?.message === 'cancelled') return;
                window.showToast?.('导出预设包失败：' + (err?.message || '未知错误'), 4000);
            }
            return;
        }

        try {
            const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            window.showToast?.(`已请求下载预设包：${filename}`, 3500);
            closePresetExportModal();
        } catch (err) {
            window.showToast?.('导出预设包失败：' + err.message, 4000);
        }
    }

    // === 导入对比弹窗状态与渲染 ===
    let importCtx = null;

    function openPresetImportModalFromText(rawText, sourceName = '') {
        if (typeof flushPendingSettings === 'function' && !flushPendingSettings()) return;
        let parsed;
        try {
            parsed = parsePresetPackage(rawText);
        } catch (err) {
            window.showToast?.(err instanceof SyntaxError ? '预设包文件解析失败（JSON 格式错误）' : ('无法读取预设包：' + err.message), 4500);
            return;
        }
        const snapshot = readCurrentSnapshot();
        const entries = computeImportDiff(snapshot, parsed.data);
        if (!entries.length) {
            window.showToast?.('此预设包内没有可导入的有效配置项', 3500);
            return;
        }

        const modal = document.getElementById('preset-import-modal');
        if (!modal) {
            window.showToast?.('未找到导入预设包弹窗');
            return;
        }

        importCtx = {
            meta: parsed.meta,
            sourceName,
            revision: typeof configRevision !== 'undefined' ? configRevision : localStorage.getItem('kaguya_config_revision'),
            before: typeof captureRestoreSettings === 'function' ? captureRestoreSettings() : null,
            entries,
            filterDiffOnly: false,
            revealAll: false,
            revealedIds: new Set(),
            expandedObjects: new Set(),
            expandedLists: new Set()
        };

        const titleEl = document.getElementById('preset-import-meta-name');
        const descEl = document.getElementById('preset-import-meta-desc');
        if (titleEl) titleEl.textContent = parsed.meta.name || sourceName || '预设包';
        if (descEl) {
            const parts = [];
            if (sourceName) parts.push(`文件：${sourceName}`);
            if (parsed.meta.appVersion) parts.push(`来源版本：${parsed.meta.appVersion}`);
            if (parsed.meta.exportedAt) parts.push(`导出时间：${parsed.meta.exportedAt.replace('T', ' ').slice(0, 16)}`);
            if (parsed.meta.note) parts.push(`备注：${parsed.meta.note}`);
            if (parsed.meta.strippedCount > 0) parts.push(`已自动剥离 ${parsed.meta.strippedCount} 项禁止导入的本机/隐私字段`);
            descEl.textContent = parts.join(' · ');
        }

        const filterBtn = document.getElementById('preset-import-filter-diff');
        if (filterBtn) filterBtn.classList.remove('is-active');
        const revealBtn = document.getElementById('preset-import-toggle-reveal');
        if (revealBtn) revealBtn.textContent = '显示密钥明文';

        renderImportModalBody();
        showModal(modal);
    }

    function closePresetImportModal() {
        const modal = document.getElementById('preset-import-modal');
        if (modal) hideModal(modal);
        importCtx = null;
    }

    function countImportSelected() {
        if (!importCtx) return { total: 0, diff: 0, selected: 0, willClearAiKey: false, willClearV1Key: false };
        let total = 0, diff = 0, selected = 0;
        let chgAiTarget = false, hasAiKey = false;
        let chgV1Url = false, hasV1Key = false;

        for (const entry of importCtx.entries) {
            if (entry.spec.kind === 'list') {
                const sel = entry.items.filter(it => it.checked).length;
                total += entry.items.length;
                diff += entry.items.filter(it => it.status !== 'same').length;
                selected += sel;
            } else {
                total++;
                if (entry.status !== 'same') diff++;
                if (entry.checked) {
                    selected++;
                    if (entry.spec.id === 'aiConfig.baseUrl' || entry.spec.id === 'aiConfig.apiType') {
                        if (entry.status !== 'same') chgAiTarget = true;
                    }
                    if (entry.spec.id === 'aiConfig.apiKey') hasAiKey = true;
                    if (entry.spec.id === 'appSettings.v1filesEndpoint' && entry.status !== 'same') chgV1Url = true;
                    if (entry.spec.id === 'appSettings.v1filesApiKey') hasV1Key = true;
                }
            }
        }
        return {
            total,
            diff,
            selected,
            willClearAiKey: chgAiTarget && !hasAiKey,
            willClearV1Key: chgV1Url && !hasV1Key
        };
    }

    function updateImportFooter() {
        const stats = countImportSelected();
        const statEl = document.getElementById('preset-import-stats');
        if (statEl) {
            statEl.textContent = `已选 ${stats.selected} 项 · 差异 ${stats.diff} 项 / 共 ${stats.total} 项`;
        }
        const warnEl = document.getElementById('preset-import-warn');
        if (warnEl) {
            const notes = [];
            if (stats.willClearAiKey) notes.push('更改主服务地址或协议且未勾选新主 API Key，本机原地址绑定的密钥将自动清空以防串号');
            if (stats.willClearV1Key) notes.push('更改 v1/files 地址且未勾选新 Key，本机原 v1/files 密钥将自动清空');
            if (notes.length) {
                warnEl.innerHTML = `${svgIcon('warning')}<span>${escapeHtml(notes.join('；'))}</span>`;
                warnEl.hidden = false;
            } else {
                warnEl.hidden = true;
            }
        }
        const btn = document.getElementById('preset-import-confirm-btn');
        if (btn) btn.disabled = stats.selected === 0;
    }

    function diffBadgeHtml(status) {
        if (status === 'added') return '<span class="preset-badge is-added">新增</span>';
        if (status === 'changed') return '<span class="preset-badge is-changed">变更</span>';
        return '<span class="preset-badge is-same">一致</span>';
    }

    function renderImportModalBody() {
        const body = document.getElementById('preset-import-body');
        if (!body || !importCtx) return;
        const prevScrollTop = body.scrollTop;

        const visibleEntries = importCtx.filterDiffOnly
            ? importCtx.entries.filter(e => e.hasDiff || e.status !== 'same')
            : importCtx.entries;

        if (!visibleEntries.length) {
            body.innerHTML = `<div class="preset-empty-state">所有预设项均与当前画布配置完全一致，没有需要覆盖的差异。</div>`;
            updateImportFooter();
            return;
        }

        const html = GROUPS.map(group => {
            const gEntries = visibleEntries.filter(e => e.spec.group === group.id);
            if (!gEntries.length) return '';
            const gDiff = gEntries.filter(e => e.hasDiff).length;
            return `
            <section class="preset-group is-expanded" data-import-group="${group.id}">
                <div class="preset-group-header is-static">
                    <div class="preset-group-title-wrap">
                        <div class="preset-group-title">${escapeHtml(group.title)} <span class="preset-count">${gDiff ? `${gDiff} 项有差异` : '全部一致'}</span></div>
                    </div>
                </div>
                <div class="preset-diff-head">
                    <span>配置项</span>
                    <span>现有画布原数据</span>
                    <span>将要导入的预设数据</span>
                </div>
                <div class="preset-group-body">
                    ${gEntries.map(renderImportEntry).join('')}
                </div>
            </section>`;
        }).join('');

        body.innerHTML = html;
        updateImportFooter();
        bindImportBodyEvents(body);
        body.scrollTop = prevScrollTop;
    }

    function renderImportEntry(entry) {
        const { spec } = entry;
        const reveal = importCtx.revealAll || importCtx.revealedIds.has(spec.id);

        if (spec.kind === 'list') {
            const shownItems = importCtx.filterDiffOnly
                ? entry.items.filter(it => it.status !== 'same')
                : entry.items;
            const expanded = importCtx.expandedLists.has(spec.id) || shownItems.length <= 6;
            const selCount = entry.items.filter(it => it.checked).length;

            return `
            <div class="preset-diff-list-block">
                <div class="preset-diff-row is-list-head" data-import-toggle-list="${spec.id}">
                    <div class="preset-diff-col-label">
                        <label class="preset-check-wrap" onclick="event.stopPropagation()">
                            <input type="checkbox" class="preset-checkbox" data-import-list-check="${spec.id}" ${selCount === entry.items.length && entry.items.length > 0 ? 'checked' : ''}>
                            <span class="preset-item-label">${escapeHtml(spec.label)}</span>
                        </label>
                        ${diffBadgeHtml(entry.status)}
                    </div>
                    <div class="preset-diff-col-val">本机共 ${entry.currentVal.length} 条</div>
                    <div class="preset-diff-col-val is-flex-between">
                        <span>导入包共 ${entry.incomingVal.length} 条（已选 ${selCount} 条）</span>
                        <div class="preset-mode-switch" onclick="event.stopPropagation()">
                            <button type="button" class="preset-mode-chip ${entry.mode === 'merge' ? 'is-active' : ''}" data-import-mode="${spec.id}:merge" title="保留本机未冲突条目，更新或追加所选条目">合并写入</button>
                            <button type="button" class="preset-mode-chip ${entry.mode === 'replace' ? 'is-active' : ''}" data-import-mode="${spec.id}:replace" title="用所勾选的导入条目替换本机该列表">完全替换</button>
                        </div>
                    </div>
                </div>
                ${expanded ? `<div class="preset-sublist is-diff">${shownItems.map(it => renderImportListItem(spec, it, reveal)).join('')}</div>` : `<div class="preset-sublist-collapsed" data-import-toggle-list="${spec.id}">展开查看 ${shownItems.length} 条明细对照</div>`}
            </div>`;
        }

        if (spec.kind === 'stringList') {
            const curText = entry.currentVal.length ? entry.currentVal.join('、') : '（空）';
            const incText = entry.incomingVal.length ? entry.incomingVal.join('、') : '（空）';
            return `
            <div class="preset-diff-row">
                <div class="preset-diff-col-label">
                    <label class="preset-check-wrap">
                        <input type="checkbox" class="preset-checkbox" data-import-entry="${spec.id}" ${entry.checked ? 'checked' : ''}>
                        <span class="preset-item-label">${escapeHtml(spec.label)}</span>
                    </label>
                    ${diffBadgeHtml(entry.status)}
                </div>
                <div class="preset-diff-col-val" title="${escapeHtml(curText)}">${escapeHtml(curText)}</div>
                <div class="preset-diff-col-val">
                    <div class="preset-diff-val-text" title="${escapeHtml(incText)}">${escapeHtml(incText)}</div>
                    <div class="preset-diff-meta-line">
                        ${entry.added.length ? `<span class="preset-delta-add">+${entry.added.length} 项新增</span>` : ''}
                        ${entry.removed.length ? `<span class="preset-delta-rm">-${entry.removed.length} 项不在包内</span>` : ''}
                        <span class="preset-mode-switch">
                            <button type="button" class="preset-mode-chip ${entry.mode === 'merge' ? 'is-active' : ''}" data-import-mode="${spec.id}:merge">合并</button>
                            <button type="button" class="preset-mode-chip ${entry.mode === 'replace' ? 'is-active' : ''}" data-import-mode="${spec.id}:replace">替换</button>
                        </span>
                    </div>
                </div>
            </div>`;
        }

        const curStr = formatDisplayValue(spec, entry.currentVal, reveal);
        const incStr = formatDisplayValue(spec, entry.incomingVal, reveal);
        const canExpandObj = spec.kind === 'object' && entry.subDiffs.length > 0;
        const expandedObj = importCtx.expandedObjects.has(spec.id);

        const subDiffHtml = canExpandObj && expandedObj
            ? `<div class="preset-obj-diff-table">${entry.subDiffs
                .filter(sd => !importCtx.filterDiffOnly || sd.status !== 'same')
                .map(sd => `
                    <div class="preset-obj-diff-row is-${sd.status}">
                        <span class="preset-obj-key">${escapeHtml(sd.key)}</span>
                        <span class="preset-obj-val">${escapeHtml(typeof sd.current === 'object' ? JSON.stringify(sd.current) : String(sd.current ?? '（空）'))}</span>
                        <span class="preset-obj-val">${escapeHtml(typeof sd.incoming === 'object' ? JSON.stringify(sd.incoming) : String(sd.incoming ?? '（未包含）'))}</span>
                    </div>`).join('')}</div>`
            : '';

        return `
        <div class="preset-diff-row-wrap is-${entry.status}">
            <div class="preset-diff-row">
                <div class="preset-diff-col-label">
                    <label class="preset-check-wrap">
                        <input type="checkbox" class="preset-checkbox" data-import-entry="${spec.id}" ${entry.checked ? 'checked' : ''}>
                        <span class="preset-item-label">${escapeHtml(spec.label)}</span>
                    </label>
                    ${diffBadgeHtml(entry.status)}
                    ${spec.secret ? `<button type="button" class="preset-mini-icon-btn" data-import-reveal="${spec.id}" title="${reveal ? '隐藏明文' : '显示明文'}">${svgIcon(reveal ? 'eyeOff' : 'eye')}</button>` : ''}
                </div>
                <div class="preset-diff-col-val is-old" title="${escapeHtml(spec.secret && !reveal ? '已脱敏显示' : curStr)}">${escapeHtml(curStr)}</div>
                <div class="preset-diff-col-val is-new is-flex-between" title="${escapeHtml(spec.secret && !reveal ? '已脱敏显示' : incStr)}">
                    <span class="preset-diff-val-text">${escapeHtml(incStr)}</span>
                    ${canExpandObj ? `<button type="button" class="preset-text-btn" data-import-toggle-obj="${spec.id}">${expandedObj ? '收起明细' : '查看明细'}</button>` : ''}
                </div>
            </div>
            ${subDiffHtml}
        </div>`;
    }

    function renderImportListItem(spec, it, reveal) {
        const incTitle = getListItemLabel(spec.listType, it.incomingItem);
        const incSub = getListItemSubtext(spec.listType, it.incomingItem);
        const localTitle = it.localItem ? getListItemLabel(spec.listType, it.localItem) : '（本机无对应条目）';
        const localSub = it.localItem ? getListItemSubtext(spec.listType, it.localItem) : '';
        const incKeyNote = (spec.listType === 'customModels' || spec.listType === 'apiMemories') && it.incomingItem?.apiKey
            ? ` · 含 Key: ${reveal ? it.incomingItem.apiKey : maskSecret(it.incomingItem.apiKey)}`
            : '';
        const localKeyNote = (spec.listType === 'customModels' || spec.listType === 'apiMemories') && it.localItem?.apiKey
            ? ` · 含 Key: ${reveal ? it.localItem.apiKey : maskSecret(it.localItem.apiKey)}`
            : '';
        const changedHint = it.diffFields?.length ? `变化字段：${it.diffFields.join('、')}` : '';

        return `
        <div class="preset-diff-row is-subitem is-${it.status}">
            <div class="preset-diff-col-label">
                <label class="preset-check-wrap">
                    <input type="checkbox" class="preset-checkbox" data-import-list-item="${spec.id}:${it.idx}" ${it.checked ? 'checked' : ''}>
                    <span class="preset-subitem-title">${escapeHtml(incTitle)}</span>
                </label>
                ${diffBadgeHtml(it.status)}
            </div>
            <div class="preset-diff-col-val is-old">
                <div>${escapeHtml(localTitle)}</div>
                ${(localSub || localKeyNote) ? `<div class="preset-subitem-sub">${escapeHtml(localSub + localKeyNote)}</div>` : ''}
            </div>
            <div class="preset-diff-col-val is-new">
                <div>${escapeHtml(incTitle)}</div>
                ${(incSub || incKeyNote) ? `<div class="preset-subitem-sub">${escapeHtml(incSub + incKeyNote)}</div>` : ''}
                ${changedHint ? `<div class="preset-delta-chg">${escapeHtml(changedHint)}</div>` : ''}
            </div>
        </div>`;
    }

    function bindImportBodyEvents(body) {
        body.querySelectorAll('[data-import-entry]').forEach(cb => {
            cb.addEventListener('change', () => {
                const entry = importCtx.entries.find(e => e.spec.id === cb.dataset.importEntry);
                if (entry) entry.checked = cb.checked;
                updateImportFooter();
            });
        });

        body.querySelectorAll('[data-import-list-check]').forEach(cb => {
            const entry = importCtx.entries.find(e => e.spec.id === cb.dataset.importListCheck);
            if (entry) {
                const sel = entry.items.filter(i => i.checked).length;
                cb.indeterminate = sel > 0 && sel < entry.items.length;
            }
            cb.addEventListener('change', () => {
                if (!entry) return;
                entry.checked = cb.checked;
                entry.items.forEach(it => { it.checked = cb.checked; });
                renderImportModalBody();
            });
        });

        body.querySelectorAll('[data-import-list-item]').forEach(cb => {
            cb.addEventListener('change', () => {
                const [id, idxStr] = cb.dataset.importListItem.split(':');
                const entry = importCtx.entries.find(e => e.spec.id === id);
                if (!entry) return;
                const item = entry.items.find(it => it.idx === Number(idxStr));
                if (item) item.checked = cb.checked;
                entry.checked = entry.items.some(it => it.checked);
                renderImportModalBody();
            });
        });

        body.querySelectorAll('[data-import-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                const [id, mode] = btn.dataset.importMode.split(':');
                const entry = importCtx.entries.find(e => e.spec.id === id);
                if (!entry) return;
                entry.mode = mode === 'replace' ? 'replace' : 'merge';
                renderImportModalBody();
            });
        });

        body.querySelectorAll('[data-import-reveal]').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.importReveal;
                if (importCtx.revealedIds.has(id)) importCtx.revealedIds.delete(id);
                else importCtx.revealedIds.add(id);
                renderImportModalBody();
            });
        });

        body.querySelectorAll('[data-import-toggle-obj]').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.importToggleObj;
                if (importCtx.expandedObjects.has(id)) importCtx.expandedObjects.delete(id);
                else importCtx.expandedObjects.add(id);
                renderImportModalBody();
            });
        });

        body.querySelectorAll('[data-import-toggle-list]').forEach(el => {
            el.addEventListener('click', () => {
                const id = el.dataset.importToggleList;
                if (importCtx.expandedLists.has(id)) importCtx.expandedLists.delete(id);
                else importCtx.expandedLists.add(id);
                renderImportModalBody();
            });
        });
    }

    function selectImportEntries(mode) {
        if (!importCtx) return;
        for (const entry of importCtx.entries) {
            if (entry.spec.kind === 'list') {
                entry.items.forEach(it => {
                    it.checked = mode === 'all' ? true : (mode === 'diff' ? it.status !== 'same' : false);
                });
                entry.checked = entry.items.some(it => it.checked);
            } else {
                entry.checked = mode === 'all' ? true : (mode === 'diff' ? entry.status !== 'same' : false);
            }
        }
        renderImportModalBody();
    }

    async function confirmImportPreset() {
        if (!importCtx) return;
        const { revision, before, entries } = importCtx;
        const stats = countImportSelected();
        if (stats.selected === 0) {
            window.showToast?.('请至少选择一项要覆盖导入的配置');
            return;
        }

        const apply = () => {
            if (typeof syncConfiguration === 'function') syncConfiguration();
            const currentLocal = typeof readLocalConfiguration === 'function' ? readLocalConfiguration() : { aiConfig: {}, appSettings: {}, storageConfig: {} };
            const { changes, hasThemeChange, nextThemeValue } = buildImportChanges(entries, currentLocal);
            if (!changes.size) throw new Error('没有需要写入的变更');

            if (before) {
                const conflict = [...changes.keys()].some(key => {
                    const current = localStorage.getItem(key);
                    return (before.get(key) ?? null) !== current && changes.get(key) !== current;
                });
                if (conflict || window._settingsSaveTimeout || window._settingsSaveFailed) {
                    throw new Error('等待确认期间本机设置已修改，请重新打开预设包核对差异');
                }
            }

            if (typeof commitConfiguration === 'function') {
                commitConfiguration(changes, revision);
            } else {
                for (const [k, v] of changes) {
                    if (v === null) localStorage.removeItem(k);
                    else localStorage.setItem(k, v);
                }
            }

            if (hasThemeChange && typeof CanvasBus !== 'undefined' && typeof CanvasEvents !== 'undefined') {
                CanvasBus.emit(CanvasEvents.SETTINGS_THEME_RESTORED, nextThemeValue || localStorage.getItem('kaguya_canvas_theme_v1') || 'coldgrid');
            }
            return { count: stats.selected, hasLayoutOrShortcut: changes.has('sys_shortcuts') || changes.has('kaguya_dock_customizer_v3') };
        };

        try {
            let result;
            if (typeof requestCanvasLock === 'function' && typeof configRevisionKey !== 'undefined') {
                result = await requestCanvasLock(configRevisionKey, { ifAvailable: true }, lock => {
                    if (!lock) throw new Error('另一个窗口正在恢复配置，请稍后再试');
                    return apply();
                }, apply);
            } else {
                result = apply();
            }

            closePresetImportModal();
            if (result.hasLayoutOrShortcut && typeof reloadAfterConfigChange === 'function') {
                reloadAfterConfigChange(`已成功导入 ${result.count} 项预设配置`, 1500);
            } else {
                window.showToast?.(`已成功导入并覆盖 ${result.count} 项预设配置`, 3500);
            }
        } catch (err) {
            window.showToast?.('导入失败：' + (err?.message || '未知错误'), 4500);
        }
    }

    // === 弹窗显示/关闭工具 ===
    function showModal(modal) {
        modal.style.display = 'flex';
        requestAnimationFrame(() => modal.classList.add('show'));
    }

    function hideModal(modal) {
        modal.classList.remove('show');
        setTimeout(() => {
            if (!modal.classList.contains('show')) modal.style.display = 'none';
        }, 200);
    }

    // === 外部触发入口 ===
    async function importPresetPackage() {
        if (typeof flushPendingSettings === 'function' && !flushPendingSettings()) return;
        if (window.nativeBridge?.isAvailable()) {
            try {
                const res = await window.nativeBridge.request('openPresetPackage', {}, { timeoutMs: 0 });
                if (typeof res?.content === 'string') {
                    openPresetImportModalFromText(res.content, res.name || '');
                }
            } catch (err) {
                if (err?.message === 'cancelled') return;
                window.showToast?.('打开预设包失败：' + (err?.message || '未知错误'), 4000);
            }
            return;
        }
        let input = document.getElementById('preset-package-file-input');
        if (!input) {
            input = document.createElement('input');
            input.id = 'preset-package-file-input';
            input.type = 'file';
            input.accept = '.kagycfg,.json';
            input.style.display = 'none';
            document.body.appendChild(input);
        }
        input.value = '';
        input.onchange = e => {
            const file = e.target.files?.[0];
            if (file) importPresetPackageFile(file);
        };
        input.click();
    }

    async function importPresetPackageFile(file) {
        if (!file) return;
        if (file.size > MAX_PRESET_BYTES) {
            window.showToast?.('预设包文件超过 10 MB 限制，已取消导入', 4000);
            return;
        }
        try {
            const text = await file.text();
            openPresetImportModalFromText(text, file.name || '');
        } catch (err) {
            window.showToast?.('读取预设包文件失败：' + err.message, 4000);
        }
    }

    // === 绑定弹窗静态控件事件 ===
    function bindStaticModalControls() {
        const exportModal = document.getElementById('preset-export-modal');
        if (exportModal) {
            exportModal.addEventListener('mousedown', e => { if (e.target === exportModal) closePresetExportModal(); });
            document.getElementById('preset-export-close-btn')?.addEventListener('click', closePresetExportModal);
            document.getElementById('preset-export-cancel-btn')?.addEventListener('click', closePresetExportModal);
            document.getElementById('preset-export-confirm-btn')?.addEventListener('click', confirmExportPreset);
            document.getElementById('preset-export-select-all')?.addEventListener('click', () => setAllExportChecked(true));
            document.getElementById('preset-export-select-none')?.addEventListener('click', () => setAllExportChecked(false));
            document.getElementById('preset-export-expand-all')?.addEventListener('click', () => setAllExportExpanded(true));
            document.getElementById('preset-export-collapse-all')?.addEventListener('click', () => setAllExportExpanded(false));
            document.getElementById('preset-export-toggle-reveal')?.addEventListener('click', e => {
                if (!exportCtx) return;
                exportCtx.state.revealAll = !exportCtx.state.revealAll;
                e.currentTarget.textContent = exportCtx.state.revealAll ? '隐藏密钥明文' : '显示密钥明文';
                renderExportModalBody();
            });
        }

        const importModal = document.getElementById('preset-import-modal');
        if (importModal) {
            importModal.addEventListener('mousedown', e => { if (e.target === importModal) closePresetImportModal(); });
            document.getElementById('preset-import-close-btn')?.addEventListener('click', closePresetImportModal);
            document.getElementById('preset-import-cancel-btn')?.addEventListener('click', closePresetImportModal);
            document.getElementById('preset-import-confirm-btn')?.addEventListener('click', confirmImportPreset);
            document.getElementById('preset-import-select-all')?.addEventListener('click', () => selectImportEntries('all'));
            document.getElementById('preset-import-select-diff')?.addEventListener('click', () => selectImportEntries('diff'));
            document.getElementById('preset-import-select-none')?.addEventListener('click', () => selectImportEntries('none'));
            document.getElementById('preset-import-filter-diff')?.addEventListener('click', e => {
                if (!importCtx) return;
                importCtx.filterDiffOnly = !importCtx.filterDiffOnly;
                e.currentTarget.classList.toggle('is-active', importCtx.filterDiffOnly);
                renderImportModalBody();
            });
            document.getElementById('preset-import-toggle-reveal')?.addEventListener('click', e => {
                if (!importCtx) return;
                importCtx.revealAll = !importCtx.revealAll;
                e.currentTarget.textContent = importCtx.revealAll ? '隐藏密钥明文' : '显示密钥明文';
                renderImportModalBody();
            });
        }

        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            if (exportModal?.classList.contains('show')) {
                e.preventDefault();
                closePresetExportModal();
            } else if (importModal?.classList.contains('show')) {
                e.preventDefault();
                closePresetImportModal();
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindStaticModalControls);
    } else {
        bindStaticModalControls();
    }

    window.openPresetExportModal = openPresetExportModal;
    window.closePresetExportModal = closePresetExportModal;
    window.importPresetPackage = importPresetPackage;
    window.importPresetPackageFile = importPresetPackageFile;
    window.openPresetImportModalFromText = openPresetImportModalFromText;
    window.isPresetPackageFile = isPresetPackageFile;
    window.KaguyaPresetPackage = Object.freeze({
        PRESET_FORMAT,
        PRESET_VERSION,
        PRESET_EXT,
        FORCED_EXCLUSION_SUMMARY,
        FIELD_SPECS,
        readCurrentSnapshot,
        createExportState,
        buildExportPayload,
        parsePresetPackage,
        computeImportDiff,
        buildImportChanges,
        maskSecret
    });
})();
