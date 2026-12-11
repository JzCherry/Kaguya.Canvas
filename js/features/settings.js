// === 配置管理 ===
        function exportConfig() {
            const config = {
                aiConfig: aiConfig,
                storageConfig: storageConfig,
                appSettings: appSettings,
                canvasTheme: localStorage.getItem('kaguya_canvas_theme_v1') || 'kaguya',
                coldgridThemeSettings: typeof getColdgridThemeSettings === 'function' ? getColdgridThemeSettings() : JSON.parse(localStorage.getItem('kaguya_coldgrid_theme_settings_v1') || '{}'),
                customModels: typeof getCustomModels === 'function' ? getCustomModels() : [],
                favoriteModels: typeof getFavoriteModels === 'function' ? getFavoriteModels() : [],
                favoriteAIParams: typeof getFavoriteAIParams === 'function' ? getFavoriteAIParams() : [],
                favoritePrompts: typeof getFavoritePrompts === 'function' ? getFavoritePrompts() : [],
                favoriteReversePrompts: typeof getFavoriteReversePrompts === 'function' ? getFavoriteReversePrompts() : [],
                nodePresets: typeof getNodePresets === 'function' ? getNodePresets() : []
            };
            const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(config, null, 2));
            const a = document.createElement('a');
            a.setAttribute("href", dataStr);
            a.setAttribute("download", "canvas_ai_config.json");
            document.body.appendChild(a);
            a.click();
            a.remove();
            showToast("配置文件已生成并下载");
        }

        async function clearLocalConfig() {
            if (!await showCustomConfirm('⚠️ 确定要清空并重置所有本地配置吗？\n\n此操作将永久删除本机保存的全部 API 密钥、自定义模型配置及本地路径设置。云端备份的数据将不受影响。\n\n此操作不可撤销，请谨慎操作！', '清空配置确认')) return;
            const keys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && (k.indexOf('ai_') === 0 || k.indexOf('sys_') === 0 || k.indexOf('kaguya_') === 0) && k !== 'sys_gdrive_was_connected' && k !== 'ai_generation_history') {
                    keys.push(k);
                }
            }
            keys.forEach(k => localStorage.removeItem(k));
            forcePersistConfig();
            showToast('本地配置已清空，即将刷新页面');
            setTimeout(() => location.reload(), 1000);
        }

        async function clearLocalCache() {
            if (!await showCustomConfirm('⚠️ 确定要清除本地生成的临时缓存吗？\n\n此操作将清空本机已生成的历史大图缓存、临时缩略图记录以及剪贴板临时文件。这不会清空您的 API 密钥、模型及存储配置，也不会影响您当前画布上的已有节点。\n\n清理后，历史图片节点可能需要重新加载。是否继续？', '清除缓存确认')) return;
            localStorage.removeItem('ai_generation_history');
            window.globalHistory = [];
            if (typeof renderHistoryList === 'function') renderHistoryList();
            if (typeof forcePersistConfig === 'function') forcePersistConfig();
            showToast('本地缓存已清空');
        }

        function importConfig() {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.json';
            input.onchange = e => {
                const file = e.target.files[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = ev => {
                    try {
                        const config = JSON.parse(ev.target.result);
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
                        showToast("配置导入成功，请刷新页面应用");
                        setTimeout(() => location.reload(), 1500);
                    } catch (err) {
                        showToast("配置文件解析失败");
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

        function fillApiSettingsForm() {
            const apiTypeEl = document.getElementById('cfg-apitype');
            const apiKeyEl = document.getElementById('cfg-apikey');
            const baseUrlEl = document.getElementById('cfg-baseurl');
            const memoryNameInput = document.getElementById('api-memory-name');
            const defaultModelSelect = document.getElementById('cfg-default-model');
            const newApiUserIdEl = document.getElementById('cfg-new-api-user-id');
            const newApiSystemTokenEl = document.getElementById('cfg-new-api-system-token');
            if (apiTypeEl) {
                apiTypeEl.value = aiConfig.apiType;
                if (typeof syncCustomSelect === 'function') syncCustomSelect(apiTypeEl);
            }
            if (apiKeyEl) apiKeyEl.value = aiConfig.apiKey;
            if (baseUrlEl) baseUrlEl.value = aiConfig.baseUrl;
            if (newApiUserIdEl) newApiUserIdEl.value = aiConfig.newApiUserId || localStorage.getItem('sys_new_api_user_id') || '';
            if (newApiSystemTokenEl) newApiSystemTokenEl.value = aiConfig.newApiSystemToken || localStorage.getItem('sys_new_api_system_token') || '';
            if (memoryNameInput) memoryNameInput.value = '';
            if (defaultModelSelect) defaultModelSelect.innerHTML = generateModelSelectHTML(aiConfig.defaultModel);
            renderModelCategoryTags();
            renderDrawingParamTags();
            renderModelCategoryFilterBar();
            renderCustomModelList();
            toggleCustomModelForm(false);
            refreshApiMemoryList();
            if (typeof syncCustomSelect === 'function' && defaultModelSelect) {
                syncCustomSelect(defaultModelSelect);
            }
        }

        function fillStorageSettingsForm() {
            const cacheEl = document.getElementById('cfg-path-cache');
            const autoEl = document.getElementById('cfg-auto-download');
            const manualDownloadPath = document.getElementById('cfg-manual-download-path');
            const autoDownloadPath = document.getElementById('cfg-auto-download-path');
            const mainDataDirectory = document.getElementById('cfg-main-data-directory');
            const tempDirectory = document.getElementById('cfg-temp-directory');
            const webdavUrl = document.getElementById('cfg-webdav-url');
            const webdavUser = document.getElementById('cfg-webdav-user');
            const webdavPass = document.getElementById('cfg-webdav-pass');
            const webdavFile = document.getElementById('cfg-webdav-file');
            if (cacheEl) cacheEl.value = storageConfig.cachePath;
            if (autoEl) autoEl.checked = !!storageConfig.autoDownload;
            if (manualDownloadPath) manualDownloadPath.value = storageConfig.manualDownloadPath || '';
            if (autoDownloadPath) autoDownloadPath.value = storageConfig.autoDownloadPath || '';
            if (mainDataDirectory) mainDataDirectory.value = storageConfig.mainDataDirectory || '';
            if (tempDirectory) tempDirectory.value = storageConfig.tempDirectory || '';
            if (typeof refreshAppDirectoryInfo === 'function') refreshAppDirectoryInfo();
            if (webdavUrl) webdavUrl.value = storageConfig.webdavUrl || '';
            if (webdavUser) webdavUser.value = storageConfig.webdavUser || '';
            if (webdavPass) webdavPass.value = storageConfig.webdavPass || '';
            if (webdavFile) webdavFile.value = storageConfig.webdavFile || 'kaguyav-canvas-config-v2.json';
            if (typeof updateGDriveUI === 'function') updateGDriveUI();
        }

        function fillSettingsForms(activeTab = 'api') {
            // 优先立即填充当前激活 Tab
            if (activeTab === 'api' || !activeTab) {
                fillApiSettingsForm();
            } else if (activeTab === 'storage') {
                fillStorageSettingsForm();
            } else if (activeTab === 'other') {
                fillAppSettingsForm();
            }

            // 非活动面板延迟在微任务/下一帧轻量填充，避免阻塞弹窗即时弹出
            requestAnimationFrame(() => {
                if (activeTab !== 'api') fillApiSettingsForm();
                if (activeTab !== 'storage') fillStorageSettingsForm();
                if (activeTab !== 'other') fillAppSettingsForm();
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

        function refreshSettingsPanel(tab) {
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
                if (typeof refreshAppDirectoryInfo === 'function') {
                    refreshAppDirectoryInfo();
                }
                if (typeof refreshStorageBreakdownUI === 'function') {
                    refreshStorageBreakdownUI();
                }
            }
        }

        function switchSettingsTab(tab) {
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
                window.debugMonitor.setEnabled(next);
                if (typeof showToast === 'function') {
                    showToast(next ? '⚡ 已进入调试模式' : '已退出调试模式');
                }
                return next;
            }
            const current = !!(window.appSettings && window.appSettings.debugMode);
            const next = explicitNext !== undefined ? !!explicitNext : !current;
            if (window.appSettings) window.appSettings.debugMode = next;
            localStorage.setItem('sys_debug_mode', String(next));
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

        function closeModal(id) {
            const modalId = getSettingsModalId(id);
            const modal = document.getElementById(modalId);
            if (!modal) return;
            modal.classList.remove('show');
            setTimeout(() => modal.style.display = 'none', 200);
            if (modalId === 'settings-modal' && typeof gdriveRunAutoBackup === 'function') {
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
            const apiType = document.getElementById('cfg-apitype').value;
            const globalKey = document.getElementById('cfg-apikey').value.trim();
            let baseUrl = document.getElementById('cfg-baseurl').value.trim();
            const testModel = document.getElementById('cfg-default-model').value || aiConfig.defaultModel;
            const modelConfig = getEffectiveApiConfig(testModel, { apiType, apiKey: globalKey, baseUrl });
            baseUrl = modelConfig.baseUrl;

            const testKey = modelConfig.apiKey;
            if (!testKey) { showToast("⚠️ 请先输入 API KEY 以便测试"); return; }
            if (!baseUrl.startsWith('http')) baseUrl = 'https://' + baseUrl;
            if (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);

            showToast("正在验证 API 连接...");
            try {
                let endpoint;
                let headers = { 'Content-Type': 'application/json' };
                if (modelConfig.apiType === 'gemini') {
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
                if (data.error && modelConfig.apiType === 'gemini') {
                    headers = { 'Content-Type': 'application/json', 'x-goog-api-key': testKey };
                    data = await fetchAIResult(endpoint, { method: 'GET', headers, timeoutMs: 30000 });
                }
                
                if (data.error) {
                    throw new Error(data.error?.message || data.error);
                }
                const models = Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
                showToast(`✅ 接口连接测试成功！已成功读取并同步了 ${models.length || 0} 个模型。`);
            } catch (err) {
                showToast("❌ 接口连接测试失败: " + (err.message || "请检查网络或代理 URL"));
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
            const cleanCat = String(category || '').trim();
            if (!cleanCat || cleanCat === '图片' || cleanCat === '对话') {
                showToast('核心分类（图片/对话）不能删除');
                return;
            }
            const confirmed = typeof showCustomConfirm === 'function'
                ? await showCustomConfirm(`确定要删除分类「${cleanCat}」吗？\n（删除后该分类将从分类选择池中移除）`, '删除分类确认')
                : confirm(`确定要删除分类「${cleanCat}」吗？`);
            if (!confirmed) return;

            let allCategories = typeof getModelCategories === 'function' ? getModelCategories() : [];
            allCategories = allCategories.filter(c => c !== cleanCat);
            if (typeof saveModelCategories === 'function') {
                saveModelCategories(allCategories);
            }

            if (currentSelectedModelCategories.has(cleanCat)) {
                currentSelectedModelCategories.delete(cleanCat);
            }
            if (currentSelectedModelCategories.size === 0) {
                currentSelectedModelCategories.add('图片');
            }

            renderModelCategoryTags(Array.from(currentSelectedModelCategories));
            showToast(`✅ 已删除分类: ${cleanCat}`);
            if (typeof forcePersistConfig === 'function') forcePersistConfig();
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
                if (typeof saveModelCategories === 'function') saveModelCategories(existing);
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

        window.batchDeleteModels = async function() {
            const count = window.selectedModelRefs.size;
            if (count === 0) {
                showToast('请先勾选要删除的模型');
                return;
            }
            const confirmed = typeof showCustomConfirm === 'function'
                ? await showCustomConfirm(`确定要批量删除选中的 ${count} 个模型吗？`, '批量删除确认')
                : confirm(`确定要批量删除选中的 ${count} 个模型吗？`);
            if (!confirmed) return;

            let models = getCustomModels();
            const targetRefs = Array.from(window.selectedModelRefs);
            models = models.filter(m => !targetRefs.includes(getCustomModelRefFromItem(m)));
            saveCustomModels(models);

            if (Array.isArray(window.API_MODELS)) {
                window.API_MODELS = window.API_MODELS.filter(m => !targetRefs.includes(m.id) && !targetRefs.includes(m.modelId));
                try {
                    localStorage.setItem('cached_api_models', JSON.stringify(window.API_MODELS));
                } catch(e) {}
            }

            window.selectedModelRefs.clear();
            refreshModelViews();
            showToast(`✅ 已成功批量删除 ${count} 个模型`);
            forcePersistConfig();
        };

        window.batchEditCategories = async function() {
            const count = window.selectedModelRefs.size;
            if (count === 0) {
                showToast('请先勾选要修改分类的模型');
                return;
            }
            const input = prompt(`为选中的 ${count} 个模型设置分类（多个分类请用逗号或空格隔开，例如：图片, Flux, 二次元）：`);
            if (input === null) return;
            const newCats = input.split(/[,，/| ]+/).map(c => c.trim()).filter(Boolean);
            if (newCats.length === 0) {
                showToast('分类名称不能为空');
                return;
            }

            const targetRefs = Array.from(window.selectedModelRefs);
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
            saveCustomModels(customModels);

            // 同时记录到已知分类列表
            const allCatStore = typeof getModelCategories === 'function' ? getModelCategories() : [];
            const updatedAllCats = Array.from(new Set([...allCatStore, ...newCats]));
            if (typeof saveModelCategories === 'function') saveModelCategories(updatedAllCats);

            refreshModelViews();
            showToast(`✅ 已为选中的 ${count} 个模型同步更新分类`);
            forcePersistConfig();
        };

        window.batchEditSource = async function() {
            const count = window.selectedModelRefs.size;
            if (count === 0) {
                showToast('请先勾选要修改来源的模型');
                return;
            }
            const newSource = prompt(`请输入新的来源渠道名称（例如：apilio、comfly、自定义）：`);
            if (newSource === null) return;
            const cleanSource = newSource.trim();
            if (!cleanSource) {
                showToast('来源名称不能为空');
                return;
            }

            const targetRefs = Array.from(window.selectedModelRefs);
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
            saveCustomModels(customModels);

            refreshModelViews();
            showToast(`✅ 已将选中的 ${count} 个模型来源更新为「${cleanSource}」`);
            forcePersistConfig();
        };

        window.batchEditDrawingParams = async function() {
            const count = window.selectedModelRefs.size;
            if (count === 0) {
                showToast('请先勾选要修改绘图参数的模型');
                return;
            }
            const input = prompt(`为选中的 ${count} 个模型设置启用的绘图参数（多个参数请用逗号或空格隔开）：\n可选参数：比例, 尺寸, 分辨率, 数量, 模式, 质量, 格式, 背景\n注意：“比例/尺寸” 与 “分辨率” 互斥`, '比例, 尺寸, 数量');
            if (input === null) return;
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

            const targetRefs = Array.from(window.selectedModelRefs);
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
            saveCustomModels(customModels);

            refreshModelViews();
            showToast(`✅ 已为选中的 ${count} 个模型更新绘图参数`);
            forcePersistConfig();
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

        function resetCustomModelForm() {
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
            const apiKey = keyInput.value.trim();
            const baseUrl = baseUrlInput.value.trim();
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
            if (editingId) {
                const modelIndex = models.findIndex(m => getCustomModelRefFromItem(m) === editingId);
                const previousModel = modelIndex >= 0 ? models[modelIndex] : (getAllModels().find(m => m.id === editingId) || {});
                const uid = previousModel.uid || (modelIndex >= 0 ? editingId : createCustomModelUid(models));
                const nextRef = uid;
                const nextModel = { id: modelId, modelId, uid, name, note, source, categories, group, drawingParams, type, apiType, apiKey, baseUrl };
                
                if (modelIndex >= 0) {
                    models[modelIndex] = nextModel;
                } else {
                    models.push(nextModel);
                }
                
                if (editingId !== nextRef) {
                    if (aiConfig.defaultModel === editingId) aiConfig.defaultModel = nextRef;
                    if (localStorage.getItem('ai_model') === editingId) localStorage.setItem('ai_model', nextRef);
                    state.nodes.forEach(node => {
                        if (node.model === editingId) node.model = nextRef;
                        if (node.reverseModel === editingId) node.reverseModel = nextRef;
                    });
                    const lastParams = getLastAIParams();
                    if (lastParams.model === editingId) lastParams.model = nextRef;
                    if (lastParams.reverseModel === editingId) lastParams.reverseModel = nextRef;
                    localStorage.setItem('ai_last_params', JSON.stringify(lastParams));
                    const favs = getFavoriteModels().map(modelRef => modelRef === editingId ? nextRef : modelRef);
                    saveFavoriteModels(Array.from(new Set(favs)));
                    persistAiConfigValues(aiConfig);
                }
            } else {
                const uid = createCustomModelUid(models);
                const nextModel = { id: modelId, modelId, uid, name, note, source, categories, group, drawingParams, type, apiType, apiKey, baseUrl };
                models.push(nextModel);
            }
            saveCustomModels(models);
            
            resetCustomModelForm();
            toggleCustomModelForm(false);
            showToast(editingId ? '模型配置已更新' : '模型添加成功');
            refreshModelViews();
            forcePersistConfig();
        }

        function editCustomModel(id) {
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
            if (keyInput) keyInput.value = model.apiKey || '';
            if (baseUrlInput) baseUrlInput.value = model.baseUrl || '';
            if (apiTypeInput) {
                apiTypeInput.value = model.apiType || 'openai';
                if (typeof syncCustomSelect === 'function') syncCustomSelect(apiTypeInput);
            }
            if (editingInput) editingInput.value = getCustomModelRefFromItem(model) || '';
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
                saveCustomModels(models);
            } else {
                // 如果是 API 缓存中的模型，则从 API_MODELS 移除并更新缓存
                if (Array.isArray(window.API_MODELS)) {
                    window.API_MODELS = window.API_MODELS.filter(m => m.id !== id && m.modelId !== id);
                    try {
                        localStorage.setItem('cached_api_models', JSON.stringify(window.API_MODELS));
                    } catch(e) {}
                }
            }
            const editingInput = document.getElementById('editing-model-id');
            if (editingInput && editingInput.value === id) resetCustomModelForm();
            refreshModelViews();
            showToast('已移除模型');
            forcePersistConfig();
        };

        function forcePersistConfig() {
            var data = {};
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && (k.indexOf('ai_') === 0 || k.indexOf('sys_') === 0)) {
                    data[k] = localStorage.getItem(k);
                }
            }
            try {
                var xhr = new XMLHttpRequest();
                xhr.open('POST', '/config', false);
                xhr.setRequestHeader('Content-Type', 'application/json');
                xhr.send(JSON.stringify(data));
            } catch(e) {}
        }

        function saveApiSettings(options) {
            options = options || {};
            aiConfig.apiType = document.getElementById('cfg-apitype').value;
            aiConfig.apiKey = document.getElementById('cfg-apikey').value.trim();
            aiConfig.baseUrl = document.getElementById('cfg-baseurl').value.trim();
            aiConfig.defaultModel = document.getElementById('cfg-default-model').value;
            const newApiUserIdEl = document.getElementById('cfg-new-api-user-id');
            if (newApiUserIdEl) {
                const nextId = newApiUserIdEl.value.trim();
                aiConfig.newApiUserId = nextId;
                localStorage.setItem('sys_new_api_user_id', nextId);
            }
            const newApiSystemTokenEl = document.getElementById('cfg-new-api-system-token');
            if (newApiSystemTokenEl) {
                const nextToken = newApiSystemTokenEl.value.trim();
                aiConfig.newApiSystemToken = nextToken;
                localStorage.setItem('sys_new_api_system_token', nextToken);
            }

            persistAiConfigValues(aiConfig);
            if (typeof window.fetchUserBalance === 'function') {
                window.fetchUserBalance(false);
            }
            
            if (options.close !== false) closeModal('settings-modal');
            if (options.toast !== false) showToast('接口配置已保存');
            if (options.syncModels !== false) fetchApiModels(false);
            if (options.persist !== false) forcePersistConfig();
        }

        function saveSettings(options = {}) {
            if (typeof hasShortcutDuplicates === 'function' && hasShortcutDuplicates()) {
                if (typeof updateShortcutDuplicateState === 'function') updateShortcutDuplicateState();
            }
            saveApiSettings({ close: false, toast: false, syncModels: false, persist: false });
            if (typeof readStorageSettingsFromForm === 'function') readStorageSettingsFromForm();
            if (typeof persistStorageSettings === 'function') persistStorageSettings();
            readAppSettingsFromForm();
            persistAppSettings();
            if (typeof applyCustomFonts === 'function') applyCustomFonts();
            if (window.debugMonitor) window.debugMonitor.setEnabled(!!appSettings.debugMode);
            if (appSettings.generationNotifications) requestGenerationNotificationPermission();
            else clearWebTabAttention();
            if (typeof renderNodes === 'function') renderNodes();
            if (typeof requestRenderNavigatorUpdate === 'function') requestRenderNavigatorUpdate();
            if (typeof updateCanvasVersionDisplay === 'function') updateCanvasVersionDisplay();
            if (!options.realtime) {
                // closeModal('settings-modal');
                // showToast('成功保存设置');
                // fetchApiModels(false);
            }
            forcePersistConfig();
        }

        // 实时保存设置逻辑
        const settingsModal = document.getElementById('settings-modal');
        if (settingsModal) {
            const handleAutoSave = (e) => {
                if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) {
                    if (e.target.closest('#custom-model-list') || e.target.closest('#api-memory-list') || e.target.closest('[data-settings-panel="mcp"]')) return;
                    if (['new-model-id', 'new-model-note', 'new-model-key', 'new-model-baseurl', 'new-model-apitype', 'api-memory-name', 'cfg-mcp-enabled', 'cfg-mcp-port', 'cfg-mcp-allow-eval'].includes(e.target.id)) return;
                    
                    if (e.target.type === 'text' || e.target.type === 'password' || e.target.type === 'number') {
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
            const record = { id: existingIndex >= 0 ? memories[existingIndex].id : `api_mem_${Date.now()}`, name, apiKey, baseUrl, newApiUserId, newApiSystemToken, updatedAt: Date.now() };
            if (existingIndex >= 0) memories[existingIndex] = record; else memories.unshift(record);
            saveApiMemoryList(memories.slice(0, 50));
            refreshApiMemoryList();
            showToast('记忆已保存');
            forcePersistConfig();
        }

        function editApiMemory(id) {
            const memories = getApiMemoryList();
            const item = memories.find(entry => entry.id === id);
            if (!item) return;
            const newName = window.prompt('修改备注名称', item.name);
            if (newName === null) return;
            const trimmed = newName.trim();
            if (!trimmed) { showToast('备注名称不能为空'); return; }
            item.name = trimmed;
            item.updatedAt = Date.now();
            saveApiMemoryList(memories);
            refreshApiMemoryList();
            showToast('记忆已修改');
            forcePersistConfig();
        }

        function deleteApiMemory(id) {
            const memories = getApiMemoryList().filter(item => item.id !== id);
            saveApiMemoryList(memories);
            refreshApiMemoryList();
            showToast('记忆已删除');
            forcePersistConfig();
        }

window.exportConfig = exportConfig;
window.clearLocalConfig = clearLocalConfig;
window.clearLocalCache = clearLocalCache;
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
window.forcePersistConfig = forcePersistConfig;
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

async function refreshStorageBreakdownUI(isManual = false) {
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
                    actionBtn = `<button type="button" class="gd-btn" style="font-size:11.5px; padding:3px 10px; color:var(--accent); border-color:var(--accent-soft);" onclick="triggerClearStaging()">清空暂存</button>`;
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
            const confirmMsg = '当前保留周期为【长期保留】。\n\n是否需要清理未被当前画布引用的无用历史生成大图文件以释放磁盘空间？当前画布活跃图片受绝对保护。';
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
        await refreshStorageBreakdownUI();
    }
}

async function triggerClearHistoryImages() {
    const confirmMsg = '⚠️ 确定要清理所有未被当前画布引用的历史生成大图及缓存吗？\n\n此操作将释放历史记录占用的磁盘大图空间。当前画布上正在展示与引用的所有图片受到严格保护，绝不会被删除。\n\n是否继续？';
    if (typeof window.showCustomConfirm === 'function') {
        const ok = await window.showCustomConfirm(confirmMsg, '清理历史大图确认');
        if (!ok) return;
    } else if (!confirm(confirmMsg)) {
        return;
    }

    if (typeof window.cleanExpiredCanvasHistoryFiles === 'function') {
        await window.cleanExpiredCanvasHistoryFiles({ manual: true, force: true, clearAll: true });
        await refreshStorageBreakdownUI();
    }
}

async function triggerClearStaging() {
    const confirmMsg = '⚠️ 确定要清空草稿暂存区吗？\n\n此操作将删除分块导出暂存及未入库的临时缓存文件。不会影响已保存的画布文件或当前画布节点。\n\n是否继续？';
    if (typeof window.showCustomConfirm === 'function') {
        const ok = await window.showCustomConfirm(confirmMsg, '清空暂存区确认');
        if (!ok) return;
    } else if (!confirm(confirmMsg)) {
        return;
    }

    if (typeof window.cleanStagingDirectoryManually === 'function') {
        await window.cleanStagingDirectoryManually();
        await refreshStorageBreakdownUI();
    }
}

window.refreshStorageBreakdownUI = refreshStorageBreakdownUI;
window.selectStorageRetentionDays = selectStorageRetentionDays;
window.triggerManualStorageCleanup = triggerManualStorageCleanup;
window.triggerClearHistoryImages = triggerClearHistoryImages;
window.triggerClearStaging = triggerClearStaging;
