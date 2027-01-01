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
    // 连接以宿主为准，写不下提示标记时也要显示实际账号。
    safeLocalStorageSet('sys_gdrive_was_connected', String(gdriveState.connected));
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
    refreshDriveAutoBackup();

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
        if (userInfo) {
            userInfo.textContent = '';
            userInfo.style.display = 'none';
        }
        if (lastSync) lastSync.textContent = '';
    }
}

// 只在当前页面有效。切换期间不接收任务，切换前的队列、确认框和回执不能借用下一次登录。
let driveSession = {};
let autoBackupDebounceTimer = null;
let lastAutoUploadedDigest = '';

function cancelScheduledGDriveAutoBackup() {
    if (autoBackupDebounceTimer) {
        clearTimeout(autoBackupDebounceTimer);
        autoBackupDebounceTimer = null;
    }
}

function resetDriveSession(next) {
    cancelScheduledGDriveAutoBackup();
    lastAutoUploadedDigest = '';
    driveSession = next;
    refreshDriveAutoBackup();
    document.getElementById('gd-files-list-container')?.replaceChildren();
}

async function changeDriveAccount(method, timeoutMs, payload = {}) {
    resetDriveSession(null);
    try {
        return await window.nativeBridge.request(method, payload, { timeoutMs });
    } finally {
        driveSession = {};
    }
}

async function resetDesktopData(payload) {
    if (!window.nativeBridge?.isAvailable()) {
        resetDriveSession({});
        applyDriveStatus({ connected: false }, false);
        return null;
    }
    try {
        const result = await changeDriveAccount('resetLocalData', 0, payload);
        if (typeof result?.googleCleared !== 'boolean') throw new Error('未收到重置结果');
        if (result.googleCleared) applyDriveStatus({ connected: false }, false);
        else await loadGDriveStatus();
        return result;
    } catch (error) {
        await loadGDriveStatus();
        throw error;
    }
}

function applyDriveStatus(data, persist = true) {
    // 另一个版本也能更换本机登录记录。失联或换号时，放弃仍在排队的旧账号操作。
    const connected = !!data.connected;
    const userEmail = connected ? data.userEmail || '' : '';
    const account = connected && /^[0-9A-F]{64}$/.test(data.autoBackupAccount) ? data.autoBackupAccount : '';
    if (driveSession.userEmail !== undefined && (!connected || driveSession.userEmail !== userEmail ||
        (driveSession.autoBackupAccount && driveSession.autoBackupAccount !== account))) {
        resetDriveSession({});
    }
    if (connected) Object.assign(driveSession, { userEmail, autoBackupAccount: account });
    Object.assign(gdriveState, {
        connected, userEmail,
        fileId: connected ? data.fileId || '' : '',
        lastSync: connected ? data.lastSync || null : null
    });
    if (persist) saveGdriveState();
    updateGDriveUI();
    return data;
}

async function loadGDriveStatus(resolveAccount = false) {
    const session = driveSession;
    if (!session) return { connected: false };
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        return applyDriveStatus({ connected: false }, false);
    }

    let data;
    try {
        data = resolveAccount === true
            ? await window.nativeBridge.request('googleDriveStatus', { resolveAccount: true }, { timeoutMs: 45000 })
            : await window.nativeBridge.request('googleDriveStatus');
    } catch {
        data = null;
    }
    if (session !== driveSession) return { connected: false };
    return applyDriveStatus(data || { connected: false });
}

async function gdriveLogin() {
    if (!driveSession) return;
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        showToast('⚠️ Google Drive 登录请使用打包后的 exe 程序运行');
        return;
    }

    try {
        showToast('正在打开系统浏览器完成 Google 授权...');
        const data = await changeDriveAccount('googleDriveLogin', 240000);
        // 重新授权失败时，宿主可能仍连接原账号。以实际状态刷新账号栏。
        const session = driveSession;
        const status = await loadGDriveStatus();
        if (session !== driveSession) return;
        if (!data.ok) {
            showToast('Google 登录失败：' + formatGdriveLoginError(data.error || '未知错误'));
        } else if (status.connected) {
            showToast('✅ 已连接 Google Drive');
        } else {
            showToast('无法确认 Google Drive 连接，请检查当前账号');
        }
    } catch (e) {
        // 桥接超时并不代表宿主没有完成登录。不要重发授权请求。
        const session = driveSession;
        await loadGDriveStatus();
        if (session === driveSession) showToast('未能确认 Google 登录结果，请核对当前账号。' + formatGdriveLoginError(e));
    }
}

