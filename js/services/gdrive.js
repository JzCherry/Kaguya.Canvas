// === Google Drive 云同步：桌面长期登录版 ===
// 前端不再保存 Google access_token，OAuth / refresh_token / Drive API 均由 WebView2 host 处理。
function gdriveGetClientId() {
    return 'local-desktop-oauth';
}

window.gdriveState = {
    connected: false,
    userEmail: '',
    fileId: '',
    lastSync: null
};

function saveGdriveState() {
    localStorage.setItem('sys_gdrive_was_connected', String(gdriveState.connected));
}

function updateGDriveUI() {
    const status = document.getElementById('gd-status');
    if (!status) return;
    const connectedRow = document.getElementById('gd-connected-row');
    const userInfo = document.getElementById('gd-user-info');
    const lastSync = document.getElementById('gd-last-sync');
    const loginBtn = document.getElementById('gd-login-btn-text');
    const loginGoogleBtn = loginBtn ? loginBtn.parentElement : null;
    const logoutBtn = document.getElementById('gd-logout-btn');
    const autoBackupCb = document.getElementById('cfg-gdrive-auto-backup');

    if (autoBackupCb) {
        autoBackupCb.checked = localStorage.getItem('sys_gdrive_auto_backup') === 'true';
    }

    if (gdriveState.connected) {
        status.innerHTML = '<span class="gd-status-dot connected"></span>已连接';
        if (connectedRow) connectedRow.style.display = '';
        if (loginGoogleBtn) loginGoogleBtn.style.display = 'none';
        if (logoutBtn) logoutBtn.style.display = '';
        if (userInfo) {
            userInfo.style.display = '';
            userInfo.textContent = gdriveState.userEmail || 'Google Drive';
        }
        if (lastSync && gdriveState.lastSync) {
            lastSync.textContent = '最近同步：' + new Date(gdriveState.lastSync).toLocaleString('zh-CN');
        } else if (lastSync) {
            lastSync.textContent = '';
        }
    } else {
        status.innerHTML = '<span class="gd-status-dot disconnected"></span>未连接';
        if (connectedRow) connectedRow.style.display = 'none';
        if (loginGoogleBtn) loginGoogleBtn.style.display = '';
        if (logoutBtn) logoutBtn.style.display = 'none';
        if (userInfo) userInfo.style.display = 'none';
        if (lastSync) lastSync.textContent = '';
    }
}

async function loadGDriveStatus() {
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        gdriveState.connected = false;
        updateGDriveUI();
        return { connected: false };
    }

    try {
        const data = await window.nativeBridge.request('googleDriveStatus');
        gdriveState.connected = !!data.connected;
        gdriveState.userEmail = data.userEmail || '';
        gdriveState.fileId = data.fileId || '';
        gdriveState.lastSync = data.lastSync || null;
        saveGdriveState();
        updateGDriveUI();
        return data;
    } catch (e) {
        gdriveState.connected = false;
        saveGdriveState();
        updateGDriveUI();
        return { connected: false };
    }
}

async function gdriveLogin() {
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        showToast('⚠️ Google Drive 登录请使用打包后的 exe 程序运行');
        return;
    }

    try {
        showToast('正在打开系统浏览器完成 Google 授权...');
        const data = await window.nativeBridge.request('googleDriveLogin', {}, { timeoutMs: 240000 });
        if (!data.ok) {
            showToast('Google 登录失败：' + formatGdriveLoginError(data.error || '未知错误'));
            return;
        }
        await loadGDriveStatus();
        showToast('✅ 已连接 Google Drive');
    } catch (e) {
        showToast('Google 登录失败：' + formatGdriveLoginError(e));
    }
}

function formatGdriveLoginError(error) {
    const message = (error && error.message) ? error.message : String(error || '');
    if (message.includes('already in use') || message.includes('HttpListenerException (32)')) {
        return '本机登录回调端口 http://localhost:38438 已被占用，请关闭旧的授权窗口、旧版程序或占用该端口的软件后重试';
    }
    if (message.includes('in progress')) {
        return 'Google 登录正在进行中，请先完成或关闭浏览器授权窗口';
    }
    return formatGdriveError(error);
}

