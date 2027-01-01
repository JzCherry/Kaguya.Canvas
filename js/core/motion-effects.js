/* 辉夜姬.Canvas - React Bits 动效核心引擎 (motion-effects.js)
 * 包含：
 *   01 文字输入：Split Text（遮罩升起）
 *   02 参数文字切换：整串纯文本无拆字上浮（彻底避免冒号方变圆与字距跳动）
 *   03 下拉选项展开：Animated List（共享追随滑块 + 短错峰入场）
 *   04 选项切换：Gooey Nav（SVG 高对比 Alpha 融合液态粘连）
 *   05 节点创建：Animated Content（WAAPI 轻浮弹簧落位，拖拽即停）
 */
(function () {
    'use strict';

    const OVERLAY_ID = 'kaguya-motion-overlay';
    const ZERO_WIDTH_SPACE = String.fromCharCode(0x200B);
    const SKIP_INPUT_TYPES = new Set([
        'password', 'number', 'checkbox', 'radio', 'range', 'color', 'file', 'hidden', 'button', 'submit', 'reset'
    ]);

    const VAL_SWITCH_MS = 180;
    const SPLIT_DURATION_MS = 260;
    const SPLIT_STAGGER_MS = 22;
    const SPLIT_MAX_CHARS = 10;
    const SPLIT_MAX_VALUE_LEN = 2000;
    const SPLIT_MAX_ACTIVE_MASKS = 24;
    const EDITOR_STYLE_CACHE_TTL_MS = 500;
    const DROPDOWN_ENHANCE_DEDUP_MS = 40;
    const NODE_CREATE_TTL_MS = 600;

    let overlayEl = null;
    let mirrorEl = null;
    let splitHideHighlight = null;
    const SUPPORTS_CUSTOM_HIGHLIGHT = typeof CSS !== 'undefined'
        && !!CSS.highlights
        && typeof Highlight === 'function';
    const activeMaskCleanupMap = new WeakMap();
    let rotTimers = new WeakMap();
    let inputPrevMap = new WeakMap();
    const editorStyleCache = new WeakMap();
    const pendingSplitMap = new WeakMap();
    const dropdownStateMap = new WeakMap();
    const dropdownBoundSet = new WeakSet();
    const dropdownLastEnhanced = new WeakMap();
    const itemAnimTimers = new WeakMap();
    let gooeyInstances = [];
    const pendingCreatedNodes = new Map();

    const reducedMotionQuery = typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    function isReducedMotion() {
        return !!(reducedMotionQuery && reducedMotionQuery.matches);
    }

    function isViewportBusy() {
        const vp = document.getElementById('canvas-viewport');
        if (!vp) return false;
        const cl = vp.classList;
        return cl.contains('is-zooming')
            || cl.contains('is-panning')
            || cl.contains('is-dragging-node')
            || cl.contains('zoom-low');
    }

    function isMotionAllowed() {
        return !isReducedMotion() && !isViewportBusy();
    }

    function ensureOverlay() {
        if (overlayEl && overlayEl.isConnected) return overlayEl;
        const existing = document.getElementById(OVERLAY_ID);
        if (existing) {
            overlayEl = existing;
            return overlayEl;
        }
        overlayEl = document.createElement('div');
        overlayEl.id = OVERLAY_ID;
        overlayEl.setAttribute('aria-hidden', 'true');
        (document.body || document.documentElement).appendChild(overlayEl);
        return overlayEl;
    }

    function ensureSplitHideHighlight() {
        if (!SUPPORTS_CUSTOM_HIGHLIGHT) return null;
        if (splitHideHighlight) return splitHideHighlight;
        splitHideHighlight = new Highlight();
        CSS.highlights.set('rb-split-hide', splitHideHighlight);
        return splitHideHighlight;
    }

    function clearTextOverlay() {
        if (splitHideHighlight) {
            splitHideHighlight.clear();
        }
        if (overlayEl && overlayEl.childNodes.length) {
            overlayEl.textContent = '';
        }
    }

    function isOpaqueBg(bg) {
        if (!bg || bg === 'transparent') return false;
        const match = bg.match(/rgba?\([^)]+\)/);
        if (!match) return false;
        const parts = match[0].replace(/rgba?\(|\)/g, '').split(',').map(s => parseFloat(s.trim()));
        if (parts.length === 4) return parts[3] >= 0.88;
        return parts.length === 3;
    }

    function getEffectiveBgColor(el) {
        let cur = el;
        while (cur && cur !== document.documentElement) {
            const bg = getComputedStyle(cur).backgroundColor;
            if (isOpaqueBg(bg)) return bg;
            cur = cur.parentElement;
        }
        const rootBg = getComputedStyle(document.documentElement).getPropertyValue('--surface-strong').trim();
        return rootBg || '#ffffff';
    }

    function getZoomScaleForElement(el) {
        if (!el || !el.closest) return 1;
        const vp = el.closest('#canvas-viewport');
        if (!vp) return 1;
        const transform = vp.style && vp.style.transform;
        if (transform) {
            const match = transform.match(/scale\(\s*([0-9.eE+-]+)\s*\)/);
            if (match) {
                const parsed = parseFloat(match[1]);
                if (Number.isFinite(parsed) && parsed > 0) return parsed;
            }
        }
        const stateZoom = Number(window.state?.zoom);
        if (Number.isFinite(stateZoom) && stateZoom > 0) return stateZoom;
        if (el.offsetWidth > 0) {
            const rect = el.getBoundingClientRect();
            const ratio = rect.width / el.offsetWidth;
            if (Number.isFinite(ratio) && ratio > 0) return ratio;
        }
        return 1;
    }

    function ensureMirror() {
        if (mirrorEl && mirrorEl.isConnected) return mirrorEl;
        mirrorEl = document.createElement('div');
        mirrorEl.setAttribute('aria-hidden', 'true');
        mirrorEl.style.cssText = [
            'position:fixed',
            'top:-9999px',
            'left:-9999px',
            'visibility:hidden',
            'pointer-events:none',
            'box-sizing:border-box',
            'white-space:pre-wrap',
            'word-break:break-word',
            'overflow:hidden'
        ].join(';');
        (document.body || document.documentElement).appendChild(mirrorEl);
        return mirrorEl;
    }

    function isSplitTextTarget(el) {
        if (!el || el.nodeType !== 1) return false;
        if (el.disabled || el.readOnly) return false;
        if (el.isContentEditable) {
            return el.matches('.node-content-text, .node-ai-prompt, .rich-ref-editor');
        }
        if (el.tagName === 'TEXTAREA') return true;
        if (el.tagName === 'INPUT') {
            const type = (el.type || 'text').toLowerCase();
            return !SKIP_INPUT_TYPES.has(type);
        }
        return false;
    }

    function spawnSplitMask(char, rect, styleInfo, delayMs, options = {}) {
        if (!char || char === '\n' || char === '\r') return;
        if (!rect || rect.width <= 0.2 || rect.height <= 0.2) return;
        if (rect.right < 0 || rect.left > window.innerWidth || rect.bottom < 0 || rect.top > window.innerHeight) return;

        const useHighlightHide = !!(SUPPORTS_CUSTOM_HIGHLIGHT && options.range);
        let left = rect.left;
        let top = rect.top;
        let width = rect.width;
        let height = rect.height;

        if (useHighlightHide) {
            const padX = Math.max(1, rect.width * 0.12);
            left = rect.left - padX;
            width = rect.width + padX * 2;
        } else {
            const maxH = styleInfo.fontSizePx * 1.18;
            if (height > maxH) {
                top += (height - maxH) / 2;
                height = maxH;
            }
            if (options.clipRect) {
                const c = options.clipRect;
                const clampedLeft = Math.max(left, c.left);
                const clampedTop = Math.max(top, c.top);
                const clampedRight = Math.min(left + width, c.right);
                const clampedBottom = Math.min(top + height, c.bottom);
                left = clampedLeft;
                top = clampedTop;
                width = clampedRight - clampedLeft;
                height = clampedBottom - clampedTop;
                if (width <= 0.5 || height <= 0.5) return;
            }
        }

        const layer = ensureOverlay();
        while (layer.childElementCount >= SPLIT_MAX_ACTIVE_MASKS) {
            const oldest = layer.firstElementChild;
            if (!oldest) break;
            const oldestCleanup = activeMaskCleanupMap.get(oldest);
            if (oldestCleanup) {
                oldestCleanup();
            } else {
                oldest.remove();
            }
        }

        const mask = document.createElement('span');
        mask.className = 'rb-split-overlay-mask';
        mask.style.left = `${left.toFixed(2)}px`;
        mask.style.top = `${top.toFixed(2)}px`;
        mask.style.width = `${width.toFixed(2)}px`;
        mask.style.height = `${height.toFixed(2)}px`;
        mask.style.backgroundColor = useHighlightHide ? 'transparent' : styleInfo.bg;
        mask.style.color = styleInfo.color;
        mask.style.fontFamily = styleInfo.fontFamily;
        mask.style.fontWeight = styleInfo.fontWeight;
        mask.style.fontStyle = styleInfo.fontStyle;
        mask.style.fontSize = `${styleInfo.fontSizePx.toFixed(2)}px`;
        mask.style.lineHeight = `${height.toFixed(2)}px`;
        mask.style.letterSpacing = styleInfo.letterSpacing;
        mask.style.textAlign = 'center';

        const inner = document.createElement('span');
        inner.className = 'rb-split-overlay-char';
        inner.textContent = char === ' ' ? '\u00a0' : char;
        inner.style.animationDelay = `${delayMs}ms`;

        const hl = useHighlightHide ? ensureSplitHideHighlight() : null;
        if (hl) {
            hl.add(options.range);
        }

        let cleaned = false;
        let timer = 0;
        const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            if (timer) {
                clearTimeout(timer);
                timer = 0;
            }
            if (hl) {
                hl.delete(options.range);
            }
            if (mask.parentNode) mask.remove();
        };

        activeMaskCleanupMap.set(mask, cleanup);
        inner.addEventListener('animationend', cleanup, { once: true });
        timer = setTimeout(cleanup, SPLIT_DURATION_MS + delayMs + 80);

        mask.appendChild(inner);
        layer.appendChild(mask);
    }

    function measureContentEditableTail(editor, count) {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount || !sel.isCollapsed) return [];
        const node = sel.focusNode;
        const offset = sel.focusOffset;
        if (!node || !editor.contains(node) || node.nodeType !== Node.TEXT_NODE) return [];

        const text = node.nodeValue || '';
        const end = Math.min(offset, text.length);
        // Range offsets count UTF-16 code units. A code point can span two.
        const chars = Array.from(text.slice(Math.max(0, end - count * 2), end)).slice(-count);
        let cursor = end - chars.join('').length;
        const results = [];
        for (const ch of chars) {
            const start = cursor;
            cursor += ch.length;
            if (ch === ZERO_WIDTH_SPACE || ch === '\n' || ch === '\r') continue;
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, cursor);
            const rect = range.getBoundingClientRect();
            if (rect && rect.width > 0 && rect.height > 0) {
                results.push({ char: ch, rect, range });
            }
        }
        return results;
    }

    function measureInputTail(input, addedText, endIndex, scale = 1) {
        const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
        const cs = getComputedStyle(input);
        const hostRect = input.getBoundingClientRect();
        const mirror = ensureMirror();
        const isSingleLine = input.tagName === 'INPUT';

        mirror.style.width = `${input.clientWidth}px`;
        mirror.style.height = `${input.clientHeight}px`;
        mirror.style.paddingTop = cs.paddingTop;
        mirror.style.paddingRight = cs.paddingRight;
        mirror.style.paddingBottom = cs.paddingBottom;
        mirror.style.paddingLeft = cs.paddingLeft;
        mirror.style.fontFamily = cs.fontFamily;
        mirror.style.fontSize = cs.fontSize;
        mirror.style.fontWeight = cs.fontWeight;
        mirror.style.fontStyle = cs.fontStyle;
        mirror.style.lineHeight = cs.lineHeight;
        mirror.style.letterSpacing = cs.letterSpacing;
        mirror.style.textTransform = cs.textTransform;
        mirror.style.textAlign = cs.textAlign;
        mirror.style.whiteSpace = isSingleLine ? 'pre' : 'pre-wrap';

        const val = input.value || '';
        if (val.length > SPLIT_MAX_VALUE_LEN) return [];
        const safeEnd = Math.min(endIndex, val.length);
        const chars = Array.from(addedText);
        const startPos = Math.max(0, safeEnd - addedText.length);

        mirror.textContent = '';
        mirror.appendChild(document.createTextNode(val.slice(0, startPos)));
        const spans = chars.map(ch => {
            const sp = document.createElement('span');
            sp.textContent = ch === ' ' ? '\u00a0' : ch;
            mirror.appendChild(sp);
            return { char: ch, el: sp };
        });

        const borderLeft = parseFloat(cs.borderLeftWidth) || 0;
        const borderTop = parseFloat(cs.borderTopWidth) || 0;
        const scrollLeft = input.scrollLeft || 0;
        const scrollTop = input.scrollTop || 0;
        const mirrorRect = mirror.getBoundingClientRect();
        const results = [];
        const scaledBorderLeft = borderLeft * safeScale;
        const scaledBorderTop = borderTop * safeScale;
        const tol = 4 * safeScale;

        for (const item of spans) {
            if (item.char === '\n' || item.char === '\r') continue;
            const sr = item.el.getBoundingClientRect();
            const left = hostRect.left + (borderLeft + (sr.left - mirrorRect.left) - scrollLeft) * safeScale;
            const top = hostRect.top + (borderTop + (sr.top - mirrorRect.top) - scrollTop) * safeScale;
            const width = sr.width * safeScale;
            const height = sr.height * safeScale;
            if (left >= hostRect.left + scaledBorderLeft - 2 && left + width <= hostRect.right + tol &&
                top >= hostRect.top + scaledBorderTop - 2 && top + height <= hostRect.bottom + tol) {
                results.push({
                    char: item.char,
                    rect: { left, top, right: left + width, bottom: top + height, width, height }
                });
            }
        }
        return results;
    }

    function getCachedEditorStyleInfo(el, scale = 1) {
        const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
        const now = performance.now();
        let base;
        const cached = editorStyleCache.get(el);
        if (cached && now - cached.ts < EDITOR_STYLE_CACHE_TTL_MS) {
            base = cached.base;
        } else {
            const cs = getComputedStyle(el);
            const baseFontPx = parseFloat(cs.fontSize) || 13;
            const lsRaw = cs.letterSpacing || 'normal';
            const lsPx = lsRaw !== 'normal' && lsRaw.endsWith('px') ? parseFloat(lsRaw) : null;
            base = {
                bg: getEffectiveBgColor(el),
                color: cs.color,
                fontFamily: cs.fontFamily,
                fontWeight: cs.fontWeight,
                fontStyle: cs.fontStyle,
                baseFontPx,
                letterSpacingPx: Number.isFinite(lsPx) ? lsPx : null,
                letterSpacingRaw: lsRaw
            };
            editorStyleCache.set(el, { base, ts: now });
        }
        return {
            bg: base.bg,
            color: base.color,
            fontFamily: base.fontFamily,
            fontWeight: base.fontWeight,
            fontStyle: base.fontStyle,
            fontSizePx: base.baseFontPx * safeScale,
            letterSpacing: base.letterSpacingPx !== null
                ? `${(base.letterSpacingPx * safeScale).toFixed(2)}px`
                : base.letterSpacingRaw
        };
    }

    function playSplitForEditor(el, addedText, isContentEditable) {
        if (!isMotionAllowed()) return;
        const clean = String(addedText || '').replaceAll(ZERO_WIDTH_SPACE, '');
        if (!clean || clean.length > SPLIT_MAX_CHARS) return;

        const scale = getZoomScaleForElement(el);
        let styleTarget = el;
        if (isContentEditable) {
            const sel = window.getSelection();
            const parentEl = sel && sel.focusNode && sel.focusNode.nodeType === Node.TEXT_NODE
                ? sel.focusNode.parentElement
                : null;
            if (parentEl && el.contains(parentEl)) styleTarget = parentEl;
        }

        const styleInfo = getCachedEditorStyleInfo(styleTarget, scale);
        const items = isContentEditable
            ? measureContentEditableTail(el, Array.from(clean).length)
            : measureInputTail(el, clean, el.selectionEnd ?? (el.value || '').length, scale);
        if (!items.length) return;

        const baseRect = el.getBoundingClientRect();
        if (baseRect.width <= 0 || baseRect.height <= 0) return;

        let clipRect = null;
        if (!isContentEditable) {
            const hostCs = getComputedStyle(el);
            const bl = (parseFloat(hostCs.borderLeftWidth) || 0) * scale;
            const br = (parseFloat(hostCs.borderRightWidth) || 0) * scale;
            const bt = (parseFloat(hostCs.borderTopWidth) || 0) * scale;
            const bb = (parseFloat(hostCs.borderBottomWidth) || 0) * scale;
            clipRect = {
                left: baseRect.left + bl,
                top: baseRect.top + bt,
                right: baseRect.right - br,
                bottom: baseRect.bottom - bb
            };
        }

        const stepMs = items.length > 5 ? 14 : SPLIT_STAGGER_MS;
        items.forEach((item, idx) => spawnSplitMask(
            item.char,
            item.rect,
            styleInfo,
            idx * stepMs,
            isContentEditable ? { range: item.range } : { clipRect }
        ));
    }

    function scheduleSplitForEditor(el, addedText, isContentEditable) {
        if (!el || !addedText) return;
        let pending = pendingSplitMap.get(el);
        if (!pending) {
            pending = { text: '', isContentEditable, raf: 0 };
            pendingSplitMap.set(el, pending);
        }
        pending.text += addedText;
        pending.isContentEditable = isContentEditable;
        if (pending.text.length > SPLIT_MAX_CHARS) {
            pending.text = '';
            if (pending.raf) {
                cancelAnimationFrame(pending.raf);
                pending.raf = 0;
            }
            return;
        }
        if (pending.raf) return;
        pending.raf = requestAnimationFrame(() => {
            pending.raf = 0;
            const txt = pending.text;
            pending.text = '';
            if (!txt || !el.isConnected) return;
            playSplitForEditor(el, txt, pending.isContentEditable);
        });
    }

    /* -------------------------------------------------------------------
       02 参数文字切换：整串纯文本无拆字（保护冒号 OpenType 特性与 kerning）
       ------------------------------------------------------------------- */
    function rotateText(el, nextText, options = {}) {
        if (!el) return;
        const str = nextText == null ? '' : String(nextText);
        const force = !!options.force;
        const prev = el.dataset.rbRotText !== undefined ? el.dataset.rbRotText : el.textContent;

        const prevTimer = rotTimers.get(el);
        if (prevTimer) {
            clearTimeout(prevTimer);
            rotTimers.delete(el);
        }

        el.textContent = str;
        el.dataset.rbRotText = str;

        const isVisible = !!(el.getClientRects && el.getClientRects().length);
        if (!isMotionAllowed() || !isVisible || (!force && prev === str)) {
            el.classList.remove('rb-val-switch-in');
            return;
        }

        el.classList.remove('rb-val-switch-in');
        void el.offsetWidth;
        el.classList.add('rb-val-switch-in');

        const timer = setTimeout(() => {
            rotTimers.delete(el);
            el.classList.remove('rb-val-switch-in');
        }, VAL_SWITCH_MS + 30);
        rotTimers.set(el, timer);
    }

    /* -------------------------------------------------------------------
       03 下拉选项展开：Animated List（伪元素滑块，零 DOM 注入保留同心圆角）
       ------------------------------------------------------------------- */
    function setPanelHighlight(panel, item, instant = false) {
        if (!panel || !item) return;
        const x = item.offsetLeft;
        const y = item.offsetTop;
        const w = item.offsetWidth;
        const h = item.offsetHeight;
        if (w <= 0 || h <= 0) return;

        const cs = getComputedStyle(item);
        const radius = `${cs.borderTopLeftRadius} ${cs.borderTopRightRadius} ${cs.borderBottomRightRadius} ${cs.borderBottomLeftRadius}`;

        if (instant) {
            panel.classList.add('rb-al-instant');
        }
        panel.style.setProperty('--rb-al-x', `${x}px`);
        panel.style.setProperty('--rb-al-y', `${y}px`);
        panel.style.setProperty('--rb-al-w', `${w}px`);
        panel.style.setProperty('--rb-al-h', `${h}px`);
        panel.style.setProperty('--rb-al-r', radius);
        if (instant) {
            void panel.offsetWidth;
            panel.classList.remove('rb-al-instant');
        }
    }

    function highlightDropdownItem(panel, item) {
        if (!panel || !item || isReducedMotion() || !panel.classList.contains('rb-al-ready')) return;
        if (item.classList.contains('active') && item.classList.contains('ai-param-option')) {
            clearDropdownHighlight(panel);
            return;
        }
        let state = dropdownStateMap.get(panel);
        if (!state) {
            state = { isShown: false, lastItem: null };
            dropdownStateMap.set(panel, state);
        }
        if (state.isShown && state.lastItem === item) return;
        setPanelHighlight(panel, item, !state.isShown);
        panel.style.setProperty('--rb-al-op', '1');
        state.isShown = true;
        state.lastItem = item;
    }

    function clearDropdownHighlight(panel) {
        if (!panel) return;
        const state = dropdownStateMap.get(panel);
        if (state && !state.isShown && state.lastItem === null && panel.style.getPropertyValue('--rb-al-op') === '0') {
            return;
        }
        panel.style.setProperty('--rb-al-op', '0');
        if (state) {
            state.isShown = false;
            state.lastItem = null;
        }
    }

    function enhanceDropdown(panel, itemSelector) {
        if (!panel || isReducedMotion()) return;
        const now = performance.now();
        const prevTs = dropdownLastEnhanced.get(panel) || 0;
        if (now - prevTs < DROPDOWN_ENHANCE_DEDUP_MS) return;
        dropdownLastEnhanced.set(panel, now);
        // 若意外存在旧版 DOM 滑块节点，立刻清除避免破坏 :first-child / :nth-child 同心圆角
        panel.querySelector(':scope > .rb-al-hl')?.remove();
        panel.classList.add('rb-al-ready');
        dropdownStateMap.set(panel, { isShown: false, lastItem: null });
        panel.style.setProperty('--rb-al-op', '0');

        const items = Array.from(panel.querySelectorAll(itemSelector));
        let visibleItems;
        if (panel.clientHeight > 0) {
            const viewTop = panel.scrollTop || 0;
            const viewBottom = viewTop + panel.clientHeight + 24;
            visibleItems = items.filter(item => {
                const top = item.offsetTop;
                const bottom = top + item.offsetHeight;
                return bottom >= viewTop - 8 && top <= viewBottom;
            }).slice(0, 36);
            if (!visibleItems.length) visibleItems = items.slice(0, 30);
        } else {
            visibleItems = items.slice(0, 30);
        }

        const rowMap = new Map();
        const itemEntries = visibleItems.map(item => {
            const rowKey = Math.round(item.offsetTop / 4);
            let rowIndex = rowMap.get(rowKey);
            if (rowIndex === undefined) {
                rowIndex = rowMap.size;
                rowMap.set(rowKey, rowIndex);
            }
            return { item, rowIndex };
        });

        itemEntries.forEach(({ item }) => {
            const prevTimer = itemAnimTimers.get(item);
            if (prevTimer) {
                clearTimeout(prevTimer);
                itemAnimTimers.delete(item);
            }
            item.classList.remove('rb-al-item-in');
        });
        void panel.offsetWidth;

        itemEntries.forEach(({ item, rowIndex }) => {
            const delay = Math.min(rowIndex * 22, 132);
            item.style.animationDelay = `${delay}ms`;
            item.classList.add('rb-al-item-in');
            const timer = setTimeout(() => {
                itemAnimTimers.delete(item);
                item.classList.remove('rb-al-item-in');
                item.style.animationDelay = '';
            }, delay + 230);
            itemAnimTimers.set(item, timer);
        });

        if (!dropdownBoundSet.has(panel)) {
            dropdownBoundSet.add(panel);
            dropdownStateMap.set(panel, { isShown: false, lastItem: null });
            panel.addEventListener('pointermove', (e) => {
                if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
                const item = e.target.closest?.(itemSelector);
                if (!item || !panel.contains(item)) return;
                highlightDropdownItem(panel, item);
            });
            panel.addEventListener('pointerleave', () => {
                clearDropdownHighlight(panel);
            });
        }
    }

    /* -------------------------------------------------------------------
       04 选项切换：纯锐利超椭圆流体滑块（::before 伪元素，免疫 innerHTML 重绘）
       ------------------------------------------------------------------- */
    function getTabIdentity(el) {
        if (!el) return '';
        return el.dataset.tabId
            || el.dataset.settingsTab
            || el.dataset.helpTab
            || el.dataset.mode
            || el.getAttribute('data-history-mode')
            || el.textContent.trim();
    }

    function initGooeyNav(container, itemSelector) {
        if (!container || container.dataset.rbGooeyInit === '1') return;
        container.dataset.rbGooeyInit = '1';

        // 清理旧版可能残留的 DOM 层节点
        container.querySelector(':scope > .rb-gooey-layer')?.remove();
        container.classList.add('rb-gooey-nav', 'rb-gooey-ready');

        let lastKey = null;
        let lastRect = null;
        let lastRadius = '';
        let lastVisible = false;
        let pendingSyncRaf = 0;
        let pendingForceInstant = false;

        const mo = new MutationObserver(() => {
            scheduleSync(false);
        });

        const sync = (forceInstant = false) => {
            const active = container.querySelector(`${itemSelector}.active`);
            if (!active || active.offsetWidth <= 0 || active.offsetHeight <= 0) {
                if (lastVisible || container.classList.contains('rb-gooey-has-pill')) {
                    container.style.setProperty('--rb-tab-op', '0');
                    container.classList.remove('rb-gooey-has-pill');
                    mo.takeRecords();
                }
                lastKey = null;
                lastRect = null;
                lastRadius = '';
                lastVisible = false;
                return;
            }

            const key = getTabIdentity(active);
            const nextRect = {
                left: active.offsetLeft,
                top: active.offsetTop,
                width: active.offsetWidth,
                height: active.offsetHeight
            };
            const cs = getComputedStyle(active);
            const radius = `${cs.borderTopLeftRadius} ${cs.borderTopRightRadius} ${cs.borderBottomRightRadius} ${cs.borderBottomLeftRadius}`;

            if (lastVisible && lastRect
                && lastRect.left === nextRect.left
                && lastRect.top === nextRect.top
                && lastRect.width === nextRect.width
                && lastRect.height === nextRect.height
                && lastRadius === radius) {
                lastKey = key;
                return;
            }

            const shouldInstant = forceInstant || lastKey === null || !lastRect || !isMotionAllowed() || isReducedMotion();
            if (shouldInstant) {
                container.classList.add('rb-gooey-instant');
            }
            container.style.setProperty('--rb-tab-x', `${nextRect.left}px`);
            container.style.setProperty('--rb-tab-y', `${nextRect.top}px`);
            container.style.setProperty('--rb-tab-w', `${nextRect.width}px`);
            container.style.setProperty('--rb-tab-h', `${nextRect.height}px`);
            container.style.setProperty('--rb-tab-r', radius);
            container.style.setProperty('--rb-tab-op', '1');
            container.classList.add('rb-gooey-has-pill');

            if (shouldInstant) {
                void container.offsetWidth;
                container.classList.remove('rb-gooey-instant');
            }
            mo.takeRecords();

            lastKey = key;
            lastRect = nextRect;
            lastRadius = radius;
            lastVisible = true;
        };

        const scheduleSync = (instant = false) => {
            pendingForceInstant = pendingForceInstant || instant;
            if (pendingSyncRaf) return;
            pendingSyncRaf = requestAnimationFrame(() => {
                const force = pendingForceInstant;
                pendingSyncRaf = 0;
                pendingForceInstant = false;
                sync(force);
            });
        };

        mo.observe(container, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });

        if (typeof ResizeObserver === 'function') {
            const ro = new ResizeObserver(() => scheduleSync(true));
            ro.observe(container);
        }

        scheduleSync(true);
        gooeyInstances.push({ container, sync });
    }

    function syncGooeyNavs(instant = false) {
        gooeyInstances.forEach(inst => inst.sync(instant));
    }

    function mountAllGooeyNavs() {
        initGooeyNav(document.querySelector('.history-mode-tabs'), '.history-mode-tab');
        initGooeyNav(document.querySelector('.help-tabs'), '.help-tab');
        initGooeyNav(document.querySelector('.settings-tabs'), '.settings-tab');
        initGooeyNav(document.getElementById('canvas-tabs-list'), '.canvas-tab');
    }

    /* -------------------------------------------------------------------
       05 节点创建：Animated Content（WAAPI 轻浮弹簧落位，拖拽即取消）
       ------------------------------------------------------------------- */
    function markNodeCreated(nodeId) {
        if (!nodeId) return;
        const now = performance.now();
        pendingCreatedNodes.set(nodeId, now);
        // 清理过期记录
        for (const [id, ts] of pendingCreatedNodes.entries()) {
            if (now - ts > NODE_CREATE_TTL_MS * 2) pendingCreatedNodes.delete(id);
        }
    }

    function animateNodeIfNew(el, nodeId) {
        if (!el || !nodeId) return;
        const ts = pendingCreatedNodes.get(nodeId);
        if (ts === undefined) return;
        pendingCreatedNodes.delete(nodeId);
        if (performance.now() - ts > NODE_CREATE_TTL_MS) return;
        if (!isMotionAllowed() || typeof el.animate !== 'function') return;

        const anim = el.animate(
            [
                { opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.92)' },
                { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
            ],
            { duration: 320, easing: 'cubic-bezier(0.22, 1.18, 0.36, 1)' }
        );
        const cancelOnPress = () => {
            try { anim.cancel(); } catch (_) {}
        };
        el.addEventListener('pointerdown', cancelOnPress, { once: true });
        anim.addEventListener('finish', () => {
            el.removeEventListener('pointerdown', cancelOnPress);
        }, { once: true });
    }

    /* -------------------------------------------------------------------
       全局事件注册
       ------------------------------------------------------------------- */
    function bindGlobalListeners() {
        document.addEventListener('compositionstart', (e) => {
            const t = e.target;
            if (isSplitTextTarget(t)) t._rbComposing = true;
        }, true);

        document.addEventListener('compositionend', (e) => {
            const t = e.target;
            if (!isSplitTextTarget(t)) return;
            t._rbComposing = false;
            const data = e.data || '';
            if (!data) return;
            if (t.isContentEditable) {
                scheduleSplitForEditor(t, data, true);
            } else {
                inputPrevMap.set(t, t.value || '');
                scheduleSplitForEditor(t, data, false);
            }
        }, true);

        document.addEventListener('focus', (e) => {
            const t = e.target;
            if (isSplitTextTarget(t) && !t.isContentEditable) {
                inputPrevMap.set(t, t.value || '');
            }
        }, true);

        document.addEventListener('input', (e) => {
            const t = e.target;
            if (!isSplitTextTarget(t)) return;
            if (e.isComposing || t._rbComposing) return;
            const inputType = e.inputType || '';
            if (inputType.startsWith('delete')
                || inputType === 'insertFromPaste'
                || inputType === 'insertFromDrop'
                || inputType === 'historyUndo'
                || inputType === 'historyRedo'
                || inputType === 'insertParagraph'
                || inputType === 'insertLineBreak') {
                clearTextOverlay();
                if (!t.isContentEditable) inputPrevMap.set(t, t.value || '');
                return;
            }
            const data = e.data;
            if (!data || typeof data !== 'string') {
                if (!t.isContentEditable) inputPrevMap.set(t, t.value || '');
                return;
            }
            if (t.isContentEditable) {
                scheduleSplitForEditor(t, data, true);
            } else {
                const prev = inputPrevMap.get(t) ?? '';
                const cur = t.value || '';
                inputPrevMap.set(t, cur);
                if (cur.length > prev.length) {
                    scheduleSplitForEditor(t, data, false);
                }
            }
        }, true);

        document.addEventListener('scroll', clearTextOverlay, true);
        document.addEventListener('blur', (e) => {
            const t = e.target;
            if (t && t.nodeType === 1) {
                editorStyleCache.delete(t);
                const pending = pendingSplitMap.get(t);
                if (pending) {
                    if (pending.raf) cancelAnimationFrame(pending.raf);
                    pending.raf = 0;
                    pending.text = '';
                }
            }
            clearTextOverlay();
        }, true);

        // 全局兜底：覆盖裁剪比例、图像处理参数等所有 .ai-param-menu 下拉面板
        document.addEventListener('click', (e) => {
            const trigger = e.target.closest?.('.ai-param-trigger');
            if (!trigger) return;
            requestAnimationFrame(() => {
                const menu = trigger.closest('.ai-param-menu.open');
                const panel = menu?.querySelector(':scope > .ai-param-options');
                if (panel) enhanceDropdown(panel, '.ai-param-option');
            });
        });

        mountAllGooeyNavs();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindGlobalListeners, { once: true });
    } else {
        bindGlobalListeners();
    }

    window.KaguyaMotion = {
        rotateText,
        markNodeCreated,
        animateNodeIfNew,
        enhanceDropdown,
        highlightDropdownItem,
        clearDropdownHighlight,
        syncGooeyNavs,
        clearTextOverlay,
        isMotionAllowed
    };
})();
