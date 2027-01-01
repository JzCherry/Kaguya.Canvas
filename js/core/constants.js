// WebView 消息中的原图备用写入上限（编码前）。
const WORKSPACE_SAVE_BASE64_FALLBACK_MAX_BYTES = 32 * 1024 * 1024;

// === 核心模型与接口常量 ===
window.SYSTEM_MODEL_ALIASES = {
    'nano-banana-3': 'Nano Banana 3',
    'gemini-nano-banana-3': 'Nano Banana 3',
    'gemini-3.1-flash-lite-image': 'Nano Banana 2 Lite',
    'gemini-3.1-flash-image': 'Nano Banana 2',
    'gemini-3-pro-image': 'Nano Banana Pro',
    'gemini-2.5-flash-image': 'Nano Banana'
};

window.DEFAULT_MODEL_CATEGORIES = [
    '图片',
    '对话',
    'Google / Gemini',
    'OpenAI / GPT',
    'Flux',
    '阿里千问',
    '字节豆包',
    'Midjourney'
];

window.DEFAULT_CUSTOM_MODELS = [
    {
        id: 'gpt-4o',
        modelId: 'gpt-4o',
        uid: 'custom_mti4ldbj_wtqxxq',
        name: 'gpt-4o',
        note: '',
        source: 'apilio',
        categories: ['对话', 'OpenAI / GPT'],
        group: 'OpenAI / GPT',
        type: 'chat',
        apiType: 'openai',
        apiKey: '',
        baseUrl: ''
    },
    {
        id: 'gpt-5.5',
        modelId: 'gpt-5.5',
        uid: 'custom_mti4ldbj_1b0jp3',
        name: 'gpt-5.5',
        note: '',
        source: 'apilio',
        categories: ['对话', 'OpenAI / GPT'],
        group: 'OpenAI / GPT',
        type: 'chat',
        apiType: 'openai',
        apiKey: '',
        baseUrl: ''
    },
    {
        id: 'gpt-5.6-sol',
        modelId: 'gpt-5.6-sol',
        uid: 'custom_mti4ldbj_gka5bt',
        name: 'gpt-5.6-sol',
        note: '',
        source: 'apilio',
        categories: ['对话', 'OpenAI / GPT'],
        group: 'OpenAI / GPT',
        type: 'chat',
        apiType: 'openai',
        apiKey: '',
        baseUrl: ''
    },
    {
        id: 'gpt-audio',
        modelId: 'gpt-audio',
        uid: 'custom_mti4ldbj_sct6uw',
        name: 'gpt-audio',
        note: '',
        source: 'apilio',
        categories: ['对话', 'OpenAI / GPT'],
        group: 'OpenAI / GPT',
        type: 'chat',
        apiType: 'openai',
        apiKey: '',
        baseUrl: ''
    },
    {
        id: 'gpt-image-2',
        modelId: 'gpt-image-2',
        uid: 'custom_mti4ldbj_p4yg04',
        name: 'gpt-image-2',
        note: '',
        source: 'apilio',
        categories: ['图片', 'OpenAI / GPT'],
        group: 'OpenAI / GPT',
        type: 'image',
        apiType: 'openai',
        apiKey: '',
        baseUrl: '',
        drawingParams: ['resolution', 'count', 'quality', 'format', 'background']
    },
    {
        id: 'gemini-3-pro-image',
        modelId: 'gemini-3-pro-image',
        uid: 'custom_mti4ldbj_c5qmsc',
        name: 'gemini-3-pro-image',
        note: '',
        source: 'apilio',
        categories: ['图片', 'Google / Gemini'],
        group: 'Google / Gemini',
        type: 'image',
        apiType: 'openai',
        apiKey: '',
        baseUrl: '',
        drawingParams: ['ratio', 'size', 'count']
    },
    {
        id: 'gemini-3.1-flash-image',
        modelId: 'gemini-3.1-flash-image',
        uid: 'custom_mti4ldbj_rny19m',
        name: 'gemini-3.1-flash-image',
        note: '',
        source: 'apilio',
        categories: ['图片', 'Google / Gemini'],
        group: 'Google / Gemini',
        type: 'image',
        apiType: 'openai',
        apiKey: '',
        baseUrl: '',
        drawingParams: ['ratio', 'size', 'count']
    },
    {
        id: 'gpt-image-2-all',
        modelId: 'gpt-image-2-all',
        uid: 'custom_mti4ldbj_33xvmo',
        name: 'gpt-image-2-all',
        note: '',
        source: 'apilio',
        categories: ['图片', 'OpenAI / GPT'],
        group: 'OpenAI / GPT',
        type: 'image',
        apiType: 'openai',
        apiKey: '',
        baseUrl: '',
        drawingParams: ['resolution', 'count', 'quality', 'format', 'background']
    },
    {
        id: 'gemini-3.1-flash-lite-image',
        modelId: 'gemini-3.1-flash-lite-image',
        uid: 'custom_mti4ldbj_qn59p5',
        name: 'gemini-3.1-flash-lite-image',
        note: '',
        source: 'apilio',
        categories: ['图片', 'Google / Gemini'],
        group: 'Google / Gemini',
        type: 'image',
        apiType: 'openai',
        apiKey: '',
        baseUrl: '',
        drawingParams: ['ratio', 'size', 'count']
    },
    {
        id: 'gemini-3.1-pro-preview',
        modelId: 'gemini-3.1-pro-preview',
        uid: 'custom_mti4ldbj_mn0swl',
        name: 'gemini-3.1-pro-preview',
        note: '',
        source: 'apilio',
        categories: ['对话', 'Google / Gemini'],
        group: 'Google / Gemini',
        type: 'chat',
        apiType: 'openai',
        apiKey: '',
        baseUrl: ''
    },
    {
        id: 'gemini-3.7-flash',
        modelId: 'gemini-3.7-flash',
        uid: 'custom_mti4ldbj_77jbio',
        name: 'gemini-3.7-flash',
        note: '',
        source: 'apilio',
        categories: ['对话', 'Google / Gemini'],
        group: 'Google / Gemini',
        type: 'chat',
        apiType: 'openai',
        apiKey: '',
        baseUrl: ''
    },
    {
        id: 'gpt-5.5-pro',
        modelId: 'gpt-5.5-pro',
        uid: 'custom_mti4ldbj_dk6xcr',
        name: 'gpt-5.5-pro',
        note: '',
        source: 'apilio',
        categories: ['对话', 'OpenAI / GPT'],
        group: 'OpenAI / GPT',
        type: 'chat',
        apiType: 'openai',
        apiKey: '',
        baseUrl: ''
    }
];

