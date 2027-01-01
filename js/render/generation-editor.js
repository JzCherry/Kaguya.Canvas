// 渲染器负责挂载和卸载。编辑器只绑定节点自己的控件，不依赖同名节点再次解析归属。
const bindGenerationEditor = (() => {
    function showReferencePreview(node, index, e, show) {
        const ref = node.orderedRefImages?.[index];
        if (!ref) return;
        // 覆盖保存会更换原图的归档位置，已挂载的引用和输入框可能仍在原位。
        const current = getWorkspaceImageFullUrl(ref.imageRef);
        const display = getReferenceCanvasDisplayUrl(ref);
        const url = current || ref.originalUrl || ref.fullImage || getReferenceImageUrl(ref) || display;
        const thumb = display === ref.url ? ref.thumb : display;
        show(url, e.clientX, e.clientY, thumb);
    }

    function bindPromptPreview(editor, node) {
        let hovered = null;
        const findToken = target => (target?.nodeType === 3 ? target.parentElement : target)?.closest?.('.prompt-ref-token');
        const preview = e => {
            const token = findToken(e.target);
            if (!token || !editor.contains(token)) return;
            if (token === hovered) {
                movePromptRefTooltip(e.clientX, e.clientY);
                return;
            }
            hovered = token;
            showReferencePreview(node, Number(token.dataset.refIndex), e, showPromptRefTooltip);
        };
        const clear = () => {
            hovered = null;
            hidePromptRefTooltip();
        };
        editor.addEventListener('mouseover', preview);
        editor.addEventListener('mousemove', preview);
        editor.addEventListener('mouseout', e => {
            if (hovered && findToken(e.relatedTarget) !== hovered) clear();
        });
        editor.addEventListener('blur', clear);
    }

    function bindChat(el, node) {
        const chatInput = el.querySelector(`#chat-input-${node.id}`);
        const historyCountInput = el.querySelector('.chat-history-count');
        const chatActionButtons = el.querySelectorAll('.chat-bubble-action');
        const chatBubbleImages = el.querySelectorAll('.chat-bubble-image');

            if (chatInput) {
                if (typeof cleanEditorEmptyArtifacts === 'function') {
                    cleanEditorEmptyArtifacts(chatInput);
                }
                chatInput.addEventListener('mousedown', e => {
                    focusNodeSelection(node.id);
                    if (typeof ensureEditorCaretValid === 'function') {
                        setTimeout(() => ensureEditorCaretValid(chatInput), 0);
                    }
                    e.stopPropagation();
                });
                chatInput.addEventListener('compositionstart', () => {
                    chatInput._isComposing = true;
                });
                chatInput.addEventListener('compositionupdate', () => {
                    chatInput._isComposing = true;
                });
                chatInput.addEventListener('compositionend', () => {
                    chatInput._isComposing = false;
                    window.updateCanvasTextEdit(chatInput, node.id, 'chatDraft', serializePromptRichText(chatInput));
                    if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(chatInput);
                    savePromptSelection(chatInput);
                });
                chatInput.addEventListener('input', e => {
                    if (chatInput._isComposing || e.isComposing) return;
                    window.updateCanvasTextEdit(chatInput, node.id, 'chatDraft', serializePromptRichText(e.target));
                    if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(chatInput);
                    savePromptSelection(chatInput);
                });
            chatInput.addEventListener('focus', () => {
                if (typeof ensureEditorCaretValid === 'function') {
                    ensureEditorCaretValid(chatInput);
                }
                savePromptSelection(chatInput);
            });
            chatInput.addEventListener('mouseup', () => savePromptSelection(chatInput));
            chatInput.addEventListener('keyup', (e) => {
                if (chatInput._isComposing || e.isComposing || e.keyCode === 229) return;
                savePromptSelection(chatInput);
            });
            chatInput.addEventListener('click', (e) => {
                const delBtn = e.target.closest ? e.target.closest('.prompt-ref-del') : null;
                if (delBtn) {
                    e.preventDefault();
                    e.stopPropagation();
                    const token = delBtn.closest('.prompt-ref-token');
                    if (token && chatInput.contains(token)) {
                        const prev = token.previousSibling;
                        const next = token.nextSibling;
                        token.remove();
                        if (next && next.nodeType === Node.TEXT_NODE && next.nodeValue.startsWith('\u200B')) {
                            next.nodeValue = next.nodeValue.replace(/^\u200B+/, '');
                        }
                        const sel = window.getSelection();
                        const range = document.createRange();
                        if (prev && prev.nodeType === Node.TEXT_NODE) {
                            range.setStart(prev, prev.nodeValue.length);
                        } else if (next && next.nodeType === Node.TEXT_NODE) {
                            range.setStart(next, 0);
                        } else {
                            range.selectNodeContents(chatInput);
                            range.collapse(false);
                        }
                        range.collapse(true);
                        if (sel) {
                            sel.removeAllRanges();
                            sel.addRange(range);
                        }
                        savePromptSelection(chatInput);
                        if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(chatInput);
                        chatInput.dispatchEvent(new Event('input', { bubbles: true }));
                        commitCanvasEdit({}, { node, nodes: false });
                    }
                }
            });
            chatInput.addEventListener('keydown', e => {
                if (chatInput._isComposing || e.isComposing || e.keyCode === 229) {
                    return;
                }
                if ((e.ctrlKey || e.altKey || e.metaKey) && /^[1-9]$/.test(e.key)) {
                    const refIndex = parseInt(e.key, 10) - 1;
                    if ((node.orderedRefImages || []).length > refIndex) {
                        e.preventDefault();
                        insertPromptRefAtCursor(node.id, refIndex);
                    }
                    return;
                }
                if (e.key === 'Backspace') {
                    if (typeof handleRichEditorBackspace === 'function' && handleRichEditorBackspace(e, chatInput)) {
                        return;
                    }
                }
                if (e.key === 'Delete') {
                    if (typeof handleRichEditorDelete === 'function' && handleRichEditorDelete(e, chatInput)) {
                        return;
                    }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendChatMessage(node.id);
                    return;
                }
                if (e.key === 'Enter' && e.shiftKey) {
                    e.preventDefault();
                    document.execCommand('insertLineBreak');
                }
            });
            chatInput.addEventListener('paste', (e) => handleRichEditorPaste(e, node.id));
            chatInput.addEventListener('copy', (e) => {
                if (typeof handleRichEditorCopy === 'function') handleRichEditorCopy(e, chatInput);
            });
            chatInput.addEventListener('cut', (e) => {
                if (typeof handleRichEditorCut === 'function') handleRichEditorCut(e, chatInput);
            });
            bindPromptPreview(chatInput, node);
            chatInput.addEventListener('blur', () => {
                window.flushCanvasTextEdit(chatInput);
            });
        }
        if (historyCountInput) {
            historyCountInput.addEventListener('mousedown', e => e.stopPropagation());
            historyCountInput.addEventListener('change', e => {
                let val = parseInt(e.target.value, 10);
                if (isNaN(val) || val < 1) val = 1;
                if (val > 99) val = 99;
                node.historyCount = val;
                e.target.value = val;
                commitCanvasEdit({}, { node, nodes: false });
            });
        }
        const clearBtn = el.querySelector('[data-action="clear-chat-history"]');
        if (clearBtn) {
            clearBtn.addEventListener('mousedown', e => { e.stopPropagation(); e.preventDefault(); });
            clearBtn.addEventListener('click', e => {
                e.stopPropagation();
                if (clearCanvasChatMessages(node)) showToast('已清空对话记录');
            });
        }
        chatActionButtons.forEach(btn => {
            btn.addEventListener('mousedown', e => { e.stopPropagation(); e.preventDefault(); });
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const msgIndex = parseInt(btn.dataset.msgIndex, 10);
                const msg = (node.messages || [])[msgIndex];
                if (!msg) return;
                if (btn.dataset.action === 'copy-chat-msg') {
                    const text = getPromptDisplayText(normalizeLegacyPromptRefs(msg.content || ''));
                    try {
                        await navigator.clipboard.writeText(text);
                        if (window.morphIcon) {
                            window.morphIcon(btn, '<polyline points="20 6 9 17 4 12"/>', 'snappy');
                            setTimeout(() => {
                                window.morphIcon(btn, '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>', 'snappy');
                            }, 1500);
                        }
                        showToast('已复制消息');
                    } catch (err) {
                        showToast('复制失败');
                    }
                } else if (btn.dataset.action === 'rewrite-chat-msg') {
                    setChatDraft(node.id, msg.content || '', true);
                } else if (btn.dataset.action === 'delete-chat-msg') {
                    node.messages.splice(msgIndex, 1);
                    markNodeDirty(node.id);
                    commitCanvasEdit({}, { node });
                    showToast('已删除消息');
                }
            });
        });
        chatBubbleImages.forEach(img => {
            img.addEventListener('mousedown', e => e.stopPropagation());
            img.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                openLightboxSingle(img.dataset.chatImageUrl || img.src, { name: '对话图片' });
            });
        });
        setTimeout(() => {
            if (!el.isConnected) return;
            const listEl = document.getElementById(`chat-list-${node.id}`);
            if (listEl) listEl.scrollTop = listEl.scrollHeight;
        }, 10);
    }

    function bindReferences(el, node) {
        observeFolderReferenceThumbnails(el);
        const refItems = el.querySelectorAll('.ref-img-item');
        refItems.forEach(item => {
            let previewTimer = null;
            item.addEventListener('mouseenter', (e) => {
                if (state.interaction.dragRefIndex !== null) return;
                const idx = parseInt(item.dataset.index);
                const owner = CanvasDocument.active;
                previewTimer = setTimeout(() => {
                    if (!item.isConnected || !owner?.isCurrent(node) || state.interaction.dragRefIndex !== null) return;
                    showReferencePreview(node, idx, e, showThumbnailLargePreview);
                }, 500);
            });

            item.addEventListener('mousemove', (e) => {
                if (typeof moveThumbnailLargePreview === 'function') {
                    moveThumbnailLargePreview(e.clientX, e.clientY);
                }
            });

            const clearPreview = () => {
                if (previewTimer) {
                    clearTimeout(previewTimer);
                    previewTimer = null;
                }
                if (typeof hideThumbnailLargePreview === 'function') {
                    hideThumbnailLargePreview();
                }
            };
            item.addEventListener('mouseleave', clearPreview);

            item.addEventListener('mousedown', (e) => {
                clearPreview();
                e.preventDefault();
                e.stopPropagation();
                const idx = parseInt(item.dataset.index);
                let currentIdx = idx;
                let isDrag = false;
                const startX = e.clientX; const startY = e.clientY;

                const owner = CanvasDocument.active;
                const mouseMoveHandler = (moveEvent) => {
                    if (owner !== CanvasDocument.active || !el.isConnected) return;
                    if (!isDrag && (Math.abs(moveEvent.clientX - startX) > 3 || Math.abs(moveEvent.clientY - startY) > 3)) {
                        isDrag = true;
                        state.interaction.dragRefIndex = idx;
                        item.classList.add('ref-drag-ghost');

                        let dragThumbnail = document.getElementById('drag-ref-thumbnail-preview');
                        if (!dragThumbnail) {
                            dragThumbnail = document.createElement('div');
                            dragThumbnail.id = 'drag-ref-thumbnail-preview';
                            dragThumbnail.style.position = 'fixed';
                            dragThumbnail.style.pointerEvents = 'none';
                            dragThumbnail.style.zIndex = '99999';
                            dragThumbnail.style.width = '64px';
                            dragThumbnail.style.height = '64px';
                            dragThumbnail.style.borderRadius = 'var(--radius-sm, 8px)';
                            dragThumbnail.style.border = '2px solid var(--accent, #3b82f6)';
                            dragThumbnail.style.boxShadow = 'var(--shadow-card, 0 4px 12px rgba(0,0,0,0.15))';
                            dragThumbnail.style.background = 'var(--surface, #ffffff)';
                            dragThumbnail.style.backgroundSize = 'cover';
                            dragThumbnail.style.backgroundPosition = 'center';
                            dragThumbnail.style.backgroundRepeat = 'no-repeat';
                            dragThumbnail.style.opacity = '0.8';
                            dragThumbnail.style.transform = 'translate(12px, 12px)';
                            document.body.appendChild(dragThumbnail);
                        }

                        const imgEl = item.querySelector('img');
                        if (imgEl && imgEl.src) {
                            dragThumbnail.style.backgroundImage = `url(${JSON.stringify(imgEl.src)})`;
                            dragThumbnail.innerHTML = '';
                            dragThumbnail.style.display = 'block';
                        } else {
                            dragThumbnail.style.backgroundImage = 'none';
                            dragThumbnail.style.display = 'block';
                            const badge = item.querySelector('.ref-img-badge');
                            const badgeText = badge ? badge.textContent : '';
                            dragThumbnail.innerHTML = `<div style="width:100%; height:100%; display:flex; align-items:center; justify-content:center; font-size:12px; color:var(--text-soft, #6b7280); font-weight:bold; background:var(--surface-soft, #f3f4f6); border-radius:var(--radius-sm, 8px);">${badgeText || 'Pic'}</div>`;
                        }
                    }

                    if(isDrag) {
                        const dragThumbnail = document.getElementById('drag-ref-thumbnail-preview');
                        if (dragThumbnail) {
                            dragThumbnail.style.left = `${moveEvent.clientX}px`;
                            dragThumbnail.style.top = `${moveEvent.clientY}px`;
                        }

                        const dropTarget = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)?.closest('.ref-img-item');
                        if (dropTarget && dropTarget.dataset.nodeid === node.id) {
                            const dropIdx = parseInt(dropTarget.dataset.index, 10);
                            if (dropIdx === currentIdx || Number.isNaN(dropIdx)) return;
                            const arr = node.orderedRefImages;
                            if (!Array.isArray(arr) || currentIdx < 0 || currentIdx >= arr.length || dropIdx < 0 || dropIdx >= arr.length) return;
                            const moved = arr.splice(currentIdx, 1)[0];
                            arr.splice(dropIdx, 0, moved);

                            currentIdx = dropIdx;
                            state.interaction.dragRefIndex = dropIdx;
                            markNodeDirty(node.id);
                            renderNodes(); updateAlignPanelVisibility();
                        }
                    }
                };

                const mouseUpHandler = () => {
                    document.removeEventListener('mousemove', mouseMoveHandler);
                    document.removeEventListener('mouseup', mouseUpHandler);
                    window.removeEventListener('blur', mouseUpHandler);
                    state.interaction.dragRefIndex = null;

                    const dragThumbnail = document.getElementById('drag-ref-thumbnail-preview');
                    if (dragThumbnail) {
                        dragThumbnail.style.display = 'none';
                        dragThumbnail.innerHTML = '';
                    }

                    if (!owner.isCurrent(node)) return;
                    if(!isDrag && (node.type === 'ai' || node.type === 'chat')) {
                        insertPromptRefAtCursor(node.id, idx, { recordHistory: false });
                        updateAlignPanelVisibility();
                        return;
                    }
                    if (isDrag) {
                        // 拖拽改变了参考图顺序后，同步更新输入框中可能引用的图片缩略图及状态
                        const promptEditor = getRichRefEditor ? getRichRefEditor(node.id) : null;
                        if (promptEditor && node.type === 'ai') {
                            const serialized = serializePromptRichText(promptEditor);
                            node.prompt = serialized;
                            if (typeof setRichEditorContent === 'function') {
                                setRichEditorContent(promptEditor, serialized, node.orderedRefImages || [], false);
                            }
                        } else if (node.type === 'chat') {
                            const chatInput = document.getElementById(`chat-input-${node.id}`);
                            if (chatInput && typeof setRichEditorContent === 'function') {
                                const serialized = serializePromptRichText(chatInput);
                                node.chatDraft = serialized;
                                setRichEditorContent(chatInput, serialized, node.orderedRefImages || [], false);
                            }
                        }
                    }
                    markNodeDirty(node.id);
                    commitCanvasEdit({}, { owner, node, align: true });
                };
                document.addEventListener('mousemove', mouseMoveHandler);
                document.addEventListener('mouseup', mouseUpHandler);
                window.addEventListener('blur', mouseUpHandler);
            });
        });
    }

    function bindModelPicker(el, node) {
        const msTrigger = el.querySelector('.ms-trigger');
        const msDropdown = el.querySelector('.ms-dropdown');
        const msSearch = el.querySelector('.ms-search');
        const msList = el.querySelector('.ms-list');

        if (msTrigger && msDropdown) {
            if (node.type === 'ai') bindLovartMenu(msList, msSearch, node);
            const closeModelDropdown = () => {
                msDropdown.classList.remove('show');
                el.classList.remove('model-dropdown-open');
            };
            const focusModelSearch = () => {
                setTimeout(() => { if (msDropdown.classList.contains('show')) msSearch?.focus(); }, 30);
            };
            const openModelDropdown = ({ autoFocusSearch = true } = {}) => {
                document.querySelectorAll('.ms-dropdown.show').forEach(dropdownEl => {
                    dropdownEl.classList.remove('show');
                    dropdownEl.closest('.node')?.classList.remove('model-dropdown-open');
                });
                document.querySelectorAll('.ai-param-menu.open').forEach(menu => {
                    menu.classList.remove('open');
                    menu.closest('.node')?.classList.remove('param-dropdown-open');
                });
                if (lovartDrawing.loadingModel(node)) {
                    lovartDrawing.cancelSelection(node);
                    syncLovartSelection(el, node);
                }
                msDropdown.classList.add('show');
                el.classList.add('model-dropdown-open');
                if (msList.dataset.page === 'lovart') {
                    msList.dataset.page = '';
                    msSearch.placeholder = '搜索模型...';
                    msSearch.value = '';
                }
                renderDropdownList(msList, node.id, '');
                requestAnimationFrame(() => window.KaguyaMotion?.enhanceDropdown?.(msList, '.ms-item'));
                if (autoFocusSearch) focusModelSearch();
            };
            const togglePicker = e => {
                e.stopPropagation();
                focusNodeSelection(node.id);
                if (msDropdown.classList.contains('show')) {
                    closeModelDropdown();
                } else {
                    openModelDropdown({ autoFocusSearch: true });
                }
            };
            if (window.KaguyaDropdownHold?.bindTrigger) {
                window.KaguyaDropdownHold.bindTrigger({
                    trigger: msTrigger,
                    menuRoot: msTrigger.closest('.model-selector, .ai-model-selector') || el,
                    getPanel: () => msList,
                    itemSelector: '.ms-item',
                    ignoreItemSelector: '.ms-fav-btn',
                    keepOpenSelector: '.ms-search',
                    isOpen: () => msDropdown.classList.contains('show'),
                    onBeforeMouseDown: () => {
                        if (typeof hideMenu === 'function') hideMenu();
                        if (typeof hideImgMenu === 'function') hideImgMenu();
                        focusNodeSelection(node.id);
                    },
                    open: () => openModelDropdown({ autoFocusSearch: false }),
                    close: () => closeModelDropdown(),
                    onKeepOpen: () => focusModelSearch()
                });
            } else {
                msTrigger.addEventListener('mousedown', togglePicker);
            }
            if (node.type === 'ai' && localAgent.enabled(lovartDrawing.codex)) {
                msTrigger.tabIndex = 0;
                msTrigger.setAttribute('role', 'button');
                msTrigger.addEventListener('keydown', e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        togglePicker(e);
                    }
                });
                msDropdown.addEventListener('keydown', e => {
                    if (e.key !== 'Escape') return;
                    e.preventDefault();
                    togglePicker(e);
                    msTrigger.focus();
                });
            }
            msDropdown.addEventListener('mousedown', e => e.stopPropagation());
            msDropdown.addEventListener('wheel', e => e.stopPropagation(), { passive: true });
            if(msSearch) msSearch.addEventListener('input', (e) => renderDropdownList(msList, node.id, e.target.value));
            msTrigger.addEventListener('wheel', (e) => {
                if (!isSelectedAINodeControlTarget(e.target)) return;
                if (!(window.appSettings && window.appSettings.aiParamWheelCycle)) return;
                if (msDropdown.classList.contains('show')) return;
                e.preventDefault();
                e.stopPropagation();
                cycleNodeModel(node.id, e.deltaY > 0 ? 1 : -1);
            }, { passive: false });
        }
    }

    function bindDrawing(el, node) {
        const aiPrompt = el.querySelector('.node-ai-prompt');
        const aiRatio = el.querySelector('.node-ai-ratio');
        const aiSize = el.querySelector('.node-ai-size');
        const aiCount = el.querySelector('.node-ai-count');
        const aiGenerationMode = el.querySelector('.node-ai-generation-mode');
        const aiQuality = el.querySelector('.node-ai-quality');
        const aiFormat = el.querySelector('.node-ai-format');
        const aiBackground = el.querySelector('.node-ai-background');
        const aiThinking = el.querySelector('.node-ai-thinking');
        const aiGrounding = el.querySelector('.node-ai-grounding');
        const aiBtn = el.querySelector('.node-ai-btn');
        const aiStopBtn = el.querySelector('.node-ai-stop-btn');
        const aiControlPanel = el.querySelector('.ai-control-panel');
        const promptFavToolbar = el.querySelector('.prompt-fav-toolbar');
        const promptFavBtn = el.querySelector('.prompt-fav-btn');
        const promptFavMenu = el.querySelector('.prompt-fav-menu');
        const paramFavBtn = el.querySelector('.ai-param-fav-toggle');
        const paramFavChips = el.querySelectorAll('.ai-param-fav-chip');
        const reverseRefPanel = el.querySelector('.reverse-ref-panel');
        const reverseRefCheckbox = el.querySelector('.reverse-ref-checkbox');
        const reverseModelSelect = el.querySelector('.reverse-model-select');
        const reversePromptInput = el.querySelector('.reverse-prompt-input');
        const reversePromptFavBtn = el.querySelector('.reverse-prompt-fav-btn');
        const reversePromptMenu = el.querySelector('.reverse-prompt-menu');
        const updateGPTSizesDropdown = () => {
            const isGPTModel = typeof window.isGPTImageModel === 'function' && window.isGPTImageModel(node.model);
            if (!isGPTModel) return;
            if (!aiSize) return;
            const ratio = node.aspectRatio || 'Auto';
            const sizes = GPT_IMAGE_RATIO_SIZES[ratio] || GPT_IMAGE_RATIO_SIZES['Auto'];

            const currentValue = node.imageSize || 'Auto';
            const activeOption = sizes.find(opt => opt.value === currentValue) || sizes[0] || { value: currentValue, label: currentValue };

            const optionHtml = sizes.map(option => `
                <button class="ai-param-option ${option.value === currentValue ? 'active' : ''}" type="button" data-value="${escapeHtml(option.value)}">
                    ${escapeHtml(option.label)}
                </button>
            `).join('');

            const optionsContainer = aiSize.querySelector('.ai-param-options');
            if (optionsContainer) {
                optionsContainer.innerHTML = optionHtml;
                const options = optionsContainer.querySelectorAll('.ai-param-option');
                options.forEach(option => {
                    option.addEventListener('click', e => {
                        e.stopPropagation();
                        updateAIParamValue(aiSize, 'imageSize', option.dataset.value);
                        aiSize.classList.remove('open');
                        el.classList.remove('param-dropdown-open');
                    });
                });
            }

            const triggerText = aiSize.querySelector('.ai-param-trigger span');
            const trigger = aiSize.querySelector('.ai-param-trigger');
            if (triggerText) {
                if (triggerText.textContent.trim() !== activeOption.label && window.KaguyaMotion?.rotateText) {
                    window.KaguyaMotion.rotateText(triggerText, activeOption.label);
                } else {
                    triggerText.textContent = activeOption.label;
                }
            }
            if (trigger) trigger.title = activeOption.label;
            aiSize.dataset.value = activeOption.value;
        };

        const refreshParamFavoriteState = () => {
            const activeFavoriteId = typeof getAIParamFavoriteId === 'function' ? getAIParamFavoriteId(node) : '';
            const active = !!activeFavoriteId;
            if (paramFavBtn) {
                paramFavBtn.classList.toggle('active', active);
                paramFavBtn.textContent = active ? '已收藏参数' : '收藏参数';
            }
            el.querySelectorAll('.ai-param-fav-chip').forEach(chip => {
                const isActive = chip.dataset.favoriteId === activeFavoriteId;
                chip.classList.toggle('active', isActive);
                chip.setAttribute('aria-pressed', isActive ? 'true' : 'false');
            });
        };
        if (!window.__aiParamMenuCloseBound) {
            document.addEventListener('mousedown', e => {
                if (e.target.closest('.ai-param-menu')) return;
                document.querySelectorAll('.ai-param-menu.open').forEach(menu => {
                    menu.classList.remove('open');
                    menu.closest('.node')?.classList.remove('param-dropdown-open');
                });
            });
            window.__aiParamMenuCloseBound = true;
        }
        const closeAIParamMenus = (exceptMenu = null) => {
            document.querySelectorAll('.ai-param-menu.open').forEach(menu => {
                if (menu === exceptMenu) return;
                menu.classList.remove('open');
                menu.closest('.node')?.classList.remove('param-dropdown-open');
            });
        };
        const syncAIParamMenuValue = (menu, value) => {
            if (!menu) return;
            const nextValue = String(value);
            menu.dataset.value = nextValue;
            const options = Array.from(menu.querySelectorAll('.ai-param-option'));
            options.forEach(option => option.classList.toggle('active', option.dataset.value === nextValue));
            const activeOption = options.find(option => option.dataset.value === nextValue) || options[0];
            const triggerText = menu.querySelector('.ai-param-trigger span');
            const trigger = menu.querySelector('.ai-param-trigger');
            if (activeOption && triggerText) {
                const nextLabel = activeOption.textContent.trim();
                if (triggerText.textContent.trim() !== nextLabel && window.KaguyaMotion?.rotateText) {
                    window.KaguyaMotion.rotateText(triggerText, nextLabel);
                } else {
                    triggerText.textContent = nextLabel;
                }
            }
            if (activeOption && trigger) trigger.title = activeOption.textContent.trim();
        };
        // 参数变化只刷新必要的部件。输入中的反推文本仍等失焦后登记。
        function saveParameter({ redraw = false, edges = false } = {}) {
            if (!CanvasDocument.active?.owns(node)) return;
            if (redraw) markNodeDirty(node.id);
            commitCanvasEdit({}, { node, nodes: redraw, edges });
            saveLastAIParams(node);
            refreshParamFavoriteState();
        }
        const updateAIParamValue = (menu, propName, value) => {
            const nextValue = String(value);
            const isGPT2 = typeof window.isGPTImage2Model === 'function' && window.isGPTImage2Model(node.model);

            if (propName === 'imageSize' && isGPT2 && nextValue === '__custom__') {
                closeAIParamMenus();
                setTimeout(() => {
                    if (!el.isConnected || !CanvasDocument.active?.owns(node)) return;
                    const currentVal = node.imageSize && node.imageSize !== 'auto' ? node.imageSize : '1920x1080';
                    const userInput = prompt('请输入自定义分辨率 (例如 1920x1080):', currentVal);
                    if (userInput === null) return;
                    const trimmed = String(userInput || '').trim();
                    if (!trimmed) return;
                    const normalized = typeof window.normalizeGPTImage2Resolution === 'function'
                        ? window.normalizeGPTImage2Resolution(trimmed)
                        : trimmed;
                    if (normalized && normalized !== 'auto') {
                        const cleanedInput = trimmed.replace(/[×*,\s]+/g, 'x').toLowerCase();
                        if (normalized.toLowerCase() !== cleanedInput) {
                            showToast(`已自动调整为最接近的支持分辨率: ${normalized}`, 'info');
                        }
                        node.imageSize = normalized;
                        saveParameter({ redraw: true });
                    } else {
                        showToast('输入的分辨率格式无效', 'warning');
                    }
                }, 50);
                return;
            }

            const isGPTModel = typeof window.isGPTImageModel === 'function' && window.isGPTImageModel(node.model);

            if (propName === 'aspectRatio' && isGPTModel) {
                const oldRatio = String(node.aspectRatio || 'Auto');
                const oldSizes = GPT_IMAGE_RATIO_SIZES[oldRatio] || GPT_IMAGE_RATIO_SIZES['Auto'];
                const currentSize = String(node.imageSize || 'Auto');
                const oldIndex = oldSizes.findIndex(opt => opt.value.toLowerCase() === currentSize.toLowerCase());

                node.aspectRatio = nextValue;

                const newSizes = GPT_IMAGE_RATIO_SIZES[nextValue] || GPT_IMAGE_RATIO_SIZES['Auto'];
                const targetIndex = oldIndex >= 0 && oldIndex < newSizes.length ? oldIndex : 0;
                node.imageSize = newSizes[targetIndex].value;

                saveParameter();
                syncAIParamMenuValue(menu, nextValue);
                updateGPTSizesDropdown();
                return;
            }

            if (String(node[propName] || '') === nextValue) {
                syncAIParamMenuValue(menu, nextValue);
                return;
            }
            node[propName] = nextValue;
            saveParameter();
            syncAIParamMenuValue(menu, nextValue);
        };
        const stepAIParamMenu = (menu, propName, step) => {
            let options = Array.from(menu.querySelectorAll('.ai-param-option'));
            options = options.filter(opt => opt.dataset.value !== '__custom__');
            if (options.length <= 1) return;
            const currentValue = String(node[propName] || menu.dataset.value || '');
            const currentIndex = options.findIndex(option => option.dataset.value === currentValue);
            const safeIndex = currentIndex >= 0 ? currentIndex : 0;
            const nextOption = options[(safeIndex + step + options.length) % options.length];
            if (nextOption) updateAIParamValue(menu, propName, nextOption.dataset.value);
        };
        const bindAIParamMenu = (menu, propName) => {
            if (!menu) return;
            const trigger = menu.querySelector('.ai-param-trigger');
            const options = menu.querySelectorAll('.ai-param-option');
            if (trigger) {
                const openParamMenu = () => {
                    document.querySelectorAll('.ms-dropdown.show').forEach(dropdownEl => {
                        dropdownEl.classList.remove('show');
                        dropdownEl.closest('.node')?.classList.remove('model-dropdown-open');
                    });
                    closeAIParamMenus(menu);
                    menu.classList.add('open');
                    el.classList.add('param-dropdown-open');
                    requestAnimationFrame(() => window.KaguyaMotion?.enhanceDropdown?.(menu.querySelector('.ai-param-options'), '.ai-param-option'));
                };
                const closeParamMenu = () => {
                    menu.classList.remove('open');
                    el.classList.remove('param-dropdown-open');
                };
                if (window.KaguyaDropdownHold?.bindTrigger) {
                    window.KaguyaDropdownHold.bindTrigger({
                        trigger,
                        menuRoot: menu,
                        getPanel: () => menu.querySelector('.ai-param-options'),
                        itemSelector: '.ai-param-option',
                        isOpen: () => menu.classList.contains('open'),
                        onBeforeMouseDown: () => focusNodeSelection(node.id),
                        open: openParamMenu,
                        close: closeParamMenu
                    });
                } else {
                    trigger.addEventListener('mousedown', () => {
                        focusNodeSelection(node.id);
                    });
                    trigger.addEventListener('click', e => {
                        e.stopPropagation();
                        if (menu.classList.contains('open')) closeParamMenu();
                        else openParamMenu();
                    });
                }
            }
            options.forEach(option => {
                option.addEventListener('click', e => {
                    e.stopPropagation();
                    updateAIParamValue(menu, propName, option.dataset.value);
                    menu.classList.remove('open');
                    el.classList.remove('param-dropdown-open');
                });
            });
            menu.addEventListener('wheel', e => {
                if (!isSelectedAINodeControlTarget(e.target)) return;
                if (!(window.appSettings && window.appSettings.aiParamWheelCycle)) return;
                e.preventDefault();
                e.stopPropagation();
                stepAIParamMenu(menu, propName, e.deltaY > 0 ? 1 : -1);
            }, { passive: false });
        };
        const bindFavoriteMenu = (menu, onSelect, options = {}) => {
            if (!menu) return;
            const preserveEditor = options && options.preserveEditorFocus;
            const trigger = menu.querySelector('.ai-param-trigger');
            const optionButtons = menu.querySelectorAll('.ai-param-option');
            if (trigger) {
                const openFavMenu = () => {
                    if (trigger.disabled) return;
                    document.querySelectorAll('.ms-dropdown.show').forEach(dropdownEl => {
                        dropdownEl.classList.remove('show');
                        dropdownEl.closest('.node')?.classList.remove('model-dropdown-open');
                    });
                    closeAIParamMenus(menu);
                    menu.classList.add('open');
                    el.classList.add('param-dropdown-open');
                    requestAnimationFrame(() => window.KaguyaMotion?.enhanceDropdown?.(menu.querySelector('.ai-param-options'), '.ai-param-option'));
                };
                const closeFavMenu = () => {
                    menu.classList.remove('open');
                    el.classList.remove('param-dropdown-open');
                };
                if (window.KaguyaDropdownHold?.bindTrigger) {
                    window.KaguyaDropdownHold.bindTrigger({
                        trigger,
                        menuRoot: menu,
                        getPanel: () => menu.querySelector('.ai-param-options'),
                        itemSelector: '.ai-param-option',
                        isDisabled: () => !!trigger.disabled || menu.classList.contains('disabled'),
                        isOpen: () => menu.classList.contains('open'),
                        onBeforeMouseDown: () => {
                            if (preserveEditor && typeof savePromptSelection === 'function') {
                                savePromptSelection(preserveEditor);
                            }
                            focusNodeSelection(node.id);
                        },
                        open: openFavMenu,
                        close: closeFavMenu
                    });
                } else {
                    trigger.addEventListener('mousedown', e => {
                        if (preserveEditor) {
                            if (typeof savePromptSelection === 'function') savePromptSelection(preserveEditor);
                            e.preventDefault();
                        }
                        focusNodeSelection(node.id);
                    });
                    trigger.addEventListener('click', e => {
                        e.stopPropagation();
                        if (trigger.disabled) return;
                        if (menu.classList.contains('open')) closeFavMenu();
                        else openFavMenu();
                    });
                }
            }
            optionButtons.forEach(option => {
                option.addEventListener('mousedown', e => {
                    if (preserveEditor) {
                        if (typeof savePromptSelection === 'function') savePromptSelection(preserveEditor);
                        e.preventDefault();
                    }
                });
                option.addEventListener('click', e => {
                    e.stopPropagation();
                    if (typeof onSelect === 'function') onSelect(option.dataset.favoriteId);
                    menu.classList.remove('open');
                    el.classList.remove('param-dropdown-open');
                });
            });
        };

        if (aiPrompt) {
            if (typeof cleanEditorEmptyArtifacts === 'function') {
                cleanEditorEmptyArtifacts(aiPrompt);
            }
            aiPrompt.addEventListener('mousedown', e => {
                focusNodeSelection(node.id);
                if (typeof ensureEditorCaretValid === 'function') {
                    setTimeout(() => ensureEditorCaretValid(aiPrompt), 0);
                }
                e.stopPropagation();
            });
            aiPrompt.addEventListener('compositionstart', () => {
                aiPrompt._isComposing = true;
                if (typeof hideRichEditorEnterHint === 'function') hideRichEditorEnterHint(aiPrompt);
            });
            aiPrompt.addEventListener('compositionupdate', () => {
                aiPrompt._isComposing = true;
            });
            aiPrompt.addEventListener('compositionend', () => {
                aiPrompt._isComposing = false;
                window.updateCanvasTextEdit(aiPrompt, node.id, 'prompt', serializePromptRichText(aiPrompt));
                if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(aiPrompt);
                savePromptSelection(aiPrompt);
                window.scheduleAiPromptAutoGrow?.(node.id, el);
                requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
            });
            aiPrompt.addEventListener('input', e => {
                if (aiPrompt._isComposing || e.isComposing) return;
                window.updateCanvasTextEdit(aiPrompt, node.id, 'prompt', serializePromptRichText(aiPrompt));
                if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(aiPrompt);
                savePromptSelection(aiPrompt);
                window.scheduleAiPromptAutoGrow?.(node.id, el);
                requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
            });
            aiPrompt.addEventListener('focus', () => {
                if (typeof ensureEditorCaretValid === 'function') {
                    ensureEditorCaretValid(aiPrompt);
                }
                savePromptSelection(aiPrompt);
                requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
            });
            aiPrompt.addEventListener('mouseup', () => {
                savePromptSelection(aiPrompt);
                requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
            });
            aiPrompt.addEventListener('keyup', (e) => {
                if (aiPrompt._isComposing || e.isComposing || e.keyCode === 229) return;
                savePromptSelection(aiPrompt);
                requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
            });
            aiPrompt.addEventListener('click', (e) => {
                const delBtn = e.target.closest ? e.target.closest('.prompt-ref-del') : null;
                if (delBtn) {
                    e.preventDefault();
                    e.stopPropagation();
                    const token = delBtn.closest('.prompt-ref-token');
                    if (token && aiPrompt.contains(token)) {
                        const prev = token.previousSibling;
                        const next = token.nextSibling;
                        token.remove();
                        if (next && next.nodeType === Node.TEXT_NODE && next.nodeValue.startsWith('\u200B')) {
                            next.nodeValue = next.nodeValue.replace(/^\u200B+/, '');
                        }
                        const sel = window.getSelection();
                        const range = document.createRange();
                        if (prev && prev.nodeType === Node.TEXT_NODE) {
                            range.setStart(prev, prev.nodeValue.length);
                        } else if (next && next.nodeType === Node.TEXT_NODE) {
                            range.setStart(next, 0);
                        } else {
                            range.selectNodeContents(aiPrompt);
                            range.collapse(false);
                        }
                        range.collapse(true);
                        if (sel) {
                            sel.removeAllRanges();
                            sel.addRange(range);
                        }
                        savePromptSelection(aiPrompt);
                        if (typeof cleanEditorEmptyArtifacts === 'function') cleanEditorEmptyArtifacts(aiPrompt);
                        aiPrompt.dispatchEvent(new Event('input', { bubbles: true }));
                        commitCanvasEdit({}, { node, nodes: false });
                        requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                    }
                }
            });
            aiPrompt.addEventListener('keydown', (e) => {
                if (aiPrompt._isComposing || e.isComposing || e.keyCode === 229) {
                    return;
                }
                if ((e.ctrlKey || e.altKey || e.metaKey) && /^[1-9]$/.test(e.key)) {
                    const refIndex = parseInt(e.key, 10) - 1;
                    if ((node.orderedRefImages || []).length > refIndex) {
                        e.preventDefault();
                        insertPromptRefAtCursor(node.id, refIndex);
                    }
                    return;
                }
                if (e.key === 'Backspace') {
                    if (typeof handleRichEditorBackspace === 'function' && handleRichEditorBackspace(e, aiPrompt)) {
                        requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                        return;
                    }
                }
                if (e.key === 'Delete') {
                    if (typeof handleRichEditorDelete === 'function' && handleRichEditorDelete(e, aiPrompt)) {
                        requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                        return;
                    }
                }
                if (e.key === 'Enter') {
                    e.preventDefault();
                    hideRichEditorEnterHint(aiPrompt);
                    if (e.shiftKey) {
                        document.execCommand('insertLineBreak');
                        requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                        return;
                    }
                    if (e.ctrlKey || (typeof shouldGenerateFromBlankLine === 'function' && shouldGenerateFromBlankLine(aiPrompt))) {
                        generateAIImage(node.id);
                        return;
                    }
                    document.execCommand('insertLineBreak');
                    requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
                }
            });
            aiPrompt.addEventListener('paste', (e) => {
                handleRichEditorPaste(e, node.id);
                requestAnimationFrame(() => {
                    updateRichEditorEnterHint(aiPrompt);
                    window.scheduleAiPromptAutoGrow?.(node.id, el);
                });
            });
            aiPrompt.addEventListener('copy', (e) => {
                if (typeof handleRichEditorCopy === 'function') handleRichEditorCopy(e, aiPrompt);
            });
            aiPrompt.addEventListener('cut', (e) => {
                if (typeof handleRichEditorCut === 'function') handleRichEditorCut(e, aiPrompt);
                requestAnimationFrame(() => updateRichEditorEnterHint(aiPrompt));
            });
            bindPromptPreview(aiPrompt, node);
            aiPrompt.addEventListener('blur', () => {
                hideRichEditorEnterHint(aiPrompt);
                window.flushCanvasTextEdit(aiPrompt);
            });
        }
        // 局部刷新提示词收藏 UI 状态和菜单
        const refreshPromptFavoriteUI = () => {
            const active = typeof isPromptFavorite === 'function' && isPromptFavorite(node.prompt || '');
            if (promptFavBtn) {
                promptFavBtn.classList.toggle('active', active);
                promptFavBtn.textContent = active ? '已收藏提示词' : '收藏提示词';
            }
            const favoritePrompts = typeof getNormalizedFavoritePrompts === 'function' ? getNormalizedFavoritePrompts() : [];
            const menuContainer = el.querySelector('.prompt-fav-toolbar');
            if (menuContainer) {
                const oldMenu = menuContainer.querySelector('.prompt-fav-menu');
                if (oldMenu && typeof buildPromptFavoriteMenu === 'function') {
                    const tempDiv = document.createElement('div');
                    tempDiv.innerHTML = buildPromptFavoriteMenu(favoritePrompts);
                    const newMenu = tempDiv.firstElementChild;
                    if (newMenu) {
                        oldMenu.replaceWith(newMenu);
                        bindFavoriteMenu(newMenu, applyPromptFavorite, { preserveEditorFocus: aiPrompt });
                    }
                }
            }
        };

        const applyPromptFavorite = favoriteId => {
            if (!favoriteId) return;
            const favorite = getNormalizedFavoritePrompts().find(item => item.id === favoriteId);
            if (!favorite) return;
            if (aiPrompt && typeof insertPlainTextIntoRichEditor === 'function') {
                insertPlainTextIntoRichEditor(aiPrompt, favorite.text);
                node.prompt = serializePromptRichText(aiPrompt);
            } else {
                node.prompt = `${node.prompt || ''}${favorite.text}`;
                if (aiPrompt) setRichEditorContent(aiPrompt, node.prompt, node.orderedRefImages || [], true);
                commitCanvasEdit({}, { node, nodes: false });
            }
            refreshPromptFavoriteUI();
            showToast('已插入常用提示词');
        };

        if (promptFavBtn) {
            promptFavBtn.addEventListener('click', e => {
                e.stopPropagation();
                if (aiPrompt) node.prompt = serializePromptRichText(aiPrompt);
                toggleFavoritePrompt(node.prompt || '');
                refreshPromptFavoriteUI();
            });
        }
        bindFavoriteMenu(promptFavMenu, applyPromptFavorite, { preserveEditorFocus: aiPrompt });

        function bindReferenceToggle(checkbox, field) {
            if (!checkbox) return;
            checkbox.addEventListener('change', e => {
                e.stopPropagation();
                delete node.userManualSize;
                node[field] = !!checkbox.checked;
                if (field === 'reverseRefEnabled' && !node.reversePrompt) {
                    node.reversePrompt = window.DEFAULT_REVERSE_REF_PROMPT || '';
                }
                const panel = checkbox.closest('.reverse-ref-panel');
                if (panel) {
                    panel.classList.toggle('show-settings', !!node.reverseRefEnabled);
                    panel.classList.toggle('open', !!node.reverseRefEnabled || !!node.compressRefEnabled);
                }
                saveParameter({ edges: true });
            });
        }
        bindReferenceToggle(reverseRefCheckbox, 'reverseRefEnabled');
        bindReferenceToggle(el.querySelector('.compress-ref-checkbox'), 'compressRefEnabled');
        if (reverseModelSelect) {
            reverseModelSelect.addEventListener('change', e => {
                e.stopPropagation();
                node.reverseModel = reverseModelSelect.value;
                saveParameter();
            });
        }
        if (reversePromptInput) {
            reversePromptInput.addEventListener('input', e => {
                if (!state.nodes.includes(node)) return;
                window.updateCanvasTextEdit(reversePromptInput, node.id, 'reversePrompt', e.target.value);
                saveLastAIParams(node);
            });
            reversePromptInput.addEventListener('blur', () => window.flushCanvasTextEdit(reversePromptInput));
        }

        // 局部刷新反推提示词收藏 UI 状态和菜单
        const refreshReversePromptFavoriteUI = () => {
            const reversePromptText = node.reversePrompt || window.DEFAULT_REVERSE_REF_PROMPT || '';
            const active = typeof isReversePromptFavorite === 'function' && isReversePromptFavorite(reversePromptText);
            if (reversePromptFavBtn) {
                reversePromptFavBtn.classList.toggle('active', active);
                reversePromptFavBtn.textContent = active ? '已收藏反推' : '收藏反推';
            }
            const reverseFavorites = typeof getNormalizedFavoriteReversePrompts === 'function' ? getNormalizedFavoriteReversePrompts() : [];
            const menuContainer = el.querySelector('.reverse-ref-settings');
            if (menuContainer) {
                const oldMenu = menuContainer.querySelector('.reverse-prompt-menu');
                if (oldMenu && typeof buildReversePromptMenu === 'function') {
                    const tempDiv = document.createElement('div');
                    tempDiv.innerHTML = buildReversePromptMenu(reverseFavorites);
                    const newMenu = tempDiv.firstElementChild;
                    if (newMenu) {
                        oldMenu.replaceWith(newMenu);
                        bindFavoriteMenu(newMenu, applyReversePromptFavorite);
                    }
                }
            }
        };

        const applyReversePromptFavorite = favoriteId => {
            if (!favoriteId) return;
            const favorite = getNormalizedFavoriteReversePrompts().find(item => item.id === favoriteId);
            if (!favorite) return;
            node.reversePrompt = favorite.text;
            if (reversePromptInput) reversePromptInput.value = node.reversePrompt;
            commitCanvasEdit({}, { node, nodes: false });
            refreshReversePromptFavoriteUI();
            showToast('已套用反推提示词');
        };

        if (reversePromptFavBtn) {
            reversePromptFavBtn.addEventListener('click', e => {
                e.stopPropagation();
                if (reversePromptInput) node.reversePrompt = reversePromptInput.value;
                toggleFavoriteReversePrompt(node.reversePrompt || window.DEFAULT_REVERSE_REF_PROMPT || '');
                refreshReversePromptFavoriteUI();
            });
        }
        bindFavoriteMenu(reversePromptMenu, applyReversePromptFavorite);

        // 局部刷新参数收藏 UI 状态和快捷芯片
        const refreshParamFavoriteUI = () => {
            const activeFavoriteId = typeof getAIParamFavoriteId === 'function' ? getAIParamFavoriteId(node) : '';
            const active = !!activeFavoriteId;
            if (paramFavBtn) {
                paramFavBtn.classList.toggle('active', active);
                paramFavBtn.textContent = active ? '已收藏参数' : '收藏参数';
            }

            const favListEl = el.querySelector('.ai-param-fav-list');
            if (favListEl) {
                favListEl.innerHTML = buildAIParamFavoriteChipsHtml(activeFavoriteId);
                bindAIParamFavListEvents(favListEl, node);
            }
        };

        if (paramFavBtn) {
            paramFavBtn.addEventListener('click', e => {
                e.stopPropagation();
                const owner = CanvasDocument.active;
                const snapshot = getNodeAIParamSnapshot(node);
                const exists = isAIParamFavoriteForNode(node);
                runListEdit(() => {
                    if (!owner.isCurrent(node)) return;
                    if (exists !== isAIParamFavoriteForNode(snapshot) || toggleFavoriteAIParams(snapshot)) refreshParamFavoriteUI();
                });
            });
            paramFavBtn.addEventListener('contextmenu', e => {
                e.preventDefault();
                e.stopPropagation();
                openAIParamFavoritesManagerModal();
            });
        }
        const favListEl = el.querySelector('.ai-param-fav-list');
        if (favListEl) {
            bindAIParamFavListEvents(favListEl, node);
        }
        bindAIParamMenu(aiRatio, 'aspectRatio');
        bindAIParamMenu(aiSize, 'imageSize');
        bindAIParamMenu(aiCount, 'imageCount');
        bindAIParamMenu(aiGenerationMode, 'generationMode');
        if (aiQuality) bindAIParamMenu(aiQuality, 'imageQuality');
        if (aiFormat) bindAIParamMenu(aiFormat, 'imageFormat');
        if (aiBackground) bindAIParamMenu(aiBackground, 'imageBackground');
        if (aiThinking) bindAIParamMenu(aiThinking, 'thinking');
        if (aiGrounding) bindAIParamMenu(aiGrounding, 'grounding');
        if (aiStopBtn) {
            aiStopBtn.addEventListener('mousedown', e => e.stopPropagation());
            aiStopBtn.addEventListener('click', e => {
                e.stopPropagation();
                if (typeof cancelAIImageGeneration === 'function') cancelAIImageGeneration(node.id);
            });
        }
        if (aiBtn) {
            aiBtn.addEventListener('mousedown', e => e.stopPropagation());
            aiBtn.addEventListener('click', () => generateAIImage(node.id, {
                forceNewPreviews: aiBtn.classList.contains('ai-regenerate-btn')
            }));
        }
        if (node.isRelay && typeof window.bindComfyRelayPanelEvents === 'function') {
            window.bindComfyRelayPanelEvents(el, node);
        }
    }

    return (el, node) => {
        if (node.type === 'chat') bindChat(el, node);
        bindReferences(el, node);
        bindModelPicker(el, node);
        if (node.type === 'ai') bindDrawing(el, node);
    };
})();
