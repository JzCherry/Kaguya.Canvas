// 辉夜姬.Canvas - AI 绘图节点参数菜单与预设收藏夹管理模块 (node-ai-favorites.js)

function buildAIParamMenu(className, label, value, options) {
        const currentValue = value == null ? '' : String(value);
        const activeOption = options.find(option => option.value === currentValue) || options[0] || { value: currentValue, label: currentValue };
        const optionHtml = options.map(option => `
            <button class="ai-param-option ${option.value === currentValue ? 'active' : ''}" type="button" data-value="${escapeHtml(option.value)}">
                ${escapeHtml(option.label)}
            </button>
        `).join('');
        return `
            <div class="ai-param-row ai-param-card">
                <span class="ai-param-label">${escapeHtml(label)}</span>
                <div class="ai-param-menu ${className}" data-value="${escapeHtml(currentValue)}">
                    <button class="ai-param-trigger" type="button" title="${escapeHtml(activeOption.label)}">
                        <span>${escapeHtml(activeOption.label)}</span>
                    </button>
                    <div class="ai-param-options">
                        ${optionHtml}
                    </div>
                </div>
            </div>
        `;
}

function buildPromptFavoriteMenu(favoritePrompts) {
        const optionHtml = favoritePrompts.map(item => `
            <button class="ai-param-option prompt-fav-option" type="button" data-favorite-id="${escapeHtml(item.id)}" title="${escapeHtml(item.text)}">
                ${escapeHtml(formatPromptFavoriteLabel(item.text))}
            </button>
        `).join('');
        return `
            <div class="ai-param-menu prompt-fav-menu ${favoritePrompts.length ? '' : 'disabled'}" data-value="">
                <button class="ai-param-trigger prompt-fav-trigger" type="button" ${favoritePrompts.length ? '' : 'disabled'} title="${favoritePrompts.length ? '在光标处插入常用提示词' : '暂无常用提示词'}">
                    <span>常用提示词</span>
                </button>
                <div class="ai-param-options prompt-fav-options">
                    ${optionHtml || '<div class="prompt-fav-empty-menu">收藏后显示在这里</div>'}
                </div>
            </div>
        `;
}

function buildReversePromptMenu(favoritePrompts) {
        const optionHtml = favoritePrompts.map(item => `
            <button class="ai-param-option reverse-prompt-option" type="button" data-favorite-id="${escapeHtml(item.id)}" title="${escapeHtml(item.text)}">
                ${escapeHtml(formatReversePromptFavoriteLabel(item.text))}
            </button>
        `).join('');
        return `
            <div class="ai-param-menu reverse-prompt-menu ${favoritePrompts.length ? '' : 'disabled'}" data-value="">
                <button class="ai-param-trigger reverse-prompt-trigger" type="button" ${favoritePrompts.length ? '' : 'disabled'} title="${favoritePrompts.length ? '套用反推提示词' : '暂无反推提示词'}">
                    <span>反推提示词</span>
                </button>
                <div class="ai-param-options reverse-prompt-options">
                    ${optionHtml || '<div class="prompt-fav-empty-menu">收藏后显示在这里</div>'}
                </div>
            </div>
        `;
}

function buildAIParamFavoriteChipsHtml(activeFavoriteId) {
    const favoriteParams = typeof getNormalizedFavoriteAIParams === 'function' ? getNormalizedFavoriteAIParams() : [];
    if (!favoriteParams.length) {
        return '<span class="ai-param-fav-empty">收藏后显示在这里</span>';
    }
    return favoriteParams.map((item, idx) => {
        const isActive = item.id === activeFavoriteId;
        const label = typeof formatAIParamFavoriteLabel === 'function' ? formatAIParamFavoriteLabel(item) : (item.name || '参数预设');
        const title = typeof formatAIParamFavoriteTitle === 'function' ? formatAIParamFavoriteTitle(item) : label;
        return `
        <button class="ai-param-fav-chip ${isActive ? 'active' : ''}" type="button" draggable="true" data-favorite-id="${escapeHtml(item.id)}" data-index="${idx}" title="${escapeHtml(title)}" aria-pressed="${isActive ? 'true' : 'false'}">
            <span class="ai-param-fav-chip-text">${escapeHtml(label)}</span>
        </button>
    `;
    }).join('');
}

function startAIParamChipInlineRename(chip) {
    if (!chip || chip.querySelector('.ai-param-fav-rename-input')) return;
    const favoriteId = chip.dataset.favoriteId;
    const favoriteParams = typeof getNormalizedFavoriteAIParams === 'function' ? getNormalizedFavoriteAIParams() : [];
    const item = favoriteParams.find(p => p.id === favoriteId);
    if (!item) return;

    const textSpan = chip.querySelector('.ai-param-fav-chip-text') || chip;
    const currentName = item.name || '';
    const defaultLabel = typeof getAIParamFavoriteDefaultLabel === 'function' ? getAIParamFavoriteDefaultLabel(item) : '参数预设';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ai-param-fav-rename-input';
    input.value = currentName || defaultLabel;
    input.placeholder = defaultLabel;
    input.maxLength = 40;
    input.spellcheck = false;
    input.autocomplete = 'off';
    chip.setAttribute('draggable', 'false');
    chip.classList.add('renaming');

    let committed = false;
    const finish = (save) => {
        if (committed) return;
        committed = true;
        chip.classList.remove('renaming');
        chip.setAttribute('draggable', 'true');
        if (!save) {
            if (input.isConnected && textSpan && textSpan !== chip) {
                input.replaceWith(textSpan);
            } else if (input.isConnected) {
                input.remove();
                chip.textContent = typeof formatAIParamFavoriteLabel === 'function' ? formatAIParamFavoriteLabel(item) : defaultLabel;
            }
            return;
        }
        const rawVal = input.value.trim();
        const newName = (rawVal === defaultLabel || rawVal === '') ? '' : rawVal;
        if (newName !== (item.name || '')) {
            if (typeof renameFavoriteAIParam === 'function') {
                renameFavoriteAIParam(favoriteId, newName);
            }
            if (newName) {
                showToast(`收藏参数已命名为「${newName}」`);
            } else {
                showToast('已恢复默认参数名称');
            }
        } else {
            if (input.isConnected && textSpan && textSpan !== chip) {
                input.replaceWith(textSpan);
            }
        }
    };

    input.addEventListener('mousedown', e => e.stopPropagation());
    input.addEventListener('click', e => e.stopPropagation());
    input.addEventListener('dblclick', e => e.stopPropagation());
    input.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Enter') {
            e.preventDefault();
            finish(true);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            finish(false);
        }
    });
    input.addEventListener('blur', () => {
        finish(true);
    });

    if (textSpan && textSpan !== chip) {
        textSpan.replaceWith(input);
    } else {
        chip.innerHTML = '';
        chip.appendChild(input);
    }
    input.focus();
    input.select();
}