function formatGdriveLoginError(error) {
    const message = (error && error.message) ? error.message : String(error || '');
    if (message === 'INCOMPLETE_GOOGLE_LOGIN') return '授权不完整，未切换账号';
    if (message === 'GOOGLE_LOGIN_SAVE_FAILED') return '无法保存本机登录信息，未切换账号';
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
    if (!driveSession) return;
    let clearFailed;
    try {
        const result = await changeDriveAccount('googleDriveLogout', 120000);
        clearFailed = result?.error === 'GOOGLE_LOGIN_CLEAR_FAILED';
        if (!result?.ok && !clearFailed) throw new Error();
    } catch {
        const session = driveSession;
        await loadGDriveStatus();
        if (session === driveSession) showToast('未能确认 Google Drive 已断开，请检查连接状态');
        return;
    }
    gdriveState.connected = false;
    gdriveState.userEmail = '';
    gdriveState.fileId = '';
    gdriveState.lastSync = null;
    localStorage.removeItem('sys_gdrive_state');
    localStorage.removeItem('sys_gdrive_was_connected');
    updateGDriveUI();
    showToast(clearFailed
        ? '本次已断开，但本机登录记录清除失败，重启后请核对账号'
        : '已断开本次 Google Drive 连接');
}

let driveBackupQueue = Promise.resolve();
let driveBackupsPending = 0;

function enqueueDriveBackup(action) {
    const revision = configRevision;
    const session = driveSession;
    const run = () => !!session && session === driveSession &&
        revision === localStorage.getItem(configRevisionKey) && action(revision, session);
    driveBackupsPending++;
    driveBackupQueue = driveBackupQueue.then(run, run).finally(() => { driveBackupsPending--; });
    return driveBackupQueue;
}

function uploadToGoogleDrive() {
    return enqueueDriveBackup(uploadCurrentGoogleConfig);
}

async function uploadCurrentGoogleConfig(revision, session) {
    await loadGDriveStatus();
    if (session !== driveSession || revision !== localStorage.getItem(configRevisionKey)) return;
    if (!gdriveState.connected) { showToast('请先登录 Google Drive'); return; }

    try {
        const data = await window.nativeBridge.request('googleDriveUploadConfig', {
            configJson: JSON.stringify(collectCloudConfig(), null, 2)
        }, { timeoutMs: 240000 });
        if (session !== driveSession) return;
        if (!data.ok) {
            if (data.auth === false) {
                applyDriveStatus({ connected: false });
                showToast('⚠️ Google Drive 授权已失效，请重新登录');
            } else {
                showToast(data.stage === 'state' ? '配置已上传，本地同步时间保存失败' : '上传失败：' + formatGdriveError(data.error || data.status));
            }
            return;
        }
        await loadGDriveStatus();
        if (session === driveSession) showToast('✅ 配置已上传至 Google Drive');
    } catch (e) {
        if (session === driveSession) showToast('上传失败：' + formatGdriveError(e));
    }
}

function applyConfigFromCloud(config, revision = configRevision, before = null, session = null) {
    cancelScheduledGDriveAutoBackup();
    lastAutoUploadedDigest = '';
    if (!before && !session) return restoreConfiguration(config, revision, null, true);
    // 下载期间其他实例可能换号，在写入本机前再次核实。旧快照的历史与统计不会导入。
    return finishConfigurationRestore(config, revision, before, session && (async () => {
        const status = session === driveSession && await loadGDriveStatus();
        if (session !== driveSession || !status?.connected) throw new Error('无法确认当前 Google Drive 账号，已取消恢复');
    }), true).then(result => {
        cancelScheduledGDriveAutoBackup();
        lastAutoUploadedDigest = '';
        return result;
    });
}

