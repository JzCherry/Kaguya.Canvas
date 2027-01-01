// 字体加载、预览及字体选择
window.loadedFontPathZh = '';
window.loadedFontPathEn = '';
window.loadedFontPathZhPreview = '';
window.loadedFontPathEnPreview = '';

window.applyCustomFonts = async function applyCustomFonts() {
    const { fontSourceZh, fontFamilyZh, fontFilePathZh, fontSourceEn, fontFamilyEn, fontFilePathEn, fontWeight } = window.appSettings;
    const root = document.documentElement;

    root.style.setProperty('--font-global-weight', fontWeight || settingsDefaults.fontWeight);

    // 检查中英文字体是否为空以执行互借兜底逻辑
    const isZhEmpty = (fontSourceZh === 'system' && !fontFamilyZh) || (fontSourceZh === 'file' && !fontFilePathZh);
    const isEnEmpty = (fontSourceEn === 'system' && !fontFamilyEn) || (fontSourceEn === 'file' && !fontFilePathEn);

    let actualSourceZh = fontSourceZh;
    let actualFamilyZh = fontFamilyZh;
    let actualFilePathZh = fontFilePathZh;

    let actualSourceEn = fontSourceEn;
    let actualFamilyEn = fontFamilyEn;
    let actualFilePathEn = fontFilePathEn;

    if (isZhEmpty && !isEnEmpty) {
        actualSourceZh = fontSourceEn;
        actualFamilyZh = fontFamilyEn;
        actualFilePathZh = fontFilePathEn;
    } else if (isEnEmpty && !isZhEmpty) {
        actualSourceEn = fontSourceZh;
        actualFamilyEn = fontFamilyZh;
        actualFilePathEn = fontFilePathZh;
    }

    // 1. 加载中文本地字体
    if (actualSourceZh === 'file' && actualFilePathZh && window.nativeBridge && window.nativeBridge.isAvailable()) {
        if (actualFilePathZh !== window.loadedFontPathZh) {
            try {
                const res = await window.nativeBridge.request('readLocalFont', { path: actualFilePathZh });
                if (res && res.dataBase64) {
                    const fontFace = new FontFace('CustomFontZh', `url(data:${res.mimeType || 'font/ttf'};base64,${res.dataBase64})`);
                    const loadedFace = await fontFace.load();
                    document.fonts.forEach(face => {
                        if (face.family === 'CustomFontZh') document.fonts.delete(face);
                    });
                    document.fonts.add(loadedFace);
                    window.loadedFontPathZh = actualFilePathZh;
                }
            } catch (e) {
                console.warn('Failed to load custom Chinese font file:', e);
            }
        }
    }

    // 2. 加载英文本地字体
    if (actualSourceEn === 'file' && actualFilePathEn && window.nativeBridge && window.nativeBridge.isAvailable()) {
        if (actualFilePathEn !== window.loadedFontPathEn) {
            try {
                const res = await window.nativeBridge.request('readLocalFont', { path: actualFilePathEn });
                if (res && res.dataBase64) {
                    const fontFace = new FontFace('CustomFontEn', `url(data:${res.mimeType || 'font/ttf'};base64,${res.dataBase64})`);
                    const loadedFace = await fontFace.load();
                    document.fonts.forEach(face => {
                        if (face.family === 'CustomFontEn') document.fonts.delete(face);
                    });
                    document.fonts.add(loadedFace);
                    window.loadedFontPathEn = actualFilePathEn;
                }
            } catch (e) {
                console.warn('Failed to load custom English font file:', e);
            }
        }
    }

    // 3. 拼接中英文字体样式，实现中英文混排
    let zhPart = (actualSourceZh === 'system' && actualFamilyZh) ? `"${actualFamilyZh}"` : (actualSourceZh === 'file' ? '"CustomFontZh"' : '"Microsoft YaHei"');
    let enPart = (actualSourceEn === 'system' && actualFamilyEn) ? `"${actualFamilyEn}"` : (actualSourceEn === 'file' ? '"CustomFontEn"' : '"Segoe UI"');

    const fontValue = `${enPart}, ${zhPart}, "Microsoft YaHei", "微软雅黑", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;

    root.style.setProperty('--font-global', fontValue);
    root.style.setProperty('--font-sans', fontValue);
    root.style.setProperty('--font-serif', fontValue);
};

window.updateFontPreview = async function updateFontPreview() {
    const previewBox = document.getElementById('font-preview-box');
    if (!previewBox) return;

    const fontSourceZh = document.getElementById('cfg-font-source-zh')?.value || 'system';
    const fontFamilyZh = document.getElementById('cfg-font-family-zh')?.value || '';
    const fontFilePathZh = document.getElementById('cfg-font-file-path-zh')?.value || '';

    const fontSourceEn = document.getElementById('cfg-font-source-en')?.value || 'system';
    const fontFamilyEn = document.getElementById('cfg-font-family-en')?.value || '';
    const fontFilePathEn = document.getElementById('cfg-font-file-path-en')?.value || '';

    const fontWeight = document.getElementById('cfg-font-weight')?.value || settingsDefaults.fontWeight;

    // 互借兜底逻辑
    const isZhEmpty = (fontSourceZh === 'system' && !fontFamilyZh) || (fontSourceZh === 'file' && !fontFilePathZh);
    const isEnEmpty = (fontSourceEn === 'system' && !fontFamilyEn) || (fontSourceEn === 'file' && !fontFilePathEn);

    let actualSourceZh = fontSourceZh;
    let actualFamilyZh = fontFamilyZh;
    let actualFilePathZh = fontFilePathZh;

    let actualSourceEn = fontSourceEn;
    let actualFamilyEn = fontFamilyEn;
    let actualFilePathEn = fontFilePathEn;

    if (isZhEmpty && !isEnEmpty) {
        actualSourceZh = fontSourceEn;
        actualFamilyZh = fontFamilyEn;
        actualFilePathZh = fontFilePathEn;
    } else if (isEnEmpty && !isZhEmpty) {
        actualSourceEn = fontSourceZh;
        actualFamilyEn = fontFamilyZh;
        actualFilePathEn = fontFilePathZh;
    }

    // 载入中文预览字体
    if (actualSourceZh === 'file' && actualFilePathZh && window.nativeBridge && window.nativeBridge.isAvailable()) {
        if (actualFilePathZh !== window.loadedFontPathZhPreview) {
            try {
                const res = await window.nativeBridge.request('readLocalFont', { path: actualFilePathZh });
                if (res && res.dataBase64) {
                    const fontFace = new FontFace('CustomFontZhPreview', `url(data:${res.mimeType || 'font/ttf'};base64,${res.dataBase64})`);
                    const loadedFace = await fontFace.load();
                    document.fonts.forEach(face => {
                        if (face.family === 'CustomFontZhPreview') document.fonts.delete(face);
                    });
                    document.fonts.add(loadedFace);
                    window.loadedFontPathZhPreview = actualFilePathZh;
                }
            } catch (e) {}
        }
    }

    // 载入英文预览字体
    if (actualSourceEn === 'file' && actualFilePathEn && window.nativeBridge && window.nativeBridge.isAvailable()) {
        if (actualFilePathEn !== window.loadedFontPathEnPreview) {
            try {
                const res = await window.nativeBridge.request('readLocalFont', { path: actualFilePathEn });
                if (res && res.dataBase64) {
                    const fontFace = new FontFace('CustomFontEnPreview', `url(data:${res.mimeType || 'font/ttf'};base64,${res.dataBase64})`);
                    const loadedFace = await fontFace.load();
                    document.fonts.forEach(face => {
                        if (face.family === 'CustomFontEnPreview') document.fonts.delete(face);
                    });
                    document.fonts.add(loadedFace);
                    window.loadedFontPathEnPreview = actualFilePathEn;
                }
            } catch (e) {}
        }
    }

    let zhPart = (actualSourceZh === 'system' && actualFamilyZh) ? `"${actualFamilyZh}"` : (actualSourceZh === 'file' ? '"CustomFontZhPreview"' : '"Microsoft YaHei"');
    let enPart = (actualSourceEn === 'system' && actualFamilyEn) ? `"${actualFamilyEn}"` : (actualSourceEn === 'file' ? '"CustomFontEnPreview"' : '"Segoe UI"');
    const previewFontVal = `${enPart}, ${zhPart}, sans-serif`;

    const numericWeight = parseInt(fontWeight, 10) || Number(settingsDefaults.fontWeight);
    if (typeof window.syncFontWeightDisplay === 'function') {
        window.syncFontWeightDisplay(numericWeight);
    }

    previewBox.style.fontFamily = previewFontVal;
    previewBox.style.fontWeight = fontWeight;

    // 多层级对照样张渲染联动：大标题自动加粗阶梯、正文保持基准字重
    const specimenTitle = previewBox.querySelector('.specimen-title');
    const specimenBody = previewBox.querySelector('.specimen-body');
    const specimenMeta = previewBox.querySelector('.specimen-meta');
    if (specimenTitle) {
        specimenTitle.style.fontFamily = previewFontVal;
        specimenTitle.style.fontWeight = String(Math.min(900, numericWeight + 200));
    }
    if (specimenBody) {
        specimenBody.style.fontFamily = previewFontVal;
        specimenBody.style.fontWeight = String(numericWeight);
    }
    if (specimenMeta) {
        specimenMeta.style.fontFamily = previewFontVal;
        specimenMeta.style.fontWeight = String(numericWeight);
    }
};

window.getFontWeightLabel = function getFontWeightLabel(weight) {
    const w = parseInt(weight, 10);
    if (isNaN(w)) return `${weight} · 常规`;
    if (w <= 150) return `${w} · 极细 (Thin)`;
    if (w <= 250) return `${w} · 特细 (Extra Light)`;
    if (w <= 350) return `${w} · 细体 (Light)`;
    if (w <= 450) return `${w} · 常规 (Regular)`;
    if (w <= 550) return `${w} · 中黑 (Medium)`;
    if (w <= 650) return `${w} · 半粗 (SemiBold)`;
    if (w <= 750) return `${w} · 粗体 (Bold)`;
    if (w <= 850) return `${w} · 特粗 (Extra Bold)`;
    return `${w} · 黑体 (Black)`;
};

window.syncFontWeightDisplay = function syncFontWeightDisplay(val) {
    const display = document.getElementById('cfg-font-weight-display');
    if (display && typeof window.getFontWeightLabel === 'function') {
        display.innerText = window.getFontWeightLabel(val);
    }
    const numericVal = parseInt(val, 10);
    const pills = document.querySelectorAll('.font-weight-pill-btn');
    pills.forEach(btn => {
        const btnVal = parseInt(btn.getAttribute('data-weight'), 10);
        btn.classList.toggle('active', btnVal === numericVal);
    });
};

window.selectFontWeightPreset = function selectFontWeightPreset(val) {
    const input = document.getElementById('cfg-font-weight');
    if (input) {
        input.value = val;
    }
    if (typeof window.syncFontWeightDisplay === 'function') {
        window.syncFontWeightDisplay(val);
    }
    if (typeof window.updateFontPreview === 'function') {
        window.updateFontPreview();
    }
};

window.toggleFontSourceFields = function toggleFontSourceFields(lang) {
    if (!lang) {
        toggleFontSourceFields('zh');
        toggleFontSourceFields('en');
        return;
    }
    const fontSource = document.getElementById(`cfg-font-source-${lang}`)?.value || 'system';
    const systemGroup = document.getElementById(`group-font-system-${lang}`);
    const fileGroup = document.getElementById(`group-font-file-${lang}`);
    if (systemGroup) {
        systemGroup.style.display = fontSource === 'system' ? 'flex' : 'none';
    }
    if (fileGroup) {
        fileGroup.style.display = fontSource === 'file' ? 'flex' : 'none';
    }

    // 同步分段按钮的 active 状态
    const tabs = document.querySelectorAll(`#segmented-font-source-${lang} .font-source-tab`);
    tabs.forEach(tab => {
        tab.classList.toggle('active', tab.getAttribute('data-value') === fontSource);
    });
};

