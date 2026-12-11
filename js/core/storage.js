// === localStorage 读取封装 ===
// 写入统一走安全封装：localStorage 容量写满（QuotaExceededError）或处于受限模式时，
// 直接 setItem 会抛异常并中断后续持久化逻辑，这里降级为告警并返回失败标记
window.safeLocalStorageSet = function safeLocalStorageSet(storageKey, value) {
    try {
        localStorage.setItem(storageKey, value);
        return true;
    } catch (e) {
        console.warn('[storage] 本地存储写入失败：' + storageKey, e);
        if (!window.__localStorageQuotaWarned && typeof window.showToast === 'function') {
            window.__localStorageQuotaWarned = true;
            window.showToast('本地存储空间不足，部分设置可能无法保存');
        }
        return false;
    }
};

window.safeReadJsonArray = function safeReadJsonArray(storageKey) {
    try {
        const value = JSON.parse(localStorage.getItem(storageKey) || '[]');
        return Array.isArray(value) ? value : [];
    } catch (e) {
        return [];
    }
};

window.getCustomModels = function getCustomModels() {
    const raw = localStorage.getItem('ai_custom_models');
    if (raw !== null) {
        try {
            const list = JSON.parse(raw);
            if (Array.isArray(list)) return list;
        } catch (e) {}
    }
    return Array.isArray(window.DEFAULT_CUSTOM_MODELS) ? JSON.parse(JSON.stringify(window.DEFAULT_CUSTOM_MODELS)) : [];
};
window.saveCustomModels = function saveCustomModels(models) { safeLocalStorageSet('ai_custom_models', JSON.stringify(models)); };
window.getFavoriteModels = function getFavoriteModels() { return safeReadJsonArray('ai_favorite_models'); };
window.saveFavoriteModels = function saveFavoriteModels(favs) { safeLocalStorageSet('ai_favorite_models', JSON.stringify(favs)); };
window.getFavoriteAIParams = function getFavoriteAIParams() {
    const raw = localStorage.getItem('ai_favorite_params');
    if (raw !== null) {
        try {
            const list = JSON.parse(raw);
            if (Array.isArray(list)) return list;
        } catch (e) {}
    }
    return Array.isArray(window.DEFAULT_FAVORITE_AI_PARAMS) ? JSON.parse(JSON.stringify(window.DEFAULT_FAVORITE_AI_PARAMS)) : [];
};
window.saveFavoriteAIParams = function saveFavoriteAIParams(params) { safeLocalStorageSet('ai_favorite_params', JSON.stringify(params)); };
window.getFavoritePrompts = function getFavoritePrompts() { return safeReadJsonArray('ai_favorite_prompts'); };
window.saveFavoritePrompts = function saveFavoritePrompts(prompts) { safeLocalStorageSet('ai_favorite_prompts', JSON.stringify(prompts)); };
window.getFavoriteReversePrompts = function getFavoriteReversePrompts() { return safeReadJsonArray('ai_favorite_reverse_prompts'); };
window.saveFavoriteReversePrompts = function saveFavoriteReversePrompts(prompts) { safeLocalStorageSet('ai_favorite_reverse_prompts', JSON.stringify(prompts)); };
window.getApiMemoryList = function getApiMemoryList() { return safeReadJsonArray('ai_api_memory_list'); };
window.saveApiMemoryList = function saveApiMemoryList(list) { safeLocalStorageSet('ai_api_memory_list', JSON.stringify(list)); };
window.DEFAULT_MODEL_CATEGORIES = ['图片', '对话', 'Google / Gemini', 'OpenAI / GPT', 'Flux', '阿里千问', '字节豆包', 'Midjourney'];
window.getModelCategories = function getModelCategories() {
    const raw = localStorage.getItem('ai_model_categories');
    if (raw !== null) {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                return Array.from(new Set(['图片', '对话', ...parsed.map(c => String(c).trim()).filter(Boolean)]));
            }
        } catch (e) {}
    }
    return Array.from(window.DEFAULT_MODEL_CATEGORIES);
};
window.saveModelCategories = function saveModelCategories(categories) {
    const valid = Array.isArray(categories) ? Array.from(new Set(categories.map(c => String(c).trim()).filter(Boolean))) : ['图片', '对话'];
    safeLocalStorageSet('ai_model_categories', JSON.stringify(valid));
};