function formatGdriveError(error) {
    const raw = (error && error.message) ? error.message : String(error || '');
    if (!raw) return '未知网络错误';
    if (raw.includes('MISSING_DRIVE_SCOPE')) {
        return '授权时未勾选 Google Drive 文件读写权限，请重新登录并在 Google 授权页勾选允许管理云端硬盘文件';
    }
    if (raw.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT') || raw.includes('insufficientPermissions') || raw.includes('insufficient authentication scopes')) {
        return '当前登录缺少 Google Drive 读写权限，请先点「解除关联」后重新登录，并在 Google 授权页勾选云端硬盘文件权限';
    }
    if (raw.includes('accessNotConfigured') || raw.includes('Google Drive API has not been used')) {
        return 'Google Cloud 项目尚未启用 Google Drive API，请先在控制台启用后重试';
    }
    if (raw.includes('Unable to connect') || raw.includes('SSL') || raw.includes('ReceiveHandshakeFrameAsync') || raw.includes('EstablishSslConnectionAsync') || raw.includes('ConnectHelper')) {
        return '无法连接 Google 服务器（网络/代理/SSL握手失败），请检查网络与代理/VPN设置';
    }
    return raw;
}

async function gdriveLogout() {
    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        try { await window.nativeBridge.request('googleDriveLogout', {}, { timeoutMs: 120000 }); } catch (e) {}
    }
    gdriveState.connected = false;
    gdriveState.userEmail = '';
    gdriveState.fileId = '';
    gdriveState.lastSync = null;
    localStorage.removeItem('sys_gdrive_state');
    localStorage.removeItem('sys_gdrive_was_connected');
    updateGDriveUI();
    showToast('已断开 Google Drive 连接，授权已撤销');
}

function collectFullConfig() {
    const config = {
        aiConfig: aiConfig,
        storageConfig: storageConfig,
        appSettings: appSettings,
        canvasTheme: localStorage.getItem('kaguya_canvas_theme_v1') || 'kaguya',
        coldgridThemeSettings: (() => {
            if (typeof getColdgridThemeSettings === 'function') return getColdgridThemeSettings();
            try { return JSON.parse(localStorage.getItem('kaguya_coldgrid_theme_settings_v1') || '{}'); } catch (_) { return {}; }
        })(),
        customModels: typeof getCustomModels === 'function' ? getCustomModels() : [],
        favoriteModels: typeof getFavoriteModels === 'function' ? getFavoriteModels() : [],
        favoriteAIParams: typeof getFavoriteAIParams === 'function' ? getFavoriteAIParams() : [],
        favoritePrompts: typeof getFavoritePrompts === 'function' ? getFavoritePrompts() : [],
        favoriteReversePrompts: typeof getFavoriteReversePrompts === 'function' ? getFavoriteReversePrompts() : [],
        nodePresets: typeof getNodePresets === 'function' ? getNodePresets() : [],
        exportedAt: new Date().toISOString()
    };
    const extra = {};
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('ai_') || k.startsWith('sys_') || k.startsWith('kaguya_')) && k !== 'sys_gdrive_state') {
            extra[k] = localStorage.getItem(k);
        }
    }
    config._localStorage = extra;
    return config;
}

async function uploadToGoogleDrive() {
    await loadGDriveStatus();
    if (!gdriveState.connected) { showToast('请先登录 Google Drive'); return; }

    try {
        const data = await window.nativeBridge.request('googleDriveUploadConfig', {
            configJson: JSON.stringify(collectFullConfig(), null, 2)
        }, { timeoutMs: 240000 });
        if (!data.ok) {
            if (data.auth === false) {
                gdriveState.connected = false;
                saveGdriveState();
                updateGDriveUI();
                showToast('⚠️ Google Drive 授权已失效，请重新登录');
            } else {
                showToast('上传失败：' + formatGdriveError(data.error || data.status));
            }
            return;
        }
        await loadGDriveStatus();
        showToast('✅ 配置已上传至 Google Drive');
    } catch (e) {
        showToast('上传失败：' + formatGdriveError(e));
    }
}