function showAIParamChipContextMenu(x, y, favoriteId, chip, node) {
    const existingMenu = document.getElementById('ai-param-chip-context-menu');
    if (existingMenu) existingMenu.remove();

    const params = typeof getNormalizedFavoriteAIParams === 'function' ? getNormalizedFavoriteAIParams() : [];
    const index = params.findIndex(p => p.id === favoriteId);
    if (index === -1) return;
    const isFirst = index === 0;
    const isLast = index === params.length - 1;

    const menu = document.createElement('div');
    menu.id = 'ai-param-chip-context-menu';
    menu.className = 'ai-param-chip-context-menu';

    menu.innerHTML = `
        <div class="menu-item" data-action="edit">
            <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            <span>编辑参数...</span>
        </div>
        <div class="menu-item" data-action="rename">
            <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>
            <span>修改名称...</span>
        </div>
        <div class="menu-item ${isFirst ? 'disabled' : ''}" data-action="move-left">
            <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
            <span>向前移动</span>
        </div>
        <div class="menu-item ${isLast ? 'disabled' : ''}" data-action="move-right">
            <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
            <span>向后移动</span>
        </div>
        <div class="menu-item ${isFirst ? 'disabled' : ''}" data-action="move-top">
            <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/><path d="M6 5h12"/></svg>
            <span>移至最前</span>
        </div>
        <div class="menu-divider"></div>
        <div class="menu-item text-danger" data-action="delete">
            <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>
            <span>删除此收藏</span>
        </div>
        <div class="menu-divider"></div>
        <div class="menu-item" data-action="manage">
            <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
            <span>管理全部收藏...</span>
        </div>
    `;

    document.body.appendChild(menu);

    const menuW = 160;
    const menuH = 220;
    const posX = Math.min(x, window.innerWidth - menuW - 12);
    const posY = Math.min(y, window.innerHeight - menuH - 12);
    menu.style.left = `${Math.max(8, posX)}px`;
    menu.style.top = `${Math.max(8, posY)}px`;

    const closeMenu = () => {
        menu.remove();
        document.removeEventListener('mousedown', onDocMouseDown);
        window.removeEventListener('keydown', onDocKeyDown);
    };

    const onDocMouseDown = (e) => {
        if (!menu.contains(e.target)) closeMenu();
    };
    const onDocKeyDown = (e) => {
        if (e.key === 'Escape') closeMenu();
    };

    setTimeout(() => {
        document.addEventListener('mousedown', onDocMouseDown);
        window.addEventListener('keydown', onDocKeyDown);
    }, 10);

    menu.addEventListener('mousedown', e => e.stopPropagation());
    menu.addEventListener('click', e => {
        e.stopPropagation();
        const actionItem = e.target.closest('.menu-item');
        if (!actionItem || actionItem.classList.contains('disabled')) return;
        const action = actionItem.dataset.action;
        closeMenu();

        if (action === 'edit') {
            openAIParamFavoriteEditModal(favoriteId, node);
        } else if (action === 'rename') {
            setTimeout(() => {
                startAIParamChipInlineRename(chip);
            }, 50);
        } else if (action === 'move-left') {
            if (typeof moveFavoriteAIParam === 'function') moveFavoriteAIParam(favoriteId, 'prev');
            showToast('已向前移动');
        } else if (action === 'move-right') {
            if (typeof moveFavoriteAIParam === 'function') moveFavoriteAIParam(favoriteId, 'next');
            showToast('已向后移动');
        } else if (action === 'move-top') {
            if (typeof moveFavoriteAIParam === 'function') moveFavoriteAIParam(favoriteId, 'top');
            showToast('已置顶');
        } else if (action === 'delete') {
            if (typeof deleteFavoriteAIParam === 'function') deleteFavoriteAIParam(favoriteId);
            showToast('已删除此收藏');
        } else if (action === 'manage') {
            openAIParamFavoritesManagerModal();
        }
    });
}