window.selectFontSource = function selectFontSource(lang, value) {
    const input = document.getElementById(`cfg-font-source-${lang}`);
    if (!input) return;
    input.value = value;

    if (typeof toggleFontSourceFields === 'function') {
        toggleFontSourceFields(lang);
    }

    if (typeof readAppSettingsFromForm === 'function') {
        readAppSettingsFromForm();
    }
};

window.initSystemFontsList = async function initSystemFontsList() {
    if (window.systemFonts && window.systemFonts.length > 0) {
        // 已经获取并缓存过系统字体列表，直接刷新下拉渲染，无需重新发起耗时请求
        if (typeof window.initCustomFontSelect === 'function') {
            window.initCustomFontSelect('custom-font-select-container-zh', 'cfg-font-family-zh', 'custom-fonts-dropdown-zh');
            window.initCustomFontSelect('custom-font-select-container-en', 'cfg-font-family-en', 'custom-fonts-dropdown-en');
        }
        return;
    }

    let fonts = [];

    // 1. 尝试通过 nativeBridge 获取本地打包的系统字体，设置 500 毫秒硬超时以防客户端挂起
    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        try {
            const res = await window.nativeBridge.request('getSystemFonts', {}, { timeoutMs: 500 });
            if (res && res.fonts) {
                fonts = res.fonts;
            }
        } catch (e) {
            console.warn('Failed to fetch system fonts via native bridge (timeout or unsupported):', e);
        }
    }

    // 2. 如果 nativeBridge 未获取到，或者在网页预览模式下，尝试使用 Web 端的 queryLocalFonts API
    if ((!fonts || fonts.length === 0) && typeof window.queryLocalFonts === 'function') {
        try {
            const localFonts = await window.queryLocalFonts();
            if (localFonts && localFonts.length > 0) {
                const uniqueFamilies = Array.from(new Set(localFonts.map(f => f.family)));
                if (uniqueFamilies.length > 0) {
                    fonts = uniqueFamilies;
                }
            }
        } catch (e) {
            console.warn('Failed to query local fonts via web API:', e);
        }
    }

    // 3. 如果依然没有获取到，使用一个覆盖全面的中英文常见系统字体兜底列表
    if (!fonts || fonts.length === 0) {
        fonts = [
            // 中文字体 (Chinese Fonts)
            "Microsoft YaHei", "微软雅黑", "PingFang SC", "苹方", "Heiti SC", "黑体",
            "SimSun", "宋体", "SimHei", "KaiTi", "楷体", "FangSong", "仿宋",
            "MiSans", "HarmonyOS Sans", "OPPO Sans", "Source Han Sans", "思源黑体",
            "Source Han Serif", "思源宋体", "Noto Sans CJK SC", "STXihei", "华文细黑",
            "STKaiti", "华文楷体", "STSong", "华文宋体", "STFangsong", "华文仿宋",
            "YouYuan", "幼圆", "LiSu", "隶书", "FZShuTi", "方正舒体", "FZYaoti", "方正姚体",

            // 英文字体 (English Fonts)
            "Segoe UI", "Arial", "Helvetica", "Times New Roman", "Georgia", "Verdana",
            "Courier New", "Consolas", "Calibri", "Trebuchet MS", "Garamond", "Impact",
            "Comic Sans MS", "Inter", "Roboto", "SF Pro", "SF Pro Display", "SF Pro Text",
            "Ubuntu", "Droid Sans", "Fira Code", "JetBrains Mono", "Monaco", "Lucida Console"
        ];
    }

    window.systemFonts = Array.from(new Set(fonts)).sort();

    // 分别初始化中文和英文字体下拉列表
    if (typeof window.initCustomFontSelect === 'function') {
        window.initCustomFontSelect('custom-font-select-container-zh', 'cfg-font-family-zh', 'custom-fonts-dropdown-zh');
        window.initCustomFontSelect('custom-font-select-container-en', 'cfg-font-family-en', 'custom-fonts-dropdown-en');
    }
};

