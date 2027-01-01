// === Canvas theme picker ===
(function initCanvasThemes() {
    const STORAGE_KEY = 'kaguya_canvas_theme_v1';
    const COLDGRID_SETTINGS_KEY = 'kaguya_coldgrid_theme_settings_v1';
    const DEFAULT_COLDGRID_SETTINGS = {
        mode: 'day',
        gridOpacity: 100,
        bgGray: 250,
        nightBgGray: 18
    };
    const THEMES = [
        {
            id: 'kaguya',
            label: '默认蓝白',
            tone: '清爽工作台',
            description: '保留当前辉夜姬画布的浅色蓝白风格。',
            colors: ['#edf3f8', '#ffffff', '#2563eb', '#94a3b8']
        },
        {
            id: 'bumblebee',
            label: '大黄蜂',
            tone: 'High Contrast',
            description: '黄黑高对比，压低干扰光感，适合专注创作。',
            colors: ['#ffcc19', '#1c2128', '#0b0f14', '#f8fafc']
        },
        {
            id: 'comic',
            label: '粗漫画',
            tone: 'Comic Grid',
            description: '米色方格纸、手绘描边和彩色漫画贴纸感。',
            colors: ['#f6f1e7', '#b8d2dc', '#178fc6', '#f7c514', '#ef2b24']
        },
        {
            id: 'coldgrid',
            label: '冷峻田字格',
            tone: 'Mono Grid',
            description: '黑白灰田字格，支持日间与夜间两种无发光模式。',
            colors: ['#fafafa', '#d9d9d9', '#2f2f2f', '#111111']
        }
    ];
    const THEME_BY_ID = new Map(THEMES.map(theme => [theme.id, theme]));

    let currentThemeId = readStoredTheme();
    let coldgridSettings = readStoredColdgridSettings();
    let panelEl = null;
    let lastAnchor = null;

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, char => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[char]));
    }

    function normalizeThemeId(themeId) {
        return THEME_BY_ID.has(themeId) ? themeId : 'coldgrid';
    }

    function readStoredTheme() {
        try {
            return normalizeThemeId(localStorage.getItem(STORAGE_KEY));
        } catch (e) {
            return 'coldgrid';
        }
    }

    function writeStoredTheme(themeId) {
        try {
            const prev = localStorage.getItem(STORAGE_KEY);
            localStorage.setItem(STORAGE_KEY, themeId);
            if (prev !== themeId) window.scheduleGDriveAutoBackup?.();
        } catch (e) {}
    }

    function normalizeNumber(value, fallback, min, max) {
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) return fallback;
        return Math.max(min, Math.min(max, Math.round(parsed)));
    }

    function normalizeColdgridMode(mode) {
        return mode === 'night' ? 'night' : 'day';
    }

    function normalizeColdgridSettings(settings) {
        const source = settings || {};
        return {
            mode: normalizeColdgridMode(source.mode),
            gridOpacity: normalizeNumber(source.gridOpacity, DEFAULT_COLDGRID_SETTINGS.gridOpacity, 0, 100),
            bgGray: normalizeNumber(source.bgGray, DEFAULT_COLDGRID_SETTINGS.bgGray, 224, 255),
            nightBgGray: normalizeNumber(source.nightBgGray, DEFAULT_COLDGRID_SETTINGS.nightBgGray, 8, 72)
        };
    }

    function readStoredColdgridSettings() {
        try {
            return normalizeColdgridSettings(JSON.parse(localStorage.getItem(COLDGRID_SETTINGS_KEY) || '{}'));
        } catch (e) {
            return { ...DEFAULT_COLDGRID_SETTINGS };
        }
    }

    function writeStoredColdgridSettings() {
        try {
            const serialized = JSON.stringify(coldgridSettings);
            const prev = localStorage.getItem(COLDGRID_SETTINGS_KEY);
            localStorage.setItem(COLDGRID_SETTINGS_KEY, serialized);
            if (prev !== serialized) window.scheduleGDriveAutoBackup?.();
        } catch (e) {}
    }

    function getTheme(themeId = currentThemeId) {
        return THEME_BY_ID.get(normalizeThemeId(themeId)) || THEMES[0];
    }

    function rerenderThemeSensitiveLayers() {
        if (typeof renderEdges === 'function') {
            requestAnimationFrame(() => renderEdges());
        }
    }

    function updateActiveOption() {
        if (!panelEl) return;
        panelEl.querySelectorAll('[data-theme-option]').forEach(option => {
            const active = option.dataset.themeOption === currentThemeId;
            option.classList.toggle('active', active);
            option.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        panelEl.querySelector('[data-coldgrid-controls]')?.classList.toggle('show', currentThemeId === 'coldgrid');
    }

    function applyCanvasTheme(themeId, options = {}) {
        currentThemeId = normalizeThemeId(themeId);
        document.documentElement.dataset.canvasTheme = currentThemeId;
        applyColdgridSettings();
        if (options.persist !== false) writeStoredTheme(currentThemeId);
        updateActiveOption();
        rerenderThemeSensitiveLayers();

        const theme = getTheme();
        if (typeof CustomEvent === 'function') {
            window.dispatchEvent(new CustomEvent('canvas-theme-change', { detail: { theme } }));
        }
        if (options.toast !== false) {
            showToast?.(`已切换画布主题：${theme.label}`);
        }
    }

    function applyColdgridSettings() {
        const settings = normalizeColdgridSettings(coldgridSettings);
        coldgridSettings = settings;
        const rootStyle = document.documentElement.style;
        const isColdgrid = currentThemeId === 'coldgrid';
        const bgGray = settings.mode === 'night' ? settings.nightBgGray : settings.bgGray;
        const minorBase = settings.mode === 'night' ? 0.16 : 0.12;
        const majorBase = settings.mode === 'night' ? 0.32 : 0.28;
        if (isColdgrid) {
            document.documentElement.dataset.coldgridMode = settings.mode;
        } else {
            delete document.documentElement.dataset.coldgridMode;
        }
        rootStyle.setProperty('--coldgrid-bg-gray', String(bgGray));
        rootStyle.setProperty('--coldgrid-grid-minor-alpha', String((minorBase * settings.gridOpacity / 100).toFixed(3)));
        rootStyle.setProperty('--coldgrid-grid-major-alpha', String((majorBase * settings.gridOpacity / 100).toFixed(3)));
    }

    function getColdgridBgControlMeta() {
        return coldgridSettings.mode === 'night'
            ? { key: 'nightBgGray', label: '冷峻夜间背景灰度', min: 8, max: 72, value: coldgridSettings.nightBgGray }
            : { key: 'bgGray', label: '冷峻日间背景灰度', min: 224, max: 255, value: coldgridSettings.bgGray };
    }

    function updateColdgridControls() {
        if (!panelEl) return;
        const opacityEl = panelEl.querySelector('[data-coldgrid-setting="gridOpacity"]');
        const opacityValueEl = panelEl.querySelector('[data-coldgrid-value="gridOpacity"]');
        const bgMeta = getColdgridBgControlMeta();
        const bgLabelEl = panelEl.querySelector('[data-coldgrid-bg-label]');
        const grayEl = panelEl.querySelector('[data-coldgrid-bg-slider]');
        const grayValueEl = panelEl.querySelector('[data-coldgrid-value="bgGray"]');
        if (opacityEl) opacityEl.value = String(coldgridSettings.gridOpacity);
        if (opacityValueEl) opacityValueEl.textContent = `${coldgridSettings.gridOpacity}%`;
        if (bgLabelEl) bgLabelEl.textContent = bgMeta.label;
        if (grayEl) {
            grayEl.dataset.coldgridSetting = bgMeta.key;
            grayEl.min = String(bgMeta.min);
            grayEl.max = String(bgMeta.max);
            grayEl.value = String(bgMeta.value);
        }
        if (grayValueEl) grayValueEl.textContent = String(bgMeta.value);
        panelEl.querySelectorAll('[data-coldgrid-mode-option]').forEach(option => {
            const active = option.dataset.coldgridModeOption === coldgridSettings.mode;
            option.classList.toggle('active', active);
            option.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    }

    function updateColdgridSetting(key, value) {
        coldgridSettings = normalizeColdgridSettings({ ...coldgridSettings, [key]: value });
        applyColdgridSettings();
        updateColdgridControls();
        writeStoredColdgridSettings();
        rerenderThemeSensitiveLayers();
    }

    function makeSwatch(theme) {
        return theme.colors.map(color => `<span style="background:${color}"></span>`).join('');
    }

    function makeThemeOption(theme) {
        const active = theme.id === currentThemeId;
        return `
            <button class="canvas-theme-option${active ? ' active' : ''}" type="button" data-theme-option="${escapeHtml(theme.id)}" aria-pressed="${active ? 'true' : 'false'}">
                <span class="canvas-theme-swatch">${makeSwatch(theme)}</span>
                <span class="canvas-theme-copy">
                    <strong>${escapeHtml(theme.label)}</strong>
                    <small>${escapeHtml(theme.tone)} · ${escapeHtml(theme.description)}</small>
                </span>
            </button>
        `;
    }

    function renderPanel() {
        if (!panelEl) return;
        const bgMeta = getColdgridBgControlMeta();
        panelEl.innerHTML = `
            <div class="canvas-theme-panel-head">
                <div class="canvas-theme-panel-title">
                    <svg class="svg-icon" viewBox="0 0 24 24"><path d="M12 22a10 10 0 1 1 0-20 7 7 0 0 1 7 7 3 3 0 0 1-3 3h-1.5a2.5 2.5 0 0 0 0 5H16a3 3 0 0 1-3 3h-1Z"/><circle cx="7.5" cy="10.5" r=".5"/><circle cx="10" cy="7" r=".5"/><circle cx="14" cy="7" r=".5"/><circle cx="6.8" cy="14" r=".5"/></svg>
                    <span>画布主题</span>
                </div>
                <button class="canvas-theme-panel-close" type="button" data-theme-close title="关闭">
                    <svg class="svg-icon" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                </button>
            </div>
            <div class="canvas-theme-list">
                ${THEMES.map(makeThemeOption).join('')}
            </div>
            <div class="canvas-theme-coldgrid-controls${currentThemeId === 'coldgrid' ? ' show' : ''}" data-coldgrid-controls>
                <div class="canvas-theme-mode" role="group" aria-label="冷峻田字格模式">
                    <button type="button" class="${coldgridSettings.mode === 'day' ? 'active' : ''}" data-coldgrid-mode-option="day" aria-pressed="${coldgridSettings.mode === 'day' ? 'true' : 'false'}">日间</button>
                    <button type="button" class="${coldgridSettings.mode === 'night' ? 'active' : ''}" data-coldgrid-mode-option="night" aria-pressed="${coldgridSettings.mode === 'night' ? 'true' : 'false'}">夜间</button>
                </div>
                <label class="canvas-theme-range">
                    <span>冷峻田字格网格透明度 <em data-coldgrid-value="gridOpacity">${coldgridSettings.gridOpacity}%</em></span>
                    <input type="range" min="0" max="100" step="1" value="${coldgridSettings.gridOpacity}" data-coldgrid-setting="gridOpacity">
                </label>
                <label class="canvas-theme-range">
                    <span><span data-coldgrid-bg-label>${bgMeta.label}</span> <em data-coldgrid-value="bgGray">${bgMeta.value}</em></span>
                    <input type="range" min="${bgMeta.min}" max="${bgMeta.max}" step="1" value="${bgMeta.value}" data-coldgrid-bg-slider data-coldgrid-setting="${bgMeta.key}">
                </label>
            </div>
        `;
    }

    function createPanel() {
        panelEl = document.createElement('div');
        panelEl.id = 'canvas-theme-panel';
        panelEl.setAttribute('role', 'dialog');
        panelEl.setAttribute('aria-label', '画布主题');
        document.body.appendChild(panelEl);
        panelEl.addEventListener('click', event => {
            const closeButton = event.target.closest('[data-theme-close]');
            if (closeButton) {
                closeCanvasThemePicker();
                return;
            }
            const modeButton = event.target.closest('[data-coldgrid-mode-option]');
            if (modeButton) {
                updateColdgridSetting('mode', modeButton.dataset.coldgridModeOption);
                if (currentThemeId !== 'coldgrid') applyCanvasTheme('coldgrid');
                return;
            }
            const option = event.target.closest('[data-theme-option]');
            if (!option) return;
            applyCanvasTheme(option.dataset.themeOption);
            closeCanvasThemePicker();
        });
        panelEl.addEventListener('input', event => {
            const control = event.target.closest('[data-coldgrid-setting]');
            if (!control) return;
            updateColdgridSetting(control.dataset.coldgridSetting, control.value);
            if (currentThemeId !== 'coldgrid') applyCanvasTheme('coldgrid');
        });
    }

    function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    function positionPanel(anchor) {
        if (!panelEl) return;
        const source = anchor && anchor.getBoundingClientRect
            ? anchor
            : document.querySelector('[data-dock-command="theme"]');
        const rect = source?.getBoundingClientRect?.();
        const gap = 10;
        const margin = 12;
        const panelWidth = panelEl.offsetWidth || 330;
        const panelHeight = panelEl.offsetHeight || 420;
        let left = window.innerWidth - panelWidth - 20;
        let top = window.innerHeight - panelHeight - 72;

        if (rect) {
            left = rect.left + rect.width / 2 - panelWidth / 2;
            top = rect.top > window.innerHeight / 2 ? rect.top - panelHeight - gap : rect.bottom + gap;
        }

        panelEl.style.left = `${clamp(left, margin, window.innerWidth - panelWidth - margin)}px`;
        panelEl.style.top = `${clamp(top, margin, window.innerHeight - panelHeight - margin)}px`;
        panelEl.style.right = 'auto';
        panelEl.style.bottom = 'auto';
    }

    function openCanvasThemePicker(anchor) {
        lastAnchor = anchor && anchor.getBoundingClientRect ? anchor : lastAnchor;
        if (!panelEl) createPanel();
        renderPanel();
        panelEl.classList.add('show');
        positionPanel(lastAnchor);
    }

    function closeCanvasThemePicker() {
        panelEl?.classList.remove('show');
    }

    function toggleCanvasThemePicker(anchor) {
        if (panelEl?.classList.contains('show')) {
            closeCanvasThemePicker();
            return;
        }
        openCanvasThemePicker(anchor);
    }

    document.addEventListener('click', event => {
        if (!panelEl?.classList.contains('show')) return;
        if (panelEl.contains(event.target)) return;
        if (event.target.closest?.('[data-dock-command="theme"]')) return;
        closeCanvasThemePicker();
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeCanvasThemePicker();
    });

    window.addEventListener('resize', () => {
        if (panelEl?.classList.contains('show')) positionPanel(lastAnchor);
    });

    function reloadCanvasThemeFromStorage() {
        currentThemeId = readStoredTheme();
        coldgridSettings = readStoredColdgridSettings();
        applyCanvasTheme(currentThemeId, { persist: false, toast: false });
        updateColdgridControls();
    }

    window.addEventListener('storage', event => {
        if (event.storageArea === localStorage && (!event.key || event.key === STORAGE_KEY || event.key === COLDGRID_SETTINGS_KEY)) {
            reloadCanvasThemeFromStorage();
        }
    });

    window.applyCanvasTheme = applyCanvasTheme;
    window.openCanvasThemePicker = openCanvasThemePicker;
    window.toggleCanvasThemePicker = toggleCanvasThemePicker;
    window.closeCanvasThemePicker = closeCanvasThemePicker;
    window.getColdgridThemeSettings = () => ({ ...coldgridSettings });
    window.getCurrentCanvasThemeId = () => currentThemeId;
    window.reloadCanvasThemeFromStorage = reloadCanvasThemeFromStorage;
    window.getCanvasThemes = () => THEMES.map(theme => ({ ...theme }));

    applyCanvasTheme(currentThemeId, { persist: false, toast: false });
})();