async function downloadFromGoogleDrive(silent) {
    const session = driveSession;
    if (!session || !flushPendingSettings()) return;
    const revision = configRevision;
    const before = captureRestoreSettings();
    silent = !!silent;
    await loadGDriveStatus();
    if (session !== driveSession) return;
    if (!gdriveState.connected) {
        if (!silent) showToast('请先登录 Google Drive');
        return;
    }

    try {
        const data = await window.nativeBridge.request('googleDriveDownloadConfig', {}, { timeoutMs: 240000 });
        if (session !== driveSession) return;
        if (!data.ok) {
            if (data.auth === false) {
                applyDriveStatus({ connected: false });
                if (!silent) showToast('⚠️ Google Drive 授权已失效，请重新登录');
            } else if (data.missing) {
                if (!silent) showToast('云端暂无配置文件，请先上传');
            } else {
                if (!silent) showToast('恢复失败：' + formatGdriveError(data.error || data.status));
            }
            return;
        }
        await applyConfigFromCloud(data.config || {}, revision, before, session);
        if (session !== driveSession) return;
        await loadGDriveStatus();
        if (session === driveSession && !silent) {
            showToast('✅ 配置已从云端恢复');
            fetchApiModels(false);
        }
    } catch (e) {
        if (session === driveSession && !silent) showToast('恢复失败：' + formatGdriveError(e));
    }
}

// 一个账号一个本机开关。旧版只存 true，无法证明归属，不能用当前登录人代认。
const driveBackupPrefix = 'sys_gdrive_auto_backup:';
const pausedDriveAccounts = new Set();

function driveAutoEnabled(account) {
    if (!account || pausedDriveAccounts.has(account)) return false;
    try {
        return localStorage.getItem(driveBackupPrefix + account) === 'true';
    } catch {
        return false;
    }
}

function refreshDriveAutoBackup() {
    const box = document.getElementById('cfg-gdrive-auto-backup');
    if (!box) return;
    const account = driveSession?.autoBackupAccount;
    box.disabled = !account;
    box.checked = driveAutoEnabled(account);
    const note = document.getElementById('gd-auto-backup-note');
    if (note) {
        note.textContent = account ? '' : '暂未确认账号，自动备份已暂停。';
        if (account && !box.checked) {
            try {
                if (localStorage.getItem('sys_gdrive_auto_backup') === 'true') {
                    note.textContent = '旧开关未记录账号，需要自动备份请重新勾选。';
                }
            } catch { /* 无法读取偏好时保持关闭 */ }
        }
    }
}

window.addEventListener('storage', event => {
    if (event.key === null || event.key === driveBackupPrefix + driveSession?.autoBackupAccount) refreshDriveAutoBackup();
});

function toggleGDriveAutoBackup(checked) {
    const account = driveSession?.autoBackupAccount;
    if (!account) {
        refreshDriveAutoBackup();
        return;
    }
    const key = driveBackupPrefix + account;
    try {
        if (checked) localStorage.setItem(key, 'true');
        else localStorage.removeItem(key);
        if ((localStorage.getItem(key) === 'true') !== !!checked) throw new Error();
        pausedDriveAccounts.delete(account);
    } catch {
        pausedDriveAccounts.add(account);
        refreshDriveAutoBackup();
        showToast('自动备份设置未保存。本窗口已暂停自动备份，其他窗口或重启后请核对', 6000);
        return;
    }
    // 明确选择后旧的无归属开关不再适用，清理失败也不能令它生效。
    try { localStorage.removeItem('sys_gdrive_auto_backup'); } catch {}
    refreshDriveAutoBackup();
    showToast(checked ? '已开启当前 Google 账号的自动备份' : '已关闭当前 Google 账号的自动备份');
}

function scheduleGDriveAutoBackup(delayMs = 3500) {
    const account = driveSession?.autoBackupAccount;
    if (!driveAutoEnabled(account)) return;
    cancelScheduledGDriveAutoBackup();
    autoBackupDebounceTimer = setTimeout(() => {
        autoBackupDebounceTimer = null;
        void gdriveRunAutoBackup(true);
    }, Math.max(500, Number(delayMs) || 3500));
}

function gdriveRunAutoBackup(silent) {
    const account = driveSession?.autoBackupAccount;
    if (!driveAutoEnabled(account)) return Promise.resolve();
    return enqueueDriveBackup((revision, session) => runGoogleBackup(silent, revision, session, account));
}