function applyConfigFromCloud(config) {
    if (config.aiConfig) {
        Object.assign(aiConfig, config.aiConfig);
        persistAiConfigValues(aiConfig);
    }
    if (config.storageConfig) {
        localStorage.setItem('sys_path_cache', config.storageConfig.cachePath || '');
        storageConfig.cachePath = config.storageConfig.cachePath || '';
        localStorage.setItem('sys_auto_download', String(!!config.storageConfig.autoDownload));
        storageConfig.autoDownload = !!config.storageConfig.autoDownload;
        localStorage.setItem('sys_manual_download_path', config.storageConfig.manualDownloadPath || '');
        storageConfig.manualDownloadPath = config.storageConfig.manualDownloadPath || '';
        localStorage.setItem('sys_auto_download_path', config.storageConfig.autoDownloadPath || '');
        storageConfig.autoDownloadPath = config.storageConfig.autoDownloadPath || '';
        const restoredTempDirectory = config.storageConfig.tempDirectory || config.storageConfig.photoshopCachePath || '';
        localStorage.setItem('sys_main_data_directory', config.storageConfig.mainDataDirectory || '');
        storageConfig.mainDataDirectory = config.storageConfig.mainDataDirectory || '';
        localStorage.setItem('sys_temp_directory', restoredTempDirectory);
        storageConfig.tempDirectory = restoredTempDirectory;
        if (config.storageConfig.mode) {
            localStorage.setItem('sys_storage_mode', config.storageConfig.mode);
            storageConfig.mode = config.storageConfig.mode;
        }
        ['webdavUrl','webdavUser','webdavPass','webdavFile'].forEach(k => {
            if (config.storageConfig[k] !== undefined) storageConfig[k] = config.storageConfig[k];
        });
        localStorage.setItem('sys_webdav_url', storageConfig.webdavUrl || '');
        localStorage.setItem('sys_webdav_user', storageConfig.webdavUser || '');
        localStorage.setItem('sys_webdav_pass', storageConfig.webdavPass || '');
        localStorage.setItem('sys_webdav_file', storageConfig.webdavFile || 'kaguyav-canvas-config-v2.json');
    }
    if (config.appSettings) {
        Object.assign(appSettings, config.appSettings);
        persistAppSettings();
    }
    if (config.canvasTheme) {
        localStorage.setItem('kaguya_canvas_theme_v1', config.canvasTheme);
        if (typeof applyCanvasTheme === 'function') {
            applyCanvasTheme(config.canvasTheme, { persist: true, toast: false });
        }
    }
    if (config.coldgridThemeSettings) {
        localStorage.setItem('kaguya_coldgrid_theme_settings_v1', typeof config.coldgridThemeSettings === 'string' ? config.coldgridThemeSettings : JSON.stringify(config.coldgridThemeSettings));
    }
    if (config.customModels && typeof saveCustomModels === 'function') saveCustomModels(config.customModels);
    if (config.favoriteModels && typeof saveFavoriteModels === 'function') saveFavoriteModels(config.favoriteModels);
    if (config.favoriteAIParams && typeof saveFavoriteAIParams === 'function') saveFavoriteAIParams(config.favoriteAIParams);
    if (config.favoritePrompts && typeof saveFavoritePrompts === 'function') saveFavoritePrompts(config.favoritePrompts);
    if (config.favoriteReversePrompts && typeof saveFavoriteReversePrompts === 'function') saveFavoriteReversePrompts(config.favoriteReversePrompts);
    if (config.nodePresets && typeof saveNodePresets === 'function') saveNodePresets(config.nodePresets);
    if (config._localStorage) {
        Object.keys(config._localStorage).forEach(k => {
            if (k !== 'sys_gdrive_state') {
                try { localStorage.setItem(k, config._localStorage[k]); } catch (e) {}
            }
        });
    }
}

