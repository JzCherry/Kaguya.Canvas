// 存储目录查询、选择和迁移
window.chooseNativeDownloadDirectory = async function chooseNativeDownloadDirectory(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        showToast('当前网页预览不支持选择本地目录，请在打包后的 exe 中使用');
        return;
    }
    try {
        // 系统选择框会返回选定路径或取消。等待用户选择的时间不计入读写超时。
        let currentPath = input.value.trim();
        if (!currentPath) {
            if (inputId === 'cfg-manual-download-path') {
                currentPath = window.getDefaultManualDownloadPath?.() || '';
            } else if (inputId === 'cfg-auto-download-path') {
                currentPath = window.getDefaultAutoDownloadPath?.() || window.getDefaultManualDownloadPath?.() || '';
            }
        }
        const result = await window.nativeBridge.request('chooseFolder', { currentPath }, { timeoutMs: 0 });
        if (result.path) {
            if (inputId === 'cfg-main-data-directory' || inputId === 'cfg-temp-directory') {
                if (directoryChangePending) return;
                input.value = result.path;
                return window.migrateAppDirectory(inputId === 'cfg-main-data-directory' ? 'mainDataDirectory' : 'tempDirectory');
            }
            input.value = result.path;
            showToast('已选择保存目录');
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
    // 输入框只是待确认的位置，保存和清理始终使用已生效的目录。
    return kind === 'mainDataDirectory'
        ? (storageConfig.mainDataDirectory || '')
        : (storageConfig.tempDirectory || window.__KAGUYA_TEMP_DIR__ || '');
};

// 目录标签和用量明细共用同一笔正在运行的查询，不长期缓存磁盘统计。
let directoryQuery;
CanvasBus.on(CanvasEvents.STORAGE_SETTINGS_SAVED, () => {
    if (directoryQuery && (directoryQuery.mainDataDirectory !== window.getConfiguredDirectoryPath('mainDataDirectory') ||
        directoryQuery.tempDirectory !== window.getConfiguredDirectoryPath('tempDirectory'))) window.refreshStorageBreakdownUI?.();
});
window.requestDirectoryStats = function requestDirectoryStats(fresh = false) {
    const mainDataDirectory = window.getConfiguredDirectoryPath('mainDataDirectory');
    const tempDirectory = window.getConfiguredDirectoryPath('tempDirectory');
    if (!fresh && directoryQuery?.pending && directoryQuery.mainDataDirectory === mainDataDirectory &&
        directoryQuery.tempDirectory === tempDirectory) return directoryQuery.promise;

    const query = { mainDataDirectory, tempDirectory, pending: true };
    directoryQuery = query;
    query.promise = (async () => {
        try {
            const result = await window.nativeBridge.request('getAppDirectories', {
                mainDataDirectory, tempDirectory
            }, { timeoutMs: 120000 });
            // 更换目录或手动刷新后，迟到的旧统计不能覆盖新数字。
            return query === directoryQuery ? result : directoryQuery.promise;
        } catch (error) {
            if (query !== directoryQuery) return directoryQuery.promise;
            throw error;
        } finally { query.pending = false; }
    })();
    return query.promise;
};

window.refreshAppDirectoryInfo = async function refreshAppDirectoryInfo(fresh = false) {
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
        const result = await window.requestDirectoryStats(fresh);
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

let directoryChangePending = false;
window.migrateAppDirectory = async function migrateAppDirectory(kind) {
    const main = kind === 'mainDataDirectory';
    const input = document.getElementById(main ? 'cfg-main-data-directory' : 'cfg-temp-directory');
    if (!input || directoryChangePending) return;
    const current = window.getConfiguredDirectoryPath(kind);
    const targetPath = input.value.trim();
    if (!window.nativeBridge?.isAvailable()) {
        input.value = current;
        showToast('请在桌面版更改存储位置');
        return;
    }
    if (!targetPath || targetPath === current) {
        input.value = current;
        showToast('请先选择或填写新的目录');
        return;
    }

    directoryChangePending = true;
    input.readOnly = true;
    try {
        const scope = main
            ? '下次启动时生效。复制会包含设置、历史记录和登录凭据，请使用自己的空目录。只改位置后，旧设置不会自动带过去。'
            : '复制只带上能确认由本应用生成的缓存图片，请选择空目录。未登记或已被改动的图片留在原处。只改位置会让今后的临时文件写到新目录。';
        const choice = await window.showCustomConfirm(
            `新位置\n${targetPath}\n\n${scope} 两种方式都保留旧文件。`,
            main ? '更换主数据目录' : '更换临时文件目录', '复制并切换', '只改位置');
        if (!choice) return;
        const copyData = choice === true;
        const result = await window.nativeBridge.request('migrateAppDirectory', {
            kind, targetPath, copyData, sourcePath: current
        }, { timeoutMs: 0 });
        if (!result?.ok || !result.path) throw new Error(result?.error || '未收到目录确认');
        if (result.restartRequired) {
            showToast(copyData ? '下次启动时复制主数据，核对成功后切换。当前仍用原目录。' : '下次启动时使用新的主数据目录');
            return;
        }
        storageConfig.tempDirectory = result.path;
        window.__KAGUYA_TEMP_DIR__ = result.path;
        // 宿主已切换。只推进本页确认的这一项，避免下次同步把用户刚输入的下一个位置冲掉。
        observedSettings.storageConfig.tempDirectory = result.path;
        if (safeLocalStorageSet('sys_temp_directory', result.path)) {
            observedValues.set('sys_temp_directory', result.path);
        }
        showToast(copyData ? `已核对并复制 ${result.copiedFiles} 个文件，已切换临时目录` : '已切换临时目录，旧文件保留在原处');
        if (typeof window.refreshStorageBreakdownUI === 'function') window.refreshStorageBreakdownUI();
        else window.refreshAppDirectoryInfo();
    } catch (error) {
        showToast('更改目录失败，原文件保留。新目录中可能有部分副本。' + (error.message || error));
    } finally {
        input.value = window.getConfiguredDirectoryPath(kind);
        input.readOnly = false;
        directoryChangePending = false;
    }
};
