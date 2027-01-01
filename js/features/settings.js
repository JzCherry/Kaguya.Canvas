// === 配置管理 ===
        async function exportConfig() {
            let json;
            try { json = JSON.stringify(collectFullConfig(), null, 2); }
            catch (error) { showToast('导出失败，' + error.message); return; }

            if (window.nativeBridge?.isAvailable()) {
                try {
                    const saved = await window.nativeBridge.request('exportConfigBackup', { configJson: json }, { timeoutMs: 0 });
                    const savedName = String(saved?.name || '').trim();
                    if (!savedName) throw new Error('缺少备份回执');
                    showToast('配置备份已保存：' + savedName);
                } catch (err) {
                    if (err?.message === 'cancelled') return;
                    showToast('配置备份保存失败：' + (err?.message || '请检查目标位置后重试'));
                }
                return;
            }

            const a = document.createElement('a');
            a.setAttribute("href", "data:text/json;charset=utf-8," + encodeURIComponent(json));
            a.setAttribute("download", "canvas_ai_config.json");
            document.body.appendChild(a);
            a.click();
            a.remove();
            showToast("已请求下载配置备份，请在浏览器中确认");
        }
        function reloadAfterConfigChange(message, delay, factory = false) {
            showToast(message, factory ? delay : undefined);
            setTimeout(() => {
                if (window.hasUnsavedWorkspaces?.() || window.canvasDirty || (factory && factoryResetBusy())) {
                    showToast(factory ? '已暂停刷新，请等任务结束并保存画布后手动刷新。' : '还有画布未保存，已暂停刷新。请保存后手动刷新。', 5000);
                    return;
                }
                location.reload();
            }, delay);
        }

        function factorySettingsChanges() {
            const preferences = new Set(['chat_model', 'cached_api_models', 'history_sidebar_width',
                'canvas_array_align_columns', 'canvas_tabs_hidden', 'canvas_status_collapsed', 'sketch_pad_prefs_v2']);
            const changes = new Map();
            for (const key of Object.keys(localStorage)) {
                // 历史和统计必须在各自的写入锁内清空，不拆开正文和同步标记。
                if (key === historyKey || key === GEN_STATS_KEY || key === configRevisionKey) continue;
                if (/^(ai_|sys_|kaguya[_.]|canvas\.localAgent\.)/.test(key) || preferences.has(key)) changes.set(key, null);
            }
            return changes;
        }

        function factoryResetBusy() {
            let busy = window.isWorkspaceFileBusy?.() || window.isCanvasClipboardPending?.() || !!window.photoshopImportCancelHandler;
            window.canvasTabs?.forEachWorkspaceSnapshot(tab => {
                if (tab.nodes?.some(node => node.isGenerating || node.activeGenerationStarts?.length)) busy = true;
            });
            return !!busy;
        }

        async function clearLocalConfig() {
            if (clearingHistory || storageCleanupPending || !driveSession) {
                showToast('正在清理或切换账号，请稍后再试');
                return;
            }
            const revision = configRevision;
            const confirm = '请先保存需要的画布和图片。将清空本机设置、密钥、收藏、历史、统计和最近打开记录，退出本机 Google 账号，清理临时文件和缓存，重启后使用默认目录。\n\n保留工程、原图、手动及自动下载的图片、云端备份、正在使用或来源不明的文件。此操作不可撤销。';
            if (!await showCustomConfirm(confirm, '恢复出厂设置')) return;
            if (clearingHistory || storageCleanupPending || !driveSession) {
                showToast('正在清理或切换账号，请稍后再试');
                return;
            }
            clearingHistory = storageCleanupPending = true;
            try {
                const path = window.getConfiguredDirectoryPath('tempDirectory');
                const main = window.getConfiguredDirectoryPath('mainDataDirectory');
                try {
                    commitConfiguration(factorySettingsChanges(), revision, { factory: true });
                } catch (error) {
                    showToast('清空失败，' + error.message);
                    return;
                }
                showToast('正在恢复出厂设置，请勿关闭画布', 15000);
                const failed = [];
                async function clearPart(name, action) {
                    try {
                        if (await action() !== false) return true;
                    } catch { /* 其余独立项仍可清理。 */ }
                    failed.push(name);
                    return false;
                }
                const cleared = await clearPart('生成历史', async () => {
                    await prepareHistoryClear();
                    await clearConfirmedHistory();
                });
                await clearPart('生成统计', () => window.resetCanvasGenStats('factory'));
                await clearPart('操作记录', async () => {
                    await window.operationLog.clear();
                    window.refreshOperationHistoryIfVisible?.();
                });
                await clearPart('最近打开记录', () => window.canvasTabs.clearRecentHandles());
                let freed = '', restart = false;
                await clearPart('桌面设置或 Google 登录', async () => {
                    // 历史仍在时保留它可能引用的图片。只向宿主传已生效的旧目录。
                    let protectPaths = [];
                    let cleanImages = cleared && !!window.canvasTabs?.forEachWorkspaceSnapshot;
                    try {
                        if (cleanImages) protectPaths = factoryImageProtection();
                    } catch { cleanImages = false; }
                    const result = await resetDesktopData({ main, path, cleanImages, busy: factoryResetBusy(), protectPaths });
                    if (!result) return;
                    restart = result.restartRequired !== false;
                    if (!result.settingsReset) failed.push('默认目录');
                    if (!result.googleCleared) failed.push('Google 登录');
                    if (result.updateReset === false) failed.push('更新偏好');
                    if (result.tempDirectory && result.tempDirectory !== path) {
                        window.__KAGUYA_TEMP_DIR__ = storageConfig.tempDirectory = result.tempDirectory;
                        observedSettings.storageConfig.tempDirectory = result.tempDirectory;
                        window.refreshAppDirectoryInfo?.();
                    }
                    if (result.failedCount || !cleanImages) failed.push('部分缓存');
                    freed = '，已释放 ' + window.formatStorageBytes(result.freedBytes) + '，保留在用和来源不明的文件';
                });
                if (failed.length) {
                    showToast('部分项目未清除（' + failed.join('、') + '）' + freed + '。请稍后重试', 10000);
                    return;
                }
                const message = '已恢复出厂设置' + freed;
                if (restart || factoryResetBusy() || window.hasUnsavedWorkspaces?.() || window.canvasDirty) {
                    showToast(message + '。请保存画布后重新打开应用', 10000);
                } else {
                    reloadAfterConfigChange(message, 4000, true);
                }
            } finally {
                clearingHistory = storageCleanupPending = false;
            }
        }

        function importConfig() {
            if (!flushPendingSettings()) return;
            const revision = configRevision;
            const before = captureRestoreSettings();
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.json';
            input.onchange = e => {
                const file = e.target.files[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = async ev => {
                    try {
                        const config = JSON.parse(ev.target.result);
                        await finishConfigurationRestore(config, revision, before);
                        reloadAfterConfigChange('配置已导入', 1500);
                    } catch (err) {
                        showToast(err instanceof SyntaxError ? '配置文件解析失败' : '导入失败，' + err.message);
                    }
                };
                reader.readAsText(file);
            };
            input.click();
        }

        const EYE_PATH = `<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>`;
        const EYE_OFF_PATH = `<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.52 13.52 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/>`;

        function toggleApiKeyVisibility() {
            const input = document.getElementById('cfg-apikey');
            const iconObj = document.getElementById('toggle-pwd-icon');
            if (input.type === 'password') {
                input.type = 'text';
                if (iconObj) window.morphIcon(iconObj, EYE_PATH, 'snappy');
            } else {
                input.type = 'password';
                if (iconObj) window.morphIcon(iconObj, EYE_OFF_PATH, 'snappy');
            }
        }

        function toggleSystemTokenVisibility() {
            const input = document.getElementById('cfg-new-api-system-token');
            const iconObj = document.getElementById('toggle-sys-token-icon');
            if (input) {
                if (input.type === 'password') {
                    input.type = 'text';
                    if (iconObj) window.morphIcon(iconObj, EYE_PATH, 'snappy');
                } else {
                    input.type = 'password';
                    if (iconObj) window.morphIcon(iconObj, EYE_OFF_PATH, 'snappy');
                }
            }
        }

        function toggleImgBBApiKeyVisibility() {
            const input = document.getElementById('cfg-imgbb-apikey');
            const iconObj = document.getElementById('toggle-imgbb-pwd-icon');
            if (input) {
                if (input.type === 'password') {
                    input.type = 'text';
                    if (iconObj) window.morphIcon(iconObj, EYE_PATH, 'snappy');
                } else {
                    input.type = 'password';
                    if (iconObj) window.morphIcon(iconObj, EYE_OFF_PATH, 'snappy');
                }
            }
        }

        function toggleComflyApiKeyVisibility() {
            const input = document.getElementById('cfg-comfly-apikey');
            const iconObj = document.getElementById('toggle-comfly-pwd-icon');
            if (input) {
                if (input.type === 'password') {
                    input.type = 'text';
                    if (iconObj) window.morphIcon(iconObj, EYE_PATH, 'snappy');
                } else {
                    input.type = 'password';
                    if (iconObj) window.morphIcon(iconObj, EYE_OFF_PATH, 'snappy');
                }
            }
        }

        function getSettingsModalId(id) {
            return (id === 'api-modal' || id === 'storage-modal') ? 'settings-modal' : id;
        }

        function getSettingsTabFromModalId(id, fallback) {
            if (id === 'api-modal') return 'api';
            if (id === 'storage-modal') return 'storage';
            return fallback || 'api';
        }

        let pendingSettingsPanels = null;
        function fillSettingsForms(activeTab = 'api') {
            syncConfiguration();
            // 优先立即填充当前激活 Tab
            if (activeTab === 'api' || !activeTab) {
                fillApiSettingsForm();
            } else if (activeTab === 'storage') {
                fillStorageSettingsForm();
            } else if (activeTab === 'other') {
                fillAppSettingsForm();
            }

            // 下一帧前就编辑、切页或关闭时，也不能把尚未填充的面板当作空设置。
            const fillRemaining = () => {
                if (pendingSettingsPanels !== fillRemaining) return;
                pendingSettingsPanels = null;
                if (activeTab !== 'api') fillApiSettingsForm();
                if (activeTab !== 'storage') fillStorageSettingsForm();
                if (activeTab !== 'other') fillAppSettingsForm();
            };
            pendingSettingsPanels = fillRemaining;
            requestAnimationFrame(() => {
                fillRemaining();
                if (activeTab === 'font' && typeof initSystemFontsList === 'function') {
                    initSystemFontsList();
                }
                if (activeTab === 'mcp' && typeof refreshMcpSettingsUI === 'function') {
                    refreshMcpSettingsUI();
                }
                if (typeof initAllCustomSelects === 'function') {
                    initAllCustomSelects();
                }
            });
        }

        function updateSettingsFooter(tab) {
            const testBtn = document.getElementById('settings-test-api-btn');
            if (testBtn) testBtn.style.display = tab === 'api' ? 'inline-flex' : 'none';
        }

        // 本机偏好单独写入，不触发 API 表单的自动保存。
        const localAgentSettings = (() => {
            const rows = new Map();

            function syncEnabled(c) {
                const row = rows.get(c);
                row.on.checked = localAgent.enabled(c.id);
                if (!row.on.checked) localAgent.stopAll(c.id);
                for (const node of state.nodes) {
                    if (node.type === 'ai' || node.type === 'chat') markNodeDirty(node.id);
                }
                renderNodes();
            }

            function status(element, value, kind = '') {
                element.dataset.state = kind;
                element.querySelector('span').textContent = value;
            }
            async function inspectRow(c, test = false) {
                const row = rows.get(c);
                if (row.probe) {
                    if (test) row.probe.abort();
                    return;
                }
                const controller = new AbortController();
                row.probe = controller;
                row.on.checked = localAgent.enabled(c.id);
                row.test.textContent = '取消检测';
                status(row.install, '检测中…');
                status(row.login, '检测中…');
                status(row.connection, test ? '测试中…' : '未测试');
                try {
                    const info = await localAgent.probe(c, test ? 'test' : 'status', controller.signal);
                    status(row.install, info.installed ? '已安装' : '未找到', info.installed ? 'ok' : 'bad');
                    status(row.login, info.signedIn ? '已登录' : !info.installed ? '未检测'
                        : info.signedIn == null ? '请测试连接' : '请先登录', info.signedIn ? 'ok' : '');
                    if (test) status(row.connection, info.connected ? '已连接' : '不可用', info.connected ? 'ok' : 'bad');
                } catch (error) {
                    status(row.install, '未确认');
                    status(row.login, '未确认');
                    status(row.connection, controller.signal.aborted ? '已取消' : '检测失败', 'bad');
                    if (!controller.signal.aborted) showToast(c.name + ' · ' + error.message);
                } finally {
                    row.test.textContent = '测试连接';
                    row.probe = null;
                }
            }

            function init() {
                if (!window.nativeBridge?.isAvailable()) return;
                document.querySelector('[data-settings-tab="agent"]').hidden = false;
                const template = document.getElementById('agent-card-template');
                for (const c of localAgent.clients) {
                    const card = template.content.firstElementChild.cloneNode(true);
                    const prefix = c.key === 'codex' ? 'agent-' : 'agent-' + c.key + '-';
                    const row = {};
                    card.dataset.agent = c.key;
                    for (const item of card.querySelectorAll('[id]')) {
                        const field = item.id.slice('agent-'.length);
                        item.id = prefix + field;
                        row[field] = item;
                    }
                    card.setAttribute('aria-labelledby', row.label.id);
                    card.querySelector('label[for]').htmlFor = row.on.id;
                    row.on.setAttribute('aria-label', '启用 ' + c.name);
                    row.on.setAttribute('aria-describedby', row.intro.id);
                    row.label.textContent = c.name;
                    row.intro.textContent = (c.draw ? '对话、反推、绘图' : c.vision ? '对话、反推' : '文字对话')
                        + ' · 使用本机 ' + c.login + ' 登录';
                    rows.set(c, row);
                    row.on.checked = localAgent.enabled(c.id);
                    row.on.addEventListener('change', () => {
                        try { localStorage.setItem(c.preference, row.on.checked ? '1' : '0'); }
                        catch { showToast('本地 Agent 设置未能保存'); }
                        syncEnabled(c);
                    });
                    row.test.onclick = () => inspectRow(c, true);
                    template.before(card);
                }
                window.addEventListener('storage', e => {
                    for (const c of rows.keys()) if (e.key === c.preference || e.key == null) syncEnabled(c);
                });
                window.addEventListener('pagehide', () => {
                    for (const row of rows.values()) row.probe?.abort();
                    localAgent.stopAll();
                });
            }
            document.addEventListener('DOMContentLoaded', init, { once: true });
            return { inspect: () => { for (const c of rows.keys()) inspectRow(c); } };
        })();

        function refreshSettingsPanel(tab) {
            if (tab === 'agent' && window.nativeBridge?.isAvailable()) localAgentSettings.inspect();
            if (tab === 'shortcuts' && typeof renderShortcutSettings === 'function') {
                renderShortcutSettings();
            }
            if (tab === 'font' && typeof initSystemFontsList === 'function') {
                initSystemFontsList();
            }
            if (tab === 'mcp' && typeof refreshMcpSettingsUI === 'function') {
                refreshMcpSettingsUI();
            }
            if (tab === 'storage') {
                void window.loadGDriveStatus?.(true);
                if (typeof refreshStorageBreakdownUI === 'function') {
                    refreshStorageBreakdownUI();
                }
            }
        }

        function switchSettingsTab(tab) {
            pendingSettingsPanels?.();
            const nextTab = tab || 'api';
            document.querySelectorAll('[data-settings-tab]').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.settingsTab === nextTab);
            });
            document.querySelectorAll('[data-settings-panel]').forEach(panel => {
                panel.classList.toggle('active', panel.dataset.settingsPanel === nextTab);
            });
            updateSettingsFooter(nextTab);
            refreshSettingsPanel(nextTab);
        }

        function toggleDebugMode(explicitNext) {
            if (window.debugMonitor && typeof window.debugMonitor.toggle === 'function') {
                const next = explicitNext !== undefined ? !!explicitNext : !window.debugMonitor.getState().enabled;
                if (!window.debugMonitor.setEnabled(next)) return window.debugMonitor.getState().enabled;
                if (typeof showToast === 'function') {
                    showToast(next ? '⚡ 已进入调试模式' : '已退出调试模式');
                }
                return next;
            }
            const current = !!(window.appSettings && window.appSettings.debugMode);
            const next = explicitNext !== undefined ? !!explicitNext : !current;
            if (!commitAppPreference('debugMode', next)) return current;
            if (typeof syncDebugModeClass === 'function') syncDebugModeClass();
            if (typeof showToast === 'function') {
                showToast(next ? '⚡ 已进入调试模式' : '已退出调试模式');
            }
            return next;
        }
        window.toggleDebugMode = toggleDebugMode;

        function openModal(id, tab, triggerEvent) {
            const modalId = getSettingsModalId(id);
            const evt = triggerEvent || window.event;
            if (modalId === 'settings-modal' && evt && evt.shiftKey) {
                toggleDebugMode();
                return;
            }
            const modal = document.getElementById(modalId);
            if (!modal) return;

            // 优先立即拉起弹窗 UI，消除视觉延迟与掉帧感知
            modal.style.display = 'flex';
            requestAnimationFrame(() => modal.classList.add('show'));

            if (modalId === 'settings-modal') {
                const targetTab = getSettingsTabFromModalId(id, tab);
                switchSettingsTab(targetTab);
                fillSettingsForms(targetTab);
            }
        }

        let confirmingDiscard = false;
        let formRevision = 0;
        async function closeModal(id) {
            const modalId = getSettingsModalId(id);
            const modal = document.getElementById(modalId);
            if (!modal) return;
            let discarded = false;
            if (modalId === 'settings-modal') {
                if (confirmingDiscard) return;
                if (!flushPendingSettings()) {
                    if (!window._settingsSaveFailed) return;
                    const revision = formRevision;
                    confirmingDiscard = true;
                    let choice;
                    try {
                        choice = await showCustomConfirm(
                            '有些修改没能保存。可以返回检查，也可以放弃未保存的修改并关闭。已保存的设置会保留，这次不会自动备份。',
                            '设置未保存', '返回检查', '放弃并关闭');
                    } finally { confirmingDiscard = false; }
                    if (choice !== 'alternate' || formRevision !== revision || !window._settingsSaveFailed) return;
                    if (!syncConfiguration()) return;
                    const saved = readLocalConfiguration();
                    clearTimeout(window._settingsSaveTimeout);
                    window._settingsSaveTimeout = null;
                    window._settingsSaveFailed = false;
                    window.shortcutSettingsDraft = {};
                    for (const [group, values] of Object.entries(saved)) Object.assign(window[group], values);
                    pendingSettingsPanels = null;
                    CanvasBus.emit(CanvasEvents.SETTINGS_REPLACED);
                    discarded = true;
                }
            }
            modal.classList.remove('show');
            setTimeout(() => { if (!modal.classList.contains('show')) modal.style.display = 'none'; }, 200);
            if (!discarded && modalId === 'settings-modal' && typeof gdriveRunAutoBackup === 'function') {
                window.cancelScheduledGDriveAutoBackup?.();
                gdriveRunAutoBackup(true);
            }
        }

        document.querySelectorAll('.modal-overlay').forEach(modal => {
            modal.addEventListener('mousedown', (e) => {
                if (e.target !== modal) return;
                
                if (modal.id === 'native-close-confirm-modal') {
                    if (typeof resolveNativeCloseConfirm === 'function') {
                        resolveNativeCloseConfirm('cancel');
                    } else {
                        closeModal(modal.id);
                    }
                    return;
                }
                if (modal.id === 'tab-close-confirm-modal') {
                    if (typeof resolveTabCloseConfirm === 'function') {
                        resolveTabCloseConfirm('cancel');
                    } else {
                        closeModal(modal.id);
                    }
                    return;
                }
                if (modal.id === 'global-confirm-modal') {
                    const cancelBtn = document.getElementById('global-confirm-cancel-btn');
                    if (cancelBtn) {
                        cancelBtn.click();
                    } else {
                        closeModal(modal.id);
                    }
                    return;
                }
                
                closeModal(modal.id);
            });
        });

        // === API 连接验证逻辑 ===
        async function testApiConnection() {
            if (!syncConfiguration()) return;
            checkServiceDraft('api');
            const apiType = document.getElementById('cfg-apitype').value;
            const globalKey = document.getElementById('cfg-apikey').value.trim();
            let baseUrl = document.getElementById('cfg-baseurl').value.trim();
            const testModel = document.getElementById('cfg-default-model').value || aiConfig.defaultModel;
            const enteredUrl = baseUrl;
            const current = () => document.getElementById('cfg-apitype').value === apiType &&
                document.getElementById('cfg-apikey').value.trim() === globalKey &&
                document.getElementById('cfg-baseurl').value.trim() === enteredUrl &&
                (document.getElementById('cfg-default-model').value || aiConfig.defaultModel) === testModel;
            // 验证的是正在编辑的连接。独立服务的模型不能替它通过验证。
            const modelConfig = getEffectiveApiConfig(testModel, { apiType, apiKey: globalKey, baseUrl });
            const sameService = modelConfig.apiKey === globalKey &&
                canUseGlobalModelKey(modelConfig.baseUrl, modelConfig.apiType, enteredUrl, apiType);
            const protocol = sameService ? modelConfig.apiType : apiType;
            if (sameService) baseUrl = modelConfig.baseUrl;
            const testKey = globalKey;
            if (!testKey) { showToast("请先填写要验证的 API KEY"); return; }
            if (!baseUrl) { showToast('请先填写要验证的接口地址'); return; }
            if (!baseUrl.startsWith('http')) baseUrl = 'https://' + baseUrl;
            if (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);

            showToast("正在验证 API 连接...");
            try {
                let endpoint;
                let headers = { 'Content-Type': 'application/json' };
                if (protocol === 'gemini') {
                    endpoint = normalizeMookoGeminiBaseUrl(baseUrl) || stripComflyApiPath(baseUrl);
                    if (!endpoint.endsWith('/v1beta')) endpoint += '/v1beta';
                    endpoint += '/models';
                    const urlLower = String(baseUrl || '').toLowerCase();
                    const isOfficial = urlLower.includes('googleapis.com') || urlLower.includes('google.dev') || !urlLower;
                    if (isOfficial) {
                        headers['x-goog-api-key'] = testKey;
                    } else {
                        headers.Authorization = `Bearer ${testKey}`;
                        headers['x-goog-api-key'] = testKey;
                    }
                } else {
                    endpoint = normalizeOpenAICompatBaseUrl(baseUrl);
                    endpoint += '/models';
                    headers.Authorization = `Bearer ${testKey}`;
                }

                let data = await fetchAIResult(endpoint, { method: 'GET', headers, timeoutMs: 30000 });
                if (!current()) return;
                if (data.error && protocol === 'gemini') {
                    headers = { 'Content-Type': 'application/json', 'x-goog-api-key': testKey };
                    data = await fetchAIResult(endpoint, { method: 'GET', headers, timeoutMs: 30000 });
                }
                
                if (data.error) {
                    throw new Error(data.error?.message || data.error);
                }
                const models = Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
                if (!current()) return;
                if (!Array.isArray(data.data) && !Array.isArray(data.models)) {
                    showToast('接口有响应，但没有返回可识别的模型列表', 'warning');
                    return;
                }
                showToast(models.length ? `连接成功，读取到 ${models.length} 个模型。点击“同步模型”可导入` : '连接成功，模型列表为空', 'success');
            } catch (err) {
                if (current()) showToast('连接验证失败，请检查接口地址、密钥和网络', 'warning');
            }
        }

        // === 模型分类标签管理 ===
        let currentSelectedModelCategories = new Set(['图片']);

        function renderModelCategoryTags(selectedList = null) {
            const container = document.getElementById('model-category-tag-list');
            if (!container) return;
            if (Array.isArray(selectedList)) {
                currentSelectedModelCategories = new Set(selectedList.map(c => String(c).trim()).filter(Boolean));
            }
            if (currentSelectedModelCategories.size === 0) {
                currentSelectedModelCategories.add('图片');
            }
            const allCategories = typeof getModelCategories === 'function' ? getModelCategories() : ['图片', '对话', 'Google / Gemini', 'OpenAI / GPT', 'Flux', '阿里千问', '字节豆包', 'Midjourney'];
            
            container.innerHTML = allCategories.map(cat => {
                const isSelected = currentSelectedModelCategories.has(cat);
                const isCore = cat === '图片' || cat === '对话';
                const removeBtn = isCore ? '' : `
                    <button type="button" class="model-cat-remove" title="删除分类「${escapeHtml(cat)}」" onclick="deleteModelCategory('${escapeHtml(cat)}', event)">
                        <svg viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                    </button>
                `;
                return `
                    <span class="model-cat-pill ${isSelected ? 'active' : ''}" data-category="${escapeHtml(cat)}" onclick="toggleModelCategoryTag('${escapeHtml(cat)}')">
                        <span class="model-cat-name">${escapeHtml(cat)}</span>
                        ${removeBtn}
                    </span>
                `;
            }).join('');
        }

        function toggleModelCategoryTag(category) {
            if (!category) return;
            if (currentSelectedModelCategories.has(category)) {
                currentSelectedModelCategories.delete(category);
            } else {
                currentSelectedModelCategories.add(category);
            }
            renderModelCategoryTags(Array.from(currentSelectedModelCategories));
        }

        async function deleteModelCategory(category, event) {
            if (event) event.stopPropagation();
            if (!syncConfiguration()) return;
            const revision = configRevision;
            const cleanCat = String(category || '').trim();
            if (!cleanCat || cleanCat === '图片' || cleanCat === '对话') {
                showToast('核心分类（图片/对话）不能删除');
                return;
            }
            const confirmed = typeof showCustomConfirm === 'function'
                ? await showCustomConfirm(`确定要删除分类「${cleanCat}」吗？\n（删除后该分类将从分类选择池中移除）`, '删除分类确认')
                : confirm(`确定要删除分类「${cleanCat}」吗？`);
            if (!confirmed || !await configurationUnchangedAfterDialog(revision)) return;

            let allCategories = typeof getModelCategories === 'function' ? getModelCategories() : [];
            allCategories = allCategories.filter(c => c !== cleanCat);
            if (typeof saveModelCategories === 'function') {
                if (!saveModelCategories(allCategories)) return false;
            }

            if (currentSelectedModelCategories.has(cleanCat)) {
                currentSelectedModelCategories.delete(cleanCat);
            }
            if (currentSelectedModelCategories.size === 0) {
                currentSelectedModelCategories.add('图片');
            }

            renderModelCategoryTags(Array.from(currentSelectedModelCategories));
            showToast(`✅ 已删除分类: ${cleanCat}`);
        }

        function addNewCategoryFromInput() {
            const input = document.getElementById('new-category-input');
            if (!input) return;
            const newCat = input.value.trim();
            if (!newCat) {
                showToast('请输入分类名称');
                return;
            }
            const existing = typeof getModelCategories === 'function' ? getModelCategories() : [];
            if (!existing.includes(newCat)) {
                existing.push(newCat);
                if (!saveModelCategories(existing)) return false;
            }
            currentSelectedModelCategories.add(newCat);
            input.value = '';
            renderModelCategoryTags(Array.from(currentSelectedModelCategories));
            showToast(`已添加分类: ${newCat}`);
        }

        // === 绘图模型参数设置管理 ===
        let currentSelectedDrawingParams = new Set(['ratio', 'size', 'count']);

        function renderDrawingParamTags(selectedList = null) {
            const container = document.getElementById('model-drawing-param-tag-list');
            if (!container) return;
            if (Array.isArray(selectedList)) {
                currentSelectedDrawingParams = new Set(selectedList.map(p => String(p).trim().toLowerCase()).filter(Boolean));
            }
            if (currentSelectedDrawingParams.size === 0) {
                currentSelectedDrawingParams = new Set(window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
            }
            const definitions = window.DRAWING_PARAM_DEFINITIONS || [
                { key: 'ratio', label: '比例', desc: '纵横比 (如 1:1, 16:9)' },
                { key: 'size', label: '尺寸', desc: '尺寸档位 (如 1K, 2K, 4K)' },
                { key: 'resolution', label: '分辨率', desc: '具体像素分辨率 (如 1024x1024)' },
                { key: 'count', label: '数量', desc: '单次生成图片张数' },
                { key: 'mode', label: '模式', desc: '异步/同步任务模式' },
                { key: 'quality', label: '质量', desc: '画质等级 (如 low, high)' },
                { key: 'format', label: '格式', desc: '输出格式 (PNG/JPG)' },
                { key: 'background', label: '背景', desc: '透明/不透明背景' },
                { key: 'thinking', label: '思考能力', desc: '思考能力 (关闭/轻度/中度/深度)' },
                { key: 'grounding', label: 'Google图文检索', desc: 'Google 图文检索 Grounding 开关' }
            ];

            container.innerHTML = definitions.map(def => {
                const isSelected = currentSelectedDrawingParams.has(def.key);
                return `
                    <span class="model-param-pill ${isSelected ? 'active' : ''}" data-param-key="${escapeHtml(def.key)}" title="${escapeHtml(def.desc || def.label)}" onclick="toggleDrawingParamTag('${escapeHtml(def.key)}')">
                        <span class="model-param-pill-check">
                            <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
                        </span>
                        <span class="model-param-name">${escapeHtml(def.label)}</span>
                    </span>
                `;
            }).join('');
        }

        function toggleDrawingParamTag(paramKey) {
            if (!paramKey) return;
            const key = String(paramKey).toLowerCase();
            if (currentSelectedDrawingParams.has(key)) {
                currentSelectedDrawingParams.delete(key);
            } else {
                // "比例、尺寸" 与 "分辨率" 二选一互斥联动
                if (key === 'resolution') {
                    currentSelectedDrawingParams.delete('ratio');
                    currentSelectedDrawingParams.delete('size');
                } else if (key === 'ratio' || key === 'size') {
                    currentSelectedDrawingParams.delete('resolution');
                }
                currentSelectedDrawingParams.add(key);
            }
            renderDrawingParamTags(Array.from(currentSelectedDrawingParams));
        }

        // === 模型列表多选与批量操作管理 ===
        window.selectedModelRefs = new Set();

        function updateBatchActionBar(totalCount, selectedCount) {
            const selectAllCheckbox = document.getElementById('model-select-all');
            const countEl = document.getElementById('model-selected-count');
            const batchBar = document.getElementById('model-batch-actions');
            
            if (selectAllCheckbox) {
                selectAllCheckbox.checked = totalCount > 0 && selectedCount === totalCount;
                selectAllCheckbox.indeterminate = selectedCount > 0 && selectedCount < totalCount;
            }
            if (countEl) {
                if (selectedCount > 0) {
                    countEl.textContent = `已选 ${selectedCount} / ${totalCount} 项`;
                    countEl.style.display = 'inline-block';
                } else {
                    countEl.style.display = 'none';
                }
            }
            if (batchBar) {
                batchBar.style.display = selectedCount > 0 ? 'inline-flex' : 'none';
            }
        }

        window.toggleSelectAllModels = function(checked) {
            const searchInput = document.getElementById('model-list-search');
            const searchKw = searchInput ? searchInput.value.trim().toLowerCase() : '';
            const allModels = typeof getAllModels === 'function' ? getAllModels() : [];
            const filtered = allModels.filter(m => {
                if (!searchKw) return true;
                const matchNote = String(m.note || '').toLowerCase().includes(searchKw);
                const matchName = String(m.name || '').toLowerCase().includes(searchKw);
                const matchModelId = String(m.modelId || '').toLowerCase().includes(searchKw);
                const matchSource = String(m.source || '').toLowerCase().includes(searchKw);
                const matchCats = Array.isArray(m.categories) && m.categories.some(c => String(c).toLowerCase().includes(searchKw));
                return matchNote || matchName || matchModelId || matchSource || matchCats;
            });

            if (checked) {
                filtered.forEach(m => {
                    const ref = typeof getCustomModelRef === 'function' ? getCustomModelRef(m) : (m.uid || m.id);
                    if (ref) window.selectedModelRefs.add(ref);
                });
            } else {
                filtered.forEach(m => {
                    const ref = typeof getCustomModelRef === 'function' ? getCustomModelRef(m) : (m.uid || m.id);
                    if (ref) window.selectedModelRefs.delete(ref);
                });
            }
            renderCustomModelList();
        };

        window.toggleModelItemSelection = function(ref, event) {
            if (event) event.stopPropagation();
            if (!ref) return;
            if (window.selectedModelRefs.has(ref)) {
                window.selectedModelRefs.delete(ref);
            } else {
                window.selectedModelRefs.add(ref);
            }
            renderCustomModelList();
        };

        // 仅在当前表单或确认期间比较选中项，普通编辑不会更新整份配置的版本。
        function snapshotModelTargets(selected, models = getCustomModels()) {
            return JSON.stringify(models.filter(model => model && selected.has(getCustomModelRefFromItem(model))));
        }

        function captureModelBatch() {
            const revision = configRevision;
            const selected = new Set(window.selectedModelRefs);
            const targetRefs = Array.from(selected);
            const before = snapshotModelTargets(selected);
            return {
                targetRefs,
                count: selected.size,
                async isCurrent() {
                    if (!await configurationUnchangedAfterDialog(revision)) return false;
                    if (selected.size === window.selectedModelRefs.size &&
                        targetRefs.every(ref => window.selectedModelRefs.has(ref)) && before === snapshotModelTargets(selected)) return true;
                    showToast('选中的模型已发生变化，已取消本次操作');
                    return false;
                }
            };
        }

        window.batchDeleteModels = async function() {
            if (!syncConfiguration()) return;
            const batch = captureModelBatch();
            const { targetRefs, count } = batch;
            if (count === 0) {
                showToast('请先勾选要删除的模型');
                return;
            }
            const confirmed = typeof showCustomConfirm === 'function'
                ? await showCustomConfirm(`确定要批量删除选中的 ${count} 个模型吗？`, '批量删除确认')
                : confirm(`确定要批量删除选中的 ${count} 个模型吗？`);
            if (!confirmed || !await batch.isCurrent()) return;

            let models = getCustomModels();
            models = models.filter(m => !targetRefs.includes(getCustomModelRefFromItem(m)));
            const nextCache = Array.isArray(window.API_MODELS)
                ? window.API_MODELS.filter(m => !targetRefs.includes(m.id) && !targetRefs.includes(m.modelId))
                : null;
            const records = [[configListKeys.customModels, models]];
            if (nextCache) records.push(['cached_api_models', nextCache]);
            if (!saveConfigurationRecords(records)) return false;
            if (nextCache) window.API_MODELS = nextCache;

            window.selectedModelRefs.clear();
            refreshModelViews();
            showToast(`✅ 已成功批量删除 ${count} 个模型`);
        };

        window.batchEditCategories = async function() {
            if (!syncConfiguration()) return;
            const batch = captureModelBatch();
            const { targetRefs, count } = batch;
            if (count === 0) {
                showToast('请先勾选要修改分类的模型');
                return;
            }
            const input = prompt(`为选中的 ${count} 个模型设置分类（多个分类请用逗号或空格隔开，例如：图片, Flux, 二次元）：`);
            if (input === null || !await batch.isCurrent()) return;
            const newCats = input.split(/[,，/| ]+/).map(c => c.trim()).filter(Boolean);
            if (newCats.length === 0) {
                showToast('分类名称不能为空');
                return;
            }

            let customModels = getCustomModels();
            const allModels = typeof getAllModels === 'function' ? getAllModels() : [];
            
            targetRefs.forEach(ref => {
                let modelIndex = customModels.findIndex(m => getCustomModelRefFromItem(m) === ref);
                let model = modelIndex >= 0 ? customModels[modelIndex] : allModels.find(m => m.id === ref || getCustomModelRefFromItem(m) === ref);
                if (model) {
                    const mergedCats = Array.from(new Set([...(model.categories || []), ...newCats]));
                    const group = mergedCats.find(c => c !== '图片' && c !== '对话') || model.group || '自定义';
                    const type = mergedCats.includes('图片') ? 'image' : 'chat';
                    const nextModel = { ...model, categories: mergedCats, group, type };
                    if (modelIndex >= 0) {
                        customModels[modelIndex] = nextModel;
                    } else {
                        customModels.push(nextModel);
                    }
                }
            });
            const updatedAllCats = Array.from(new Set([...getModelCategories(), ...newCats]));
            if (!saveConfigurationRecords([[configListKeys.customModels, customModels], ['ai_model_categories', updatedAllCats]])) return false;

            refreshModelViews();
            showToast(`✅ 已为选中的 ${count} 个模型同步更新分类`);
        };

        window.batchEditSource = async function() {
            if (!syncConfiguration()) return;
            const batch = captureModelBatch();
            const { targetRefs, count } = batch;
            if (count === 0) {
                showToast('请先勾选要修改来源的模型');
                return;
            }
            const newSource = prompt(`请输入新的来源渠道名称（例如：apilio、comfly、自定义）：`);
            if (newSource === null || !await batch.isCurrent()) return;
            const cleanSource = newSource.trim();
            if (!cleanSource) {
                showToast('来源名称不能为空');
                return;
            }

            let customModels = getCustomModels();
            const allModels = typeof getAllModels === 'function' ? getAllModels() : [];
            
            targetRefs.forEach(ref => {
                let modelIndex = customModels.findIndex(m => getCustomModelRefFromItem(m) === ref);
                let model = modelIndex >= 0 ? customModels[modelIndex] : allModels.find(m => m.id === ref || getCustomModelRefFromItem(m) === ref);
                if (model) {
                    const nextModel = { ...model, source: cleanSource };
                    if (modelIndex >= 0) {
                        customModels[modelIndex] = nextModel;
                    } else {
                        customModels.push(nextModel);
                    }
                }
            });
            if (!saveCustomModels(customModels)) return false;

            refreshModelViews();
            showToast(`✅ 已将选中的 ${count} 个模型来源更新为「${cleanSource}」`);
        };

        window.batchEditDrawingParams = async function() {
            if (!syncConfiguration()) return;
            const batch = captureModelBatch();
            const { targetRefs, count } = batch;
            if (count === 0) {
                showToast('请先勾选要修改绘图参数的模型');
                return;
            }
            const input = prompt(`为选中的 ${count} 个模型设置启用的绘图参数（多个参数请用逗号或空格隔开）：\n可选参数：比例, 尺寸, 分辨率, 数量, 模式, 质量, 格式, 背景\n注意：“比例/尺寸” 与 “分辨率” 互斥`, '比例, 尺寸, 数量');
            if (input === null || !await batch.isCurrent()) return;
            const trimmed = input.trim();
            if (!trimmed) {
                showToast('参数设置不能为空');
                return;
            }

            const paramMapping = {
                '比例': 'ratio', 'ratio': 'ratio', 'aspectratio': 'ratio',
                '尺寸': 'size', 'size': 'size', 'imagesize': 'size',
                '分辨率': 'resolution', 'resolution': 'resolution', 'res': 'resolution',
                '数量': 'count', 'count': 'count', 'imagecount': 'count', 'n': 'count',
                '模式': 'mode', 'mode': 'mode', 'generationmode': 'mode',
                '质量': 'quality', 'quality': 'quality', 'imagequality': 'quality',
                '格式': 'format', 'format': 'format', 'imageformat': 'format',
                '背景': 'background', 'background': 'background', 'imagebackground': 'background', 'bg': 'background'
            };

            const tokens = trimmed.split(/[,，/| ]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
            const validKeys = window.DRAWING_PARAM_KEYS || ['ratio', 'size', 'resolution', 'count', 'mode', 'quality', 'format', 'background'];
            let selectedKeys = tokens.map(t => paramMapping[t] || t).filter(k => validKeys.includes(k));
            if (selectedKeys.length === 0) {
                showToast('未识别到有效参数名称');
                return;
            }
            selectedKeys = typeof normalizeDrawingParams === 'function' ? normalizeDrawingParams(selectedKeys) : selectedKeys;

            let customModels = getCustomModels();
            const allModels = typeof getAllModels === 'function' ? getAllModels() : [];
            
            targetRefs.forEach(ref => {
                let modelIndex = customModels.findIndex(m => getCustomModelRefFromItem(m) === ref);
                let model = modelIndex >= 0 ? customModels[modelIndex] : allModels.find(m => m.id === ref || getCustomModelRefFromItem(m) === ref);
                if (model) {
                    const nextModel = { ...model, drawingParams: selectedKeys };
                    if (modelIndex >= 0) {
                        customModels[modelIndex] = nextModel;
                    } else {
                        customModels.push(nextModel);
                    }
                }
            });
            if (!saveCustomModels(customModels)) return false;

            refreshModelViews();
            showToast(`✅ 已为选中的 ${count} 个模型更新绘图参数`);
        };

        // === 模型分类快速筛选与视图联动 ===
        window.currentModelCategoryFilter = 'all';

        function renderModelCategoryFilterBar() {
            const bar = document.getElementById('model-category-filter-bar');
            if (!bar) return;
            const allModels = typeof getAllModels === 'function' ? getAllModels() : [];
            const allCategories = typeof getModelCategories === 'function' ? getModelCategories() : ['图片', '对话'];
            
            const totalCount = allModels.length;
            const imageCount = allModels.filter(m => typeof isModelMatchUsage === 'function' ? isModelMatchUsage(m, 'image') : (Array.isArray(m.categories) && m.categories.includes('图片'))).length;
            const chatCount = allModels.filter(m => typeof isModelMatchUsage === 'function' ? isModelMatchUsage(m, 'chat') : (Array.isArray(m.categories) && m.categories.includes('对话'))).length;
            
            const categoryStats = new Map();
            categoryStats.set('all', { name: '全部', count: totalCount, icon: '' });
            categoryStats.set('图片', { name: '图片', count: imageCount, icon: '🎨' });
            categoryStats.set('对话', { name: '对话', count: chatCount, icon: '💬' });
            
            allCategories.forEach(cat => {
                if (cat === '图片' || cat === '对话') return;
                const count = allModels.filter(m => {
                    const cats = Array.isArray(m.categories) ? m.categories : [];
                    return cats.includes(cat);
                }).length;
                if (count > 0 || cat) {
                    categoryStats.set(cat, { name: cat, count, icon: '' });
                }
            });

            bar.innerHTML = Array.from(categoryStats.entries()).map(([key, stat]) => {
                const isActive = window.currentModelCategoryFilter === key;
                const iconPrefix = stat.icon ? `${stat.icon} ` : '';
                return `
                    <button type="button" class="model-cat-filter-pill ${isActive ? 'active' : ''}" onclick="selectModelCategoryFilter('${escapeHtml(key)}')">
                        <span>${iconPrefix}${escapeHtml(stat.name)}</span>
                        <span class="filter-count">${stat.count}</span>
                    </button>
                `;
            }).join('');
        }

        window.selectModelCategoryFilter = function(categoryKey) {
            window.currentModelCategoryFilter = categoryKey || 'all';
            renderModelCategoryFilterBar();
            renderCustomModelList();
        };

        // === 可折叠表单与渐进式高级配置控制 ===
        window.toggleCustomModelForm = function(forceOpen) {
            const collapsible = document.getElementById('model-form-collapsible');
            const toggleBtn = document.getElementById('btn-toggle-model-form');
            const toggleText = document.getElementById('toggle-model-form-text');
            if (!collapsible) return;
            
            const willOpen = typeof forceOpen === 'boolean' ? forceOpen : collapsible.classList.contains('collapsed');
            
            if (willOpen) {
                collapsible.classList.remove('collapsed');
                if (toggleBtn) toggleBtn.classList.add('is-open');
                if (toggleText) toggleText.textContent = '收起表单';
            } else {
                collapsible.classList.add('collapsed');
                if (toggleBtn) toggleBtn.classList.remove('is-open');
                if (toggleText) toggleText.textContent = '添加模型';
                resetCustomModelForm();
            }
        };

        window.toggleModelAdvancedSettings = function(forceOpen) {
            const panel = document.getElementById('model-advanced-panel');
            const toggleBar = document.querySelector('.model-advanced-toggle-bar');
            if (!panel) return;
            const willOpen = typeof forceOpen === 'boolean' ? forceOpen : panel.classList.contains('collapsed');
            if (willOpen) {
                panel.classList.remove('collapsed');
                if (toggleBar) toggleBar.classList.add('expanded');
            } else {
                panel.classList.add('collapsed');
                if (toggleBar) toggleBar.classList.remove('expanded');
            }
        };

        function renderCustomModelList() {
            const list = document.getElementById('custom-model-list');
            if (!list) return;
            const searchInput = document.getElementById('model-list-search');
            const searchKw = searchInput ? searchInput.value.trim().toLowerCase() : '';
            const catFilter = window.currentModelCategoryFilter || 'all';
            
            const allModels = typeof getAllModels === 'function' ? getAllModels() : [];
            if (allModels.length === 0) {
                list.innerHTML = '<div style="color:#94a3b8; font-size:12px; text-align:center; padding:16px;">暂无模型数据</div>';
                updateBatchActionBar(0, 0);
                return;
            }

            const filtered = allModels.filter(m => {
                // 1. 分类筛选
                if (catFilter !== 'all') {
                    if (catFilter === '图片') {
                        const matchImage = typeof isModelMatchUsage === 'function' ? isModelMatchUsage(m, 'image') : (Array.isArray(m.categories) && m.categories.includes('图片'));
                        if (!matchImage) return false;
                    } else if (catFilter === '对话') {
                        const matchChat = typeof isModelMatchUsage === 'function' ? isModelMatchUsage(m, 'chat') : (Array.isArray(m.categories) && m.categories.includes('对话'));
                        if (!matchChat) return false;
                    } else {
                        const cats = Array.isArray(m.categories) ? m.categories : [];
                        if (!cats.includes(catFilter)) return false;
                    }
                }
                // 2. 搜索框关键词过滤
                if (!searchKw) return true;
                const matchNote = String(m.note || '').toLowerCase().includes(searchKw);
                const matchName = String(m.name || '').toLowerCase().includes(searchKw);
                const matchModelId = String(m.modelId || '').toLowerCase().includes(searchKw);
                const matchSource = String(m.source || '').toLowerCase().includes(searchKw);
                const matchCats = Array.isArray(m.categories) && m.categories.some(c => String(c).toLowerCase().includes(searchKw));
                return matchNote || matchName || matchModelId || matchSource || matchCats;
            });

            const visibleCount = filtered.length;
            const selectedInVisibleCount = filtered.filter(m => {
                const ref = typeof getCustomModelRef === 'function' ? getCustomModelRef(m) : (m.uid || m.id);
                return window.selectedModelRefs.has(ref);
            }).length;
            updateBatchActionBar(visibleCount, selectedInVisibleCount);

            if (visibleCount === 0) {
                const filterHint = catFilter !== 'all' ? `在「${escapeHtml(catFilter)}」分类下` : '';
                list.innerHTML = `<div style="color:#94a3b8; font-size:12px; text-align:center; padding:20px;">${filterHint}无匹配的模型</div>`;
                return;
            }

            list.innerHTML = '';
            filtered.forEach(m => {
                const item = document.createElement('div');
                const modelId = typeof getCustomModelRealId === 'function' ? getCustomModelRealId(m) : (m.modelId || m.id || '');
                const modelRef = typeof getCustomModelRef === 'function' ? getCustomModelRef(m) : (m.uid || m.id || '');
                const isSelected = window.selectedModelRefs.has(modelRef);
                item.className = `custom-model-item ${isSelected ? 'selected' : ''}`;
                
                const apiTypeLabel = m.apiType === 'gemini' ? 'Gemini' : 'OpenAI';
                const displayName = typeof getModelDisplayName === 'function' ? getModelDisplayName(m) : (m.note || m.name || modelId);
                const sourceLabel = m.source || '自定义';
                const categories = Array.isArray(m.categories) ? m.categories : (typeof normalizeCategories === 'function' ? normalizeCategories(m.categories, m.type, m.group) : [m.type === 'image' ? '图片' : '对话']);
                
                const keyBadge = m.apiKey ? `<span style="color:#10b981; font-size:10px; font-weight:600; background:rgba(16,185,129,0.1); padding:1px 5px; border-radius:3px;" title="已配置独立 API KEY">KEY</span>` : '';
                const baseBadge = m.baseUrl ? `<span style="color:#2563eb; font-size:10px; font-weight:600; background:rgba(37,99,235,0.1); padding:1px 5px; border-radius:3px;" title="${escapeHtml(m.baseUrl)}">URL</span>` : '';
                
                const catBadges = categories.map(cat => {
                    const extraClass = cat === '图片' ? 'is-image' : (cat === '对话' ? 'is-chat' : '');
                    return `<span class="model-cat-badge ${extraClass}">${escapeHtml(cat)}</span>`;
                }).join('');

                const hasSeparateAlias = displayName && displayName !== modelId;

                item.innerHTML = `
                    <div class="model-item-checkbox" onclick="event.stopPropagation()">
                        <input type="checkbox" ${isSelected ? 'checked' : ''} onchange="toggleModelItemSelection('${escapeHtml(modelRef)}', event)">
                    </div>
                    <div class="model-item-main" onclick="toggleModelItemSelection('${escapeHtml(modelRef)}', event)">
                        <div class="model-item-top-row">
                            <span class="model-item-title">${escapeHtml(displayName || modelId)}</span>
                            <span class="ms-source-badge" title="来源渠道: ${escapeHtml(sourceLabel)}">${escapeHtml(sourceLabel)}</span>
                            ${keyBadge}${baseBadge}
                        </div>
                        ${hasSeparateAlias ? `<div class="model-item-id">${escapeHtml(modelId)}</div>` : ''}
                        <div class="model-item-bottom-row">
                            ${catBadges}
                            <span class="model-item-apitype-tag">${escapeHtml(apiTypeLabel)}</span>
                        </div>
                    </div>
                    <div class="model-item-actions">
                        <button type="button" class="btn btn-cancel model-item-btn" data-model-ref="${escapeHtml(modelRef)}" onclick="editCustomModel(this.dataset.modelRef)" title="编辑模型配置">
                            <svg class="svg-icon" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                            <span>编辑</span>
                        </button>
                        <button type="button" class="btn btn-danger model-item-btn" data-model-ref="${escapeHtml(modelRef)}" onclick="deleteCustomModel(this.dataset.modelRef)" title="删除模型">
                            <svg class="svg-icon" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
                            <span>删除</span>
                        </button>
                    </div>
                `;
                list.appendChild(item);
            });
        }

        function createCustomModelUid(models) {
            const existingRefs = new Set((models || []).map(m => typeof getCustomModelRef === 'function' ? getCustomModelRef(m) : (m.uid || m.id || '')));
            let uid = '';
            do {
                uid = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
            } while (existingRefs.has(uid));
            return uid;
        }

        function getCustomModelRefFromItem(model) {
            return typeof getCustomModelRef === 'function' ? getCustomModelRef(model) : (model?.uid || model?.id || '');
        }

        function getCustomModelRealIdFromItem(model) {
            return typeof getCustomModelRealId === 'function' ? getCustomModelRealId(model) : (model?.modelId || model?.id || '');
        }

        let editingModelSnapshot = null;

        function resetCustomModelForm() {
            editingModelSnapshot = null;
            const idInput = document.getElementById('new-model-id');
            const noteInput = document.getElementById('new-model-note');
            const sourceInput = document.getElementById('new-model-source');
            const keyInput = document.getElementById('new-model-key');
            const baseUrlInput = document.getElementById('new-model-baseurl');
            const apiTypeInput = document.getElementById('new-model-apitype');
            const editingInput = document.getElementById('editing-model-id');
            const submitBtn = document.getElementById('custom-model-submit-btn');
            const modeTitle = document.getElementById('model-form-mode-title');
            if (idInput) idInput.value = '';
            if (noteInput) {
                noteInput.value = '';
                noteInput.placeholder = '例如: Nano Banana 2';
            }
            if (sourceInput) sourceInput.value = '';
            if (keyInput) keyInput.value = '';
            if (baseUrlInput) baseUrlInput.value = '';
            if (apiTypeInput) {
                apiTypeInput.value = 'openai';
                if (typeof syncCustomSelect === 'function') syncCustomSelect(apiTypeInput);
            }
            checkServiceDraft('model', true);
            if (editingInput) editingInput.value = '';
            if (submitBtn) submitBtn.textContent = '添加模型';
            if (modeTitle) modeTitle.textContent = '✨ 添加自定义模型';
            renderModelCategoryTags(['图片']);
            renderDrawingParamTags(['ratio', 'size', 'count']);
            toggleModelAdvancedSettings(false);
        }

        function refreshModelViews() {
            renderModelCategoryFilterBar();
            renderCustomModelList();
            const defModelSelect = document.getElementById('cfg-default-model');
            if (defModelSelect) {
                defModelSelect.innerHTML = generateModelSelectHTML(aiConfig.defaultModel);
                if (typeof syncCustomSelect === 'function') {
                    syncCustomSelect(defModelSelect);
                }
            }
            markAllNodesDirty();
            renderNodes();
        }

        function saveCustomModelForm() {
            if (!syncConfiguration()) return false;
            const idInput = document.getElementById('new-model-id');
            const noteInput = document.getElementById('new-model-note');
            const sourceInput = document.getElementById('new-model-source');
            const keyInput = document.getElementById('new-model-key');
            const baseUrlInput = document.getElementById('new-model-baseurl');
            const apiTypeInput = document.getElementById('new-model-apitype');
            const editingInput = document.getElementById('editing-model-id');
            
            const modelId = idInput.value.trim();
            const name = modelId;
            const defaultAlias = (window.SYSTEM_MODEL_ALIASES && window.SYSTEM_MODEL_ALIASES[modelId]) || '';
            const note = noteInput && noteInput.value.trim() ? noteInput.value.trim() : defaultAlias;
            let source = sourceInput ? sourceInput.value.trim() : '';
            if (!source) {
                source = (baseUrlInput && baseUrlInput.value.trim()) 
                    ? (typeof inferModelSource === 'function' ? inferModelSource(baseUrlInput.value.trim(), '自定义') : '自定义')
                    : '自定义';
            }
            checkServiceDraft('model');
            const apiKey = keyInput.value.trim();
            const baseUrl = baseUrlInput.value.trim();
            if (apiKey && !baseUrl) { showToast('请为独立密钥填写服务地址'); return; }
            const apiType = apiTypeInput.value || 'openai';
            const editingId = editingInput ? editingInput.value.trim() : '';

            if(!modelId) { showToast('请填写模型请求名称'); return; }
            
            const categories = Array.from(currentSelectedModelCategories);
            if (categories.length === 0) {
                categories.push(typeof inferModelType === 'function' && inferModelType(modelId, 'chat') === 'image' ? '图片' : '对话');
            }
            const group = categories.find(c => c !== '图片' && c !== '对话') || (typeof inferModelGroup === 'function' ? inferModelGroup(modelId, '自定义') : '自定义');
            const type = categories.includes('图片') ? 'image' : 'chat';
            const drawingParams = typeof normalizeDrawingParams === 'function'
                ? normalizeDrawingParams(Array.from(currentSelectedDrawingParams), modelId)
                : Array.from(currentSelectedDrawingParams);
            
            const models = getCustomModels();
            let nextRef = editingId;
            if (editingId) {
                if (editingModelSnapshot !== snapshotModelTargets(new Set([editingId]), models)) {
                    showToast('该模型已被修改或删除，请重新打开模型核对后再保存');
                    return false;
                }
                const modelIndex = models.findIndex(m => getCustomModelRefFromItem(m) === editingId);
                const previousModel = modelIndex >= 0 ? models[modelIndex] : (getAllModels().find(m => m.id === editingId) || {});
                const uid = previousModel.uid || (modelIndex >= 0 ? editingId : createCustomModelUid(models));
                nextRef = uid;
                const nextModel = { id: modelId, modelId, uid, name, note, source, categories, group, drawingParams, type, apiType, apiKey, baseUrl };
                
                if (modelIndex >= 0) {
                    models[modelIndex] = nextModel;
                } else {
                    models.push(nextModel);
                }
            } else {
                const uid = createCustomModelUid(models);
                const nextModel = { id: modelId, modelId, uid, name, note, source, categories, group, drawingParams, type, apiType, apiKey, baseUrl };
                models.push(nextModel);
            }
            if (editingId && editingId !== nextRef) {
                const lastParams = { ...getLastAIParams() };
                if (lastParams.model === editingId) lastParams.model = nextRef;
                if (lastParams.reverseModel === editingId) lastParams.reverseModel = nextRef;
                const favs = getFavoriteModels().map(ref => ref === editingId ? nextRef : ref);
                const fields = [];
                if (aiConfig.defaultModel === editingId) fields.push([AI_CONFIG_STORAGE_KEYS.defaultModel, nextRef]);
                if (localStorage.getItem('ai_model') === editingId) fields.push(['ai_model', nextRef]);
                if (!saveConfigurationRecords([[configListKeys.customModels, models],
                    ['ai_last_params', lastParams], [configListKeys.favoriteModels, [...new Set(favs)]]], fields)) return false;
                if (aiConfig.defaultModel === editingId) aiConfig.defaultModel = nextRef;
                state.nodes.forEach(node => {
                    if (node.model === editingId) node.model = nextRef;
                    if (node.reverseModel === editingId) node.reverseModel = nextRef;
                });
            } else if (!saveCustomModels(models)) return false;
            
            resetCustomModelForm();
            toggleCustomModelForm(false);
            showToast(editingId ? '模型配置已更新' : '模型添加成功');
            refreshModelViews();
        }

        function editCustomModel(id) {
            if (!syncConfiguration()) return;
            const all = typeof getAllModels === 'function' ? getAllModels() : [];
            const model = all.find(m => getCustomModelRefFromItem(m) === id || m.id === id);
            if (!model) return;
            
            // 展开添加/编辑表单
            toggleCustomModelForm(true);

            const idInput = document.getElementById('new-model-id');
            const noteInput = document.getElementById('new-model-note');
            const sourceInput = document.getElementById('new-model-source');
            const keyInput = document.getElementById('new-model-key');
            const baseUrlInput = document.getElementById('new-model-baseurl');
            const apiTypeInput = document.getElementById('new-model-apitype');
            const editingInput = document.getElementById('editing-model-id');
            const submitBtn = document.getElementById('custom-model-submit-btn');
            const modeTitle = document.getElementById('model-form-mode-title');
            
            const displayName = typeof getModelDisplayName === 'function' ? getModelDisplayName(model) : (model.note || model.name || id);
            if (modeTitle) modeTitle.textContent = `✏️ 正在编辑：${displayName}`;

            if (idInput) idInput.value = getCustomModelRealIdFromItem(model) || '';
            if (noteInput) noteInput.value = model.note || '';
            if (sourceInput) sourceInput.value = model.source || '';
            if (keyInput) {
                keyInput.value = model.apiKey || '';
                if (model.apiKey && !model.baseUrl) showToast('旧模型的独立密钥没有绑定服务，请填写地址并重新输入密钥');
            }
            if (baseUrlInput) baseUrlInput.value = model.baseUrl || '';
            if (apiTypeInput) {
                apiTypeInput.value = model.apiType || 'openai';
                if (typeof syncCustomSelect === 'function') syncCustomSelect(apiTypeInput);
            }
            checkServiceDraft('model', true);
            if (editingInput) editingInput.value = getCustomModelRefFromItem(model) || '';
            editingModelSnapshot = snapshotModelTargets(new Set([id]));
            if (submitBtn) submitBtn.textContent = '保存修改';
            
            const cats = Array.isArray(model.categories) ? model.categories : (typeof normalizeCategories === 'function' ? normalizeCategories(model.categories, model.type, model.group) : [model.type === 'image' ? '图片' : '对话']);
            renderModelCategoryTags(cats);

            const drawingParams = typeof normalizeDrawingParams === 'function'
                ? normalizeDrawingParams(model.drawingParams, model.modelId || model.id)
                : (model.drawingParams || ['ratio', 'size', 'count']);
            renderDrawingParamTags(drawingParams);

            // 若配置了独立 Key / Base URL / 或特殊协议，自动展开高级参数面板，否则默认收起
            if (model.apiKey || model.baseUrl || model.apiType === 'gemini') {
                toggleModelAdvancedSettings(true);
            } else {
                toggleModelAdvancedSettings(false);
            }

            // 平滑滚动到表单卡片
            const formCard = document.getElementById('model-form-collapsible');
            if (formCard) formCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }

        function cancelCustomModelEdit() {
            resetCustomModelForm();
            toggleCustomModelForm(false);
        }

        window.deleteCustomModel = function(id) {
            let models = getCustomModels();
            const exists = models.some(m => getCustomModelRefFromItem(m) === id);
            if (exists) {
                models = models.filter(m => getCustomModelRefFromItem(m) !== id);
                if (!saveCustomModels(models)) return false;
            } else if (Array.isArray(window.API_MODELS)) {
                const remaining = window.API_MODELS.filter(m => m.id !== id && m.modelId !== id);
                if (!saveConfigurationRecords([['cached_api_models', remaining]])) return false;
                window.API_MODELS = remaining;
            }
            const editingInput = document.getElementById('editing-model-id');
            if (editingInput && editingInput.value === id) resetCustomModelForm();
            refreshModelViews();
            showToast('已移除模型');
        };

        function readServiceSettings() {
            return {
                ...aiConfig, ...readApiFormValues(),
                newApiUserId: document.getElementById('cfg-new-api-user-id')?.value.trim() || '',
                newApiSystemToken: document.getElementById('cfg-new-api-system-token')?.value.trim() || ''
            };
        }

        function saveApiSettings(options) {
            if (!syncConfiguration()) return false;
            options = options || {};
            const next = readServiceSettings();
            try { persistAiConfigValues(next); }
            catch (error) { showToast(error.message); return false; }
            Object.assign(aiConfig, next);
            if (!options.offline && typeof window.fetchUserBalance === 'function') {
                window.fetchUserBalance(false);
            }
            
            if (options.close !== false) closeModal('settings-modal');
            if (options.toast !== false) showToast('接口配置已保存');
            if (options.syncModels !== false) fetchApiModels(false);
        }

        function flushPendingSettings() {
            if (!syncConfiguration()) return false;
            if (!window._settingsSaveTimeout && !window._settingsSaveFailed) return true;
            return saveSettings({ realtime: true, offline: true }) !== false;
        }

        function saveSettingsBeforeLeaving() {
            if (!window._settingsSaveTimeout && !window._settingsSaveFailed) return;
            saveSettings({ realtime: true, offline: true, leaving: true });
        }

        window.addEventListener('beforeunload', saveSettingsBeforeLeaving);
        window.addEventListener('pagehide', saveSettingsBeforeLeaving);

        function saveSettings(options = {}) {
            if (!syncConfiguration()) return false;
            pendingSettingsPanels?.();
            clearTimeout(window._settingsSaveTimeout);
            window._settingsSaveTimeout = null;
            if (typeof hasShortcutDuplicates === 'function' && hasShortcutDuplicates()) {
                if (typeof updateShortcutDuplicateState === 'function') updateShortcutDuplicateState();
            }
            // 同一轮表单只提交一次。失败时保留表单，下一次关闭、备份或导出前重试。
            window._settingsSaveFailed = true;
            const next = readServiceSettings();
            const changes = apiSettingChanges(next);
            if (!readStorageSettingsFromForm()) return false;
            addStorageSettingChanges(changes);
            const draft = { ...window.appSettings };
            const previous = readAppSettingsFromForm({ deferDisplay: true, target: draft });
            if (!commitAppSettings(changes, draft)) {
                const saved = readLocalConfiguration();
                Object.assign(aiConfig, saved.aiConfig);
                Object.assign(storageConfig, saved.storageConfig);
                return false;
            }
            window._settingsSaveFailed = false;
            Object.assign(aiConfig, next);
            if (options.leaving) return true;
            refreshAppSettingsView(previous);
            if (!options.offline) refreshSettingsView(() => window.fetchUserBalance?.(false));
            CanvasBus.emit(CanvasEvents.STORAGE_SETTINGS_SAVED);
            refreshSettingsView(() => window.applyCustomFonts?.());
            refreshSettingsView(() => appSettings.generationNotifications ? requestGenerationNotificationPermission() : clearWebTabAttention());
            for (const name of ['renderNodes', 'requestRenderNavigatorUpdate', 'updateCanvasVersionDisplay']) {
                refreshSettingsView(() => window[name]?.());
            }
            return true;
        }

        // 实时保存设置逻辑
        const settingsModal = document.getElementById('settings-modal');
        if (settingsModal) {
            for (const name of Object.keys(serviceForms)) checkServiceDraft(name, true);
            const guardDraft = event => {
                for (const [name, form] of Object.entries(serviceForms)) {
                    if (event.target.id === form.address || event.target.id === form.protocol) checkServiceDraft(name);
                }
            };
            settingsModal.addEventListener('input', guardDraft, true);
            settingsModal.addEventListener('change', guardDraft, true);
            const handleAutoSave = (e) => {
                if (e.target.closest('[data-settings-panel="agent"]')) return;
                if (e.target.id === 'cfg-operation-logging') {
                    if (e.type === 'change' && !commitAppPreference('operationLogging', e.target.checked)) {
                        e.target.checked = appSettings.operationLogging !== false;
                    }
                    return;
                }
                formRevision++;
                if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) {
                    if (e.target.closest('#custom-model-list') || e.target.closest('#api-memory-list') || e.target.closest('[data-settings-panel="mcp"]')) return;
                    if (['new-model-id', 'new-model-note', 'new-model-key', 'new-model-baseurl', 'new-model-apitype', 'api-memory-name', 'cfg-mcp-enabled', 'cfg-mcp-port', 'cfg-mcp-allow-eval'].includes(e.target.id)) return;
                    
                    if (!e.target.value && ['cfg-apikey', 'cfg-new-api-system-token', 'cfg-webdav-pass',
                        'cfg-imgbb-apikey', 'cfg-comfly-apikey'].includes(e.target.id)) {
                        saveSettings({ realtime: true, offline: true });
                    } else if (e.target.type === 'text' || e.target.type === 'password' || e.target.type === 'number') {
                        clearTimeout(window._settingsSaveTimeout);
                        window._settingsSaveTimeout = setTimeout(() => saveSettings({ realtime: true }), 500);
                    } else {
                        saveSettings({ realtime: true });
                    }
                }
            };
            settingsModal.addEventListener('input', handleAutoSave);
            settingsModal.addEventListener('change', handleAutoSave);

            // 监听接口类型切换，自动填充谷歌/Gemini官方接口地址
            settingsModal.addEventListener('change', (e) => {
                if (e.target.id === 'cfg-apitype') {
                    const val = e.target.value;
                    const urlEl = document.getElementById('cfg-baseurl');
                    if (val === 'gemini') {
                        if (!urlEl.value || urlEl.value.includes('comfly.chat') || urlEl.value === 'https://api.openai.com/v1') {
                            urlEl.value = 'https://generativelanguage.googleapis.com';
                            saveSettings({ realtime: true });
                        }
                    } else if (val === 'openai') {
                        if (urlEl.value === 'https://generativelanguage.googleapis.com') {
                            urlEl.value = 'https://ai.comfly.chat/v1';
                            saveSettings({ realtime: true });
                        }
                    }
                } else if (e.target.id === 'new-model-apitype') {
                    const val = e.target.value;
                    const urlEl = document.getElementById('new-model-baseurl');
                    const globalUrl = String(aiConfig.baseUrl || '').trim().toLowerCase();
                    const hasProxyGlobalUrl = !!globalUrl && !globalUrl.includes('api.openai.com') && !globalUrl.includes('googleapis.com') && !globalUrl.includes('google.dev');
                    if (val === 'gemini') {
                        if (!hasProxyGlobalUrl && (!urlEl.value || urlEl.value.includes('comfly.chat') || urlEl.value === 'https://api.openai.com/v1')) {
                            urlEl.value = 'https://generativelanguage.googleapis.com';
                        }
                    } else if (val === 'openai') {
                        if (urlEl.value === 'https://generativelanguage.googleapis.com') {
                            urlEl.value = '';
                        }
                    }
                }
            });
        }

        function saveApiMemory() {
            if (!syncConfiguration()) return false;
            checkServiceDraft('api');
            const apiType = document.getElementById('cfg-apitype').value;
            const nameInput = document.getElementById('api-memory-name');
            const apiKey = document.getElementById('cfg-apikey').value.trim();
            const baseUrl = document.getElementById('cfg-baseurl').value.trim();
            const newApiUserId = (document.getElementById('cfg-new-api-user-id')?.value || '').trim();
            const newApiSystemToken = (document.getElementById('cfg-new-api-system-token')?.value || '').trim();
            const name = nameInput ? nameInput.value.trim() : '';
            if (!name) { showToast('请填写记忆名称'); return; }
            if (!apiKey || !baseUrl) { showToast('请先填写 API KEY 和 BASE URL'); return; }

            const memories = getApiMemoryList();
            const existingIndex = memories.findIndex(item => item.name === name);
            const record = { id: existingIndex >= 0 ? memories[existingIndex].id : `api_mem_${Date.now()}`, name, apiKey, baseUrl, apiType, newApiUserId, newApiSystemToken, updatedAt: Date.now() };
            if (existingIndex >= 0) memories[existingIndex] = record; else memories.unshift(record);
            memories.splice(50);
            if (!saveApiMemoryList(memories)) return false;
            refreshApiMemoryList();
            showToast('记忆已保存');
        }

        async function editApiMemory(id) {
            if (!syncConfiguration()) return;
            const revision = configRevision;
            const current = getApiMemoryList().find(entry => entry.id === id);
            if (!current) return;
            const newName = window.prompt('修改备注名称', current.name);
            // 弹窗期间其他窗口可能清空或恢复配置，不能把弹窗前的整份记忆写回去。
            if (newName === null || !await configurationUnchangedAfterDialog(revision)) return;
            const memories = getApiMemoryList();
            const item = memories.find(entry => entry.id === id);
            if (!item || JSON.stringify(current) !== JSON.stringify(item)) {
                refreshApiMemoryList();
                showToast('这条接口记忆已被修改或删除，请重新核对');
                return false;
            }
            const trimmed = newName.trim();
            if (!trimmed) { showToast('备注名称不能为空'); return; }
            item.name = trimmed;
            item.updatedAt = Date.now();
            if (!saveApiMemoryList(memories)) return false;
            refreshApiMemoryList();
            showToast('记忆已修改');
        }

        function deleteApiMemory(id) {
            if (!syncConfiguration()) return;
            const memories = getApiMemoryList().filter(item => item.id !== id);
            if (!saveApiMemoryList(memories)) return false;
            refreshApiMemoryList();
            showToast('记忆已删除');
        }

window.exportConfig = exportConfig;
window.clearLocalConfig = clearLocalConfig;
window.clearLocalCache = window.clearGenerationHistory;
window.importConfig = importConfig;
window.toggleApiKeyVisibility = toggleApiKeyVisibility;
window.openModal = openModal;
window.closeModal = closeModal;
window.switchSettingsTab = switchSettingsTab;
window.testApiConnection = testApiConnection;
window.renderModelCategoryTags = renderModelCategoryTags;
window.toggleModelCategoryTag = toggleModelCategoryTag;
window.deleteModelCategory = deleteModelCategory;
window.addNewCategoryFromInput = addNewCategoryFromInput;
window.renderDrawingParamTags = renderDrawingParamTags;
window.toggleDrawingParamTag = toggleDrawingParamTag;
window.renderModelCategoryFilterBar = renderModelCategoryFilterBar;
window.selectModelCategoryFilter = selectModelCategoryFilter;
window.toggleCustomModelForm = toggleCustomModelForm;
window.toggleModelAdvancedSettings = toggleModelAdvancedSettings;
window.renderCustomModelList = renderCustomModelList;
window.resetCustomModelForm = resetCustomModelForm;
window.saveCustomModelForm = saveCustomModelForm;
window.addCustomModel = saveCustomModelForm;
window.editCustomModel = editCustomModel;
window.cancelCustomModelEdit = cancelCustomModelEdit;
window.toggleSelectAllModels = toggleSelectAllModels;
window.toggleModelItemSelection = toggleModelItemSelection;
window.batchDeleteModels = batchDeleteModels;
window.batchEditCategories = batchEditCategories;
window.batchEditDrawingParams = batchEditDrawingParams;
window.batchEditSource = batchEditSource;
window.saveApiSettings = saveApiSettings;
window.saveSettings = saveSettings;
window.saveApiMemory = saveApiMemory;
window.editApiMemory = editApiMemory;
window.deleteApiMemory = deleteApiMemory;

// === 画布存储管理与多分类呈现交互 ===

function formatStorageLastCleanedTime(timestamp) {
    if (!timestamp || timestamp <= 0) return '未记录';
    const now = Date.now();
    const diff = now - timestamp;
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
    if (diff < 24 * 3600 * 1000) return `${Math.floor(diff / 3600000)} 小时前`;
    const d = new Date(timestamp);
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const h = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${m}-${day} ${h}:${min}`;
}

async function refreshStorageBreakdownUI(isManual = false, fresh = isManual) {
    const totalDisplayEl = document.getElementById('storage-total-display');
    const meterBarEl = document.getElementById('storage-meter-bar');
    const meterLegendEl = document.getElementById('storage-meter-legend');
    const statusTextEl = document.getElementById('storage-clean-status-text');
    const modeBadgeEl = document.getElementById('storage-clean-mode-badge');
    const categoryListEl = document.getElementById('storage-category-list');
    const summaryCountEl = document.getElementById('storage-detail-summary-count');
    const refreshIcon = document.getElementById('storage-refresh-icon');

    if (!totalDisplayEl && !meterBarEl && !categoryListEl) return;

    if (refreshIcon) refreshIcon.classList.add('storage-refresh-spin');

    try {
        window.refreshAppDirectoryInfo?.(fresh);
        const metrics = typeof window.calculateCanvasStorageMetrics === 'function'
            ? await window.calculateCanvasStorageMetrics()
            : { totalBytes: 0, formattedTotal: '0 B', categories: [], retentionDays: '7', lastCleanedTime: 0 };

        // 1. 总容量显示
        if (totalDisplayEl) {
            totalDisplayEl.textContent = metrics.formattedTotal || '0 B';
        }

        // 2. 分段进度条
        if (meterBarEl) {
            if (metrics.totalBytes <= 0) {
                meterBarEl.innerHTML = '<div class="storage-meter-seg" style="width: 100%; background: var(--line);"></div>';
            } else {
                let segsHtml = '';
                metrics.categories.forEach(cat => {
                    if (cat.sizeBytes > 0) {
                        const pct = Math.max(1, (cat.sizeBytes / metrics.totalBytes) * 100).toFixed(1);
                        segsHtml += `<div class="storage-meter-seg" style="width: ${pct}%; background: ${cat.color};" title="${escapeHtml(cat.name)}: ${cat.formatted} (${pct}%)"></div>`;
                    }
                });
                meterBarEl.innerHTML = segsHtml || '<div class="storage-meter-seg" style="width: 100%; background: var(--line);"></div>';
            }
        }

        // 3. 图例
        if (meterLegendEl) {
            let legendHtml = '';
            metrics.categories.forEach(cat => {
                legendHtml += `
                    <div class="storage-legend-item">
                        <span class="storage-legend-dot" style="background: ${cat.color};"></span>
                        <span>${escapeHtml(cat.name)}: <strong style="color:var(--text);">${cat.formatted}</strong></span>
                    </div>
                `;
            });
            meterLegendEl.innerHTML = legendHtml;
        }

        // 4. 定时清理周期胶囊激活态与状态说明
        const currentRetention = metrics.retentionDays || '7';
        document.querySelectorAll('#storage-retention-pills .storage-pill-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.retention === currentRetention);
        });

        const retentionTextMap = {
            '1': '保留 1 天',
            '7': '默认 7 天',
            '30': '保留 30 天',
            'permanent': '长期保留'
        };

        if (modeBadgeEl) {
            modeBadgeEl.textContent = retentionTextMap[currentRetention] || `${currentRetention} 天`;
        }

        if (statusTextEl) {
            const lastCleanedText = formatStorageLastCleanedTime(metrics.lastCleanedTime);
            statusTextEl.textContent = currentRetention === 'permanent'
                ? `自动清理：已设为长期保留（不主动清理） · 上次清理：${lastCleanedText}`
                : `自动清理：运行中（每 30 分钟轮询清理超 ${currentRetention} 天文件） · 上次清理：${lastCleanedText}`;
        }

        // 5. 分类列表详细项
        if (categoryListEl) {
            const catIconMap = {
                history_images: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
                draft_staging: '<svg class="svg-icon" viewBox="0 0 24 24"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
                canvas_snapshots: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><polyline points="12 7 12 12 15 15"/></svg>',
                runtime_data: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
                system_configs: '<svg class="svg-icon" viewBox="0 0 24 24"><line x1="4" x2="20" y1="21" y2="21"/><line x1="4" x2="20" y1="3" y2="3"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="8" x2="8" y1="8" y2="16"/><line x1="16" x2="16" y1="1" y2="7"/><line x1="12" x2="12" y1="17" y2="23"/></svg>'
            };

            let listHtml = '';
            metrics.categories.forEach(cat => {
                let actionBtn = '';
                if (cat.id === 'history_images') {
                    actionBtn = `<button type="button" class="gd-btn" style="font-size:11.5px; padding:3px 10px; color:#ef4444; border-color:#fecaca;" onclick="triggerClearHistoryImages()">清理大图</button>`;
                } else if (cat.id === 'draft_staging') {
                    actionBtn = `<button type="button" class="gd-btn" style="font-size:11.5px; padding:3px 10px; color:var(--accent); border-color:var(--accent-soft);" onclick="triggerClearStaging()">清理暂存</button>`;
                } else if (cat.id === 'program_cache') {
                    actionBtn = '<button type="button" class="gd-btn" id="clean-program-cache" onclick="cleanProgramCache()" ' +
                        (cat.canClean ? '' : 'disabled') + '>清理程序缓存</button>';
                } else if (cat.id === 'runtime_data') {
                    actionBtn = `<button type="button" class="gd-btn" style="font-size:11.5px; padding:3px 10px;" onclick="openConfiguredDirectory('mainDataDirectory')">打开目录</button>`;
                }

                const countText = cat.count != null ? `${cat.count} ${cat.unit || ''}` : '';

                listHtml += `
                    <div class="storage-cat-item">
                        <div class="storage-cat-left">
                            <div class="storage-cat-icon" style="color: ${cat.color}; background: ${cat.color}15;">
                                ${catIconMap[cat.id] || catIconMap.system_configs}
                            </div>
                            <div class="storage-cat-info">
                                <span class="storage-cat-name">${escapeHtml(cat.name)}</span>
                                <span class="storage-cat-desc" title="${escapeHtml(cat.desc)}">${escapeHtml(cat.desc)}</span>
                            </div>
                        </div>
                        <div class="storage-cat-right">
                            <div class="storage-cat-size-box">
                                <div class="storage-cat-size">${cat.formatted}</div>
                                ${countText ? `<div class="storage-cat-count">${countText}</div>` : ''}
                            </div>
                            ${actionBtn}
                        </div>
                    </div>
                `;
            });
            categoryListEl.innerHTML = listHtml;
        }

        if (summaryCountEl) {
            summaryCountEl.textContent = `共 ${metrics.categories.length} 个分类`;
        }

        if (isManual && typeof window.showToast === 'function') {
            window.showToast('✅ 存储占用统计已刷新');
        }
    } catch (e) {
        console.error('[Storage] 渲染存储面板失败:', e);
    } finally {
        if (refreshIcon) {
            setTimeout(() => refreshIcon.classList.remove('storage-refresh-spin'), 300);
        }
    }
}

async function selectStorageRetentionDays(days) {
    if (typeof window.setHistoryRetentionDays === 'function') {
        const setVal = window.setHistoryRetentionDays(days);
        if (!setVal) {
            showToast('保留期限未保存，清理仍按原设置执行，请核对后重试');
            await refreshStorageBreakdownUI();
            return;
        }
        const map = { '1': '1 天', '7': '7 天 (默认)', '30': '30 天', 'permanent': '长期保留' };
        if (typeof window.showToast === 'function') {
            window.showToast(`已将历史文件保留期限设为：${map[setVal] || setVal}`);
        }
        await refreshStorageBreakdownUI();
    }
}

async function triggerManualStorageCleanup() {
    if (typeof window.cleanExpiredCanvasHistoryFiles === 'function') {
        const retention = typeof window.getHistoryRetentionDays === 'function' ? window.getHistoryRetentionDays() : '7';
        if (retention === 'permanent') {
            const confirmMsg = '当前设置为长期保留。仍要移除未使用的生成历史记录，并清理已登记的闲置生成图片缓存吗？其他磁盘文件会保留。';
            let ok = false;
            if (typeof window.showCustomConfirm === 'function') {
                ok = await window.showCustomConfirm(confirmMsg, '清理无用历史文件');
            } else {
                ok = confirm(confirmMsg);
            }
            if (!ok) return;
            await window.cleanExpiredCanvasHistoryFiles({ manual: true, clearAll: true });
        } else {
            await window.cleanExpiredCanvasHistoryFiles({ manual: true });
        }
        await refreshStorageBreakdownUI(false, true);
    }
}

async function triggerClearHistoryImages() {
    const confirmMsg = '移除未使用的生成历史记录，并清理已登记的闲置生成图片缓存？画布和撤销记录引用的图片、未登记的旧文件会保留。';
    if (typeof window.showCustomConfirm === 'function') {
        const ok = await window.showCustomConfirm(confirmMsg, '清理历史大图确认');
        if (!ok) return;
    } else if (!confirm(confirmMsg)) {
        return;
    }

    if (typeof window.cleanExpiredCanvasHistoryFiles === 'function') {
        await window.cleanExpiredCanvasHistoryFiles({ manual: true, force: true, clearAll: true });
        await refreshStorageBreakdownUI(false, true);
    }
}

async function cleanProgramCache() {
    const button = document.getElementById('clean-program-cache');
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
        if (!await showCustomConfirm('只清理能确认归属且不再使用的程序资源。会保留回退版本、未完成的下载和个人数据。', '清理程序缓存')) return;
        const result = await window.nativeBridge.request('cleanProgramCache', {}, { timeoutMs: 120000 });
        showToast('已清理 ' + window.formatStorageBytes(result.removed) +
            (result.held ? '，部分文件正在使用或无法核实，已保留' : ''));
        await refreshStorageBreakdownUI(false, true);
    } catch { showToast('暂时无法清理程序缓存，请稍后重试'); }
    finally { button.disabled = false; }
}

async function triggerClearStaging() {
    const confirmMsg = '只清理已登记且未使用的图片暂存文件。保留各画布和撤销记录引用的图片、剪贴板导出及其他文件。是否继续？';
    if (typeof window.showCustomConfirm === 'function') {
        const ok = await window.showCustomConfirm(confirmMsg, '清理暂存区确认');
        if (!ok) return;
    } else if (!confirm(confirmMsg)) {
        return;
    }

    if (typeof window.cleanStagingDirectoryManually === 'function') {
        await window.cleanStagingDirectoryManually();
        await refreshStorageBreakdownUI(false, true);
    }
}

window.refreshStorageBreakdownUI = refreshStorageBreakdownUI;
window.selectStorageRetentionDays = selectStorageRetentionDays;
window.triggerManualStorageCleanup = triggerManualStorageCleanup;
window.triggerClearHistoryImages = triggerClearHistoryImages;
window.triggerClearStaging = triggerClearStaging;