async function downloadFromGoogleDrive(silent) {
    silent = !!silent;
    await loadGDriveStatus();
    if (!gdriveState.connected) {
        if (!silent) showToast('请先登录 Google Drive');
        return;
    }

    try {
        const data = await window.nativeBridge.request('googleDriveDownloadConfig', {}, { timeoutMs: 240000 });
        if (!data.ok) {
            if (data.auth === false) {
                gdriveState.connected = false;
                saveGdriveState();
                updateGDriveUI();
                if (!silent) showToast('⚠️ Google Drive 授权已失效，请重新登录');
            } else if (data.missing) {
                if (!silent) showToast('云端暂无配置文件，请先上传');
            } else {
                if (!silent) showToast('恢复失败：' + formatGdriveError(data.error || data.status));
            }
            return;
        }
        applyConfigFromCloud(data.config || {});
        await loadGDriveStatus();
        if (!silent) {
            showToast('✅ 配置已从云端恢复');
            fetchApiModels(false);
        }
    } catch (e) {
        if (!silent) showToast('恢复失败：' + formatGdriveError(e));
    }
}

function toggleGDriveAutoBackup(checked) {
    localStorage.setItem('sys_gdrive_auto_backup', String(!!checked));
    if (checked) {
        showToast('已开启 Google Drive 关闭设置时自动备份 (保留近15天数据)');
    } else {
        showToast('已关闭 Google Drive 自动备份');
    }
}

async function gdriveRunAutoBackup(silent) {
    silent = !!silent;
    if (localStorage.getItem('sys_gdrive_auto_backup') !== 'true') return;
    await loadGDriveStatus();
    if (!gdriveState.connected) return;

    try {
        const todayStr = new Date().toISOString().split('T')[0];
        const data = await window.nativeBridge.request('googleDriveAutoBackup', {
            configJson: JSON.stringify(collectFullConfig(), null, 2),
            dateStr: todayStr,
            maxDays: 15
        }, { timeoutMs: 240000 });

        if (data.ok) {
            await loadGDriveStatus();
            if (!silent) {
                let msg = '✅ 配置已成功备份至 Google Drive';
                if (data.deletedCount > 0) {
                    msg += `（已自动清理 ${data.deletedCount} 个 15 天前的历史备份）`;
                }
                showToast(msg);
            }
        } else if (!silent) {
            showToast('自动备份失败：' + formatGdriveError(data.error || data.status));
        }
    } catch (e) {
        if (!silent) console.error('GDrive auto backup error:', e);
    }
}

async function gdriveFetchFileList() {
    gdriveState.lastListError = '';
    await loadGDriveStatus();
    if (!gdriveState.connected) {
        gdriveState.lastListError = '尚未连接 Google Drive 账号，请先点击登录。';
        showToast('请先登录 Google Drive');
        return null;
    }
    try {
        const data = await window.nativeBridge.request('googleDriveListFiles', {}, { timeoutMs: 120000 });
        if (!data.ok) {
            const formatted = formatGdriveError(data.error || data.status);
            gdriveState.lastListError = formatted;
            showToast('获取备份列表失败：' + formatted);
            return null;
        }
        return data.files || [];
    } catch (e) {
        const formatted = formatGdriveError(e);
        gdriveState.lastListError = formatted;
        showToast('获取备份列表失败：' + formatted);
        return null;
    }
}

async function openGDriveFilesModal() {
    const modal = document.getElementById('modal-gdrive-files');
    if (!modal) return;
    modal.style.display = 'flex';
    setTimeout(() => modal.classList.add('show'), 10);
    await refreshGDriveFilesList();
}

function closeGDriveFilesModal() {
    const modal = document.getElementById('modal-gdrive-files');
    if (!modal) return;
    modal.classList.remove('show');
    setTimeout(() => modal.style.display = 'none', 200);
}