window.DEFAULT_FAVORITE_AI_PARAMS = [
    {
        id: 'params_banana2',
        name: 'Banana 2',
        model: 'gemini-3.1-flash-image',
        aspectRatio: 'Auto',
        imageSize: '4K',
        imageCount: '4',
        generationMode: 'async',
        imageQuality: 'auto',
        imageFormat: 'png',
        imageBackground: 'auto',
        thinking: 'medium',
        grounding: 'off',
        reverseModel: '',
        compressRefEnabled: true,
        reverseRefEnabled: false,
        createdAt: 1788249652267
    },
    {
        id: 'params_lite',
        name: 'Lite',
        model: 'gemini-3.1-flash-lite-image',
        aspectRatio: 'Auto',
        imageSize: '1K',
        imageCount: '4',
        generationMode: 'async',
        imageQuality: 'auto',
        imageFormat: 'png',
        imageBackground: 'auto',
        thinking: 'medium',
        grounding: 'off',
        reverseModel: '',
        compressRefEnabled: true,
        reverseRefEnabled: false,
        createdAt: 1788310995597
    },
    {
        id: 'params_image',
        name: 'image',
        model: 'gpt-image-2',
        aspectRatio: 'Auto',
        imageSize: '2048x2048',
        imageCount: '4',
        generationMode: 'async',
        imageQuality: 'high',
        imageFormat: 'png',
        imageBackground: 'auto',
        thinking: 'medium',
        grounding: 'off',
        reverseModel: '',
        compressRefEnabled: true,
        reverseRefEnabled: false,
        createdAt: 1787801087155
    }
];

window.DEFAULT_LAST_AI_PARAMS = {
    model: 'gemini-3-pro-image',
    aspectRatio: 'Auto',
    imageSize: 'Auto',
    imageCount: '1',
    imageFormat: 'png',
    transparentBg: false,
    imageBackground: 'auto',
    imageModeration: 'auto',
    generationMode: 'async',
    imageQuality: 'auto',
    thinking: 'medium',
    grounding: 'off',
    reverseRefEnabled: false,
    compressRefEnabled: false,
    reverseModel: '',
    reversePrompt: '请根据参考图反推出一段适合直接用于文生图的中文提示词。\n重点描述主体、构图、镜头、光线、材质、色彩、风格、背景和细节，不要评价图片，不要提到“参考图”。\n只输出最终提示词，不要编号、解释或 Markdown。',
    width: 560,
    height: 570
};

window.SYSTEM_MODELS = [];

window.RAW_API_MODELS = [];
window.API_MODELS = [];
window.PRIORITY_GROUPS = ['Google / Gemini', 'OpenAI / GPT', 'Flux', '阿里千问', '字节豆包', 'Midjourney', '自定义', '其他接口模型'];

window.DRAWING_PARAM_DEFINITIONS = [
    { key: 'ratio', label: '比例', group: 'ratio_size', desc: '纵横比 (如 1:1, 16:9)' },
    { key: 'size', label: '尺寸', group: 'ratio_size', desc: '尺寸档位 (如 1K, 2K, 4K, 8K)' },
    { key: 'resolution', label: '分辨率', group: 'resolution', desc: '具体像素分辨率 (如 1024x1024)' },
    { key: 'count', label: '数量', group: 'general', desc: '单次生成图片张数' },
    { key: 'mode', label: '模式', group: 'general', desc: '异步/同步任务模式' },
    { key: 'quality', label: '质量', group: 'general', desc: '画质等级 (如 low, high)' },
    { key: 'format', label: '格式', group: 'general', desc: '输出格式 (PNG/JPG/SVG)' },
    { key: 'background', label: '背景', group: 'general', desc: '透明/不透明背景' },
    { key: 'thinking', label: '思考能力', group: 'general', desc: '思考能力 (关闭/轻度/中度/深度)' },
    { key: 'grounding', label: 'Google图文检索', group: 'general', desc: 'Google 图文检索 Grounding 开关' }
];
window.DRAWING_PARAM_KEYS = window.DRAWING_PARAM_DEFINITIONS.map(p => p.key);
window.DEFAULT_DRAWING_PARAMS = ['ratio', 'size', 'count'];

window.COMFLY_COMPAT_PATHS = [
    '/v1/chat/completions',
    '/v1/responses',
    '/v1/messages',
    '/v1/embeddings',
    '/v1/rerank',
    '/v1/images/generations',
    '/v1/images/edits',
    '/v1/images/variations',
    '/v1/audio/speech',
    '/v1/audio/transcriptions',
    '/v1/audio/translations',
    '/v1beta/models'
];