// === 画布存储空间与多分类细化统计引擎 ===

window.formatStorageBytes = function formatStorageBytes(bytes) {
    const value = Number(bytes || 0);
    if (!Number.isFinite(value) || value <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let size = value;
    let unitIndex = 0;
    while (size >= 1024 && unitIndex < units.length - 1) {
        size /= 1024;
        unitIndex++;
    }
    return `${size >= 10 || unitIndex === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unitIndex]}`;
};

window.getHistoryRetentionDays = function getHistoryRetentionDays() {
    const val = localStorage.getItem('sys_history_retention_days');
    if (val === '1' || val === '7' || val === '30' || val === 'permanent') return val;
    return '7'; // 默认 7 天
};

window.setHistoryRetentionDays = function setHistoryRetentionDays(days) {
    const valid = (days === '1' || days === '7' || days === '30' || days === 'permanent') ? days : '7';
    safeLocalStorageSet('sys_history_retention_days', valid);
    return valid;
};

// 提取历史生成项的真实时间戳
window.extractHistoryItemTimestamp = function extractHistoryItemTimestamp(item) {
    if (!item) return 0;
    if (typeof item.timestamp === 'number' && item.timestamp > 0) return item.timestamp;
    if (typeof item.created === 'number' && item.created > 0) return item.created;
    
    // 优先从 id、batchId、filename 中提取 13 位毫秒时间戳
    for (const field of [item.id, item.batchId, item.filename]) {
        if (typeof field === 'string') {
            const m = field.match(/(\d{13})/);
            if (m) {
                const t = Number(m[1]);
                if (t > 1577836800000 && t < 2524608000000) return t;
            }
        }
    }

    // 次选从 date 字符串中解析
    if (typeof item.date === 'string' && item.date.trim()) {
        const str = item.date.trim();
        const d = new Date(str);
        if (!isNaN(d.getTime())) return d.getTime();
        const m = str.match(/(\d{2})[-/](\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
        if (m) {
            const now = new Date();
            const year = now.getFullYear();
            const dateObj = new Date(year, Number(m[1]) - 1, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5] || 0));
            if (!isNaN(dateObj.getTime())) return dateObj.getTime();
        }
    }
    return 0;
};

// 收集当前画布中正处于活跃使用状态的所有图片引用（严防误删画布正在引用的节点）
window.getCanvasActiveImagePaths = function getCanvasActiveImagePaths() {
    const protectedSet = new Set();
    const normalize = (p) => {
        if (!p || typeof p !== 'string') return '';
        let s = p.trim().replace(/^file:\/\/\/?/i, '');
        if (s.startsWith('/') && /^[a-zA-Z]:/.test(s.slice(1))) s = s.slice(1);
        return s.replace(/\//g, '\\').toLowerCase();
    };

    const addTarget = (val) => {
        if (!val || typeof val !== 'string') return;
        const trimmed = val.trim();
        if (!trimmed) return;
        protectedSet.add(trimmed);
        const norm = normalize(trimmed);
        if (norm) {
            protectedSet.add(norm);
            const base = norm.split('\\').pop();
            if (base) protectedSet.add(base);
        }
        const slashBase = trimmed.split(/[\\/]/).pop();
        if (slashBase) protectedSet.add(slashBase.toLowerCase());
    };

    const collectNodeTargets = (node) => {
        if (!node) return;
        addTarget(node.imageRef);
        addTarget(node.url);
        addTarget(node.thumb);
        addTarget(node.fullImage);
        addTarget(node.original);
        addTarget(node.filePath);
        addTarget(node.cropResultUrl);
        addTarget(node.cropResultThumb);
        addTarget(node.stitchResultUrl);
        addTarget(node.stitchResultThumb);
        if (node.type === 'image' || node.type === 'sketch') {
            addTarget(node.content);
        }
        if (Array.isArray(node.results)) {
            node.results.forEach(r => {
                if (!r) return;
                addTarget(r.imageRef);
                addTarget(r.url);
                addTarget(r.thumb);
                addTarget(r.fullImage);
            });
        }
    };

    // 1. 当前活动 state.nodes
    const nodes = Array.isArray(window.state?.nodes) ? window.state.nodes : [];
    nodes.forEach(collectNodeTargets);

    // 2. 多标签页画布其他暂未激活的 tabs 中的 nodes
    if (window.canvasTabs && typeof window.canvasTabs.getTabs === 'function') {
        try {
            const tabs = window.canvasTabs.getTabs();
            tabs.forEach(tab => {
                const tabNodes = tab?.state?.nodes || tab?.nodes;
                if (Array.isArray(tabNodes)) {
                    tabNodes.forEach(collectNodeTargets);
                }
            });
        } catch (e) {}
    }

    // 3. 仅保护当前仍被活动节点/标签页引用的内存资源对应物理路径，避免无条件永久保护导致缓存只增不减
    if (window.canvasImageResources instanceof Map) {
        window.canvasImageResources.forEach((res, ref) => {
            if (!ref || !protectedSet.has(ref)) return;
            if (res?.tempPath) addTarget(res.tempPath);
            if (res?.originalUrl) addTarget(res.originalUrl);
            if (res?.archiveSourcePath) addTarget(res.archiveSourcePath);
        });
    }

    return protectedSet;
};

// 异步全面统计画布各项存储指标与细分明细
window.calculateCanvasStorageMetrics = async function calculateCanvasStorageMetrics() {
    let mainDirBytes = 0;
    let tempDirBytes = 0;
    let stagingDirBytes = 0;
    let historyImageBytes = 0;

    let hasNativeStats = false;
    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        try {
            const mainPath = typeof window.getConfiguredDirectoryPath === 'function' ? window.getConfiguredDirectoryPath('mainDataDirectory') : '';
            const tempPath = typeof window.getConfiguredDirectoryPath === 'function' ? window.getConfiguredDirectoryPath('tempDirectory') : '';
            const result = await window.nativeBridge.request('getAppDirectories', {
                mainDataDirectory: mainPath,
                tempDirectory: tempPath
            }, { timeoutMs: 15000 });

            if (result) {
                hasNativeStats = true;
                mainDirBytes = Number(result.mainDataDirectory?.sizeBytes) || 0;
                tempDirBytes = Number(result.tempDirectory?.sizeBytes) || 0;
                if (result.breakdown) {
                    stagingDirBytes = Number(result.breakdown.stagingSizeBytes) || 0;
                    historyImageBytes = Number(result.breakdown.historySizeBytes) || Math.max(0, tempDirBytes - stagingDirBytes);
                } else {
                    try {
                        const resolvedTemp = result.tempDirectory?.path || tempPath;
                        if (resolvedTemp) {
                            const stagingInfo = await window.nativeBridge.request('getFolderInfo', {
                                path: resolvedTemp.replace(/[\\/]+$/, '') + '\\staging',
                                kind: 'tempDirectory'
                            }, { timeoutMs: 5000 });
                            if (stagingInfo && stagingInfo.exists) {
                                stagingDirBytes = Number(stagingInfo.sizeBytes) || 0;
                            }
                        }
                    } catch (e) {}
                    historyImageBytes = Math.max(0, tempDirBytes - stagingDirBytes);
                }
            }
        } catch (e) {
            console.warn('[Storage] 获取客户端目录统计失败，使用兜底计算:', e);
        }
    }

    // Web 模式或 Native 失败时的内存/缓存预估
    if (!hasNativeStats) {
        let memBlobBytes = 0;
        if (window.canvasImageResources instanceof Map) {
            window.canvasImageResources.forEach(res => {
                if (res && res.blob instanceof Blob) {
                    memBlobBytes += res.blob.size || 0;
                } else if (res && res.size) {
                    memBlobBytes += Number(res.size) || 0;
                }
            });
        }
        historyImageBytes = memBlobBytes;
        try {
            if (navigator.storage && navigator.storage.estimate) {
                const est = await navigator.storage.estimate();
                mainDirBytes = Number(est.usage) || 0;
            }
        } catch (e) {}
    }

    // LocalStorage 分析：快照、差分与系统配置
    let snapshotBytes = 0;
    let snapshotCount = 0;
    let configBytes = 0;
    let configCount = 0;
    let historyJsonBytes = 0;

    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        const val = localStorage.getItem(key) || '';
        const itemBytes = (key.length + val.length) * 2; // UTF-16 approximate bytes

        if (key.startsWith('kaguya_autosave') || key.startsWith('kaguya_history_diff') || key.startsWith('latest_fail') || key.startsWith('canvas_workspace')) {
            snapshotBytes += itemBytes;
            snapshotCount++;
        } else if (key === 'ai_generation_history') {
            historyJsonBytes += itemBytes;
        } else {
            configBytes += itemBytes;
            configCount++;
        }
    }

    const historyItems = Array.isArray(window.globalHistory) ? window.globalHistory : [];
    const historyCount = historyItems.length;

    // 若 Native 没拿到历史大图大小但有 historyJson，叠加估算
    if (!hasNativeStats && historyImageBytes === 0 && historyJsonBytes > 0) {
        historyImageBytes = historyJsonBytes * 1.5;
    }

    const totalBytes = historyImageBytes + stagingDirBytes + snapshotBytes + mainDirBytes + configBytes;

    const categories = [
        {
            id: 'history_images',
            name: '历史生成与图片缓存',
            desc: 'AI 生成的完整大图、放大图与历史缩略图缓存',
            color: '#3b82f6',
            sizeBytes: historyImageBytes,
            formatted: window.formatStorageBytes(historyImageBytes),
            count: historyCount,
            unit: '张历史图',
            canClean: true,
            cleanAction: 'cleanHistory'
        },
        {
            id: 'draft_staging',
            name: '草稿暂存与剪贴板',
            desc: '未入库的分块暂存文件、剪贴板临时图片及导入缓存',
            color: '#8b5cf6',
            sizeBytes: stagingDirBytes,
            formatted: window.formatStorageBytes(stagingDirBytes),
            count: null,
            unit: '',
            canClean: true,
            cleanAction: 'cleanStaging'
        },
        {
            id: 'canvas_snapshots',
            name: '画布快照与撤销差分',
            desc: '本地灾备自动保存副本、历史状态回退差分记录',
            color: '#f59e0b',
            sizeBytes: snapshotBytes,
            formatted: window.formatStorageBytes(snapshotBytes),
            count: snapshotCount,
            unit: '个快照',
            canClean: false
        },
        {
            id: 'runtime_data',
            name: '宿主环境与主数据',
            desc: '客户端 WebView2 用户数据、浏览器缓存及云同步凭证',
            color: '#10b981',
            sizeBytes: mainDirBytes,
            formatted: window.formatStorageBytes(mainDirBytes),
            count: null,
            unit: '',
            canOpen: true,
            openKind: 'mainDataDirectory'
        },
        {
            id: 'system_configs',
            name: '核心配置与模型预设',
            desc: 'API 密钥、自建模型配置、常用提示词与画板快捷键',
            color: '#64748b',
            sizeBytes: configBytes,
            formatted: window.formatStorageBytes(configBytes),
            count: configCount,
            unit: '项配置',
            canClean: false
        }
    ];

    const lastCleaned = Number(localStorage.getItem('sys_last_cleaned_time') || 0);

    const metrics = {
        totalBytes,
        formattedTotal: window.formatStorageBytes(totalBytes),
        categories,
        retentionDays: window.getHistoryRetentionDays(),
        lastCleanedTime: lastCleaned,
        timestamp: Date.now()
    };

    window.__latestCanvasStorageMetrics = metrics;
    try {
        window.dispatchEvent(new CustomEvent('canvas-storage-updated', { detail: metrics }));
    } catch (e) {}
    return metrics;
};

