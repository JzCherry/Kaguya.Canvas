


window.safeLocalStorageSet = function safeLocalStorageSet(storageKey, value) {
    try {
        localStorage.setItem(storageKey, value);
        return true;
    } catch (e) {
        const history = storageKey === 'ai_generation_history' || storageKey.startsWith('canvas_history_pending_');
        console.warn('[storage] 写入失败', history ? 'history' : storageKey, e?.name);
        if (history) historyWriteProblem(e);
        else if (!['sys_gdrive_was_connected', 'sys_last_cleaned_time', 'ai_last_params',
            'sys_history_sidebar_mode', 'history_sidebar_width', GEN_STATS_KEY].includes(storageKey)) {
            const detail = e?.name === 'QuotaExceededError' ? '本机设置存储已满' : '无法写入本机设置';
            window.showToast?.(detail + '，本次修改未保存', 'warning');
        }
        return false;
    }
};




const GEN_STATS_KEY = 'kaguya_gen_stats_v1';

function openCanvasLockDatabase() {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open('kaguya_canvas_locks', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('queue');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => resolve(open.result);
    });
}


async function requestCanvasLock(key, options, operation, fallback) {
    let entered = false;
    try {
        if (navigator.locks?.request) {
            return await navigator.locks.request(key, options, lock => {
                entered = true;
                return operation(lock);
            });
        }
    } catch (error) {
        if (entered || !['SecurityError', 'NotSupportedError'].includes(error?.name)) throw error;
    }
    return fallback();
}



async function withWorkspaceCommitLock(key, commit) {
    const busy = () => new Error('其他窗口正在保存此文件，请稍后核对版本再保存');
    const register = () => commitWithDatabaseLock(key, commit, busy);
    return requestCanvasLock(key, { ifAvailable: true }, lock => {
        if (!lock) throw busy();
        return register();
    }, register);
}

async function commitWithDatabaseLock(key, commit, busy) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const file = new Uint32Array(digest).join('-');
    const owner = crypto.getRandomValues(new Uint32Array(4)).join('-');
    let db;
    try { db = await openCanvasLockDatabase(); }
    catch {

        return commit();
    }
    const leaseMs = 120000;
    let confirmedAt = 0;
    function update(action) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('queue', 'readwrite');
            const queue = tx.objectStore('queue');
            const read = queue.get('workspace-commits');
            let acceptedAt = null;
            tx.onabort = () => reject(tx.error);
            tx.oncomplete = () => {

                if (acceptedAt !== null && action !== 'release') confirmedAt = acceptedAt;
                resolve(acceptedAt !== null);
            };
            read.onsuccess = () => {
                const now = Date.now();

                const active = (read.result || []).filter(entry =>
                    entry.owner === owner || Math.abs(now - entry.time) < leaseMs);
                const existing = active.find(entry => entry.file === file);
                if (action === 'claim' ? existing : existing?.owner !== owner) return;
                acceptedAt = now;
                if (action === 'claim') active.push({ file, owner, time: now });
                else if (action === 'renew') existing.time = now;
                else active.splice(active.indexOf(existing), 1);
                if (active.length) queue.put(active, 'workspace-commits');
                else queue.delete('workspace-commits');
            };
        });
    }
    try {
        if (!await update('claim')) throw busy();
        let refreshTimer = null;
        let refreshing = false;
        let transferred = false;
        async function refresh() {
            if (refreshing) return;
            refreshing = true;
            try {

                if (!await update('renew')) {
                    transferred = true;
                    clearInterval(refreshTimer);
                }
            } catch (error) {
                console.warn('[storage] 无法续期工程写入登记', error);
            } finally {
                refreshing = false;
            }
        }
        try {
            return await commit(async verify => {

                if (!await update('renew') && (!verify || !await update('claim'))) throw busy();
                const expired = () => transferred || Math.abs(Date.now() - confirmedAt) >= leaseMs;
                if (expired()) throw busy();
                if (refreshTimer === null) refreshTimer = setInterval(refresh, leaseMs / 4);

                try {
                    await verify?.();
                } catch (error) {

                    if (expired() && error?.name === 'NotReadableError') throw busy();
                    throw error;
                }

                if (expired()) throw busy();
            });
        } finally {
            if (refreshTimer !== null) clearInterval(refreshTimer);

            await update('release').catch(() => {});
        }
    } finally {
        db.close();
    }
}

