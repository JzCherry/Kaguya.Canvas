// 统一下拉按住展开、拖拽高亮、松开选择交互引擎
window.KaguyaDropdownHold = (function () {
    const HOLD_BODY_CLASS = 'rb-dropdown-hold-active';
    const DRAG_HOVER_CLASS = 'is-drag-hover';
    const LEAVE_THRESHOLD_PX = 6;
    const EDGE_ZONE_PX = 26;
    const EDGE_OUTSIDE_TOLERANCE_PX = 36;
    const CLICK_SUPPRESS_TTL_MS = 120;
    const TRIGGER_CLICK_RESET_MS = 400;

    let lastPointerType = 'mouse';
    let activeCleanup = null;

    document.addEventListener('pointerdown', (e) => {
        lastPointerType = e.pointerType || 'mouse';
    }, true);

    function swallowNextTrustedClick() {
        let done = false;
        const handler = (e) => {
            if (!e.isTrusted) return;
            cleanup();
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
        };
        const timer = setTimeout(() => cleanup(), CLICK_SUPPRESS_TTL_MS);
        const cleanup = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            window.removeEventListener('click', handler, true);
        };
        window.addEventListener('click', handler, true);
    }

    function isDisabledItem(item) {
        if (!item) return true;
        return !!item.disabled
            || item.classList.contains('disabled')
            || item.getAttribute('aria-disabled') === 'true';
    }

    function bindTrigger(config) {
        const {
            trigger,
            menuRoot,
            getPanel,
            itemSelector,
            ignoreItemSelector = '',
            keepOpenSelector = '',
            isOpen,
            isDisabled,
            onBeforeMouseDown,
            open,
            close,
            onKeepOpen,
            selectItem,
            stopPropagationOnMouseDown = true,
            preventDefaultOnMouseDown = true
        } = config || {};

        if (!trigger || typeof isOpen !== 'function' || typeof open !== 'function' || typeof close !== 'function') {
            return;
        }

        let suppressTriggerClick = false;
        let suppressResetTimer = null;

        const resetTriggerClick = () => {
            suppressTriggerClick = false;
            clearTimeout(suppressResetTimer);
            window.removeEventListener('mouseup', expireAfterRelease, true);
            window.removeEventListener('blur', resetTriggerClick);
        };
        const expireAfterRelease = (e) => {
            if (e.button !== 0) return;
            window.removeEventListener('mouseup', expireAfterRelease, true);
            suppressResetTimer = setTimeout(resetTriggerClick, TRIGGER_CLICK_RESET_MS);
        };
        const armSuppressTriggerClick = () => {
            resetTriggerClick();
            suppressTriggerClick = true;
            window.addEventListener('mouseup', expireAfterRelease, true);
            window.addEventListener('blur', resetTriggerClick);
        };

        const runDefaultOpen = (e, viaHold) => {
            open(e, { viaHold });
        };

        trigger.addEventListener('mousedown', (e) => {
            if (e.button !== 0 || lastPointerType !== 'mouse') return;

            if (stopPropagationOnMouseDown) e.stopPropagation();
            if (typeof onBeforeMouseDown === 'function') onBeforeMouseDown(e);

            if (typeof isDisabled === 'function' && isDisabled()) {
                if (isOpen()) close(e);
                return;
            }

            if (preventDefaultOnMouseDown) e.preventDefault();

            if (activeCleanup) activeCleanup();
            armSuppressTriggerClick();

            if (isOpen()) {
                close(e);
                return;
            }

            runDefaultOpen(e, true);
            if (!isOpen()) return;

            const startX = e.clientX;
            const startY = e.clientY;
            let lastX = startX;
            let lastY = startY;
            let hasLeftTrigger = false;
            let hoveredItem = null;
            let autoScrollRaf = null;
            let moveRaf = null;
            let sessionEnded = false;

            const resolvePanel = () => (typeof getPanel === 'function' ? getPanel() : null);

            const resolveHit = (x, y) => {
                const hitEl = document.elementFromPoint(x, y);
                const panel = resolvePanel();
                if (!hitEl || !panel || !panel.contains(hitEl)) {
                    return { hitEl, panel, item: null, ignored: false, keepOpen: false };
                }
                if (keepOpenSelector && hitEl.closest(keepOpenSelector)) {
                    return { hitEl, panel, item: null, ignored: false, keepOpen: true };
                }
                if (ignoreItemSelector && hitEl.closest(ignoreItemSelector)) {
                    return { hitEl, panel, item: null, ignored: true, keepOpen: false };
                }
                const item = itemSelector ? hitEl.closest(itemSelector) : null;
                if (!item || !panel.contains(item) || isDisabledItem(item)) {
                    return { hitEl, panel, item: null, ignored: false, keepOpen: false };
                }
                return { hitEl, panel, item, ignored: false, keepOpen: false };
            };

            const setHoveredItem = (panel, nextItem, keepHighlight = false) => {
                if (hoveredItem === nextItem && (hoveredItem || keepHighlight)) return;
                if (hoveredItem && hoveredItem !== nextItem) {
                    hoveredItem.classList.remove(DRAG_HOVER_CLASS);
                }
                hoveredItem = nextItem || null;
                if (hoveredItem) {
                    hoveredItem.classList.add(DRAG_HOVER_CLASS);
                    window.KaguyaMotion?.highlightDropdownItem?.(panel, hoveredItem);
                } else if (!keepHighlight) {
                    window.KaguyaMotion?.clearDropdownHighlight?.(panel);
                }
            };

            const stopAutoScroll = () => {
                if (autoScrollRaf !== null) {
                    cancelAnimationFrame(autoScrollRaf);
                    autoScrollRaf = null;
                }
            };

            const stopMoveRaf = () => {
                if (moveRaf !== null) {
                    cancelAnimationFrame(moveRaf);
                    moveRaf = null;
                }
            };

            const updateHoverFromPointer = (x, y) => {
                const { hitEl, panel, item, ignored, keepOpen } = resolveHit(x, y);
                if (!hasLeftTrigger) {
                    const dx = x - startX;
                    const dy = y - startY;
                    const outsideTrigger = !hitEl || !trigger.contains(hitEl);
                    if (Math.hypot(dx, dy) > LEAVE_THRESHOLD_PX || outsideTrigger) {
                        hasLeftTrigger = true;
                    }
                }
                const insideGap = !item && !ignored && !keepOpen && panel && hitEl && panel.contains(hitEl);
                setHoveredItem(panel, item, insideGap);
            };

            const computeScrollDelta = (panel, x, y) => {
                if (!panel || panel.scrollHeight <= panel.clientHeight + 2) return 0;
                const rect = panel.getBoundingClientRect();
                if (x < rect.left - EDGE_OUTSIDE_TOLERANCE_PX || x > rect.right + EDGE_OUTSIDE_TOLERANCE_PX) {
                    return 0;
                }
                if (y >= rect.top - EDGE_OUTSIDE_TOLERANCE_PX && y <= rect.top + EDGE_ZONE_PX) {
                    const ratio = Math.min(1, Math.max(0.15, (rect.top + EDGE_ZONE_PX - y) / EDGE_ZONE_PX));
                    return -Math.round(4 + ratio * 10);
                }
                if (y >= rect.bottom - EDGE_ZONE_PX && y <= rect.bottom + EDGE_OUTSIDE_TOLERANCE_PX) {
                    const ratio = Math.min(1, Math.max(0.15, (y - (rect.bottom - EDGE_ZONE_PX)) / EDGE_ZONE_PX));
                    return Math.round(4 + ratio * 10);
                }
                return 0;
            };

            const ensureAutoScroll = () => {
                if (sessionEnded) return;
                const panel = resolvePanel();
                const delta = computeScrollDelta(panel, lastX, lastY);
                if (!delta) {
                    stopAutoScroll();
                    return;
                }
                if (autoScrollRaf !== null) return;
                const tick = () => {
                    autoScrollRaf = null;
                    if (sessionEnded || !isOpen()) return;
                    const curPanel = resolvePanel();
                    const step = computeScrollDelta(curPanel, lastX, lastY);
                    if (!curPanel || !step) return;
                    const prevTop = curPanel.scrollTop;
                    curPanel.scrollTop += step;
                    if (curPanel.scrollTop !== prevTop) {
                        updateHoverFromPointer(lastX, lastY);
                        autoScrollRaf = requestAnimationFrame(tick);
                    }
                };
                autoScrollRaf = requestAnimationFrame(tick);
            };

            const cleanup = () => {
                if (sessionEnded) return;
                sessionEnded = true;
                if (activeCleanup === cleanup) activeCleanup = null;
                stopMoveRaf();
                stopAutoScroll();
                const panel = resolvePanel();
                if (hoveredItem) {
                    hoveredItem.classList.remove(DRAG_HOVER_CLASS);
                    hoveredItem = null;
                }
                window.KaguyaMotion?.clearDropdownHighlight?.(panel);
                document.body.classList.remove(HOLD_BODY_CLASS);
                window.removeEventListener('mousemove', onMouseMove, true);
                window.removeEventListener('mouseup', onMouseUp, true);
                window.removeEventListener('blur', onBlur);
                window.removeEventListener('keydown', onKeyDown, true);
                window.removeEventListener('contextmenu', onContextMenu, true);
            };

            const onMouseMove = (moveEvent) => {
                lastX = moveEvent.clientX;
                lastY = moveEvent.clientY;
                if (moveRaf !== null) return;
                moveRaf = requestAnimationFrame(() => {
                    moveRaf = null;
                    if (sessionEnded || !isOpen()) {
                        cleanup();
                        return;
                    }
                    updateHoverFromPointer(lastX, lastY);
                    ensureAutoScroll();
                });
            };

            const onMouseUp = (upEvent) => {
                if (upEvent.button !== 0) return;
                lastX = upEvent.clientX;
                lastY = upEvent.clientY;
                const { hitEl, panel, item, ignored, keepOpen } = resolveHit(lastX, lastY);
                const leftTrigger = hasLeftTrigger
                    || Math.hypot(lastX - startX, lastY - startY) > LEAVE_THRESHOLD_PX
                    || !hitEl
                    || !trigger.contains(hitEl);

                cleanup();

                if (!isOpen()) return;

                if (item) {
                    if (typeof selectItem === 'function') {
                        selectItem(item, upEvent);
                    } else {
                        item.click();
                    }
                    swallowNextTrustedClick();
                    return;
                }

                if (keepOpen) {
                    if (typeof onKeepOpen === 'function') onKeepOpen(upEvent, hitEl);
                    return;
                }

                if (!leftTrigger) {
                    if (typeof onKeepOpen === 'function') onKeepOpen(upEvent, hitEl);
                    return;
                }

                if (ignored || (panel && hitEl && panel.contains(hitEl))) {
                    return;
                }

                if (menuRoot && hitEl && keepOpenSelector && hitEl.closest(keepOpenSelector)) {
                    if (typeof onKeepOpen === 'function') onKeepOpen(upEvent, hitEl);
                    return;
                }

                close(upEvent);
                swallowNextTrustedClick();
            };

            const onBlur = () => cleanup();
            const onContextMenu = () => cleanup();
            const onKeyDown = (keyEvent) => {
                if (keyEvent.key !== 'Escape') return;
                keyEvent.preventDefault();
                keyEvent.stopPropagation();
                cleanup();
                close(keyEvent);
            };

            activeCleanup = cleanup;
            document.body.classList.add(HOLD_BODY_CLASS);
            window.addEventListener('mousemove', onMouseMove, true);
            window.addEventListener('mouseup', onMouseUp, true);
            window.addEventListener('blur', onBlur);
            window.addEventListener('keydown', onKeyDown, true);
            window.addEventListener('contextmenu', onContextMenu, true);
        });

        trigger.addEventListener('click', (e) => {
            if (suppressTriggerClick && e.detail !== 0) {
                resetTriggerClick();
                e.stopPropagation();
                e.preventDefault();
                return;
            }
            e.stopPropagation();
            if (typeof isDisabled === 'function' && isDisabled()) {
                if (isOpen()) close(e);
                return;
            }
            if (isOpen()) {
                close(e);
            } else {
                runDefaultOpen(e, false);
                if (isOpen() && typeof onKeepOpen === 'function') {
                    onKeepOpen(e, trigger);
                }
            }
        });
    }

    return { bindTrigger };
})();