async function runGoogleBackup(silent, revision, session, account) {
    silent = !!silent;
    if (!driveAutoEnabled(account)) return;
    await loadGDriveStatus();
    if (session !== driveSession || account !== session.autoBackupAccount || !gdriveState.connected ||
        revision !== localStorage.getItem(configRevisionKey) || !driveAutoEnabled(account)) return;

    try {
        const payload = collectCloudConfig();
        const { exportedAt, ...digestSource } = payload;
        const currentDigest = account + ':' + JSON.stringify(digestSource);
        if (silent && currentDigest === lastAutoUploadedDigest) return;
        const todayStr = new Date().toISOString().split('T')[0];
        const data = await window.nativeBridge.request('googleDriveAutoBackup', {
            autoBackupAccount: account,
            configJson: JSON.stringify(payload, null, 2),
            dateStr: todayStr,
            maxDays: 15
        }, { timeoutMs: 240000 });

        if (session !== driveSession) return;
        if (data.ok) {
            lastAutoUploadedDigest = currentDigest;
            await loadGDriveStatus();
            if (session === driveSession && !silent) {
                let msg = '✅ 配置已成功备份至 Google Drive';
                if (data.deletedCount > 0) {
                    msg += `（已自动清理 ${data.deletedCount} 份旧备份）`;
                }
                showToast(msg);
            }
        } else {
            const reason = {
                account: 'Google 账号已变化，本次未自动备份',
                main: '主备份失败，未清理旧副本',
                daily: '主备份已保存，每日副本失败，未清理旧副本',
                cleanup: '备份已上传，核对或清理旧副本失败',
                state: '备份已上传，本地同步时间保存失败'
            };
            // 宿主拒绝并发文件操作时还没有进入上传阶段，保留实际的重试提示。
            const conflict = !data.stage && data.error ? formatGdriveError(data.error) : '';
            showToast(reason[data.stage] || conflict || '自动备份失败，请检查云盘连接', 5000);
        }
    } catch {
        if (session === driveSession) showToast('未能确认自动备份结果，请检查本地设置和云端文件', 5000);
    }
}