function openAIParamFavoritesManagerModal() {
    const existing = document.getElementById('ai-param-manager-modal-overlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'ai-param-manager-modal-overlay';
    overlay.className = 'modal-overlay show';

    const renderModalBody = () => {
        const params = typeof getNormalizedFavoriteAIParams === 'function' ? getNormalizedFavoriteAIParams() : [];
        if (!params.length) {
            return `
                <div class="ai-param-manager-empty">
                    <svg class="svg-icon" viewBox="0 0 24 24" style="width:36px;height:36px;stroke-width:1.5;color:var(--text-muted);" fill="none" stroke="currentColor"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                    <p style="margin-top:8px;font-weight:600;">暂无收藏的参数</p>
                    <span style="font-size:12px;color:var(--text-muted);">在绘图节点中配置好参数后，点击「收藏参数」即可添加到此处进行管理。</span>
                </div>
            `;
        }

        return `
            <div class="ai-param-manager-list" id="ai-param-manager-items">
                ${params.map((item, idx) => {
                    const defaultLabel = typeof getAIParamFavoriteDefaultLabel === 'function' ? getAIParamFavoriteDefaultLabel(item) : '参数预设';
                    const modelName = typeof getShortModelName === 'function' ? getShortModelName(item.model) : (item.model || '');
                    const isFirst = idx === 0;
                    const isLast = idx === params.length - 1;
                    return `
                    <div class="ai-param-manager-item" data-favorite-id="${escapeHtml(item.id)}" data-index="${idx}" draggable="true">
                        <div class="ai-param-manager-drag-handle" title="拖拽调整排序">
                            <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>
                        </div>
                        <div class="ai-param-manager-info">
                            <div class="ai-param-manager-name-row">
                                <input type="text" class="ai-param-manager-name-input" data-favorite-id="${escapeHtml(item.id)}" value="${escapeHtml(item.name || '')}" placeholder="${escapeHtml(defaultLabel)}" title="点击修改名称，留空恢复默认" maxlength="40">
                            </div>
                            <div class="ai-param-manager-detail-row">
                                ${modelName ? `<span class="ai-param-manager-badge model">${escapeHtml(modelName)}</span>` : ''}
                                <span class="ai-param-manager-badge">${escapeHtml(defaultLabel)}</span>
                                <span class="ai-param-manager-badge mode">${item.generationMode === 'sync' ? '同步' : '异步'}</span>
                            </div>
                        </div>
                        <div class="ai-param-manager-actions">
                            <button class="ai-param-manager-btn move-up ${isFirst ? 'disabled' : ''}" type="button" data-action="up" data-favorite-id="${escapeHtml(item.id)}" title="上移" ${isFirst ? 'disabled' : ''}>
                                <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>
                            </button>
                            <button class="ai-param-manager-btn move-down ${isLast ? 'disabled' : ''}" type="button" data-action="down" data-favorite-id="${escapeHtml(item.id)}" title="下移" ${isLast ? 'disabled' : ''}>
                                <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
                            </button>
                            <button class="ai-param-manager-btn delete text-danger" type="button" data-action="delete" data-favorite-id="${escapeHtml(item.id)}" title="删除此收藏">
                                <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
                            </button>
                        </div>
                    </div>
                `;
                }).join('')}
            </div>
        `;
    };

    overlay.innerHTML = `
        <div class="modal-card ai-param-manager-card" style="width: min(620px, calc(100vw - 32px)); max-height: 80vh;">
            <div class="modal-header">
                <div>
                    <h3 style="margin: 0; font-size: 16px; font-weight: 700; color: var(--text-main);">收藏参数管理</h3>
                    <p style="margin: 4px 0 0; font-size: 12px; color: var(--text-muted);">自定义预设名称与排序，修改将即时同步至所有绘图节点</p>
                </div>
                <button class="btn btn-icon" id="ai-param-manager-close-btn" type="button" title="关闭 (Esc)">
                    <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                </button>
            </div>
            <div class="modal-body" id="ai-param-manager-modal-body" style="padding: 16px; overflow-y: auto; max-height: calc(80vh - 120px);">
                ${renderModalBody()}
            </div>
            <div class="modal-footer" style="padding: 12px 16px; border-top: 1px solid var(--line); display: flex; justify-content: flex-end;">
                <button class="btn btn-primary" id="ai-param-manager-done-btn" type="button">完成</button>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);

    const closeModal = () => {
        overlay.classList.remove('show');
        setTimeout(() => overlay.remove(), 160);
        document.removeEventListener('keydown', onModalKeyDown);
    };

    const onModalKeyDown = (e) => {
        if (e.key === 'Escape') closeModal();
    };
    document.addEventListener('keydown', onModalKeyDown);

    overlay.addEventListener('click', e => {
        if (e.target === overlay) closeModal();
    });

    overlay.querySelector('#ai-param-manager-close-btn')?.addEventListener('click', closeModal);
    overlay.querySelector('#ai-param-manager-done-btn')?.addEventListener('click', closeModal);

    const bindModalListEvents = () => {
        const bodyEl = overlay.querySelector('#ai-param-manager-modal-body');
        if (!bodyEl) return;

        bodyEl.querySelectorAll('.ai-param-manager-name-input').forEach(input => {
            const favId = input.dataset.favoriteId;
            input.addEventListener('change', () => {
                if (typeof renameFavoriteAIParam === 'function') {
                    renameFavoriteAIParam(favId, input.value.trim());
                }
            });
            input.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                    input.blur();
                }
            });
        });

        bodyEl.querySelectorAll('.ai-param-manager-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const favId = btn.dataset.favoriteId;
                const action = btn.dataset.action;
                if (action === 'up') {
                    if (typeof moveFavoriteAIParam === 'function') moveFavoriteAIParam(favId, 'prev');
                    refreshModal();
                } else if (action === 'down') {
                    if (typeof moveFavoriteAIParam === 'function') moveFavoriteAIParam(favId, 'next');
                    refreshModal();
                } else if (action === 'delete') {
                    if (typeof deleteFavoriteAIParam === 'function') deleteFavoriteAIParam(favId);
                    showToast('已删除收藏参数');
                    refreshModal();
                }
            });
        });

        const listEl = bodyEl.querySelector('#ai-param-manager-items');
        if (listEl) {
            let draggedId = null;
            listEl.querySelectorAll('.ai-param-manager-item').forEach(itemEl => {
                itemEl.addEventListener('dragstart', e => {
                    draggedId = itemEl.dataset.favoriteId;
                    itemEl.classList.add('dragging');
                    if (e.dataTransfer) {
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', draggedId || '');
                    }
                });
                itemEl.addEventListener('dragend', () => {
                    itemEl.classList.remove('dragging');
                    listEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(el => {
                        el.classList.remove('drag-insert-before', 'drag-insert-after');
                    });
                });
            });

            listEl.addEventListener('dragover', e => {
                if (!draggedId) return;
                e.preventDefault();
                const targetItem = e.target.closest('.ai-param-manager-item');
                if (targetItem && targetItem.dataset.favoriteId !== draggedId) {
                    const rect = targetItem.getBoundingClientRect();
                    const isAfter = e.clientY > rect.top + rect.height / 2;
                    listEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(el => {
                        if (el !== targetItem) el.classList.remove('drag-insert-before', 'drag-insert-after');
                    });
                    if (isAfter) {
                        targetItem.classList.remove('drag-insert-before');
                        targetItem.classList.add('drag-insert-after');
                    } else {
                        targetItem.classList.remove('drag-insert-after');
                        targetItem.classList.add('drag-insert-before');
                    }
                }
            });

            listEl.addEventListener('drop', e => {
                if (!draggedId) return;
                e.preventDefault();
                const targetItem = e.target.closest('.ai-param-manager-item');
                listEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(el => {
                    el.classList.remove('drag-insert-before', 'drag-insert-after');
                });
                if (targetItem && targetItem.dataset.favoriteId && targetItem.dataset.favoriteId !== draggedId) {
                    const params = typeof getNormalizedFavoriteAIParams === 'function' ? getNormalizedFavoriteAIParams() : [];
                    const fromIdx = params.findIndex(p => p.id === draggedId);
                    const toTargetIdx = params.findIndex(p => p.id === targetItem.dataset.favoriteId);
                    if (fromIdx !== -1 && toTargetIdx !== -1) {
                        const rect = targetItem.getBoundingClientRect();
                        const isAfter = e.clientY > rect.top + rect.height / 2;
                        let toIdx = toTargetIdx;
                        if (isAfter && fromIdx > toTargetIdx) toIdx = toTargetIdx + 1;
                        else if (!isAfter && fromIdx < toTargetIdx) toIdx = toTargetIdx - 1;
                        toIdx = Math.max(0, Math.min(params.length - 1, toIdx));
                        if (fromIdx !== toIdx) {
                            if (typeof reorderFavoriteAIParams === 'function') reorderFavoriteAIParams(fromIdx, toIdx);
                            refreshModal();
                        }
                    }
                }
                draggedId = null;
            });
        }
    };

    const refreshModal = () => {
        const bodyEl = overlay.querySelector('#ai-param-manager-modal-body');
        if (bodyEl) {
            bodyEl.innerHTML = renderModalBody();
            bindModalListEvents();
        }
    };

    bindModalListEvents();
}
window.openAIParamFavoritesManagerModal = openAIParamFavoritesManagerModal;

function openAIParamFavoriteEditModal(favoriteId, sourceNode) {
    const existing = document.getElementById('ai-param-edit-modal-overlay');
    if (existing) existing.remove();

    const paramsList = typeof getNormalizedFavoriteAIParams === 'function' ? getNormalizedFavoriteAIParams() : [];
    const targetItem = paramsList.find(p => p.id === favoriteId);
    if (!targetItem) {
        showToast('未找到该收藏参数');
        return;
    }

    const overlay = document.createElement('div');
    overlay.id = 'ai-param-edit-modal-overlay';
    overlay.className = 'modal-overlay show';

    const defaultLabel = typeof getAIParamFavoriteDefaultLabel === 'function' ? getAIParamFavoriteDefaultLabel(targetItem) : '参数预设';
    const draft = {
        ...targetItem,
        reverseRefEnabled: !!targetItem.reverseRefEnabled,
        compressRefEnabled: targetItem.compressRefEnabled !== undefined ? !!targetItem.compressRefEnabled : false,
        reverseModel: targetItem.reverseModel || ''
    };
    const allModels = typeof getAllModels === 'function' ? getAllModels() : [];
    const imageModels = allModels.filter(m => (typeof isModelMatchUsage === 'function') ? isModelMatchUsage(m, 'image') : (m.type === 'image' || m.categories?.includes('图片')));
    const candidateModels = imageModels.length ? imageModels : allModels;

    const renderEditBody = () => {
        const isGPT = typeof window.isGPTImageModel === 'function' && window.isGPTImageModel(draft.model);
        const isGPT2 = typeof window.isGPTImage2Model === 'function' && window.isGPTImage2Model(draft.model);
        const drawingParams = typeof getModelDrawingParams === 'function'
            ? getModelDrawingParams(draft.model)
            : (window.DEFAULT_DRAWING_PARAMS || ['ratio', 'size', 'count']);

        const hasRatio = drawingParams.includes('ratio');
        const hasSize = drawingParams.includes('size');
        const hasResolution = drawingParams.includes('resolution');
        const hasCount = drawingParams.includes('count');
        const hasMode = drawingParams.includes('mode');
        const hasQuality = drawingParams.includes('quality');
        const hasFormat = drawingParams.includes('format');
        const hasBackground = drawingParams.includes('background');
        const hasThinking = drawingParams.includes('thinking');
        const hasGrounding = drawingParams.includes('grounding');

        const ratioOptions = isGPT ? [
            { value: 'Auto', label: '自动' },
            { value: '1:1', label: '1:1' },
            { value: '2:3', label: '2:3' },
            { value: '3:2', label: '3:2' },
            { value: '3:4', label: '3:4' },
            { value: '4:3', label: '4:3' },
            { value: '4:5', label: '4:5' },
            { value: '5:4', label: '5:4' },
            { value: '9:16', label: '9:16' },
            { value: '16:9', label: '16:9' },
            { value: '21:9', label: '21:9' }
        ] : [
            { value: 'Auto', label: '自动' },
            { value: '1:1', label: '1:1' },
            { value: '1:4', label: '1:4' },
            { value: '1:8', label: '1:8' },
            { value: '2:3', label: '2:3' },
            { value: '3:2', label: '3:2' },
            { value: '3:4', label: '3:4' },
            { value: '4:1', label: '4:1' },
            { value: '4:3', label: '4:3' },
            { value: '4:5', label: '4:5' },
            { value: '5:4', label: '5:4' },
            { value: '8:1', label: '8:1' },
            { value: '9:16', label: '9:16' },
            { value: '16:9', label: '16:9' },
            { value: '21:9', label: '21:9' }
        ];

        let sizeOptions = (isGPT && typeof GPT_IMAGE_RATIO_SIZES !== 'undefined')
            ? (GPT_IMAGE_RATIO_SIZES[draft.aspectRatio || 'Auto'] || GPT_IMAGE_RATIO_SIZES['Auto'])
            : [
                { value: 'Auto', label: '自动' },
                { value: '512px', label: '512px' },
                { value: '1K', label: '1K' },
                { value: '2K', label: '2K' },
                { value: '4K', label: '4K' },
                { value: '8K', label: '8K' }
            ];

        let resOptions = [];
        if (hasResolution) {
            const popularSizes = window.GPT_IMAGE_2_POPULAR_SIZES || [
                { value: 'auto', label: '自动 (默认)' },
                { value: '1024x1024', label: '1024 x 1024 (正方形)' },
                { value: '1536x1024', label: '1536 x 1024 (横向)' },
                { value: '1024x1536', label: '1024 x 1536 (竖屏)' },
                { value: '2048x2048', label: '2048 x 2048 (2K 正方形)' },
                { value: '2048x1152', label: '2048 x 1152 (2K 横向)' },
                { value: '3840x2160', label: '3840 x 2160 (4K 横向)' },
                { value: '2160x3840', label: '2160 x 3840 (4K 竖屏)' }
            ];
            resOptions = [...popularSizes];
            const currentSize = String(draft.imageSize || 'auto').trim();
            if (currentSize && !resOptions.some(opt => opt.value.toLowerCase() === currentSize.toLowerCase())) {
                resOptions.push({ value: currentSize, label: `${currentSize} (自定义)` });
            }
            resOptions.push({ value: '__custom__', label: '+ 自定义分辨率...' });
        }

        const countOptions = [
            { value: '1', label: '1 张' },
            { value: '2', label: '2 张' },
            { value: '4', label: '4 张' },
            { value: '9', label: '9 张' }
        ];
        const modeOptions = [
            { value: 'async', label: '异步' },
            { value: 'sync', label: '同步' }
        ];

        // 模型选项分组
        const groupedModels = {};
        candidateModels.forEach(m => {
            const group = m.group || '其他模型';
            if (!groupedModels[group]) groupedModels[group] = [];
            groupedModels[group].push(m);
        });

        let modelOptionsHtml = '';
        for (const grp in groupedModels) {
            modelOptionsHtml += `<optgroup label="${escapeHtml(grp)}">`;
            groupedModels[grp].forEach(m => {
                const isSelected = (draft.model === m.id || draft.model === m.modelId);
                modelOptionsHtml += `<option value="${escapeHtml(m.id)}" ${isSelected ? 'selected' : ''}>${escapeHtml(typeof getModelDisplayName === 'function' ? getModelDisplayName(m) : (m.name || m.id))}</option>`;
            });
            modelOptionsHtml += `</optgroup>`;
        }

        const buildSelectRow = (label, fieldKey, options, currentValue) => `
            <div class="ai-param-edit-field">
                <label class="ai-param-edit-label">${escapeHtml(label)}</label>
                <div class="ai-param-edit-input-wrap">
                    <select class="ai-param-edit-select" data-field="${fieldKey}">
                        ${options.map(opt => `<option value="${escapeHtml(opt.value)}" ${String(currentValue) === String(opt.value) ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}
                    </select>
                </div>
            </div>
        `;

        let paramFieldsHtml = '';
        if (hasRatio) paramFieldsHtml += buildSelectRow('比例', 'aspectRatio', ratioOptions, draft.aspectRatio || 'Auto');
        if (hasSize) paramFieldsHtml += buildSelectRow('尺寸', 'imageSize', sizeOptions, draft.imageSize || 'Auto');
        if (hasResolution) paramFieldsHtml += buildSelectRow('分辨率', 'imageSize', resOptions, draft.imageSize || 'auto');
        if (hasCount) paramFieldsHtml += buildSelectRow('数量', 'imageCount', countOptions, draft.imageCount || '1');
        if (hasMode) paramFieldsHtml += buildSelectRow('模式', 'generationMode', modeOptions, draft.generationMode || 'async');
        if (hasQuality) paramFieldsHtml += buildSelectRow('质量', 'imageQuality', [
            { value: 'auto', label: 'Auto' },
            { value: 'low', label: '低的' },
            { value: 'medium', label: '中间' },
            { value: 'high', label: '高的' }
        ], draft.imageQuality || 'auto');
        if (hasFormat) paramFieldsHtml += buildSelectRow('格式', 'imageFormat', [
            { value: 'png', label: 'PNG' },
            { value: 'jpeg', label: 'JPG' },
            { value: 'svg', label: 'SVG' }
        ], draft.imageFormat || 'png');
        if (hasBackground) paramFieldsHtml += buildSelectRow('背景', 'imageBackground', [
            { value: 'auto', label: '自动' },
            { value: 'opaque', label: '不透明' },
            { value: 'transparent', label: '透明' }
        ], draft.imageBackground || 'auto');
        if (hasThinking) paramFieldsHtml += buildSelectRow('思考能力', 'thinking', [
            { value: 'off', label: '关闭' },
            { value: 'minimal', label: '轻度' },
            { value: 'medium', label: '中度' },
            { value: 'high', label: '深度' }
        ], draft.thinking || 'medium');
        if (hasGrounding) paramFieldsHtml += buildSelectRow('Google图文检索', 'grounding', [
            { value: 'off', label: '关闭' },
            { value: 'on', label: '开启' }
        ], (draft.grounding === 'on' || draft.grounding === true) ? 'on' : 'off');

        if (!paramFieldsHtml) {
            paramFieldsHtml += buildSelectRow('比例', 'aspectRatio', ratioOptions, draft.aspectRatio || 'Auto');
            paramFieldsHtml += buildSelectRow('尺寸', 'imageSize', sizeOptions, draft.imageSize || 'Auto');
            paramFieldsHtml += buildSelectRow('数量', 'imageCount', countOptions, draft.imageCount || '1');
        }

        const chatModels = allModels.filter(m => m.type === 'chat');
        const availableReverseModels = chatModels.length ? chatModels : allModels;
        const defaultReverseModel = (typeof getDefaultReverseModel === 'function' ? getDefaultReverseModel() : '') || (chatModels[0]?.id || window.aiConfig?.defaultModel || '');
        const currentReverseModel = draft.reverseModel || defaultReverseModel;

        const groupedReverseModels = {};
        availableReverseModels.forEach(m => {
            const group = m.group || '对话 / 反推模型';
            if (!groupedReverseModels[group]) groupedReverseModels[group] = [];
            groupedReverseModels[group].push(m);
        });

        let reverseModelOptionsHtml = '';
        for (const grp in groupedReverseModels) {
            reverseModelOptionsHtml += `<optgroup label="${escapeHtml(grp)}">`;
            groupedReverseModels[grp].forEach(m => {
                const isSelected = (currentReverseModel === m.id || currentReverseModel === m.modelId);
                reverseModelOptionsHtml += `<option value="${escapeHtml(m.id)}" ${isSelected ? 'selected' : ''}>${escapeHtml(typeof getModelDisplayName === 'function' ? getModelDisplayName(m) : (m.name || m.id))}</option>`;
            });
            reverseModelOptionsHtml += `</optgroup>`;
        }

        return `
            <div class="ai-param-edit-form">
                <div class="ai-param-edit-field full-width">
                    <label class="ai-param-edit-label">预设名称</label>
                    <div class="ai-param-edit-input-wrap">
                        <input type="text" class="ai-param-edit-input" id="ai-param-edit-name" value="${escapeHtml(draft.name || '')}" placeholder="${escapeHtml(defaultLabel)}" maxlength="40" spellcheck="false" autocomplete="off">
                    </div>
                </div>
                <div class="ai-param-edit-field full-width">
                    <label class="ai-param-edit-label">模型</label>
                    <div class="ai-param-edit-input-wrap">
                        <select class="ai-param-edit-select" id="ai-param-edit-model">
                            ${modelOptionsHtml}
                        </select>
                    </div>
                </div>
                <div class="ai-param-edit-grid">
                    ${paramFieldsHtml}
                </div>
                <div class="ai-param-edit-section">
                    <label class="ai-param-edit-label">参考图与图像选项</label>
                    <div class="ai-param-edit-toggles-card">
                        <label class="ai-param-edit-toggle-row">
                            <input type="checkbox" class="ai-param-edit-checkbox" id="ai-param-edit-reverse-ref" ${draft.reverseRefEnabled ? 'checked' : ''}>
                            <div class="ai-param-edit-toggle-info">
                                <span class="ai-param-edit-toggle-title">反推参考图</span>
                                <span class="ai-param-edit-toggle-desc">开启后用反推提示词文生图</span>
                            </div>
                        </label>
                        <label class="ai-param-edit-toggle-row">
                            <input type="checkbox" class="ai-param-edit-checkbox" id="ai-param-edit-compress-ref" ${draft.compressRefEnabled ? 'checked' : ''}>
                            <div class="ai-param-edit-toggle-info">
                                <span class="ai-param-edit-toggle-title">压缩参考图</span>
                                <span class="ai-param-edit-toggle-desc">极大提升上传和生图时间</span>
                            </div>
                        </label>
                    </div>
                </div>
                <div class="ai-param-edit-field full-width reverse-model-field" id="ai-param-edit-reverse-model-wrap" style="${draft.reverseRefEnabled ? '' : 'display: none;'}">
                    <label class="ai-param-edit-label">反推语言模型</label>
                    <div class="ai-param-edit-input-wrap">
                        <select class="ai-param-edit-select" id="ai-param-edit-reverse-model">
                            ${reverseModelOptionsHtml}
                        </select>
                    </div>
                </div>
            </div>
        `;
    };

    overlay.innerHTML = `
        <div class="modal-card ai-param-edit-card" style="width: min(540px, calc(100vw - 32px)); max-height: 85vh;">
            <div class="modal-header">
                <div>
                    <h3 style="margin: 0; font-size: 16px; font-weight: 700; color: var(--text-main);">编辑收藏参数</h3>
                    <p style="margin: 4px 0 0; font-size: 12px; color: var(--text-muted);">调整该预设的模型与画图参数，保存后即时同步</p>
                </div>
                <button class="btn btn-icon" id="ai-param-edit-close-btn" type="button" title="关闭 (Esc)">
                    <svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                </button>
            </div>
            <div class="modal-body" id="ai-param-edit-modal-body" style="padding: 16px; overflow-y: auto; max-height: calc(85vh - 128px);">
                ${renderEditBody()}
            </div>
            <div class="modal-footer" style="padding: 12px 16px; border-top: 1px solid var(--line); display: flex; justify-content: flex-end; gap: 8px;">
                <button class="btn btn-secondary" id="ai-param-edit-cancel-btn" type="button">取消</button>
                <button class="btn btn-primary" id="ai-param-edit-save-btn" type="button">保存修改</button>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);

    const closeModal = () => {
        overlay.classList.remove('show');
        setTimeout(() => overlay.remove(), 160);
        document.removeEventListener('keydown', onKeyDown);
    };

    const onKeyDown = (e) => {
        if (e.key === 'Escape') closeModal();
    };
    document.addEventListener('keydown', onKeyDown);

    overlay.addEventListener('click', e => {
        if (e.target === overlay) closeModal();
    });

    overlay.querySelector('#ai-param-edit-close-btn')?.addEventListener('click', closeModal);
    overlay.querySelector('#ai-param-edit-cancel-btn')?.addEventListener('click', closeModal);

    const bindEditEvents = () => {
        const bodyEl = overlay.querySelector('#ai-param-edit-modal-body');
        if (!bodyEl) return;

        const nameInput = bodyEl.querySelector('#ai-param-edit-name');
        if (nameInput) {
            nameInput.addEventListener('input', () => {
                draft.name = nameInput.value.trim();
            });
        }

        const modelSelect = bodyEl.querySelector('#ai-param-edit-model');
        if (modelSelect) {
            modelSelect.addEventListener('change', () => {
                const prevModel = draft.model;
                draft.model = modelSelect.value;
                const wasGPT2 = typeof window.isGPTImage2Model === 'function' ? window.isGPTImage2Model(prevModel) : false;
                const isGPT2 = typeof window.isGPTImage2Model === 'function' ? window.isGPTImage2Model(draft.model) : false;
                if (wasGPT2 && !isGPT2) {
                    draft.imageSize = 'Auto';
                } else if (!wasGPT2 && isGPT2) {
                    draft.imageSize = 'auto';
                }
                bodyEl.innerHTML = renderEditBody();
                bindEditEvents();
            });
        }

        bodyEl.querySelectorAll('.ai-param-edit-select[data-field]').forEach(select => {
            const field = select.dataset.field;
            select.addEventListener('change', () => {
                const val = select.value;
                if (field === 'imageSize' && val === '__custom__') {
                    const currentVal = draft.imageSize && draft.imageSize !== 'auto' ? draft.imageSize : '1920x1080';
                    const userInput = prompt('请输入自定义分辨率 (例如 1920x1080):', currentVal);
                    if (userInput !== null) {
                        const trimmed = String(userInput || '').trim();
                        if (trimmed) {
                            const normalized = typeof window.normalizeGPTImage2Resolution === 'function'
                                ? window.normalizeGPTImage2Resolution(trimmed)
                                : trimmed;
                            draft.imageSize = normalized;
                        }
                    }
                    bodyEl.innerHTML = renderEditBody();
                    bindEditEvents();
                    return;
                }
                draft[field] = val;
                // 如果改变了 GPT 模型的比例，连动更新尺寸
                const isGPT = typeof window.isGPTImageModel === 'function' && window.isGPTImageModel(draft.model);
                if (field === 'aspectRatio' && isGPT) {
                    bodyEl.innerHTML = renderEditBody();
                    bindEditEvents();
                }
            });
        });

        const reverseRefCheckbox = bodyEl.querySelector('#ai-param-edit-reverse-ref');
        const reverseModelWrap = bodyEl.querySelector('#ai-param-edit-reverse-model-wrap');
        if (reverseRefCheckbox) {
            reverseRefCheckbox.addEventListener('change', () => {
                draft.reverseRefEnabled = !!reverseRefCheckbox.checked;
                if (reverseModelWrap) {
                    reverseModelWrap.style.display = draft.reverseRefEnabled ? '' : 'none';
                }
            });
        }

        const compressRefCheckbox = bodyEl.querySelector('#ai-param-edit-compress-ref');
        if (compressRefCheckbox) {
            compressRefCheckbox.addEventListener('change', () => {
                draft.compressRefEnabled = !!compressRefCheckbox.checked;
            });
        }

        const reverseModelSelect = bodyEl.querySelector('#ai-param-edit-reverse-model');
        if (reverseModelSelect) {
            reverseModelSelect.addEventListener('change', () => {
                draft.reverseModel = reverseModelSelect.value;
            });
        }
    };

    bindEditEvents();

    const saveBtn = overlay.querySelector('#ai-param-edit-save-btn');
    if (saveBtn) {
        saveBtn.addEventListener('click', () => {
            const nameInput = overlay.querySelector('#ai-param-edit-name');
            if (nameInput) draft.name = nameInput.value.trim();

            const revRef = overlay.querySelector('#ai-param-edit-reverse-ref');
            if (revRef) draft.reverseRefEnabled = !!revRef.checked;

            const compRef = overlay.querySelector('#ai-param-edit-compress-ref');
            if (compRef) draft.compressRefEnabled = !!compRef.checked;

            const revModel = overlay.querySelector('#ai-param-edit-reverse-model');
            if (revModel) draft.reverseModel = revModel.value;

            if (typeof updateFavoriteAIParam === 'function') {
                updateFavoriteAIParam(favoriteId, draft);
            }
            showToast('已更新收藏参数');
            closeModal();
        });
    }
}
window.openAIParamFavoriteEditModal = openAIParamFavoriteEditModal;

function bindAIParamFavListEvents(favListEl, node) {
    if (!favListEl) return;
    const chips = favListEl.querySelectorAll('.ai-param-fav-chip');
    chips.forEach(chip => {
        let isDragging = false;

        chip.addEventListener('mousedown', e => {
            e.stopPropagation();
        });

        chip.addEventListener('click', e => {
            e.stopPropagation();
            if (isDragging || chip.querySelector('.ai-param-fav-rename-input')) return;
            const favoriteId = chip.dataset.favoriteId;
            if (!favoriteId) return;
            if (typeof applyAIParamFavoriteToNode === 'function') {
                if (!applyAIParamFavoriteToNode(node, favoriteId)) return;
                markNodeDirty(node.id);
                renderNodes();
                recordHistory();
                showToast('已套用收藏参数和模型');
            }
        });

        chip.addEventListener('dblclick', e => {
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            startAIParamChipInlineRename(chip);
        });

        chip.addEventListener('contextmenu', e => {
            e.preventDefault();
            e.stopPropagation();
            showAIParamChipContextMenu(e.clientX, e.clientY, chip.dataset.favoriteId, chip, node);
        });

        chip.addEventListener('dragstart', e => {
            isDragging = true;
            e.stopPropagation();
            window.__draggedAIParamFavId = chip.dataset.favoriteId;
            chip.classList.add('dragging');
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', chip.dataset.favoriteId || '');
            }
        });

        chip.addEventListener('dragend', () => {
            setTimeout(() => { isDragging = false; }, 60);
            chip.classList.remove('dragging');
            window.__draggedAIParamFavId = null;
            favListEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(c => {
                c.classList.remove('drag-insert-before', 'drag-insert-after');
            });
        });
    });

    if (favListEl.dataset.dndBound !== 'true') {
        favListEl.dataset.dndBound = 'true';

        favListEl.addEventListener('dragover', e => {
            if (!window.__draggedAIParamFavId) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
            const targetChip = e.target.closest('.ai-param-fav-chip');
            if (targetChip && favListEl.contains(targetChip)) {
                if (targetChip.dataset.favoriteId === window.__draggedAIParamFavId) {
                    favListEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(c => {
                        c.classList.remove('drag-insert-before', 'drag-insert-after');
                    });
                    return;
                }
                const rect = targetChip.getBoundingClientRect();
                const isAfter = e.clientX > (rect.left + rect.width / 2);
                favListEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(c => {
                    if (c !== targetChip) c.classList.remove('drag-insert-before', 'drag-insert-after');
                });
                if (isAfter) {
                    targetChip.classList.remove('drag-insert-before');
                    targetChip.classList.add('drag-insert-after');
                } else {
                    targetChip.classList.remove('drag-insert-after');
                    targetChip.classList.add('drag-insert-before');
                }
            } else {
                favListEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(c => {
                    c.classList.remove('drag-insert-before', 'drag-insert-after');
                });
            }
        });

        favListEl.addEventListener('dragleave', e => {
            if (!favListEl.contains(e.relatedTarget)) {
                favListEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(c => {
                    c.classList.remove('drag-insert-before', 'drag-insert-after');
                });
            }
        });

        favListEl.addEventListener('drop', e => {
            e.preventDefault();
            e.stopPropagation();
            const sourceId = window.__draggedAIParamFavId || e.dataTransfer?.getData('text/plain');
            const targetChip = e.target.closest('.ai-param-fav-chip');
            favListEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(c => {
                c.classList.remove('drag-insert-before', 'drag-insert-after');
            });
            if (sourceId && targetChip && targetChip.dataset.favoriteId && targetChip.dataset.favoriteId !== sourceId) {
                const params = typeof getNormalizedFavoriteAIParams === 'function' ? getNormalizedFavoriteAIParams() : [];
                const fromIndex = params.findIndex(p => p.id === sourceId);
                const targetIndex = params.findIndex(p => p.id === targetChip.dataset.favoriteId);
                if (fromIndex !== -1 && targetIndex !== -1) {
                    const rect = targetChip.getBoundingClientRect();
                    const isAfter = e.clientX > (rect.left + rect.width / 2);
                    let toIndex = targetIndex;
                    if (isAfter && fromIndex > targetIndex) toIndex = targetIndex + 1;
                    else if (!isAfter && fromIndex < targetIndex) toIndex = targetIndex - 1;
                    toIndex = Math.max(0, Math.min(params.length - 1, toIndex));
                    if (fromIndex !== toIndex) {
                        if (typeof reorderFavoriteAIParams === 'function') {
                            reorderFavoriteAIParams(fromIndex, toIndex);
                            showToast('已更新收藏参数排序');
                        }
                    }
                }
            }
            window.__draggedAIParamFavId = null;
        });
    }
}

window.refreshAllAINodesParamFavorites = function() {
    const aiNodes = (typeof state !== 'undefined' && state?.nodes) ? state.nodes.filter(n => n.type === 'ai') : [];
    aiNodes.forEach(node => {
        const el = document.getElementById(node.id);
        if (!el) return;
        const activeFavoriteId = typeof getAIParamFavoriteId === 'function' ? getAIParamFavoriteId(node) : '';
        const active = !!activeFavoriteId;
        const paramFavBtn = el.querySelector('.ai-param-fav-toggle');
        if (paramFavBtn) {
            paramFavBtn.classList.toggle('active', active);
            paramFavBtn.textContent = active ? '已收藏参数' : '收藏参数';
        }
        const favListEl = el.querySelector('.ai-param-fav-list');
        if (favListEl) {
            favListEl.innerHTML = buildAIParamFavoriteChipsHtml(activeFavoriteId);
            bindAIParamFavListEvents(favListEl, node);
        }
    });
};

window.buildAIParamMenu = buildAIParamMenu;
window.buildPromptFavoriteMenu = buildPromptFavoriteMenu;
window.buildReversePromptMenu = buildReversePromptMenu;
window.buildAIParamFavoriteChipsHtml = buildAIParamFavoriteChipsHtml;
window.openAIParamFavoritesManagerModal = openAIParamFavoritesManagerModal;
window.openAIParamFavoriteEditModal = openAIParamFavoriteEditModal;
window.bindAIParamFavListEvents = bindAIParamFavListEvents;