window.initCustomFontSelect = function initCustomFontSelect(containerId, inputId, dropdownId) {
    const container = document.getElementById(containerId);
    const input = document.getElementById(inputId);
    const dropdown = document.getElementById(dropdownId);
    if (!container || !input || !dropdown) return;

    // 避免重复事件绑定
    if (input.dataset.customSelectInitialized === 'true') {
        if (dropdown.style.display === 'block') {
            const filtered = filterFonts();
            renderDropdown(filtered);
        }
        return;
    }
    input.dataset.customSelectInitialized = 'true';

    let activeIndex = -1;

    function selectFont(font) {
        input.value = font;
        closeDropdown();
        if (typeof readAppSettingsFromForm === 'function') {
            readAppSettingsFromForm();
        }
    }

    function renderDropdown(filteredFonts) {
        dropdown.innerHTML = '';
        if (filteredFonts.length === 0) {
            const noResult = document.createElement('div');
            noResult.className = 'custom-font-dropdown-item';
            noResult.style.color = 'var(--text-soft)';
            noResult.style.cursor = 'default';
            noResult.style.justifyContent = 'center';
            noResult.textContent = '未找到匹配的字体';
            dropdown.appendChild(noResult);
            return;
        }

        filteredFonts.forEach((font, idx) => {
            const item = document.createElement('div');
            item.className = 'custom-font-dropdown-item';
            if (font === input.value) {
                item.classList.add('active');
            }
            item.setAttribute('data-value', font);
            item.style.fontFamily = `"${font}", sans-serif`;

            const previewSpan = document.createElement('span');
            previewSpan.className = 'font-preview-name';
            previewSpan.textContent = font;
            item.appendChild(previewSpan);

            item.addEventListener('mousedown', (e) => {
                e.preventDefault();
                selectFont(font);
            });

            dropdown.appendChild(item);
        });
    }

    function filterFonts() {
        const query = input.value.trim().toLowerCase();
        if (!query) {
            return window.systemFonts || [];
        }
        return (window.systemFonts || []).filter(font =>
            font.toLowerCase().includes(query)
        );
    }

    function showDropdown() {
        const filtered = filterFonts();
        renderDropdown(filtered);
        dropdown.style.display = 'block';
        container.classList.add('open');
        activeIndex = -1;
    }

    function closeDropdown() {
        dropdown.style.display = 'none';
        container.classList.remove('open');
    }

    input.addEventListener('focus', () => {
        showDropdown();
    });

    input.addEventListener('input', () => {
        showDropdown();
    });

    input.addEventListener('blur', () => {
        setTimeout(() => {
            if (!document.body.classList.contains('rb-dropdown-hold-active')) {
                closeDropdown();
            }
        }, 200);
    });

    input.addEventListener('keydown', (e) => {
        const items = dropdown.querySelectorAll('.custom-font-dropdown-item[data-value]');
        if (dropdown.style.display === 'none') {
            if (e.key === 'ArrowDown' || e.key === 'Enter') {
                showDropdown();
                e.preventDefault();
            }
            return;
        }

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!items.length) return;
            activeIndex = (activeIndex + 1) % items.length;
            updateActiveItem(items);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (!items.length) return;
            activeIndex = (activeIndex - 1 + items.length) % items.length;
            updateActiveItem(items);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (activeIndex >= 0 && activeIndex < items.length) {
                selectFont(items[activeIndex].getAttribute('data-value'));
            }
        } else if (e.key === 'Escape') {
            closeDropdown();
            input.blur();
        }
    });

    function updateActiveItem(items) {
        items.forEach((item, idx) => {
            if (idx === activeIndex) {
                item.classList.add('active');
                item.scrollIntoView({ block: 'nearest' });
            } else {
                item.classList.remove('active');
            }
        });
    }

    const arrow = container.querySelector('.custom-font-select-arrow');
    if (arrow) {
        arrow.style.cursor = 'pointer';
        if (window.KaguyaDropdownHold?.bindTrigger) {
            window.KaguyaDropdownHold.bindTrigger({
                trigger: arrow,
                menuRoot: container,
                getPanel: () => dropdown,
                itemSelector: '.custom-font-dropdown-item[data-value]',
                isOpen: () => dropdown.style.display === 'block',
                open: () => showDropdown(),
                close: () => closeDropdown(),
                onKeepOpen: () => input.focus(),
                selectItem: (item) => {
                    const val = item.getAttribute('data-value');
                    if (val) selectFont(val);
                }
            });
        } else {
            arrow.addEventListener('click', (e) => {
                e.stopPropagation();
                if (dropdown.style.display === 'block') {
                    input.blur();
                } else {
                    input.focus();
                }
            });
        }
    }
};

window.chooseNativeFontFile = async function chooseNativeFontFile(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    if (!window.nativeBridge || !window.nativeBridge.isAvailable()) {
        showToast('当前网页预览不支持选择本地字体文件，请在打包后的 exe 中使用');
        return;
    }
    try {
        const result = await window.nativeBridge.request('chooseFontFile', { currentPath: input.value.trim() }, { timeoutMs: 0 });
        if (result.path) {
            input.value = result.path;
            showToast('已选择字体文件');
            if (typeof readAppSettingsFromForm === 'function') {
                readAppSettingsFromForm();
            }
        }
    } catch (e) {
        if (e.message !== 'cancelled') showToast('选择文件失败：' + e.message);
    }
};

// 页面加载时自动应用字体
window.applyCustomFonts();