// 设置下拉控件的绑定和同步
// 统一的自定义 select 包装与联动逻辑
window.initAllCustomSelects = function initAllCustomSelects() {
    const selects = document.querySelectorAll('#settings-modal select.form-control');
    selects.forEach(select => {
        window.createCustomSelect(select);
    });
};

window.createCustomSelect = function createCustomSelect(select) {
    if (!select) return;

    let container = document.getElementById(`custom-select-for-${select.id}`);
    if (container) {
        window.syncCustomSelect(select);
        return;
    }

    container = document.createElement('div');
    container.className = 'custom-select-container';
    container.id = `custom-select-for-${select.id}`;

    if (select.style.maxWidth) {
        container.style.maxWidth = select.style.maxWidth;
    }

    const trigger = document.createElement('div');
    trigger.className = 'custom-select-trigger';

    const textSpan = document.createElement('span');
    textSpan.className = 'custom-select-text';

    const arrow = document.createElement('div');
    arrow.className = 'custom-select-arrow';
    arrow.innerHTML = `<svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>`;

    trigger.appendChild(textSpan);
    trigger.appendChild(arrow);

    const dropdown = document.createElement('div');
    dropdown.className = 'custom-select-dropdown';

    container.appendChild(trigger);
    container.appendChild(dropdown);

    select.style.display = 'none';
    select.parentNode.insertBefore(container, select.nextSibling);

    const closeAllCustomSelects = () => {
        document.querySelectorAll('.custom-select-container').forEach(c => {
            c.classList.remove('open');
            c.classList.remove('dropup');
            const card = c.closest('.settings-group-card');
            if (card) card.classList.remove('has-open-select');
            const d = c.querySelector('.custom-select-dropdown');
            if (d) d.style.display = 'none';
        });
    };

    const closeDropdown = () => {
        container.classList.remove('open');
        container.classList.remove('dropup');
        const card = container.closest('.settings-group-card');
        if (card) card.classList.remove('has-open-select');
        dropdown.style.display = 'none';
    };

    const openDropdown = () => {
        closeAllCustomSelects();
        container.classList.add('open');
        const card = container.closest('.settings-group-card');
        if (card) card.classList.add('has-open-select');

        // 智能感知可用空间：当下方剩余空间不足且上方空间更大时自动向上展开 (dropup)
        const rect = trigger.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        const isDropup = spaceBelow < 180 && spaceAbove > spaceBelow;
        container.classList.toggle('dropup', isDropup);

        dropdown.style.display = 'block';
        requestAnimationFrame(() => window.KaguyaMotion?.enhanceDropdown?.(dropdown, '.custom-select-item'));

        const activeItem = dropdown.querySelector('.custom-select-item.active');
        if (activeItem) {
            activeItem.scrollIntoView({ block: 'nearest' });
        }
    };

    window.KaguyaDropdownHold.bindTrigger({
        trigger,
        menuRoot: container,
        getPanel: () => dropdown,
        itemSelector: '.custom-select-item',
        isOpen: () => container.classList.contains('open'),
        open: openDropdown,
        close: closeDropdown
    });

    // 全局仅注册一次的“点击外部收起”委托：
    // 避免每个下拉都往 document 挂一份监听，容器被弹窗重建后旧监听还持有已脱离 DOM 的引用
    if (!window.__customSelectOutsideCloseBound) {
        window.__customSelectOutsideCloseBound = true;
        document.addEventListener('click', (e) => {
            document.querySelectorAll('.custom-select-container.open').forEach(c => {
                if (c.contains(e.target)) return;
                c.classList.remove('open');
                c.classList.remove('dropup');
                const card = c.closest('.settings-group-card');
                if (card) card.classList.remove('has-open-select');
                const d = c.querySelector('.custom-select-dropdown');
                if (d) d.style.display = 'none';
            });
        });
    }

    window.syncCustomSelect(select);
};