// 清理历史生成文件（受保护的画布节点严禁清理）
window.cleanExpiredCanvasHistoryFiles = async function cleanExpiredCanvasHistoryFiles(options = {}) {
    const isManual = options.manual === true;
    const isClearAll = options.clearAll === true;
    const retention = window.getHistoryRetentionDays();
    if (!isClearAll && retention === 'permanent' && !options.force) {
        if (isManual && typeof window.showToast === 'function') {
            window.showToast('当前已设置为【长期保留】，无需清理历史文件');
        }
        return { deletedCount: 0, freedBytes: 0 };
    }

    const days = Number(retention) || 7;
    const cutoff = Date.now() - days * 86400000;
    const protectedPaths = window.getCanvasActiveImagePaths();

    const checkProtected = (val) => {
        if (!val || typeof val !== 'string') return false;
        const t = val.trim();
        if (!t) return false;
        if (protectedPaths.has(t)) return true;
        let norm = t.replace(/^file:\/\/\/?/i, '');
        if (norm.startsWith('/') && /^[a-zA-Z]:/.test(norm.slice(1))) norm = norm.slice(1);
        norm = norm.replace(/\//g, '\\').toLowerCase();
        if (protectedPaths.has(norm)) return true;
        const base = norm.split('\\').pop();
        if (base && protectedPaths.has(base)) return true;
        const slashBase = t.split(/[\\/]/).pop();
        if (slashBase && protectedPaths.has(slashBase.toLowerCase())) return true;
        return false;
    };

    const history = Array.isArray(window.globalHistory) ? window.globalHistory : [];
    const kept = [];
    const expired = [];
    const pathsToClean = new Set();

    history.forEach(item => {
        if (!item) return;
        const itemTime = window.extractHistoryItemTimestamp(item);
        const isOlder = isClearAll || (itemTime > 0 && itemTime < cutoff);

        const isCurrentlyUsed = checkProtected(item.url) ||
            checkProtected(item.thumb) ||
            checkProtected(item.imageRef) ||
            checkProtected(item.filePath) ||
            checkProtected(item.fullImage) ||
            checkProtected(item.filename);

        if (isOlder && !isCurrentlyUsed) {
            expired.push(item);
            if (item.filePath) pathsToClean.add(item.filePath);
            if (item.url && !item.url.startsWith('data:') && !item.url.startsWith('http')) {
                pathsToClean.add(item.url);
            }
        } else {
            kept.push(item);
        }
    });

    let deletedCount = expired.length;
    let freedBytes = 0;

    // 清理内存中的画布未保护资源
    if (window.canvasImageResources instanceof Map) {
        for (const [ref, res] of window.canvasImageResources.entries()) {
            if (!checkProtected(ref) && !checkProtected(res?.tempPath) && !checkProtected(res?.originalUrl)) {
                if (res?.blob?.size) freedBytes += res.blob.size;
                window.canvasImageResources.delete(ref);
            }
        }
    }

    // 若处于 native 客户端，进行真实磁盘文件清理
    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        let nativeCleanSuccess = false;
        // 1. 优先尝试调用已编译的新版 cleanExpiredFiles 接口
        try {
            const cleanResult = await window.nativeBridge.request('cleanExpiredFiles', {
                kind: 'tempDirectory',
                maxAgeDays: isClearAll ? 0 : days,
                protectPaths: Array.from(protectedPaths)
            }, { timeoutMs: 60000 });
            if (cleanResult && cleanResult.ok) {
                nativeCleanSuccess = true;
                if (cleanResult.deletedCount > deletedCount) deletedCount = cleanResult.deletedCount;
                freedBytes += (cleanResult.freedBytes || 0);
            }
        } catch (nativeErr) {
            // 当前运行的 EXE 为旧版本，不支持 cleanExpiredFiles，走双重兼容降级
        }

        // 2. 降级兼容：扫描 tempDirectory 下的文件，比对 protectedPaths，用 cleanStagedFiles 彻底删除
        if (!nativeCleanSuccess) {
            try {
                const tempDir = typeof window.getConfiguredDirectoryPath === 'function' ? window.getConfiguredDirectoryPath('tempDirectory') : '';
                if (tempDir) {
                    const listResult = await window.nativeBridge.request('listFolderImages', {
                        directory: tempDir,
                        recursive: true
                    }, { timeoutMs: 30000 });

                    const diskFiles = Array.isArray(listResult?.files) ? listResult.files : [];
                    let diskDeleted = 0;
                    const nativeCleanBatch = [];

                    diskFiles.forEach(file => {
                        const filePath = file?.path;
                        if (!filePath) return;
                        // 如果在暂存区 staging，且非清空暂存区任务，则跳过
                        const normPath = filePath.replace(/\//g, '\\').toLowerCase();
                        if (normPath.includes('\\staging\\') && !isClearAll) return;

                        if (!checkProtected(filePath) && !checkProtected(file.name)) {
                            // 校验超期或全量清理
                            if (isClearAll) {
                                nativeCleanBatch.push(filePath);
                                freedBytes += Number(file.size || 0);
                            } else {
                                // 检查历史记录中是否有该文件的时间，或者直接加入待清理
                                const matchingHist = expired.find(h => (h.filePath && h.filePath.includes(file.name)) || (h.url && h.url.includes(file.name)));
                                if (matchingHist || pathsToClean.has(filePath)) {
                                    nativeCleanBatch.push(filePath);
                                    freedBytes += Number(file.size || 0);
                                }
                            }
                        }
                    });

                    // 批量物理删除
                    for (let i = 0; i < nativeCleanBatch.length; i += 50) {
                        const chunk = nativeCleanBatch.slice(i, i + 50);
                        const res = await window.nativeBridge.request('cleanStagedFiles', { paths: chunk }, { timeoutMs: 15000 });
                        if (res && res.deletedCount) diskDeleted += res.deletedCount;
                    }

                    if (diskDeleted > deletedCount) {
                        deletedCount = diskDeleted;
                    }
                }
            } catch (fallbackErr) {
                console.warn('[Storage] 磁盘文件扫描与清理异常:', fallbackErr);
            }

            // 补充删除显式收集到的路径
            if (pathsToClean.size > 0) {
                try {
                    await window.nativeBridge.request('cleanStagedFiles', { paths: Array.from(pathsToClean) }, { timeoutMs: 30000 });
                } catch (e) {}
            }
        }
    }

    if (expired.length > 0) {
        window.globalHistory = kept;
        if (typeof window.saveHistory === 'function') {
            window.saveHistory({ immediate: true });
        }
        if (typeof window.renderHistoryList === 'function') {
            window.renderHistoryList();
        }
    }

    safeLocalStorageSet('sys_last_cleaned_time', String(Date.now()));
    const newMetrics = await window.calculateCanvasStorageMetrics();

    if (isManual && typeof window.showToast === 'function') {
        if (deletedCount > 0) {
            window.showToast(`✅ 已清理 ${deletedCount} 个历史文件${freedBytes > 0 ? `，释放约 ${window.formatStorageBytes(freedBytes)}` : ''}`);
        } else {
            window.showToast('已扫描完成，暂无多余的未保护历史文件');
        }
    }

    return { deletedCount, freedBytes, metrics: newMetrics };
};

// 手动清空草稿暂存区
window.cleanStagingDirectoryManually = async function cleanStagingDirectoryManually() {
    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        try {
            const tempDir = typeof window.getConfiguredDirectoryPath === 'function' ? window.getConfiguredDirectoryPath('tempDirectory') : '';
            const stagingPath = (tempDir || '').replace(/[\\/]+$/, '') + '\\staging';
            await window.nativeBridge.request('clearDirectory', { kind: 'tempDirectory', path: stagingPath }, { timeoutMs: 30000 });
            if (typeof window.showToast === 'function') {
                window.showToast('✅ 草稿暂存区已清空');
            }
            return await window.calculateCanvasStorageMetrics();
        } catch (e) {
            if (typeof window.showToast === 'function') {
                window.showToast('清空暂存区失败：' + (e.message || e));
            }
        }
    } else {
        if (typeof window.showToast === 'function') {
            window.showToast('网页版无需清理磁盘暂存区');
        }
    }
};

// 启动后台自动清理调度器（画布运行过程中每 30 分钟静默检测一次）
window.initCanvasStorageAutoCleaner = function initCanvasStorageAutoCleaner() {
    if (window.__storageAutoCleanerStarted) return;
    window.__storageAutoCleanerStarted = true;

    // 画布启动 5 秒后首次静默触发
    setTimeout(() => {
        if (typeof window.calculateCanvasStorageMetrics === 'function') {
            window.calculateCanvasStorageMetrics().catch(() => {});
        }
        if (typeof window.cleanExpiredCanvasHistoryFiles === 'function') {
            window.cleanExpiredCanvasHistoryFiles({ manual: false }).catch(() => {});
        }
    }, 5000);

    // 运行期间每 30 分钟静默检查并清理
    setInterval(() => {
        if (typeof window.cleanExpiredCanvasHistoryFiles === 'function') {
            window.cleanExpiredCanvasHistoryFiles({ manual: false }).catch(() => {});
        }
    }, 30 * 60 * 1000);
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => window.initCanvasStorageAutoCleaner());
} else {
    window.initCanvasStorageAutoCleaner();
}