async function withCanvasStorageLock(key, operation) {

    const keys = Array.isArray(key) ? [...new Set(key)].sort() : [key];
    const run = async () => {
        let db, started = false;
        try {
            db = await openCanvasLockDatabase();
            const waiting = new Map();
            for (;;) {
                const ready = await new Promise((resolve, reject) => {
                    const tx = db.transaction('queue', 'readwrite');
                    const queue = tx.objectStore('queue');
                    const reads = keys.map(name => queue.get(name));
                    let result, id;
                    const markers = new Map();
                    tx.onabort = () => {

                        for (const [key, prior] of markers) {
                            try {
                                if (localStorage.getItem(key) !== id) continue;
                                if (prior === null) localStorage.removeItem(key);
                                else localStorage.setItem(key, prior);
                            } catch (error) {
                                console.warn('[storage] 未能恢复本机同步标记', error);
                            }
                        }
                        if (result) resolve(result);
                        else reject(tx.error);
                    };
                    tx.oncomplete = () => resolve(result);
                    reads[reads.length - 1].onsuccess = () => {
                        try {
                            for (const [i, read] of reads.entries()) {
                                const previous = read.result;
                                const marker = localStorage.getItem('canvas_write_' + keys[i]);
                                if (!previous || marker === previous.id) continue;

                                const prior = waiting.get(keys[i]);
                                if (prior?.id !== previous.id) {
                                    waiting.set(keys[i], { id: previous.id, since: performance.now() });
                                    return;
                                }
                                if (performance.now() - prior.since < 2000) return;

                                if (previous.time < performance.timeOrigin && marker === null &&
                                    localStorage.getItem(keys[i]) === null) continue;
                                result = { blocked: true };
                                return;
                            }
                            started = true;
                            result = { value: operation() };
                            if (result.value === false) return;
                            id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
                            for (const name of keys) {
                                const key = 'canvas_write_' + name;
                                markers.set(key, localStorage.getItem(key));
                                localStorage.setItem(key, id);
                                queue.put({ id, time: Date.now() }, name);
                            }
                        } catch (error) {
                            if (!result) reject(error);
                            else {
                                try { tx.abort(); } catch {   }
                            }
                        }
                    };
                });
                if (ready?.blocked) {
                    window.showToast?.('本机记录尚未同步，本次写入已暂停，请稍后重试');
                    return false;
                }
                if (ready) return ready.value;
                await new Promise(resolve => setTimeout(resolve, 12));
            }
        } catch (error) {

            if (started) throw error;
            console.warn('[storage] 无法核对跨窗口写入标记', error);
            const value = operation();
            await new Promise(resolve => setTimeout(resolve, 16));
            return value;
        } finally {
            db?.close();
        }
    };
    const acquire = i => i === keys.length ? run() : requestCanvasLock(keys[i], {}, () => acquire(i + 1), run);
    return acquire(0);
}

window.safeReadJsonArray = function safeReadJsonArray(storageKey) {
    try {
        const value = JSON.parse(localStorage.getItem(storageKey) || '[]');
        return Array.isArray(value) ? value : [];
    } catch (e) {
        return [];
    }
};

const configListKeys = {
    customModels: 'ai_custom_models',
    favoriteModels: 'ai_favorite_models',
    favoriteAIParams: 'ai_favorite_params',
    favoritePrompts: 'ai_favorite_prompts',
    favoriteReversePrompts: 'ai_favorite_reverse_prompts'
};