window.syncCustomSelect = function syncCustomSelect(select) {
    if (!select) return;
    const container = document.getElementById(`custom-select-for-${select.id}`);
    if (!container) return;

    const textSpan = container.querySelector('.custom-select-text');
    const dropdown = container.querySelector('.custom-select-dropdown');
    if (!textSpan || !dropdown) return;

    dropdown.innerHTML = '';
    const options = Array.from(select.options);

    options.forEach(opt => {
        const item = document.createElement('div');
        item.className = 'custom-select-item';
        item.textContent = opt.textContent;
        item.setAttribute('data-value', opt.value);

        if (opt.value === select.value) {
            item.classList.add('active');
            textSpan.textContent = opt.textContent;
        }

        item.addEventListener('click', (e) => {
            e.stopPropagation();

            const oldVal = select.value;
            select.value = opt.value;

            dropdown.querySelectorAll('.custom-select-item').forEach(i => i.classList.remove('active'));
            item.classList.add('active');
            if (oldVal !== opt.value && window.KaguyaMotion?.rotateText) {
                window.KaguyaMotion.rotateText(textSpan, opt.textContent);
            } else {
                textSpan.textContent = opt.textContent;
            }

            container.classList.remove('open');
            container.classList.remove('dropup');
            const card = container.closest('.settings-group-card');
            if (card) card.classList.remove('has-open-select');
            dropdown.style.display = 'none';

            if (oldVal !== opt.value) {
                select.dispatchEvent(new Event('change', { bubbles: true }));
                select.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });

        dropdown.appendChild(item);
    });

    const activeItem = dropdown.querySelector('.custom-select-item.active');
    if (!activeItem && options.length > 0) {
        const firstOpt = options[0];
        const firstItem = Array.from(dropdown.querySelectorAll('.custom-select-item')).find(el => el.getAttribute('data-value') === firstOpt.value);
        if (firstItem) firstItem.classList.add('active');
        textSpan.textContent = firstOpt.textContent;
    } else if (options.length === 0) {
        textSpan.textContent = '';
    } else if (activeItem) {
        textSpan.textContent = activeItem.textContent;
    }
};