async function refreshGDriveFilesList() {
    const listContainer = document.getElementById('gd-files-list-container');
    if (!listContainer) return;
    listContainer.innerHTML = '<div style="text-align:center; padding:30px; color:var(--text-muted); font-size:13px;">正在拉取 Google Drive 云端备份列表...</div>';

    const files = await gdriveFetchFileList();
    if (!files) {
        const reason = gdriveState.lastListError || '未获得云端备份列表或未连接账号。';
        listContainer.innerHTML = `<div style="text-align:center; padding:30px; color:#ef4444; font-size:13px; line-height:1.6;">${escapeHtml(reason)}</div>`;
        return;
    }

    if (files.length === 0) {
        listContainer.innerHTML = '<div style="text-align:center; padding:30px; color:var(--text-muted); font-size:13px;">云端暂无备份文件。您可以点击“备份配置到云端”创建第一份备份。</div>';
        return;
    }

    let html = '';
    files.forEach(file => {
        const isAuto = file.name.startsWith('kaguyav-canvas-backup-');
        const badge = isAuto 
            ? '<span style="font-size:10px; background:rgba(59,130,246,0.1); color:#3b82f6; border:1px solid rgba(59,130,246,0.3); padding:1px 6px; border-radius:4px; margin-left:6px;">每日自动备份</span>'
            : '<span style="font-size:10px; background:rgba(16,185,129,0.1); color:#10b981; border:1px solid rgba(16,185,129,0.3); padding:1px 6px; border-radius:4px; margin-left:6px;">主配置文件</span>';
        
        const modifiedStr = file.modifiedTime ? new Date(file.modifiedTime).toLocaleString('zh-CN') : '未知时间';
        const sizeKB = file.size ? (parseInt(file.size, 10) / 1024).toFixed(1) + ' KB' : '动态';

        html += `
        <div style="background:var(--surface); border:1px solid var(--line); border-radius:var(--radius-lg); padding:12px 14px; margin-bottom:8px; display:flex; align-items:center; justify-content:space-between; gap:12px;">
            <div style="flex:1; min-width:0;">
                <div style="display:flex; align-items:center; gap:4px; font-weight:600; font-size:13px; color:var(--text); word-break:break-all;">
                    📄 ${escapeHtml(file.name)} ${badge}
                </div>
                <div style="font-size:11px; color:var(--text-muted); margin-top:4px; display:flex; gap:12px;">
                    <span>修改时间：${modifiedStr}</span>
                    <span>大小：${sizeKB}</span>
                </div>
            </div>
            <div style="display:flex; gap:6px; flex-shrink:0;">
                <button class="gd-btn" type="button" style="font-size:11px; padding:4px 8px;" data-gd-action="preview" data-file-id="${escapeHtml(file.id)}" data-file-name="${escapeHtml(file.name)}">预览</button>
                <button class="gd-btn" type="button" style="font-size:11px; padding:4px 8px; color:var(--accent);" data-gd-action="restore" data-file-id="${escapeHtml(file.id)}" data-file-name="${escapeHtml(file.name)}">恢复</button>
                <button class="gd-btn" type="button" style="font-size:11px; padding:4px 8px; color:var(--danger);" data-gd-action="delete" data-file-id="${escapeHtml(file.id)}" data-file-name="${escapeHtml(file.name)}">删除</button>
            </div>
        </div>
        `;
    });

    listContainer.innerHTML = html;
    if (!listContainer.__gdActionDelegated) {
        listContainer.__gdActionDelegated = true;
        listContainer.addEventListener('click', (e) => {
            const btn = e.target && e.target.closest ? e.target.closest('button[data-gd-action]') : null;
            if (!btn || !listContainer.contains(btn)) return;
            const action = btn.dataset.gdAction;
            const fileId = btn.dataset.fileId || '';
            const fileName = btn.dataset.fileName || '';
            if (!fileId) return;
            if (action === 'preview') gdrivePreviewFileId(fileId, fileName);
            else if (action === 'restore') gdriveRestoreFromFileId(fileId, fileName);
            else if (action === 'delete') gdriveDeleteFile(fileId, fileName);
        });
    }
}

async function gdriveDeleteFile(fileId, fileName) {
    if (typeof showCustomConfirm === 'function') {
        if (!await showCustomConfirm(`⚠️ 确认要从 Google Drive 中删除备份文件 [${fileName}] 吗？\n\n此操作不可撤销！`, '删除云端备份')) return;
    } else if (!confirm(`确认要删除 [${fileName}] 吗？`)) {
        return;
    }

    try {
        showToast(`正在删除云端备份文件 [${fileName}]...`);
        const data = await window.nativeBridge.request('googleDriveDeleteFile', { fileId }, { timeoutMs: 60000 });
        if (data.ok) {
            showToast(`✅ 已安全删除云端文件 [${fileName}]`);
            await refreshGDriveFilesList();
        } else {
            showToast('删除失败：' + formatGdriveError(data.error || data.status));
        }
    } catch (e) {
        showToast('删除失败：' + formatGdriveError(e));
    }
}