window.getCustomModels = function getCustomModels() {
    return trackListDraft(configListKeys.customModels,
        () => JSON.parse(JSON.stringify(window.DEFAULT_CUSTOM_MODELS || [])));
};
window.saveCustomModels = function saveCustomModels(models) { return saveConfigurationRecords([[configListKeys.customModels, models]]); };
window.getFavoriteModels = function getFavoriteModels() { return safeReadJsonArray(configListKeys.favoriteModels); };
window.saveFavoriteModels = function saveFavoriteModels(favs) { return saveConfigurationRecords([[configListKeys.favoriteModels, favs]]); };
window.getFavoriteAIParams = function getFavoriteAIParams() {
    return trackListDraft(configListKeys.favoriteAIParams,
        () => JSON.parse(JSON.stringify(window.DEFAULT_FAVORITE_AI_PARAMS || [])));
};
window.saveFavoriteAIParams = function saveFavoriteAIParams(params) { return saveConfigurationRecords([[configListKeys.favoriteAIParams, params]]); };
window.getFavoritePrompts = function getFavoritePrompts() { return safeReadJsonArray(configListKeys.favoritePrompts); };
window.saveFavoritePrompts = function saveFavoritePrompts(prompts) { return saveConfigurationRecords([[configListKeys.favoritePrompts, prompts]]); };
window.getFavoriteReversePrompts = function getFavoriteReversePrompts() { return safeReadJsonArray(configListKeys.favoriteReversePrompts); };
window.saveFavoriteReversePrompts = function saveFavoriteReversePrompts(prompts) { return saveConfigurationRecords([[configListKeys.favoriteReversePrompts, prompts]]); };
const apiMemoryStorageKey = 'ai_api_memory_list';
const mcpConfigStorageKey = 'kaguya_mcp_config_v1';
window.getApiMemoryList = function getApiMemoryList() { return trackListDraft(apiMemoryStorageKey); };
window.saveApiMemoryList = function saveApiMemoryList(list) { return saveConfigurationRecords([[apiMemoryStorageKey, list]]); };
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
    return saveConfigurationRecords([['ai_model_categories', valid]]);
};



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
    return '7';
};

window.setHistoryRetentionDays = function setHistoryRetentionDays(days) {
    const valid = (days === '1' || days === '7' || days === '30' || days === 'permanent') ? days : '7';
    return safeLocalStorageSet('sys_history_retention_days', valid) ? valid : null;
};