async function gdriveFetchFileList() {
    const session = driveSession;
    if (!session) return null;
    gdriveState.lastListError = '';
    await loadGDriveStatus();
    if (session !== driveSession) return;
    if (!gdriveState.connected) {
        gdriveState.lastListError = '尚未连接 Google Drive 账号，请先点击登录。';
        showToast('请先登录 Google Drive');
        return null;
    }
    try {
        const data = await window.nativeBridge.request('googleDriveListFiles', {}, { timeoutMs: 120000 });
        if (session !== driveSession) return null;
        if (!data.ok) {
            const formatted = formatGdriveError(data.error || data.status);
            gdriveState.lastListError = formatted;
            showToast('获取备份列表失败：' + formatted);
            return null;
        }
        return data.files || [];
    } catch (e) {
        if (session !== driveSession) return null;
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
    const session = driveSession;
    if (!session) return;
    const listContainer = document.getElementById('gd-files-list-container');
    if (!listContainer) return;
    listContainer.innerHTML = '<div style="text-align:center; padding:30px; color:var(--text-muted); font-size:13px;">正在拉取 Google Drive 云端备份列表...</div>';

    const files = await gdriveFetchFileList();
    if (session !== driveSession) return;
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
    const session = driveSession;
    if (!session) return;
    if (typeof showCustomConfirm === 'function') {
        if (!await showCustomConfirm(`⚠️ 确认要从 Google Drive 中删除备份文件 [${fileName}] 吗？\n\n此操作不可撤销！`, '删除云端备份')) return;
    } else if (!confirm(`确认要删除 [${fileName}] 吗？`)) {
        return;
    }

    try {
        if (session !== driveSession) return;
        showToast(`正在删除云端备份文件 [${fileName}]...`);
        const data = await window.nativeBridge.request('googleDriveDeleteFile', { fileId }, { timeoutMs: 60000 });
        if (session !== driveSession) return;
        if (data.ok) {
            showToast(`✅ 已安全删除云端文件 [${fileName}]`);
            await refreshGDriveFilesList();
        } else {
            showToast('删除失败：' + formatGdriveError(data.error || data.status));
        }
    } catch (e) {
        if (session === driveSession) showToast('删除失败：' + formatGdriveError(e));
    }
}

async function gdriveRestoreFromFileId(fileId, fileName) {
    const session = driveSession;
    if (!session || !flushPendingSettings()) return;
    const revision = configRevision;
    const before = captureRestoreSettings();
    if (typeof showCustomConfirm === 'function') {
        if (!await showCustomConfirm(`确认要将当前画布配置还原为备份文件 [${fileName}] 的数据吗？\n\n恢复将覆盖本地当前的接口设置与保存模型。`, '恢复备份确认')) return;
    } else if (!confirm(`确认恢复 [${fileName}] 吗？`)) {
        return;
    }

    try {
        if (session !== driveSession) return;
        showToast(`正在从 [${fileName}] 拉取配置...`);
        const data = await window.nativeBridge.request('googleDriveDownloadFileById', { fileId }, { timeoutMs: 120000 });
        if (session !== driveSession) return;
        if (!data.ok) {
            showToast('恢复失败：' + formatGdriveError(data.error || data.status));
            return;
        }
        await applyConfigFromCloud(data.config || {}, revision, before, session);
        if (session !== driveSession) return;
        showToast(`✅ 已成功恢复备份文件 [${fileName}]`);
        closeGDriveFilesModal();
        if (typeof fetchApiModels === 'function') fetchApiModels(false);
    } catch (e) {
        if (session === driveSession) showToast('恢复失败：' + formatGdriveError(e));
    }
}

async function gdrivePreviewFileId(fileId, fileName) {
    const session = driveSession;
    if (!session) return;
    try {
        showToast(`正在读取 [${fileName}] 数据摘要...`);
        const data = await window.nativeBridge.request('googleDriveDownloadFileById', { fileId }, { timeoutMs: 120000 });
        if (session !== driveSession) return;
        if (!data.ok || !data.config) {
            showToast('读取备份失败：' + formatGdriveError(data.error || data.status));
            return;
        }
        const cfg = data.config;
        const exportedAt = cfg.exportedAt ? new Date(cfg.exportedAt).toLocaleString('zh-CN') : '未标记时间';
        const customModelsCount = Array.isArray(cfg.customModels) ? cfg.customModels.length : 0;
        const favModelsCount = Array.isArray(cfg.favoriteModels) ? cfg.favoriteModels.length : 0;
        const favParamsCount = Array.isArray(cfg.favoriteAIParams) ? cfg.favoriteAIParams.length : 0;
        const favPromptsCount = Array.isArray(cfg.favoritePrompts) ? cfg.favoritePrompts.length : 0;
        const hasDockCustom = cfg.dockCustomizer ? '已包含' : '未包含';
        const theme = cfg.canvasTheme || '默认主题';

        const infoText = `📄 备份文件: ${fileName}\n` +
            `🕒 导出时间: ${exportedAt}\n` +
            `🎨 画布主题: ${theme}\n` +
            `⚙️ 自定义模型数量: ${customModelsCount} 个\n` +
            `⭐ 收藏模型数量: ${favModelsCount} 个\n` +
            `🎛️ AI 参数预设数量: ${favParamsCount} 个\n` +
            `💬 提示词收藏数量: ${favPromptsCount} 条\n` +
            `🧭 界面与菜单自定义: ${hasDockCustom}`;

        if (typeof showCustomConfirm === 'function') {
            await showCustomConfirm(infoText, '备份文件数据预览');
        } else {
            alert(infoText);
        }
    } catch (e) {
        if (session === driveSession) showToast('读取备份预览失败：' + formatGdriveError(e));
    }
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
window.scheduleGDriveAutoBackup = scheduleGDriveAutoBackup;
window.cancelScheduledGDriveAutoBackup = cancelScheduledGDriveAutoBackup;
window.gdriveRunAutoBackup = gdriveRunAutoBackup;
window.gdriveFetchFileList = gdriveFetchFileList;
window.openGDriveFilesModal = openGDriveFilesModal;
window.closeGDriveFilesModal = closeGDriveFilesModal;
window.refreshGDriveFilesList = refreshGDriveFilesList;
window.gdriveDeleteFile = gdriveDeleteFile;
window.gdriveRestoreFromFileId = gdriveRestoreFromFileId;
window.gdrivePreviewFileId = gdrivePreviewFileId;