async function gdriveRestoreFromFileId(fileId, fileName) {
    if (typeof showCustomConfirm === 'function') {
        if (!await showCustomConfirm(`确认要将当前画布配置还原为备份文件 [${fileName}] 的数据吗？\n\n恢复将覆盖本地当前的接口设置与保存模型。`, '恢复备份确认')) return;
    } else if (!confirm(`确认恢复 [${fileName}] 吗？`)) {
        return;
    }

    try {
        showToast(`正在从 [${fileName}] 拉取配置...`);
        const data = await window.nativeBridge.request('googleDriveDownloadFileById', { fileId }, { timeoutMs: 120000 });
        if (!data.ok) {
            showToast('恢复失败：' + formatGdriveError(data.error || data.status));
            return;
        }
        applyConfigFromCloud(data.config || {});
        showToast(`✅ 已成功恢复备份文件 [${fileName}]`);
        closeGDriveFilesModal();
        if (typeof fetchApiModels === 'function') fetchApiModels(false);
    } catch (e) {
        showToast('恢复失败：' + formatGdriveError(e));
    }
}

async function gdrivePreviewFileId(fileId, fileName) {
    try {
        showToast(`正在读取 [${fileName}] 数据摘要...`);
        const data = await window.nativeBridge.request('googleDriveDownloadFileById', { fileId }, { timeoutMs: 120000 });
        if (!data.ok || !data.config) {
            showToast('读取备份失败：' + formatGdriveError(data.error || data.status));
            return;
        }
        const cfg = data.config;
        const exportedAt = cfg.exportedAt ? new Date(cfg.exportedAt).toLocaleString('zh-CN') : '未标记时间';
        const customModelsCount = Array.isArray(cfg.customModels) ? cfg.customModels.length : 0;
        const favModelsCount = Array.isArray(cfg.favoriteModels) ? cfg.favoriteModels.length : 0;
        const presetsCount = Array.isArray(cfg.nodePresets) ? cfg.nodePresets.length : 0;
        const theme = cfg.canvasTheme || '默认主题';

        const infoText = `📄 备份文件: ${fileName}\n` +
            `🕒 导出时间: ${exportedAt}\n` +
            `🎨 画布主题: ${theme}\n` +
            `⚙️ 自定义模型数量: ${customModelsCount} 个\n` +
            `⭐ 收藏模型数量: ${favModelsCount} 个\n` +
            `🧩 节点预设数量: ${presetsCount} 个`;

        if (typeof showCustomConfirm === 'function') {
            await showCustomConfirm(infoText, '备份文件数据预览');
        } else {
            alert(infoText);
        }
    } catch (e) {
        showToast('读取备份预览失败：' + formatGdriveError(e));
    }
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

window.addEventListener('DOMContentLoaded', () => {
    setTimeout(loadGDriveStatus, 300);
});

window.gdriveGetClientId = gdriveGetClientId;
window.saveGdriveState = saveGdriveState;
window.updateGDriveUI = updateGDriveUI;
window.loadGDriveStatus = loadGDriveStatus;
window.gdriveLogin = gdriveLogin;
window.formatGdriveLoginError = formatGdriveLoginError;
window.gdriveLogout = gdriveLogout;
window.collectFullConfig = collectFullConfig;
window.uploadToGoogleDrive = uploadToGoogleDrive;
window.applyConfigFromCloud = applyConfigFromCloud;
window.downloadFromGoogleDrive = downloadFromGoogleDrive;
window.toggleGDriveAutoBackup = toggleGDriveAutoBackup;
window.gdriveRunAutoBackup = gdriveRunAutoBackup;
window.gdriveFetchFileList = gdriveFetchFileList;
window.openGDriveFilesModal = openGDriveFilesModal;
window.closeGDriveFilesModal = closeGDriveFilesModal;
window.refreshGDriveFilesList = refreshGDriveFilesList;
window.gdriveDeleteFile = gdriveDeleteFile;
window.gdriveRestoreFromFileId = gdriveRestoreFromFileId;
window.gdrivePreviewFileId = gdrivePreviewFileId;