window.extractHistoryItemTimestamp = function extractHistoryItemTimestamp(item) {
    if (!item) return 0;
    if (typeof item.timestamp === 'number' && item.timestamp > 0) return item.timestamp;
    if (typeof item.created === 'number' && item.created > 0) return item.created;
    

    for (const field of [item.id, item.batchId, item.filename]) {
        if (typeof field === 'string') {
            const m = field.match(/(\d{13})/);
            if (m) {
                const t = Number(m[1]);
                if (t > 1577836800000 && t < 2524608000000) return t;
            }
        }
    }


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


function imagePathCollector(protectedSet) {
    const normalize = (p) => {
        if (!p || typeof p !== 'string') return '';
        let s = p.trim().replace(/^file:\/\/\/?/i, '');
        if (s.startsWith('/') && /^[a-zA-Z]:/.test(s.slice(1))) s = s.slice(1);
        return s.replace(/\//g, '\\').toLowerCase();
    };

    const addTarget = (val) => {
        if (!val || typeof val !== 'string') return;
        const trimmed = val.trim();
        if (protectedSet.has(trimmed)) return;
        if (trimmed.startsWith('data:')) {
            protectedSet.add(trimmed);
            return;
        }
        if (/^(?:https?:\/\/[^/]+)?\/local-(?:file\/read|image)\?/i.test(trimmed)) {
            const path = new URL(trimmed, location.href).searchParams.get('path');
            if (path && (/^[a-z]:[\\/]/i.test(path) || path.startsWith('\\\\'))) addTarget(path);
        }
        if (!trimmed) return;
        protectedSet.add(trimmed);

        if (/^(?:https?:\/\/|blob:)/i.test(trimmed)) return;
        if (/^file:\/\//i.test(trimmed)) {
            try {
                const url = new URL(trimmed);
                const path = decodeURIComponent(url.pathname);
                addTarget(url.host ? '//' + url.host + path : path.replace(/^\/(?=[a-z]:)/i, ''));
            } catch {   }
        }
        const norm = normalize(trimmed);
        if (norm) {
            protectedSet.add(norm);
            if (/^[a-z]:\\|^\\\\/i.test(norm)) return;
            const base = norm.split('\\').pop();
            if (base) protectedSet.add(base);
        }
        const slashBase = trimmed.split(/[\\/]/).pop();
        if (slashBase) protectedSet.add(slashBase.toLowerCase());
    };

    return addTarget;
}


function collectWorkspaceImagePaths(tab, protectedSet) {
    const addTarget = imagePathCollector(protectedSet);
    const collectNodeTargets = (node) => {
        if (!node) return;
        addTarget(node.imageRef);
        addTarget(node.url);
        addTarget(node.thumb);
        addTarget(node.fullImage);
        addTarget(node.original);
        addTarget(node.filePath);
        addTarget(node.tempPath);
        addTarget(node.localSourcePath);
        addTarget(node.processorResultUrl);
        addTarget(node.originalUrl);
        addTarget(node.cropResultUrl);
        addTarget(node.cropResultThumb);
        addTarget(node.stitchResultUrl);
        addTarget(node.stitchResultThumb);
        if (['image', 'sketch', 'crop', 'stitch', 'imageProcessor', 'compare'].includes(node.type)) {
            addTarget(node.content);
        }
        for (const list of [node.results, node.processorResults]) {
            if (!Array.isArray(list)) continue;
            list.forEach(r => {
                if (!r) return;
                addTarget(r.imageRef);
                addTarget(r.url);
                addTarget(r.thumb);
                addTarget(r.fullImage);
                addTarget(r.tempPath);
                addTarget(r.filePath);
                addTarget(r.originalUrl);
                addTarget(r.localSourcePath);
            });
        }
    };

    const collectResource = entry => {
        if (!entry) return;
        addTarget(entry.tempPath);
        addTarget(entry.originalUrl);
        addTarget(entry.archiveSourcePath);
        addTarget(entry.url);
    };
    (tab.nodes || []).forEach(collectNodeTargets);
    (tab.clipboard?.nodes || []).forEach(collectNodeTargets);
    for (const version of tab.historyStates || []) {
        (version.nodes || []).forEach(collectNodeTargets);
    }
    tab.imageResources?.forEach((entry, ref) => {
        if (protectedSet.has(ref) || protectedSet.has(entry?.url) || protectedSet.has(entry?.originalUrl)) {
            protectedSet.add(ref);
            collectResource(entry);
        }
    });
}

window.getCanvasActiveImagePaths = function getCanvasActiveImagePaths() {
    const protectedSet = new Set();
    const collectWorkspace = tab => collectWorkspaceImagePaths(tab, protectedSet);

    if (window.canvasTabs?.forEachWorkspaceSnapshot) {
        window.canvasTabs.forEachWorkspaceSnapshot(collectWorkspace);
    } else {
        collectWorkspace({ ...window.state, historyStates: window.historyStates, imageResources: window.canvasImageResources });
    }

    return protectedSet;
};


window.calculateCanvasStorageMetrics = async function calculateCanvasStorageMetrics() {
    let mainDirBytes = 0;
    let tempDirBytes = 0;
    let stagingDirBytes = 0;
    let historyImageBytes = 0;
    let programBytes = 0, reclaimable = 0, hasProgramStats = false;

    let hasNativeStats = false;
    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        try {
            const tempPath = window.getConfiguredDirectoryPath('tempDirectory');
            const result = await window.requestDirectoryStats();

            if (result) {
                hasNativeStats = true;
                mainDirBytes = Number(result.mainDataDirectory?.sizeBytes) || 0;
                tempDirBytes = Number(result.tempDirectory?.sizeBytes) || 0;
                if (result.breakdown) {
                    stagingDirBytes = Number(result.breakdown.stagingSizeBytes) || 0;
                    hasProgramStats = Number.isFinite(result.breakdown.programSizeBytes);
                    programBytes = Number(result.breakdown.programSizeBytes) || 0;
                    reclaimable = Number(result.breakdown.programAvailableBytes) || 0;
                    historyImageBytes = Number.isFinite(result.breakdown.historySizeBytes)
                        ? result.breakdown.historySizeBytes : Math.max(0, tempDirBytes - stagingDirBytes - programBytes);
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


    let snapshotBytes = 0;
    let snapshotCount = 0;
    let configBytes = 0;
    let configCount = 0;
    let historyJsonBytes = 0;

    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        const val = localStorage.getItem(key) || '';
        const itemBytes = (key.length + val.length) * 2;

        if (key.startsWith('kaguya_autosave') || key.startsWith('kaguya_history_diff') || key.startsWith('latest_fail') || key.startsWith('canvas_workspace')) {
            snapshotBytes += itemBytes;
            snapshotCount++;
        } else if (key === 'ai_generation_history' || key.startsWith(historyPendingPrefix)) {
            historyJsonBytes += itemBytes;
        } else {
            configBytes += itemBytes;
            configCount++;
        }
    }

    const historyItems = Array.isArray(window.globalHistory) ? window.globalHistory : [];
    const historyCount = historyItems.length;


    if (!hasNativeStats) historyImageBytes += historyJsonBytes + generationHistoryStore.estimateBytes();

    const totalBytes = historyImageBytes + stagingDirBytes + snapshotBytes + mainDirBytes + configBytes + programBytes;

    const categories = [
        {
            id: 'history_images',
            name: '历史生成与图片缓存',
            desc: '目录占用含其他文件。只清理闲置的已登记生成图和未使用的历史记录。',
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
            desc: '含剪贴板和图片缓存。仅清理已登记的闲置暂存图，实际释放空间可能更少。',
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

    if (hasProgramStats) categories.push({
        id: 'program_cache', name: '程序缓存', color: '#0891b2',
        desc: '保留当前、备用、正在使用及无法核实的程序资源。',
        sizeBytes: programBytes, formatted: window.formatStorageBytes(programBytes),
        count: window.formatStorageBytes(reclaimable), unit: '可清理', canClean: reclaimable > 0
    });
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


function protectedImageFiles(protectedSet) {
    return [...protectedSet].filter(value =>
        /^[a-z]:[\\/]/i.test(value) || value.startsWith('\\\\') || /^[^\\/:?*<>|"\r\n]+\.[a-z0-9]{2,5}$/i.test(value));
}

function factoryImageProtection() {
    const paths = window.getCanvasActiveImagePaths();
    const protect = imagePathCollector(paths);

    for (const item of window.globalHistory || []) {
        [item.url, item.thumb, item.imageRef, item.filePath, item.fullImage, item.tempPath, item.filename].forEach(protect);
    }
    return protectedImageFiles(paths);
}

async function cleanManagedImageCache(kind, days, protectedSet) {
    if (!window.nativeBridge?.isAvailable()) return { deletedCount: 0, freedBytes: 0, failedCount: 0 };
    const path = window.getConfiguredDirectoryPath?.('tempDirectory');
    if (!path || !window.canvasTabs?.forEachWorkspaceSnapshot) throw new Error('暂时无法确认缓存位置或画布引用');
    const protectPaths = protectedImageFiles(protectedSet);
    const result = await window.nativeBridge.request('cleanManagedImageCache', {
        path, kind, maxAgeDays: days, protectPaths
    }, { timeoutMs: 60000 });
    if (!result?.ok) throw new Error('宿主未确认清理结果');
    return result;
}

let storageCleanupPending = false;
window.cleanExpiredCanvasHistoryFiles = async function cleanExpiredCanvasHistoryFiles(options = {}) {
    const manual = options.manual === true;
    const staging = options.staging === true;
    const clearAll = options.clearAll === true;
    const retention = window.getHistoryRetentionDays();
    if (!clearAll && retention === 'permanent' && !options.force) return { deletedCount: 0, freedBytes: 0 };
    const busy = () => window.isWorkspaceFileBusy?.() || window.isCanvasClipboardPending?.() || window.photoshopImportCancelHandler;
    if (storageCleanupPending || busy()) {
        if (manual) window.showToast?.('正在读写画布或清理缓存，请稍后再试');
        return;
    }
    storageCleanupPending = true;
    try {
        const days = clearAll ? 0 : (Number(retention) || 7);
        const cutoff = Date.now() - days * 86400000;
        if (!await recoverPendingHistory()) throw new Error('暂存的历史尚未合并');
        if (busy()) throw new Error('画布正在读写');
        const protectedPaths = window.getCanvasActiveImagePaths();
        const protect = imagePathCollector(protectedPaths);
        const sourcesOf = item => [item.url, item.thumb, item.imageRef, item.filePath, item.fullImage, item.tempPath, item.filename];

        for (const item of await readUnseenHistoryForCleanup()) sourcesOf(item).forEach(protect);
        const isUsed = value => {
            if (!value || typeof value !== 'string') return false;
            if (value.startsWith('data:')) return protectedPaths.has(value);
            const key = value.trim().replace(/\//g, '\\').toLowerCase();
            return protectedPaths.has(value) || protectedPaths.has(key) || protectedPaths.has(key.split('\\').pop());
        };
        const expired = new Map();
        for (const item of window.globalHistory || []) {
            if (!item) continue;
            const time = window.extractHistoryItemTimestamp(item);
            const sources = sourcesOf(item);
            if (!staging && (clearAll || (time > 0 && time < cutoff)) && !sources.some(isUsed)) {
                expired.set(item, JSON.stringify(item));
            } else {
                sources.forEach(protect);
            }
        }


        if (!staging && window.canvasImageResources instanceof Map) {
            for (const [ref, res] of window.canvasImageResources) {
                if (!isUsed(ref) && !isUsed(res?.tempPath) && !isUsed(res?.originalUrl)) {
                    window.canvasImageResources.delete(ref);
                }
            }
        }
        const kind = staging ? 'staging' : clearAll ? 'history' : 'all';
        const result = await cleanManagedImageCache(kind, days, protectedPaths);
        if (result.failedCount) {
            if (manual) window.showToast?.('已清理 ' + result.deletedCount + ' 个缓存文件，部分文件未能处理，历史记录已保留');
            return result;
        }

        const current = window.globalHistory || [];
        const kept = current.filter(item => !expired.has(item) || expired.get(item) !== JSON.stringify(item));
        const removed = current.length - kept.length;
        if (removed && !await window.replaceGenerationHistory(kept)) {
            if (manual) window.showToast?.('已清理 ' + result.deletedCount + ' 个缓存文件，历史记录未能更新');
            return result;
        }
        safeLocalStorageSet('sys_last_cleaned_time', String(Date.now()));
        if (manual) window.showToast?.('已清理 ' + result.deletedCount + ' 个缓存文件，移除 ' + removed + ' 条历史记录');
        return result;
    } catch (err) {
        if (manual) window.showToast?.('未能确认清理结果，已保留历史记录，请稍后重试');
        console.warn('[Storage] 未能确认清理结果', err);
    } finally {
        storageCleanupPending = false;
    }
};

window.cleanStagingDirectoryManually = async function cleanStagingDirectoryManually() {
    if (!window.nativeBridge?.isAvailable()) {
        window.showToast?.('网页版无需清理磁盘暂存区');
        return;
    }
    return window.cleanExpiredCanvasHistoryFiles({ manual: true, clearAll: true, staging: true });
};


window.initCanvasStorageAutoCleaner = function initCanvasStorageAutoCleaner() {
    if (window.__storageAutoCleanerStarted) return;
    window.__storageAutoCleanerStarted = true;


    setTimeout(() => {

        if (typeof window.cleanExpiredCanvasHistoryFiles === 'function') {
            window.cleanExpiredCanvasHistoryFiles({ manual: false }).catch(() => {});
        }
    }, 5000);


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
