// === 核心模型管理系统 ===
window.API_MODELS = [];
try {
    localStorage.removeItem('cached_api_models');
} catch (e) {}

        function inferModelSource(baseUrl, fallback = '自定义') {
            const rawUrl = String(baseUrl || '').trim().toLowerCase();
            if (!rawUrl) return fallback;
            try {
                const parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
                const host = parsed.hostname;
                if (host.includes('apilio')) return 'apilio';
                if (host.includes('comfly')) return 'comfly';
                if (host.includes('apis.is') || host.includes('apis.')) return 'apis';
                if (host.includes('googleapis') || host.includes('google.dev')) return 'Google';
                if (host.includes('openai')) return 'OpenAI';
                if (host.includes('anthropic') || host.includes('claude')) return 'Anthropic';
                if (host.includes('dashscope') || host.includes('aliyun') || host.includes('qwen')) return '阿里云';
                if (host.includes('volces') || host.includes('volcengine') || host.includes('doubao')) return '火山引擎';
                if (host.includes('deepseek')) return 'DeepSeek';
                if (host.includes('siliconflow') || host.includes('silicon')) return 'SiliconFlow';
                if (host.includes('openrouter')) return 'OpenRouter';
                if (host.includes('groq')) return 'Groq';
                if (host.includes('together')) return 'Together';
                const parts = host.split('.');
                if (parts.length >= 2) {
                    const brand = parts[parts.length - 2];
                    if (brand && brand !== 'api' && brand !== 'ai') return brand;
                }
                return host;
            } catch (e) {
                if (rawUrl.includes('apilio')) return 'apilio';
                if (rawUrl.includes('comfly')) return 'comfly';
                if (rawUrl.includes('apis')) return 'apis';
                if (rawUrl.includes('google')) return 'Google';
                if (rawUrl.includes('openai')) return 'OpenAI';
                return fallback;
            }
        }

        function inferModelType(modelId, fallback = 'chat') {
            const idLower = String(modelId || '').toLowerCase();
            if (!idLower) return fallback;
            if (idLower.includes('dall-e') || idLower.includes('midjourney') || idLower.includes('mj-') || idLower.includes('flux') || idLower.includes('nano-banana') || idLower.includes('banana') || idLower.includes('image') || idLower.includes('jimeng') || idLower.includes('sd-') || idLower.includes('stable-diffusion') || idLower.includes('sana') || idLower.includes('kling') || idLower.includes('cogview') || idLower.includes('ideogram')) {
                return 'image';
            }
            return fallback;
        }

        function inferModelGroup(modelId, fallback = '其他接口模型') {
            const idLower = String(modelId || '').toLowerCase();
            if (idLower.includes('gemini') || idLower.includes('nano-banana') || idLower.includes('banana')) return 'Google / Gemini';
            if (idLower.includes('gpt') || idLower.includes('dall-e') || idLower.includes('o1') || idLower.includes('o3')) return 'OpenAI / GPT';
            if (idLower.includes('flux')) return 'Flux';
            if (idLower.includes('qwen')) return '阿里千问';
            if (idLower.includes('doubao') || idLower.includes('jimeng')) return '字节豆包';
            if (idLower.includes('claude')) return 'Anthropic / Claude';
            if (idLower.includes('mj') || idLower.includes('midjourney')) return 'Midjourney';
            return fallback;
        }

        function normalizeCategories(categories, fallbackType = 'chat', fallbackGroup = '自定义') {
            let cats = [];
            if (Array.isArray(categories)) {
                cats = categories.map(c => String(c || '').trim()).filter(Boolean);
            } else if (typeof categories === 'string' && categories.trim()) {
                cats = categories.split(/[,，/| ]+/).map(c => c.trim()).filter(Boolean);
            }
            if (cats.length === 0) {
                const typeLabel = fallbackType === 'image' ? '图片' : '对话';
                cats = [typeLabel];
                if (fallbackGroup && fallbackGroup !== '自定义' && fallbackGroup !== '其他接口模型') {
                    cats.push(fallbackGroup);
                }
            }
            return Array.from(new Set(cats));
        }

        function getCustomModelRealId(model) {
            return String(model?.modelId || model?.id || '').trim();
        }

        function getCustomModelRef(model) {
            return String(model?.uid || model?.ref || model?.customId || model?.id || '').trim();
        }

        function findCustomModelByRef(modelRef) {
            const ref = String(modelRef || '').trim();
            if (!ref) return null;
            const models = getCustomModels().filter(m => m && getCustomModelRealId(m));
            return models.find(m => getCustomModelRef(m) === ref)
                || models.find(m => !m.uid && getCustomModelRealId(m) === ref)
                || null;
        }

        function resolveModelId(modelRef) {
            const customModel = findCustomModelByRef(modelRef);
            return customModel ? getCustomModelRealId(customModel) : modelRef;
        }

        function isModelMatchUsage(model, usageType = 'image') {
            if (!model) return false;
            const cats = Array.isArray(model.categories) ? model.categories : normalizeCategories(model.categories, model.type, model.group);
            if (usageType === 'image') {
                return cats.includes('图片') || model.type === 'image';
            }
            if (usageType === 'chat') {
                return cats.includes('对话') || model.type === 'chat';
            }
            return true;
        }

        function normalizeDrawingParams(params, modelId = '') {
            const validKeys = window.DRAWING_PARAM_KEYS || ['ratio', 'size', 'resolution', 'count', 'mode', 'quality', 'format', 'background', 'thinking', 'grounding'];
            let list = [];
            if (Array.isArray(params)) {
                list = params.map(p => String(p || '').trim().toLowerCase()).filter(p => validKeys.includes(p));
            } else if (typeof params === 'string' && params.trim()) {
                list = params.split(/[,，/| ]+/).map(p => p.trim().toLowerCase()).filter(p => validKeys.includes(p));
            } else if (params && typeof params === 'object') {
                list = validKeys.filter(k => !!params[k]);
            }
            
            if (list.length === 0) {
                return Array.from(window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
            }

            // 互斥处理："比例、尺寸" 与 "分辨率" 二选一
            const hasResolution = list.includes('resolution');
            const hasRatioOrSize = list.includes('ratio') || list.includes('size');
            if (hasResolution && hasRatioOrSize) {
                list = list.filter(k => k !== 'resolution');
            }

            return Array.from(new Set(list));
        }

        function getModelDrawingParams(modelRefOrId) {
            if (!modelRefOrId) return Array.from(window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);
            const all = typeof getAllModels === 'function' ? getAllModels() : [];
            const model = all.find(m => m.id === modelRefOrId || m.modelId === modelRefOrId)
                || (typeof findCustomModelByRef === 'function' ? findCustomModelByRef(modelRefOrId) : null);
            if (model && model.drawingParams !== undefined && model.drawingParams !== null) {
                return normalizeDrawingParams(model.drawingParams, model.modelId || model.id);
            }
            return normalizeDrawingParams(null, modelRefOrId);
        }

        function getAllModels() {
            const customModels = getCustomModels()
                .filter(m => m && getCustomModelRealId(m))
                .map(m => {
                    const modelId = getCustomModelRealId(m);
                    const modelRef = getCustomModelRef(m);
                    const inferredType = inferModelType(modelId, m.type || 'chat');
                    const inferredGroup = m.group || inferModelGroup(modelId, '自定义');
                    const categories = normalizeCategories(m.categories, inferredType, inferredGroup);
                    const group = categories.find(c => c !== '图片' && c !== '对话') || m.group || '自定义';
                    const defaultAlias = (window.SYSTEM_MODEL_ALIASES && window.SYSTEM_MODEL_ALIASES[modelId]) || '';
                    const note = m.note !== undefined && m.note !== null && String(m.note).trim() !== '' ? String(m.note).trim() : defaultAlias;
                    const drawingParams = normalizeDrawingParams(m.drawingParams, modelId);
                    return {
                        ...m,
                        id: modelRef,
                        modelId,
                        name: m.name || modelId,
                        note,
                        source: m.source || '自定义',
                        categories,
                        group,
                        drawingParams,
                        type: categories.includes('图片') ? 'image' : 'chat',
                        isCustom: true
                    };
                });

            const systemModels = (Array.isArray(SYSTEM_MODELS) ? SYSTEM_MODELS : []).map(m => {
                const modelId = m.modelId || m.id;
                const categories = normalizeCategories(m.categories, m.type || 'image', m.group || 'Google / Gemini');
                const drawingParams = normalizeDrawingParams(m.drawingParams, modelId);
                return {
                    ...m,
                    id: m.id || modelId,
                    modelId,
                    name: m.name || modelId,
                    note: m.note || (window.SYSTEM_MODEL_ALIASES && window.SYSTEM_MODEL_ALIASES[modelId]) || '',
                    source: m.source || '官方内置',
                    categories,
                    group: m.group || 'Google / Gemini',
                    drawingParams,
                    type: categories.includes('图片') ? 'image' : 'chat',
                    isSystem: true
                };
            });

            // 全站可用模型列表严格来源于用户保存的 customModels 与内置 systemModels，未勾选导入的 API 原始模型绝不混入
            const all = [...systemModels, ...customModels];
            const map = new Map();
            all.forEach(m => map.set(m.id, m)); 
            return Array.from(map.values());
        }

        function getModelDisplayName(model) {
            if (!model) return '';
            const realId = model.modelId || model.id || '';
            const alias = (window.SYSTEM_MODEL_ALIASES && window.SYSTEM_MODEL_ALIASES[realId]) || '';
            const note = String(model.note || '').trim();
            if (note) return note;
            if (alias) return alias;
            if (model.name && model.name !== realId) return model.name;
            return realId || '';
        }

        function refreshApiMemoryList() {
            const listEl = document.getElementById('api-memory-list');
            if (!listEl) return;
            const memories = getApiMemoryList();
            if (memories.length === 0) {
                listEl.innerHTML = '<div style="padding:10px; text-align:center; color:#94a3b8; font-size:12px;">暂无保存的记忆</div>';
                return;
            }
            listEl.innerHTML = memories.map(item => `
                <div style="display:flex; flex-direction:column; gap:6px; background:white; border:1px solid #e2e8f0; border-radius:8px; padding:8px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                        <div style="font-size:13px; font-weight:600; color:#0f172a; word-break:break-word;">${item.name}</div>
                        <div style="display:flex; gap:6px; flex-shrink:0;">
                            <button class="btn btn-cancel" style="padding:3px 8px; font-size:11px;" onclick="applyApiMemory('${item.id}')">使用</button>
                            <button class="btn btn-cancel" style="padding:3px 8px; font-size:11px;" onclick="editApiMemory('${item.id}')">修改</button>
                            <button class="btn btn-danger" style="padding:3px 8px; font-size:11px;" onclick="deleteApiMemory('${item.id}')">删除</button>
                        </div>
                    </div>
                    <div style="font-size:11px; color:#64748b; word-break:break-all;">${item.baseUrl}</div>
                    <div style="font-size:11px; color:#94a3b8; word-break:break-all;">${item.apiKey ? `KEY: ${item.apiKey.slice(0, 4)}...${item.apiKey.slice(-4)}` : 'KEY: 空'}</div>
                </div>
            `).join('');
        }

        function applyApiMemory(id) {
            const item = getApiMemoryList().find(entry => entry.id === id);
            if (!item) return;
            document.getElementById('cfg-apikey').value = item.apiKey || '';
            document.getElementById('cfg-baseurl').value = item.baseUrl || '';
            const userIdInput = document.getElementById('cfg-new-api-user-id');
            if (userIdInput) userIdInput.value = item.newApiUserId || '';
            const systemTokenInput = document.getElementById('cfg-new-api-system-token');
            if (systemTokenInput) systemTokenInput.value = item.newApiSystemToken || '';
            const nameInput = document.getElementById('api-memory-name');
            if (nameInput) nameInput.value = item.name || '';
            showToast('已载入记忆');
            if (typeof saveSettings === 'function') saveSettings({ realtime: true });
        }

        function generateModelSelectHTML(selectedModelId) {
            let html = '';
            const allModels = getAllModels();
            const grouped = {};
            allModels.forEach(m => {
                if(!grouped[m.group]) grouped[m.group] = [];
                grouped[m.group].push(m);
            });
            for(const group in grouped) {
                html += `<optgroup label="${escapeHtml(group)}">`;
                grouped[group].forEach(m => {
                    html += `<option value="${escapeHtml(m.id)}" ${selectedModelId === m.id ? 'selected' : ''}>${escapeHtml(getModelDisplayName(m))}</option>`;
                });
                html += `</optgroup>`;
            }
            return html;
        }

        window.selectModelFromDropdown = function(modelId, nodeId) {
            const node = state.nodes.find(n => n.id === nodeId);
            if(node) {
                const oldModel = node.model;
                if(node.type === 'ai') {
                    const wasGPT2 = typeof window.isGPTImage2Model === 'function' ? window.isGPTImage2Model(oldModel) : String(oldModel || '').toLowerCase().startsWith('gpt-image-2');
                    const isGPT2 = typeof window.isGPTImage2Model === 'function' ? window.isGPTImage2Model(modelId) : String(modelId || '').toLowerCase().startsWith('gpt-image-2');
                    
                    if (wasGPT2 && !isGPT2) {
                        const sizeNorm = String(node.imageSize || '').trim().toLowerCase();
                        if (sizeNorm.includes('3840') || sizeNorm.includes('2160') || sizeNorm.includes('4k')) {
                            node.imageSize = '4K';
                        } else if (sizeNorm.includes('2048') || sizeNorm.includes('2k')) {
                            node.imageSize = '2K';
                        } else if (sizeNorm.includes('1024') || sizeNorm.includes('1536') || sizeNorm.includes('1k')) {
                            node.imageSize = '1K';
                        } else {
                            node.imageSize = 'Auto';
                        }
                    } else if (!wasGPT2 && isGPT2) {
                        const sizeNorm = String(node.imageSize || '').trim().toLowerCase();
                        if (sizeNorm === '4k' || sizeNorm === '8k') {
                            node.imageSize = '3840x2160';
                        } else if (sizeNorm === '2k') {
                            node.imageSize = '2048x2048';
                        } else if (sizeNorm === '1k' || sizeNorm === '512px') {
                            node.imageSize = '1024x1024';
                        } else if (sizeNorm === 'auto') {
                            node.imageSize = 'auto';
                        } else {
                            const parsed = typeof window.parseGPTImageResolution === 'function' ? window.parseGPTImageResolution(sizeNorm) : null;
                            if (!parsed) node.imageSize = 'auto';
                        }
                    } else {
                        const wasGPT = typeof window.isGPTImageModel === 'function' && window.isGPTImageModel(oldModel);
                        const isGPT = typeof window.isGPTImageModel === 'function' && window.isGPTImageModel(modelId);
                        
                        if (wasGPT && !isGPT) {
                            const oldRatio = node.aspectRatio || 'Auto';
                            const sizes = window.GPT_IMAGE_RATIO_SIZES[oldRatio] || window.GPT_IMAGE_RATIO_SIZES['Auto'];
                            const oldIndex = sizes.findIndex(opt => opt.value.toLowerCase() === String(node.imageSize || '').toLowerCase());
                            if (oldIndex === 1) node.imageSize = '1K';
                            else if (oldIndex === 2) node.imageSize = '2K';
                            else if (oldIndex === 3) node.imageSize = '4K';
                            else node.imageSize = 'Auto';
                        } else if (!wasGPT && isGPT) {
                            if (['1:4', '1:8', '4:1', '8:1'].includes(node.aspectRatio)) {
                                node.aspectRatio = 'Auto';
                            }
                            const newSizes = window.GPT_IMAGE_RATIO_SIZES[node.aspectRatio || 'Auto'] || window.GPT_IMAGE_RATIO_SIZES['Auto'];
                            const sizeNorm = String(node.imageSize || '').trim().toLowerCase();
                            if (sizeNorm === '512px' || sizeNorm === '1k') {
                                node.imageSize = newSizes[1] ? newSizes[1].value : 'Auto';
                            } else if (sizeNorm === '2k') {
                                node.imageSize = newSizes[2] ? newSizes[2].value : 'Auto';
                            } else if (sizeNorm === '4k' || sizeNorm === '8k') {
                                node.imageSize = newSizes[3] ? newSizes[3].value : 'Auto';
                            } else {
                                node.imageSize = 'Auto';
                            }
                        }
                    }
                }
                
                node.model = modelId;
                if(node.type === 'ai') {
                    localStorage.setItem('ai_model', modelId);
                    saveLastAIParams(node);
                } else if (node.type === 'chat') {
                    localStorage.setItem('chat_model', modelId);
                }
                
                // 局部更新下拉选择器的触发文本与 title，不重绘整个节点
                // 如果是绘图（ai）节点，因为需要根据模型决定是否显示/隐藏质量参数选择栏，则需要完整重绘
                const nodeEl = document.getElementById(nodeId);
                if (node.type === 'ai') {
                    markNodeDirty(nodeId);
                    renderNodes();
                } else if (nodeEl) {
                    const currentModel = getAllModels().find(m => m.id === modelId);
                    const currentModelName = currentModel ? getModelDisplayName(currentModel) : modelId;
                    const msTriggerText = nodeEl.querySelector('.ms-trigger-text');
                    if (msTriggerText) {
                        msTriggerText.textContent = currentModelName || '';
                    } else {
                        const msTrigger = nodeEl.querySelector('.ms-trigger');
                        if (msTrigger) msTrigger.textContent = currentModelName || '';
                    }
                    const msTrigger = nodeEl.querySelector('.ms-trigger');
                    if (msTrigger) msTrigger.title = modelId || '';
                } else {
                    markNodeDirty(nodeId);
                    renderNodes();
                }

                updateAlignPanelVisibility();
                document.querySelectorAll('.ms-dropdown.show').forEach(el => {
                    el.classList.remove('show');
                    el.closest('.node')?.classList.remove('model-dropdown-open');
                });
                recordHistory();
            }
        };

        window.toggleFavFromDropdown = function(e, modelId, nodeId) {
            e.stopPropagation();
            let favs = getFavoriteModels();
            if (favs.includes(modelId)) favs = favs.filter(id => id !== modelId);
            else favs.push(modelId);
            saveFavoriteModels(favs);
            forcePersistConfig();
            
            const dropdown = e.target.closest('.ms-dropdown');
            if (dropdown) {
                const listEl = dropdown.querySelector('.ms-list');
                const filterText = dropdown.querySelector('.ms-search').value;
                renderDropdownList(listEl, nodeId, filterText);
            }
        };

        function buildModelItem(m, isFav, nodeId) {
            const displayName = getModelDisplayName(m);
            const realId = m.modelId || m.id || '';
            const showSubId = displayName !== realId && realId;
            const sourceLabel = m.source || '自定义';
            return `
                <div class="ms-item" data-model-id="${escapeHtml(m.id)}" data-node-id="${escapeHtml(nodeId)}" onclick="selectModelFromDropdown(this.dataset.modelId, this.dataset.nodeId)">
                    <div class="ms-fav-btn ${isFav ? 'active' : ''}" title="收藏/取消" data-model-id="${escapeHtml(m.id)}" data-node-id="${escapeHtml(nodeId)}" onclick="toggleFavFromDropdown(event, this.dataset.modelId, this.dataset.nodeId)">
                        <svg viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                    </div>
                    <div class="ms-info-col">
                        <div class="ms-name-row">
                            <span class="ms-name" title="${escapeHtml(realId)}">${escapeHtml(displayName)}</span>
                            <span class="ms-source-badge" title="来源: ${escapeHtml(sourceLabel)}">${escapeHtml(sourceLabel)}</span>
                        </div>
                        ${showSubId ? `<div class="ms-sub-id" title="API 请求名称: ${escapeHtml(realId)}">${escapeHtml(realId)}</div>` : ''}
                    </div>
                </div>
            `;
        }

        function renderDropdownList(listEl, nodeId, filterText = '') {
            const node = state.nodes.find(n => n.id === nodeId);
            const nodeType = node ? (node.type === 'ai' ? 'image' : 'chat') : 'chat';
            
            // 精准按多分类/使用场景过滤模型
            const allModels = getAllModels().filter(m => isModelMatchUsage(m, nodeType));
            const favs = getFavoriteModels();
            let html = '';
            
            const searchKw = String(filterText || '').trim().toLowerCase();
            const filtered = allModels.filter(m => {
                if (!searchKw) return true;
                const matchNote = String(m.note || '').toLowerCase().includes(searchKw);
                const matchName = String(m.name || '').toLowerCase().includes(searchKw);
                const matchModelId = String(m.modelId || '').toLowerCase().includes(searchKw);
                const matchId = String(m.id || '').toLowerCase().includes(searchKw);
                const matchSource = String(m.source || '').toLowerCase().includes(searchKw);
                const matchCats = Array.isArray(m.categories) && m.categories.some(c => String(c).toLowerCase().includes(searchKw));
                return matchNote || matchName || matchModelId || matchId || matchSource || matchCats;
            });
            
            const favModels = filtered.filter(m => favs.includes(m.id));
            if (favModels.length > 0) {
                html += `
                    <div class="ms-group is-fav-group">
                        <div class="ms-group-left">
                            <span class="ms-group-icon">⭐</span>
                            <span class="ms-group-title">我的收藏</span>
                        </div>
                        <span class="ms-group-count">${favModels.length}</span>
                    </div>
                `;
                favModels.forEach(m => html += buildModelItem(m, true, nodeId));
            }
            
            const grouped = {};
            filtered.filter(m => !favs.includes(m.id)).forEach(m => {
                const grp = m.group || '其他接口模型';
                if(!grouped[grp]) grouped[grp] = [];
                grouped[grp].push(m);
            });
            
            const groups = Object.keys(grouped).sort((a, b) => {
                let idxA = PRIORITY_GROUPS.indexOf(a); let idxB = PRIORITY_GROUPS.indexOf(b);
                if(idxA === -1) idxA = 999; if(idxB === -1) idxB = 999;
                return idxA - idxB;
            });

            groups.forEach(g => {
                const groupItems = grouped[g] || [];
                html += `
                    <div class="ms-group">
                        <div class="ms-group-left">
                            <span class="ms-group-indicator"></span>
                            <span class="ms-group-title">${escapeHtml(g)}</span>
                        </div>
                        <span class="ms-group-count">${groupItems.length}</span>
                    </div>
                `;
                groupItems.forEach(m => html += buildModelItem(m, false, nodeId));
            });

            if(filtered.length === 0) html += `<div style="padding:16px;text-align:center;font-size:12px;color:var(--text-muted);">无匹配模型</div>`;
            listEl.innerHTML = html;
        }

        document.addEventListener('mousedown', (e) => {
            if (!e.target.closest('.ms-dropdown') && !e.target.closest('.ms-trigger')) {
                document.querySelectorAll('.ms-dropdown.show').forEach(el => {
                    el.classList.remove('show');
                    el.closest('.node')?.classList.remove('model-dropdown-open');
                });
            }
        });

        // === 查重检测辅助函数 ===
        function checkModelDuplicateStatus(modelId) {
            const customModels = typeof getCustomModels === 'function' ? getCustomModels() : [];
            const allModels = typeof getAllModels === 'function' ? getAllModels() : [];
            const idNorm = String(modelId || '').trim().toLowerCase();
            if (!idNorm) return { isDuplicate: false, inCustom: false, model: null, existingSource: '' };
            
            const customMatch = customModels.find(m => {
                const realId = (m.modelId || m.id || '').trim().toLowerCase();
                return realId === idNorm;
            });
            if (customMatch) {
                return {
                    isDuplicate: true,
                    inCustom: true,
                    model: customMatch,
                    existingSource: customMatch.source || '自定义'
                };
            }
            
            const allMatch = allModels.find(m => {
                const realId = (m.modelId || m.id || '').trim().toLowerCase();
                return realId === idNorm;
            });
            if (allMatch) {
                return {
                    isDuplicate: true,
                    inCustom: false,
                    model: allMatch,
                    existingSource: allMatch.source || '官方内置'
                };
            }

            return {
                isDuplicate: false,
                inCustom: false,
                model: null,
                existingSource: ''
            };
        }

        // === API 模型同步弹窗状态管理 ===
        window.apiSyncState = {
            models: [],
            detectedSource: 'API同步',
            apiType: 'openai',
            selectedIds: new Set(),
            currentFilterTab: 'all',
            searchKw: ''
        };

        function openApiModelSyncModal(models, detectedSource, apiType) {
            window.apiSyncState.models = Array.isArray(models) ? models : [];
            window.apiSyncState.detectedSource = detectedSource || 'API同步';
            window.apiSyncState.apiType = apiType || 'openai';
            window.apiSyncState.selectedIds = new Set(window.apiSyncState.models.map(m => m.modelId || m.id));
            window.apiSyncState.currentFilterTab = 'all';
            window.apiSyncState.searchKw = '';

            const subTitleEl = document.getElementById('api-sync-modal-subtitle');
            if (subTitleEl) {
                subTitleEl.textContent = `从接口成功获取到 ${window.apiSyncState.models.length} 个模型，请勾选需要导入的模型`;
            }

            const sourceInput = document.getElementById('api-sync-source-input');
            if (sourceInput) {
                sourceInput.value = window.apiSyncState.detectedSource;
            }

            const searchInput = document.getElementById('api-sync-search-input');
            if (searchInput) {
                searchInput.value = '';
            }

            // 重置 tab 激活样式
            document.querySelectorAll('.api-sync-filter-tab').forEach(tab => {
                tab.classList.toggle('active', tab.dataset.apiFilter === 'all');
            });

            renderApiModelSyncList();

            const modal = document.getElementById('api-model-sync-modal');
            if (modal) {
                modal.classList.add('show');
            }
        }

        function closeApiModelSyncModal() {
            const modal = document.getElementById('api-model-sync-modal');
            if (modal) {
                modal.classList.remove('show');
            }
        }

        function setApiSyncFilterTab(tab) {
            window.apiSyncState.currentFilterTab = tab || 'all';
            document.querySelectorAll('.api-sync-filter-tab').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.apiFilter === window.apiSyncState.currentFilterTab);
            });
            renderApiModelSyncList();
        }

        function renderApiModelSyncList() {
            const listEl = document.getElementById('api-sync-model-list');
            if (!listEl) return;

            const searchInput = document.getElementById('api-sync-search-input');
            const searchKw = searchInput ? searchInput.value.trim().toLowerCase() : '';
            window.apiSyncState.searchKw = searchKw;

            const allFetched = window.apiSyncState.models || [];
            const filterTab = window.apiSyncState.currentFilterTab || 'all';
            const selectedIds = window.apiSyncState.selectedIds;

            // 计算各类计数
            let countAll = allFetched.length;
            let countImage = 0;
            let countChat = 0;
            let countNew = 0;
            let countDup = 0;

            const modelStatuses = allFetched.map(m => {
                const modelId = m.modelId || m.id || '';
                const dupInfo = checkModelDuplicateStatus(modelId);
                const isImage = m.type === 'image' || (Array.isArray(m.categories) && m.categories.includes('图片'));
                if (isImage) countImage++; else countChat++;
                if (dupInfo.isDuplicate) countDup++; else countNew++;
                return {
                    model: m,
                    modelId,
                    isImage,
                    dupInfo
                };
            });

            // 更新头部 Tab 计数
            const countAllEl = document.getElementById('api-sync-count-all');
            if (countAllEl) countAllEl.textContent = countAll;
            const countImageEl = document.getElementById('api-sync-count-image');
            if (countImageEl) countImageEl.textContent = countImage;
            const countChatEl = document.getElementById('api-sync-count-chat');
            if (countChatEl) countChatEl.textContent = countChat;
            const countNewEl = document.getElementById('api-sync-count-new');
            if (countNewEl) countNewEl.textContent = countNew;
            const countDupEl = document.getElementById('api-sync-count-dup');
            if (countDupEl) countDupEl.textContent = countDup;

            // 根据 tab 与 searchKw 过滤
            const filtered = modelStatuses.filter(item => {
                if (filterTab === 'image' && !item.isImage) return false;
                if (filterTab === 'chat' && item.isImage) return false;
                if (filterTab === 'new' && item.dupInfo.isDuplicate) return false;
                if (filterTab === 'duplicate' && !item.dupInfo.isDuplicate) return false;

                if (searchKw) {
                    const matchId = item.modelId.toLowerCase().includes(searchKw);
                    const matchName = String(item.model.name || '').toLowerCase().includes(searchKw);
                    return matchId || matchName;
                }
                return true;
            });

            // 更新全选与选中统计
            const totalSelected = selectedIds.size;
            const selectedCountEl = document.getElementById('api-sync-selected-count');
            if (selectedCountEl) {
                selectedCountEl.textContent = `已选 ${totalSelected} / ${countAll}`;
            }

            const importBtn = document.getElementById('api-sync-import-btn');
            if (importBtn) {
                importBtn.textContent = `导入所选模型 (${totalSelected})`;
                importBtn.disabled = totalSelected === 0;
                importBtn.style.opacity = totalSelected === 0 ? '0.5' : '1';
                importBtn.style.cursor = totalSelected === 0 ? 'not-allowed' : 'pointer';
            }

            const selectAllCheckbox = document.getElementById('api-sync-select-all');
            if (selectAllCheckbox) {
                if (filtered.length === 0) {
                    selectAllCheckbox.checked = false;
                    selectAllCheckbox.indeterminate = false;
                } else {
                    const allFilteredSelected = filtered.every(item => selectedIds.has(item.modelId));
                    const someFilteredSelected = filtered.some(item => selectedIds.has(item.modelId));
                    selectAllCheckbox.checked = allFilteredSelected;
                    selectAllCheckbox.indeterminate = !allFilteredSelected && someFilteredSelected;
                }
            }

            if (filtered.length === 0) {
                listEl.innerHTML = `
                    <div style="grid-column: 1 / -1; padding: 36px 12px; text-align: center; color: var(--text-muted);">
                        <svg class="svg-icon" viewBox="0 0 24 24" style="width:32px; height:32px; margin-bottom:8px; opacity:0.6;"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                        <div style="font-size:13px; font-weight:500;">没有找到符合条件的模型</div>
                    </div>
                `;
                return;
            }

            listEl.innerHTML = filtered.map(item => {
                const m = item.model;
                const modelId = item.modelId;
                const isSelected = selectedIds.has(modelId);
                const isDup = item.dupInfo.isDuplicate;
                const existingSource = item.dupInfo.existingSource;
                const typeLabel = item.isImage ? '图片' : '对话';
                const typeClass = item.isImage ? 'is-image' : 'is-chat';

                const statusBadge = isDup
                    ? `<span class="api-sync-status-badge is-dup" title="已存在于本地模型库">⚠️ 已存在</span>`
                    : `<span class="api-sync-status-badge is-new" title="未在本地模型库中">✨ 新模型</span>`;

                const metaInfo = isDup
                    ? `<div class="api-sync-item-source-info" title="当前已有来源: ${escapeHtml(existingSource)}">原来源: ${escapeHtml(existingSource)}</div>`
                    : (m.name && m.name !== modelId ? `<div class="api-sync-item-desc" title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</div>` : '');

                return `
                    <div class="api-sync-item ${isSelected ? 'selected' : ''}" onclick="toggleApiModelSyncSelection('${escapeHtml(modelId)}', event)">
                        <div class="api-sync-item-checkbox" onclick="event.stopPropagation()">
                            <input type="checkbox" ${isSelected ? 'checked' : ''} onchange="toggleApiModelSyncSelection('${escapeHtml(modelId)}', event)">
                        </div>
                        <div class="api-sync-item-main">
                            <div class="api-sync-item-top">
                                <span class="api-sync-item-id" title="${escapeHtml(modelId)}">${escapeHtml(modelId)}</span>
                                <div class="api-sync-item-tags">
                                    <span class="api-sync-cat-badge ${typeClass}">${typeLabel}</span>
                                    ${statusBadge}
                                </div>
                            </div>
                            <div class="api-sync-item-meta">
                                <span style="font-size:10.5px; color:var(--text-soft);">${escapeHtml(m.group || '其他')}</span>
                                ${metaInfo}
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }

        function toggleApiModelSyncSelection(modelId, event) {
            if (event) event.stopPropagation();
            const selectedIds = window.apiSyncState.selectedIds;
            if (selectedIds.has(modelId)) {
                selectedIds.delete(modelId);
            } else {
                selectedIds.add(modelId);
            }
            renderApiModelSyncList();
        }

        function toggleSelectAllApiSyncModels(checked) {
            const allFetched = window.apiSyncState.models || [];
            const searchKw = window.apiSyncState.searchKw;
            const filterTab = window.apiSyncState.currentFilterTab || 'all';

            // 针对当前筛选视图进行全选或全不选
            allFetched.forEach(m => {
                const modelId = m.modelId || m.id || '';
                const dupInfo = checkModelDuplicateStatus(modelId);
                const isImage = m.type === 'image' || (Array.isArray(m.categories) && m.categories.includes('图片'));
                
                let matchFilter = true;
                if (filterTab === 'image' && !isImage) matchFilter = false;
                if (filterTab === 'chat' && isImage) matchFilter = false;
                if (filterTab === 'new' && dupInfo.isDuplicate) matchFilter = false;
                if (filterTab === 'duplicate' && !dupInfo.isDuplicate) matchFilter = false;

                if (matchFilter && searchKw) {
                    const matchId = modelId.toLowerCase().includes(searchKw);
                    const matchName = String(m.name || '').toLowerCase().includes(searchKw);
                    matchFilter = matchId || matchName;
                }

                if (matchFilter) {
                    if (checked) {
                        window.apiSyncState.selectedIds.add(modelId);
                    } else {
                        window.apiSyncState.selectedIds.delete(modelId);
                    }
                }
            });
            renderApiModelSyncList();
        }

        function selectOnlyNewApiSyncModels() {
            window.apiSyncState.selectedIds.clear();
            const allFetched = window.apiSyncState.models || [];
            allFetched.forEach(m => {
                const modelId = m.modelId || m.id || '';
                const dupInfo = checkModelDuplicateStatus(modelId);
                if (!dupInfo.isDuplicate) {
                    window.apiSyncState.selectedIds.add(modelId);
                }
            });
            renderApiModelSyncList();
            showToast('已仅勾选所有新模型');
        }

        function selectOnlyDuplicateApiSyncModels() {
            window.apiSyncState.selectedIds.clear();
            const allFetched = window.apiSyncState.models || [];
            allFetched.forEach(m => {
                const modelId = m.modelId || m.id || '';
                const dupInfo = checkModelDuplicateStatus(modelId);
                if (dupInfo.isDuplicate) {
                    window.apiSyncState.selectedIds.add(modelId);
                }
            });
            renderApiModelSyncList();
            showToast('已仅勾选所有已有模型');
        }

        // === 执行导入所选模型 (查重追加来源) ===
        function importSelectedApiModels() {
            const selectedIds = window.apiSyncState.selectedIds;
            if (!selectedIds || selectedIds.size === 0) {
                showToast('请至少勾选一个要导入的模型');
                return;
            }

            const sourceInput = document.getElementById('api-sync-source-input');
            const syncSource = (sourceInput ? sourceInput.value.trim() : '') || window.apiSyncState.detectedSource || 'API同步';
            const apiType = window.apiSyncState.apiType || 'openai';

            let customModels = typeof getCustomModels === 'function' ? getCustomModels() : [];
            const allFetched = window.apiSyncState.models || [];
            const selectedModels = allFetched.filter(m => selectedIds.has(m.modelId || m.id));

            let newCount = 0;
            let duplicateCount = 0;

            selectedModels.forEach(m => {
                const modelId = m.modelId || m.id;
                const dupInfo = checkModelDuplicateStatus(modelId);

                if (dupInfo.isDuplicate) {
                    duplicateCount++;
                    // 如果已在自定义模型库中
                    if (dupInfo.inCustom) {
                        const idx = customModels.findIndex(item => {
                            const realId = (item.modelId || item.id || '').trim().toLowerCase();
                            return realId === modelId.toLowerCase();
                        });
                        if (idx >= 0) {
                            const existingModel = customModels[idx];
                            // 拆分并追加来源渠道（去重）
                            const existingSources = String(existingModel.source || '')
                                .split(/[,，/]+/)
                                .map(s => s.trim())
                                .filter(Boolean);
                            if (!existingSources.includes(syncSource)) {
                                existingSources.push(syncSource);
                            }
                            existingModel.source = existingSources.join(', ');

                            // 合并分类
                            const mergedCats = Array.from(new Set([...(existingModel.categories || []), ...(m.categories || [])]));
                            existingModel.categories = mergedCats;
                            existingModel.type = mergedCats.includes('图片') ? 'image' : 'chat';
                        }
                    } else {
                        // 在内置系统模型中，生成自定义覆盖条目并追加来源
                        const uid = typeof createCustomModelUid === 'function' ? createCustomModelUid(customModels) : `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
                        const existingSources = String(dupInfo.existingSource || '官方内置')
                            .split(/[,，/]+/)
                            .map(s => s.trim())
                            .filter(Boolean);
                        if (!existingSources.includes(syncSource)) {
                            existingSources.push(syncSource);
                        }
                        const categories = m.categories || [m.type === 'image' ? '图片' : '对话'];
                        customModels.push({
                            id: modelId,
                            modelId,
                            uid,
                            name: m.name || modelId,
                            note: '',
                            source: existingSources.join(', '),
                            categories,
                            group: m.group || '自定义',
                            type: categories.includes('图片') ? 'image' : 'chat',
                            apiType: apiType,
                            apiKey: '',
                            baseUrl: ''
                        });
                    }
                } else {
                    // 全新模型，直接添加
                    newCount++;
                    const uid = typeof createCustomModelUid === 'function' ? createCustomModelUid(customModels) : `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
                    const categories = m.categories || [m.type === 'image' ? '图片' : '对话'];
                    const group = m.group || (typeof inferModelGroup === 'function' ? inferModelGroup(modelId, '自定义') : '自定义');
                    customModels.push({
                        id: modelId,
                        modelId,
                        uid,
                        name: m.name || modelId,
                        note: '',
                        source: syncSource,
                        categories,
                        group,
                        type: categories.includes('图片') ? 'image' : 'chat',
                        apiType: apiType,
                        apiKey: '',
                        baseUrl: ''
                    });
                }
            });

            if (typeof saveCustomModels === 'function') {
                saveCustomModels(customModels);
            }

            // 清理旧 API 缓存，确保全站模型严格以用户导入保存的 customModels 为准
            window.API_MODELS = [];
            try {
                localStorage.removeItem('cached_api_models');
            } catch (e) {}

            // 刷新全站模型视图与下拉列表
            if (typeof refreshModelViews === 'function') {
                refreshModelViews();
            } else {
                if (typeof renderCustomModelList === 'function') renderCustomModelList();
                const defaultModelSelect = document.getElementById('cfg-default-model');
                if (defaultModelSelect && typeof generateModelSelectHTML === 'function') {
                    defaultModelSelect.innerHTML = generateModelSelectHTML(aiConfig.defaultModel);
                    if (typeof syncCustomSelect === 'function') {
                        syncCustomSelect(defaultModelSelect);
                    }
                }
            }

            markAllNodesDirty();
            renderNodes();

            closeApiModelSyncModal();

            if (duplicateCount > 0) {
                showToast(`✅ 成功导入 ${selectedModels.length} 个模型（新增 ${newCount} 个，${duplicateCount} 个已追加来源）`);
            } else {
                showToast(`✅ 成功导入 ${selectedModels.length} 个新模型`);
            }

            if (typeof forcePersistConfig === 'function') {
                forcePersistConfig();
            }
        }

        // === 动态拉取模型 API 列表 (解析与清洗) ===
        async function fetchApiModels(manual = false) {
            // 如果非手动更新，且已经有缓存好的模型列表，则直接使用缓存，不发起重复请求
            if (!manual && window.API_MODELS && window.API_MODELS.length > 0) {
                return;
            }

            const formValues = manual ? readApiFormValues() : null;
            const apiType = formValues?.apiType || aiConfig.apiType;
            const baseUrl = formValues?.baseUrl || aiConfig.baseUrl;
            const apiKey = formValues?.apiKey || aiConfig.apiKey;
            if (!baseUrl || !apiKey) {
                if(manual) showToast("请先填写并保存 API KEY 和 BASE URL");
                return;
            }
            if(manual) showToast("正在同步云端模型列表...");

            let endpoint = apiType === 'gemini'
                ? (normalizeMookoGeminiBaseUrl(baseUrl) || stripComflyApiPath(baseUrl))
                : normalizeOpenAICompatBaseUrl(baseUrl);
            if (apiType === 'gemini' && endpoint && !endpoint.endsWith('/v1beta')) endpoint += '/v1beta';
            endpoint += '/models';

            try {
                const urlLower = String(baseUrl || '').toLowerCase();
                const isOfficial = apiType === 'gemini' && (urlLower.includes('googleapis.com') || urlLower.includes('google.dev') || !urlLower);
                let headers = { 'Content-Type': 'application/json' };
                if (isOfficial) {
                    headers['x-goog-api-key'] = apiKey;
                } else {
                    headers['Authorization'] = `Bearer ${apiKey}`;
                }

                let response = await fetch(endpoint, {
                    method: 'GET',
                    headers: headers
                });
                if (!response.ok && apiType === 'gemini' && !isOfficial) {
                    response = await fetch(endpoint, {
                        method: 'GET',
                        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' }
                    });
                }
                if (!response.ok) throw new Error('API fetch failed');
                const data = await response.json();
                
                const sourceModels = Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
                if (sourceModels.length > 0) {
                    RAW_API_MODELS = sourceModels.map(item => {
                        if (typeof item === 'string') {
                            return { id: item, name: item };
                        }
                        const rawId = item.id || item.name || '';
                        const cleanId = rawId.includes('/models/') ? rawId.split('/models/').pop() : rawId.replace(/^models\//, '');
                        const rawName = item.name || item.displayName || item.label || cleanId;
                        return cleanId ? { id: cleanId, name: rawName } : null;
                    }).filter(Boolean);
                    
                    const processedModels = new Map();
                    const detectedSource = inferModelSource(baseUrl, 'API同步');

                    RAW_API_MODELS.forEach(m => {
                        const id = m.id;
                        const name = m.name;
                        
                        const type = inferModelType(id, 'chat');
                        const group = inferModelGroup(id, '其他接口模型');
                        
                        // 清晰度后缀合并 (例如 mj-v6-1k 和 mj-v6-2k 合并为 mj-v6)
                        let baseId = id;
                        if (type === 'image') {
                            const resMatch = id.match(/-(512px|1k|2k|4k)$/i);
                            if (resMatch) {
                                baseId = id.substring(0, resMatch.index);
                            }
                        }

                        if (!processedModels.has(baseId)) {
                            const categories = [type === 'image' ? '图片' : '对话'];
                            if (group && group !== '其他接口模型') categories.push(group);
                            processedModels.set(baseId, {
                                id: baseId,
                                modelId: baseId,
                                name: name,
                                note: '',
                                source: detectedSource,
                                categories,
                                group,
                                type,
                                apiType
                            });
                        }
                    });
                    
                    const fetchedList = Array.from(processedModels.values());
                    
                    if (manual) {
                        // 手动同步：弹出模型导入管理窗口，供用户多选/全选/检视查重后导入
                        openApiModelSyncModal(fetchedList, detectedSource, apiType);
                    } else {
                        // 后台静默加载：更新缓存
                        API_MODELS = fetchedList;
                        try {
                            localStorage.setItem('cached_api_models', JSON.stringify(API_MODELS));
                        } catch (e) {
                            console.error('保存模型列表缓存失败:', e);
                        }
                        markAllNodesDirty();
                        renderNodes(); 
                        const defaultModelSelect = document.getElementById('cfg-default-model');
                        if(defaultModelSelect) {
                            defaultModelSelect.innerHTML = generateModelSelectHTML(aiConfig.defaultModel);
                            if (typeof syncCustomSelect === 'function') {
                                syncCustomSelect(defaultModelSelect);
                            }
                        }
                    }
                } else {
                    if (manual) showToast("未从接口获取到模型数据");
                }
            } catch (error) {
                console.warn('同步模型失败:', error);
                if(manual) showToast("❌ 模型同步失败，请检查网络或配置");
            }
        }

window.inferModelSource = inferModelSource;
window.isModelMatchUsage = isModelMatchUsage;
window.normalizeCategories = normalizeCategories;
window.getAllModels = getAllModels;
window.inferModelType = inferModelType;
window.inferModelGroup = inferModelGroup;
window.getCustomModelRealId = getCustomModelRealId;
window.getCustomModelRef = getCustomModelRef;
window.findCustomModelByRef = findCustomModelByRef;
window.resolveModelId = resolveModelId;
window.getModelDisplayName = getModelDisplayName;
window.refreshApiMemoryList = refreshApiMemoryList;
window.applyApiMemory = applyApiMemory;
window.generateModelSelectHTML = generateModelSelectHTML;
window.buildModelItem = buildModelItem;
window.renderDropdownList = renderDropdownList;
window.fetchApiModels = fetchApiModels;
window.openApiModelSyncModal = openApiModelSyncModal;
window.closeApiModelSyncModal = closeApiModelSyncModal;
window.setApiSyncFilterTab = setApiSyncFilterTab;
window.renderApiModelSyncList = renderApiModelSyncList;
window.toggleApiModelSyncSelection = toggleApiModelSyncSelection;
window.toggleSelectAllApiSyncModels = toggleSelectAllApiSyncModels;
window.selectOnlyNewApiSyncModels = selectOnlyNewApiSyncModels;
window.selectOnlyDuplicateApiSyncModels = selectOnlyDuplicateApiSyncModels;
window.importSelectedApiModels = importSelectedApiModels;
window.checkModelDuplicateStatus = checkModelDuplicateStatus;
window.normalizeDrawingParams = normalizeDrawingParams;
window.getModelDrawingParams = getModelDrawingParams;

        // === 清空模型缓存列表 ===
        window.clearApiModels = function() {
            try {
                localStorage.removeItem('cached_api_models');
            } catch (e) {
                console.error('清空模型缓存失败:', e);
            }
            window.API_MODELS = [];
            window.RAW_API_MODELS = [];
            
            markAllNodesDirty();
            renderNodes();
            
            const defaultModelSelect = document.getElementById('cfg-default-model');
            if(defaultModelSelect) {
                defaultModelSelect.innerHTML = generateModelSelectHTML(aiConfig.defaultModel);
                if (typeof syncCustomSelect === 'function') {
                    syncCustomSelect(defaultModelSelect);
                }
            }
            showToast("已清空缓存的模型列表");
        };

