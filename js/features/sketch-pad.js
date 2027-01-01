// ==========================================================
// 草图节点画板 (sketch-pad.js) — 2026 现代专业版
// 左侧工具栏 + 右侧属性面板 + 颜色轮 + 笔刷光标环 + HUD
// 数位板压感笔（Wacom / Huion / Surface Pen 等）
// ==========================================================

(function() {
    'use strict';

    // ----- 工具数据 -----
    const TOOLS = ['brush', 'pencil', 'marker', 'eraser', 'crop', 'line', 'picker', 'rect', 'ellipse'];
    const COLOR_PALETTE = [
        '#1F2933', '#FFFFFF', '#CBD5E1', '#64748B',
        '#F43F5E', '#FB923C', '#FACC15', '#84CC16',
        '#22C55E', '#14B8A6', '#06B6D4', '#3B82F6',
        '#6366F1', '#8B5CF6', '#EC4899', '#A16207'
    ];

    const STORAGE_KEY = 'sketch_pad_prefs_v2';

    // ----- 状态 -----
    const padState = {
        nodeId: null,
        sourceMode: 'sketch-node',
        sourceNodeId: null,
        sourceResultIndex: null,
        sourceType: '',
        baseImageUrl: '',
        baseImageDataUrl: '',
        baseImageRef: '',
        baseImageEl: null,
        baseImageLoaded: false,
        baseImageError: false,
        canvasW: 1280,
        canvasH: 800,
        bgColor: '#ffffff',
        title: '',
        strokes: [],
        undoStack: [],
        redoStack: [],
        crop: { active: false, x: 0, y: 0, w: 0, h: 0, ratio: 'free' },
        cropDragging: null,
        tool: 'brush',
        color: '#000000',
        strokeColor: '#000000',
        fillColor: '#3b82f6',
        strokeEnabled: true,
        fillEnabled: false,
        activeColorTarget: 'stroke', // 'stroke' 或 'fill'
        size: 8,
        opacity: 1,
        usePressure: true,
        smoothing: 30,
        hardness: 0.8,
        windowMode: 'default',
        savedSnapshot: '',
        viewZoom: 1,
        viewOffsetX: 0,
        viewOffsetY: 0,
        building: false,
        currentStroke: null,
        rawPoints: [],
        smoothedPoints: [],
        lastPanX: 0,
        lastPanY: 0,
        suppressPan: false,
        spaceDown: false,
        shiftDown: false,
        // HUD
        hudActive: false,
        hudType: null,
        hudStartValue: 0,
        hudStartX: 0,
        hudStartY: 0,
        // 面板
    };

    let dom = null;
    let initialized = false;
    const brushTipCache = new Map();
    let paintLayerCanvas = null;
    let strokeBlendCanvas = null;
    const BRUSH_ENGINE_VERSION = 2;
    const BRUSH_SIZE_MIN = 1;
    const BRUSH_SIZE_MAX = 2048;
    const BRUSH_SIZE_SLIDER_MAX = 512;
    const BRUSH_CURSOR_DISPLAY_MAX = 960;

    // ----- 工具函数 -----
    function loadPrefs() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return null;
            return JSON.parse(raw);
        } catch (_) { return null; }
    }

    function savePrefs() {
        try {
            const prefs = {
                tool: padState.tool === 'picker' ? 'brush' : padState.tool,
                color: padState.color,
                strokeColor: padState.strokeColor,
                fillColor: padState.fillColor,
                strokeEnabled: padState.strokeEnabled,
                fillEnabled: padState.fillEnabled,
                activeColorTarget: padState.activeColorTarget,
                size: padState.size,
                opacity: padState.opacity,
                usePressure: padState.usePressure,
                smoothing: padState.smoothing,
                hardness: padState.hardness,
                windowMode: padState.windowMode === 'large' ? 'large' : 'default'
            };
            const serialized = JSON.stringify(prefs);
            const prev = localStorage.getItem(STORAGE_KEY);
            localStorage.setItem(STORAGE_KEY, serialized);
            if (prev !== serialized) window.scheduleGDriveAutoBackup?.();
        } catch (_) {}
    }

    function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
    function normalizeBrushSize(value, fallback = 8) {
        const parsed = parseInt(value, 10);
        const next = Number.isFinite(parsed) ? parsed : fallback;
        return clamp(next, BRUSH_SIZE_MIN, BRUSH_SIZE_MAX);
    }
    function isHex(str) { return /^#[0-9a-fA-F]{6}$/.test(str || ''); }
    function deepClone(value, fallback) {
        try { return JSON.parse(JSON.stringify(value)); }
        catch (_) { return fallback; }
    }
    function isImageSketchMode() { return padState.sourceMode === 'image-annotation'; }

    // HSL 转 HEX（用于颜色轮）
    function hslToHex(h, s, l) {
        h = ((h % 360) + 360) % 360;
        s = clamp(s, 0, 1);
        l = clamp(l, 0, 1);
        const a = s * Math.min(l, 1 - l);
        const f = n => {
            const k = (n + h / 30) % 12;
            const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
            return Math.round(255 * color).toString(16).padStart(2, '0');
        };
        return '#' + f(0) + f(8) + f(4);
    }

    function hexToHsl(hex) {
        let r = 0, g = 0, b = 0;
        hex = hex.replace('#', '');
        r = parseInt(hex.substring(0, 2), 16) / 255;
        g = parseInt(hex.substring(2, 4), 16) / 255;
        b = parseInt(hex.substring(4, 6), 16) / 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        let h = 0, s = 0, l = (max + min) / 2;
        if (max !== min) {
            const d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            switch (max) {
                case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
                case g: h = ((b - r) / d + 2) / 6; break;
                case b: h = ((r - g) / d + 4) / 6; break;
            }
        }
        return { h: h * 360, s, l };
    }

    // ----- DOM 构建 -----
    function buildDom() {
        if (dom) return dom;
        const overlay = document.createElement('div');
        overlay.id = 'sketch-pad-overlay';

        // 浮动卡片窗口
        overlay.innerHTML = `<div class="sketch-window">
            <!-- 顶部操作栏 -->
            <div class="sketch-topbar" data-role="topbar">
                <div class="sketch-topbar-left">
                    <span class="sketch-topbar-name" data-role="name" title="点击修改名称">草图</span>
                    <span class="sketch-topbar-canvas-info" data-role="canvas-info">1280 × 800</span>
                </div>
                <div class="sketch-topbar-center"></div>
                <div class="sketch-topbar-right">
                    <button class="sketch-topbar-btn primary" data-action="save" title="保存 (Ctrl+S)">
                        <svg class="svg-icon" viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                    </button>
                    <button class="sketch-topbar-btn" data-action="toggle-window" data-role="window-toggle-btn" title="放大窗口">
                        <svg class="svg-icon sketch-window-expand-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2"/></svg>
                        <svg class="svg-icon sketch-window-restore-icon" viewBox="0 0 24 24"><rect width="14" height="14" x="7" y="3" rx="2"/><path d="M3 7v14h14"/></svg>
                    </button>
                    <button type="button" class="sketch-topbar-btn danger" data-action="close" title="关闭 (Esc)">
                        <svg class="svg-icon" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                    </button>
                </div>
            </div>

            <!-- 主体：左工具栏 + 画布 + 右面板 -->
            <div class="sketch-body">
                <!-- 左侧工具栏 -->
                <div class="sketch-toolbar" data-role="toolbar">
                    <button class="sketch-tool-btn" data-tool="brush" title="画笔 (B)">
                        <svg class="svg-icon sketch-tool-icon sketch-tool-icon-head" viewBox="0 0 24 24" aria-hidden="true"><path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/></svg>
                        <span class="sketch-tool-label">画笔</span>
                    </button>
                    <button class="sketch-tool-btn" data-tool="pencil" title="铅笔 (P)">
                        <svg class="svg-icon sketch-tool-icon sketch-tool-icon-head" viewBox="0 0 24 24" aria-hidden="true"><line x1="18" y1="2" x2="22" y2="6"/><path d="m7.5 20.5 9-9L12.5 7.5l-9 9c-.3.3-.5.7-.5 1.1V21h3.4c.4 0 .8-.2 1.1-.5z"/></svg>
                        <span class="sketch-tool-label">铅笔</span>
                    </button>
                    <button class="sketch-tool-btn" data-tool="marker" title="马克笔 (M)">
                        <svg class="svg-icon sketch-tool-icon sketch-tool-icon-head" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4.5 9.5a2.12 2.12 0 0 0 0 3l8 8a2.12 2.12 0 0 0 3 0L23 13"/><path d="m9 11 4 4"/></svg>
                        <span class="sketch-tool-label">马克</span>
                    </button>
                    <button class="sketch-tool-btn" data-tool="eraser" title="橡皮擦 (E)">
                        <svg class="svg-icon sketch-tool-icon sketch-tool-icon-head" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>
                        <span class="sketch-tool-label">橡皮</span>
                    </button>
                    <div class="sketch-toolbar-sep"></div>
                    <button class="sketch-tool-btn" data-tool="crop" title="裁剪 (C)">
                        <svg class="svg-icon sketch-tool-icon sketch-tool-icon-head" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/></svg>
                        <span class="sketch-tool-label">裁剪</span>
                    </button>
                    <button class="sketch-tool-btn" data-tool="line" title="直线 (L)">
                        <svg class="svg-icon sketch-tool-icon sketch-tool-icon-head" viewBox="0 0 24 24" aria-hidden="true"><line x1="5" y1="19" x2="19" y2="5"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/></svg>
                        <span class="sketch-tool-label">直线</span>
                    </button>
                    <button class="sketch-tool-btn" data-tool="rect" title="矩形 (R)">
                        <svg class="svg-icon sketch-tool-icon sketch-tool-icon-head" viewBox="0 0 24 24" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/></svg>
                        <span class="sketch-tool-label">矩形</span>
                    </button>
                    <button class="sketch-tool-btn" data-tool="ellipse" title="椭圆 (O)">
                        <svg class="svg-icon sketch-tool-icon sketch-tool-icon-head" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/></svg>
                        <span class="sketch-tool-label">椭圆</span>
                    </button>
                    <button class="sketch-tool-btn" data-tool="picker" title="取色器 (I)">
                        <svg class="svg-icon sketch-tool-icon sketch-tool-icon-head" viewBox="0 0 24 24" aria-hidden="true"><path d="m2 22 1-1h3l9-9"/><path d="M12.5 6.5 17.5 11.5"/><path d="m14 4 3.5 3.5 1.5-1.5a2.12 2.12 0 0 0 0-3v0a2.12 2.12 0 0 0-3 0Z"/></svg>
                        <span class="sketch-tool-label">取色</span>
                    </button>
                </div>

                <!-- 画布舞台 -->
                <div class="sketch-pad-stage" data-role="stage">
                    <div class="sketch-canvas-host" data-role="canvas-host">
                        <canvas data-role="main"></canvas>
                        <canvas data-role="live"></canvas>
                        <div class="sketch-crop-overlay" data-role="crop-overlay">
                            <div class="sketch-crop-mask mask-top"></div>
                            <div class="sketch-crop-mask mask-bottom"></div>
                            <div class="sketch-crop-mask mask-left"></div>
                            <div class="sketch-crop-mask mask-right"></div>
                            <svg class="sketch-crop-svg-mask" data-role="crop-svg-mask"><path d="" fill-rule="evenodd" fill="rgba(15, 23, 42, 0.62)"></path></svg>
                            <div class="sketch-crop-box" data-role="crop-box">
                                <div class="sketch-crop-grid">
                                    <div class="grid-line grid-h1"></div>
                                    <div class="grid-line grid-h2"></div>
                                    <div class="grid-line grid-v1"></div>
                                    <div class="grid-line grid-v2"></div>
                                </div>
                                <div class="sketch-crop-handle handle-nw" data-handle="nw"></div>
                                <div class="sketch-crop-handle handle-n" data-handle="n"></div>
                                <div class="sketch-crop-handle handle-ne" data-handle="ne"></div>
                                <div class="sketch-crop-handle handle-e" data-handle="e"></div>
                                <div class="sketch-crop-handle handle-se" data-handle="se"></div>
                                <div class="sketch-crop-handle handle-s" data-handle="s"></div>
                                <div class="sketch-crop-handle handle-sw" data-handle="sw"></div>
                                <div class="sketch-crop-handle handle-w" data-handle="w"></div>
                                <div class="sketch-crop-rot-handle rot-nw" data-rot-handle="nw" title="拖动以旋转裁剪区域 (按住 Shift 15°吸附)"></div>
                                <div class="sketch-crop-rot-handle rot-ne" data-rot-handle="ne" title="拖动以旋转裁剪区域 (按住 Shift 15°吸附)"></div>
                                <div class="sketch-crop-rot-handle rot-se" data-rot-handle="se" title="拖动以旋转裁剪区域 (按住 Shift 15°吸附)"></div>
                                <div class="sketch-crop-rot-handle rot-sw" data-rot-handle="sw" title="拖动以旋转裁剪区域 (按住 Shift 15°吸附)"></div>
                            </div>
                        </div>
                    </div>
                    <div class="sketch-crop-hud" data-role="crop-hud">
                        <span class="sketch-crop-hud-title">裁剪</span>
                        <span class="sketch-crop-hud-size" data-role="crop-hud-size" title="拖动以框选区域 (外缘拖动旋转图片)">拖动框选</span>
                        <div class="sketch-crop-hud-sep"></div>
                        <select class="sketch-crop-ratio-select" data-role="crop-ratio-select" title="裁剪比例">
                            <option value="free">自由比例</option>
                            <option value="original">原始比例</option>
                            <option value="1:1">1:1 (正方形)</option>
                            <option value="4:3">4:3</option>
                            <option value="16:9">16:9</option>
                            <option value="3:4">3:4</option>
                            <option value="9:16">9:16</option>
                        </select>
                        <div class="sketch-crop-hud-sep"></div>
                        <div class="sketch-crop-tool-group">
                            <button type="button" class="sketch-crop-hud-btn icon-only" data-action="crop-rotate-ccw" title="向左旋转 90° (逆时针)">
                                <svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
                            </button>
                            <button type="button" class="sketch-crop-hud-btn icon-only" data-action="crop-rotate-cw" title="向右旋转 90° (顺时针)">
                                <svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
                            </button>
                            <button type="button" class="sketch-crop-hud-btn icon-only" data-action="crop-flip-h" title="水平镜像 (左右翻转)">
                                <svg class="svg-icon" viewBox="0 0 24 24"><path d="m3 7 5 5-5 5V7"/><path d="m21 7-5 5 5 5V7"/><path d="M12 20v2"/><path d="M12 14v2"/><path d="M12 8v2"/><path d="M12 2v2"/></svg>
                            </button>
                            <button type="button" class="sketch-crop-hud-btn icon-only" data-action="crop-flip-v" title="垂直镜像 (上下翻转)">
                                <svg class="svg-icon" viewBox="0 0 24 24"><path d="m7 21 5-5 5 5H7"/><path d="m7 3 5 5 5-5H7"/><path d="M4 12H2"/><path d="M10 12H8"/><path d="M16 12h-2"/><path d="M22 12h-2"/></svg>
                            </button>
                        </div>
                        <button type="button" class="sketch-crop-hud-angle" data-action="crop-angle-toggle-panel" data-role="crop-hud-angle" title="当前旋转角度 (点击展开自由旋转面板)">
                            <span class="crop-angle-icon">∡</span>
                            <span class="crop-angle-val" data-role="crop-hud-angle-val">0.0°</span>
                        </button>
                        <div class="sketch-crop-hud-sep"></div>
                        <button type="button" class="sketch-crop-hud-btn" data-action="crop-reset" title="重置选框">重置</button>
                        <button type="button" class="sketch-crop-hud-btn cancel" data-action="crop-cancel" title="取消 (Esc)">
                            <svg class="svg-icon" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg> 取消
                        </button>
                        <button type="button" class="sketch-crop-hud-btn primary" data-action="crop-apply" title="应用裁剪 (Enter / 双击)">
                            <svg class="svg-icon" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg> 确认裁剪
                        </button>
                    </div>
                    <div class="sketch-crop-rotate-panel" data-role="crop-rotate-panel">
                        <div class="sketch-crop-rotate-head">
                            <span class="rot-title">
                                <svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
                                自由旋转图片与画布
                            </span>
                            <span class="sketch-crop-rotate-val-badge" data-role="crop-rotate-badge">0.0°</span>
                        </div>
                        <div class="sketch-crop-rotate-slider-row">
                            <input type="range" class="sketch-crop-rotate-slider" data-role="crop-rotate-slider" min="-180" max="180" step="0.5" value="0">
                        </div>
                        <div class="sketch-crop-rotate-step-row">
                            <button type="button" class="sketch-crop-step-btn" data-rot-step="-5">-5°</button>
                            <button type="button" class="sketch-crop-step-btn" data-rot-step="-1">-1°</button>
                            <button type="button" class="sketch-crop-step-btn" data-rot-step="0">0°</button>
                            <button type="button" class="sketch-crop-step-btn" data-rot-step="1">+1°</button>
                            <button type="button" class="sketch-crop-step-btn" data-rot-step="5">+5°</button>
                        </div>
                        <div class="sketch-crop-rotate-actions">
                            <button type="button" class="sketch-crop-hud-btn" data-action="crop-rot-panel-close" title="收起面板">关闭</button>
                            <button type="button" class="sketch-crop-apply-image-btn" data-action="apply-rotate-image-only" title="将当前旋转角度永久应用到整张图片并自适应扩充画布">旋转整图 (扩充画布)</button>
                        </div>
                    </div>
                    <div class="sketch-crop-context-menu" data-role="crop-menu">
                        <div class="sketch-crop-menu-item" data-menu-action="apply">
                            <span class="menu-label"><svg class="svg-icon" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg> 确认裁剪</span>
                            <span class="menu-key">Enter</span>
                        </div>
                        <div class="sketch-crop-menu-item" data-menu-action="cancel">
                            <span class="menu-label"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg> 取消</span>
                            <span class="menu-key">Esc</span>
                        </div>
                        <div class="sketch-crop-menu-item" data-menu-action="reset">
                            <span class="menu-label"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/></svg> 重置选区</span>
                        </div>
                        <div class="sketch-crop-menu-sep"></div>
                        <div class="sketch-crop-menu-item" data-menu-action="open-rotate-panel">
                            <span class="menu-label"><svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg> 旋转图片任意角度 (滑块)...</span>
                        </div>
                        <div class="sketch-crop-menu-item" data-menu-action="rotate-cw">
                            <span class="menu-label"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg> 顺时针旋转整图 90°</span>
                        </div>
                        <div class="sketch-crop-menu-item" data-menu-action="rotate-ccw">
                            <span class="menu-label"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg> 逆时针旋转整图 90°</span>
                        </div>
                        <div class="sketch-crop-menu-item" data-menu-action="rotate-180">
                            <span class="menu-label"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-9-9"/></svg> 旋转整图 180°</span>
                        </div>
                        <div class="sketch-crop-menu-sep"></div>
                        <div class="sketch-crop-menu-item" data-menu-action="flip-h">
                            <span class="menu-label"><svg class="svg-icon" viewBox="0 0 24 24"><path d="m3 7 5 5-5 5V7"/><path d="m21 7-5 5 5 5V7"/><path d="M12 20v2"/><path d="M12 14v2"/><path d="M12 8v2"/><path d="M12 2v2"/></svg> 水平镜像图片 (翻转)</span>
                        </div>
                        <div class="sketch-crop-menu-item" data-menu-action="flip-v">
                            <span class="menu-label"><svg class="svg-icon" viewBox="0 0 24 24"><path d="m7 21 5-5 5 5H7"/><path d="m7 3 5 5 5-5H7"/><path d="M4 12H2"/><path d="M10 12H8"/><path d="M16 12h-2"/><path d="M22 12h-2"/></svg> 垂直镜像图片 (翻转)</span>
                        </div>
                        <div class="sketch-crop-menu-item" data-menu-action="reset-angle">
                            <span class="menu-label"><svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9"/></svg> 旋转角度归零 (0°)</span>
                        </div>
                    </div>
                </div>

                <!-- 右侧属性面板 -->
                <div class="sketch-panel" data-role="panel">
                    <div class="sketch-panel-inner">
                        <!-- 颜色轮 (Material: Hue bar + S/B field) -->
                        <div class="sketch-panel-section">
                            <div class="sketch-color-tabs">
                                <button type="button" class="sketch-color-tab active" data-color-target="stroke" title="设定描边颜色">
                                    描边 <span class="tab-color-dot" data-role="tab-stroke-dot" style="background:#000000"></span>
                                </button>
                                <button type="button" class="sketch-color-tab" data-color-target="fill" title="设定填充颜色">
                                    填充 <span class="tab-color-dot disabled" data-role="tab-fill-dot"></span>
                                </button>
                            </div>
                            <div class="sketch-color-wheel-wrap">
                                <div class="sketch-cw-hue-bar" data-role="cw-hue-bar">
                                    <div class="sketch-cw-hue-thumb" data-role="cw-hue-thumb"></div>
                                </div>
                                <div class="sketch-cw-sb-field" data-role="cw-sb-field">
                                    <div class="sketch-cw-sb-dot" data-role="cw-sb-dot"></div>
                                </div>
                            </div>
                            <div class="sketch-current-color-row">
                                <div class="sketch-current-color-dot" data-role="current-color-dot" style="background:#000"></div>
                                <input type="text" class="sketch-color-hex-input" data-role="color-hex" value="#000000" maxlength="7" placeholder="#000000">
                                <button type="button" class="sketch-color-none-btn" data-role="color-none" title="不启用/无颜色">
                                    <svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                                </button>
                            </div>
                        </div>

                        <!-- 快捷色板 -->
                        <div class="sketch-panel-section">
                            <div class="sketch-panel-label">色板</div>
                            <div class="sketch-quick-palette" data-role="quick-palette"></div>
                        </div>

                        <!-- 笔刷设置 -->
                        <div class="sketch-panel-section">
                            <div class="sketch-panel-label">笔刷</div>
                            <div class="sketch-slider-group">
                                <div class="sketch-slider-row">
                                    <label>大小</label>
                                    <input type="range" data-role="size-slider" min="${BRUSH_SIZE_MIN}" max="${BRUSH_SIZE_SLIDER_MAX}" value="8">
                                    <input type="number" data-role="size-input" min="${BRUSH_SIZE_MIN}" max="${BRUSH_SIZE_MAX}" value="8">
                                    <span class="sketch-panel-value" data-role="size-value">8 px</span>
                                </div>
                                <div class="sketch-slider-row">
                                    <label>透明</label>
                                    <input type="range" data-role="opacity-slider" min="5" max="100" value="100">
                                    <input type="number" data-role="opacity-input" min="5" max="100" value="100">
                                    <span class="sketch-panel-value" data-role="opacity-value">100%</span>
                                </div>
                                <div class="sketch-slider-row">
                                    <label>平滑</label>
                                    <input type="range" data-role="smooth-slider" min="0" max="100" value="30">
                                    <input type="number" data-role="smooth-input" min="0" max="100" value="30">
                                    <span class="sketch-panel-value" data-role="smooth-value">30</span>
                                </div>
                                <div class="sketch-slider-row">
                                    <label>硬度</label>
                                    <input type="range" data-role="hardness-slider" min="0" max="100" value="80">
                                    <input type="number" data-role="hardness-input" min="0" max="100" value="80">
                                    <span class="sketch-panel-value" data-role="hardness-value">80%</span>
                                </div>
                            </div>
                        </div>

                        <!-- 压感 -->
                        <div class="sketch-panel-section">
                            <div class="sketch-toggle-row" data-role="pressure-toggle">
                                <div class="sketch-toggle-label">
                                    <span class="sketch-toggle-label-title">数位板压感</span>
                                    <span class="sketch-toggle-label-desc">鼠标建议关闭</span>
                                </div>
                                <div class="sketch-toggle-switch"></div>
                            </div>
                        </div>

                        <!-- 画布设置 -->
                        <div class="sketch-panel-section">
                            <div class="sketch-panel-label">画布</div>
                            <div class="sketch-canvas-size-row">
                                <input type="number" min="64" max="8192" data-role="canvas-w" title="宽">
                                <span class="sketch-canvas-size-divider">×</span>
                                <input type="number" min="64" max="8192" data-role="canvas-h" title="高">
                            </div>
                            <div class="sketch-bg-color-row" data-role="bg-color-row">
                                <button type="button" class="sketch-bg-color-btn" data-role="bg-picker" title="选择画布背景色">
                                    <span class="sketch-bg-color-preview" data-role="bg-color-preview" style="background:#ffffff"></span>
                                </button>
                                <input type="text" class="sketch-color-hex-input" data-role="bg-hex" value="#FFFFFF" maxlength="7">
                            </div>
                            <div class="sketch-bg-picker-popover" data-role="bg-picker-popover">
                                <div class="sketch-bg-picker-title">画布背景色</div>
                                <div class="sketch-bg-cw-hue-bar" data-role="bg-cw-hue-bar">
                                    <div class="sketch-bg-cw-hue-thumb" data-role="bg-cw-hue-thumb"></div>
                                </div>
                                <div class="sketch-bg-cw-sb-field" data-role="bg-cw-sb-field">
                                    <div class="sketch-bg-cw-sb-dot" data-role="bg-cw-sb-dot"></div>
                                </div>
                                <div class="sketch-bg-picker-footer">
                                    <span class="sketch-bg-picker-preview" data-role="bg-picker-preview" style="background:#ffffff"></span>
                                    <button type="button" class="sketch-bg-picker-close" data-role="bg-picker-close">完成</button>
                                </div>
                            </div>
                            <button class="sketch-clear-btn" data-action="clear">
                                <svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
                                清空画布
                            </button>
                        </div>
                    </div>
                </div>

            </div>

            <!-- 笔刷光标环 & HUD（absolute-pos，放在 window 层级） -->
            <div class="sketch-brush-cursor" data-role="brush-cursor">
                <canvas class="sketch-brush-hardness-preview" data-role="brush-hardness-preview"></canvas>
                <div class="crosshair-h"></div>
                <div class="crosshair-v"></div>
                <div class="sketch-brush-cursor-inner"></div>
            </div>

            <div class="sketch-hud" data-role="hud">
                <span class="sketch-hud-label">笔刷大小</span>
                <span class="sketch-hud-value" data-role="hud-value">8</span>
                <div class="sketch-hud-preview" data-role="hud-preview"></div>
            </div>

            <!-- 底部状态栏 -->
            <div class="sketch-statusbar" data-role="statusbar">
                <div class="sketch-statusbar-actions" data-role="statusbar-actions">
                    <button class="sketch-topbar-btn" data-action="undo" data-role="undo-btn" title="撤销 (Ctrl+Z)">
                        <svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>
                    </button>
                    <button class="sketch-topbar-btn" data-action="redo" data-role="redo-btn" title="重做 (Ctrl+Y)">
                        <svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"/></svg>
                    </button>
                    <button class="sketch-topbar-btn" data-action="export" title="导出 PNG">
                        <svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    </button>
                </div>
                <div class="sketch-statusbar-info">
                    <div class="sketch-statusbar-item">
                        坐标 <strong data-role="status-cursor">—</strong>
                    </div>
                    <span class="sketch-statusbar-sep">│</span>
                    <div class="sketch-statusbar-item">
                        压感
                        <div class="sketch-pressure-bar"><div class="sketch-pressure-bar-fill" data-role="pressure-bar-fill" style="width:0%"></div></div>
                        <strong data-role="status-pressure">—</strong>
                    </div>
                    <span class="sketch-statusbar-sep">│</span>
                    <div class="sketch-statusbar-item">
                        笔触 <strong data-role="status-strokes">0</strong>
                    </div>
                    <span class="sketch-statusbar-sep">│</span>
                    <div class="sketch-statusbar-item">
                        缩放 <strong data-role="status-zoom">100%</strong>
                    </div>
                </div>
            </div>
        </div>
        <div class="sketch-unsaved-modal" data-role="unsaved-modal" aria-hidden="true">
            <div class="sketch-unsaved-card" role="dialog" aria-modal="true" aria-labelledby="sketch-unsaved-title">
                <div class="sketch-unsaved-header">
                    <div>
                        <div class="sketch-unsaved-kicker">未保存的草图</div>
                        <h3 id="sketch-unsaved-title">是否保存后关闭？</h3>
                    </div>
                    <button type="button" class="sketch-unsaved-x" data-action="unsaved-cancel" title="取消关闭">
                        <svg class="svg-icon" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                    </button>
                </div>
                <div class="sketch-unsaved-body">
                    当前草图有未保存的修改。你可以保存后关闭，也可以不保存直接关闭。
                </div>
                <div class="sketch-unsaved-actions">
                    <button type="button" class="sketch-unsaved-btn ghost" data-action="unsaved-discard">不保存</button>
                    <button type="button" class="sketch-unsaved-btn secondary" data-action="unsaved-cancel">取消</button>
                    <button type="button" class="sketch-unsaved-btn primary" data-action="unsaved-save">保存并关闭</button>
                </div>
            </div>
        </div>`;

        document.body.appendChild(overlay);

        dom = {
            overlay,
            window: overlay.querySelector('.sketch-window'),
            unsavedModal: overlay.querySelector('[data-role="unsaved-modal"]'),
            topbar: overlay.querySelector('[data-role="topbar"]'),
            windowToggleBtn: overlay.querySelector('[data-role="window-toggle-btn"]'),
            undoBtn: overlay.querySelector('[data-role="undo-btn"]'),
            redoBtn: overlay.querySelector('[data-role="redo-btn"]'),
            stage: overlay.querySelector('[data-role="stage"]'),
            host: overlay.querySelector('[data-role="canvas-host"]'),
            mainCanvas: overlay.querySelector('canvas[data-role="main"]'),
            liveCanvas: overlay.querySelector('canvas[data-role="live"]'),
            toolbar: overlay.querySelector('[data-role="toolbar"]'),
            panel: overlay.querySelector('[data-role="panel"]'),
            // 颜色轮 (Material: Hue bar + S/B field)
            cwHueBar: overlay.querySelector('[data-role="cw-hue-bar"]'),
            cwHueThumb: overlay.querySelector('[data-role="cw-hue-thumb"]'),
            cwSBField: overlay.querySelector('[data-role="cw-sb-field"]'),
            cwSBDot: overlay.querySelector('[data-role="cw-sb-dot"]'),
            currentColorDot: overlay.querySelector('[data-role="current-color-dot"]'),
            colorHex: overlay.querySelector('[data-role="color-hex"]'),
            quickPalette: overlay.querySelector('[data-role="quick-palette"]'),
            // 滑块
            sizeSlider: overlay.querySelector('[data-role="size-slider"]'),
            sizeInput: overlay.querySelector('[data-role="size-input"]'),
            sizeValue: overlay.querySelector('[data-role="size-value"]'),
            opacitySlider: overlay.querySelector('[data-role="opacity-slider"]'),
            opacityInput: overlay.querySelector('[data-role="opacity-input"]'),
            opacityValue: overlay.querySelector('[data-role="opacity-value"]'),
            smoothSlider: overlay.querySelector('[data-role="smooth-slider"]'),
            smoothInput: overlay.querySelector('[data-role="smooth-input"]'),
            smoothValue: overlay.querySelector('[data-role="smooth-value"]'),
            hardnessSlider: overlay.querySelector('[data-role="hardness-slider"]'),
            hardnessInput: overlay.querySelector('[data-role="hardness-input"]'),
            hardnessValue: overlay.querySelector('[data-role="hardness-value"]'),
            // 开关
            pressureToggle: overlay.querySelector('[data-role="pressure-toggle"]'),
            // 画布设置
            bgPicker: overlay.querySelector('[data-role="bg-picker"]'),
            bgPreview: overlay.querySelector('[data-role="bg-color-preview"]'),
            bgHex: overlay.querySelector('[data-role="bg-hex"]'),
            bgPickerPopover: overlay.querySelector('[data-role="bg-picker-popover"]'),
            bgCwHueBar: overlay.querySelector('[data-role="bg-cw-hue-bar"]'),
            bgCwHueThumb: overlay.querySelector('[data-role="bg-cw-hue-thumb"]'),
            bgCwSBField: overlay.querySelector('[data-role="bg-cw-sb-field"]'),
            bgCwSBDot: overlay.querySelector('[data-role="bg-cw-sb-dot"]'),
            bgPickerPreview: overlay.querySelector('[data-role="bg-picker-preview"]'),
            bgPickerClose: overlay.querySelector('[data-role="bg-picker-close"]'),
            canvasW: overlay.querySelector('[data-role="canvas-w"]'),
            canvasH: overlay.querySelector('[data-role="canvas-h"]'),
            canvasInfo: overlay.querySelector('[data-role="canvas-info"]'),
            // 状态栏
            statusCursor: overlay.querySelector('[data-role="status-cursor"]'),
            statusPressure: overlay.querySelector('[data-role="status-pressure"]'),
            statusStrokes: overlay.querySelector('[data-role="status-strokes"]'),
            statusZoom: overlay.querySelector('[data-role="status-zoom"]'),
            pressureBarFill: overlay.querySelector('[data-role="pressure-bar-fill"]'),
            // HUD / 光标
            brushCursor: overlay.querySelector('[data-role="brush-cursor"]'),
            brushHardnessPreview: overlay.querySelector('[data-role="brush-hardness-preview"]'),
            hud: overlay.querySelector('[data-role="hud"]'),
            hudValue: overlay.querySelector('[data-role="hud-value"]'),
            hudPreview: overlay.querySelector('[data-role="hud-preview"]'),
            // 名称
            nameLabel: overlay.querySelector('[data-role="name"]'),
            // 选项卡与无颜色按钮
            colorNoneBtn: overlay.querySelector('[data-role="color-none"]'),
            colorTabs: overlay.querySelector('.sketch-color-tabs'),
            tabStrokeDot: overlay.querySelector('[data-role="tab-stroke-dot"]'),
            tabFillDot: overlay.querySelector('[data-role="tab-fill-dot"]'),
            // 裁剪系统
            cropOverlay: overlay.querySelector('[data-role="crop-overlay"]'),
            cropBox: overlay.querySelector('[data-role="crop-box"]'),
            maskTop: overlay.querySelector('.mask-top'),
            maskBottom: overlay.querySelector('.mask-bottom'),
            maskLeft: overlay.querySelector('.mask-left'),
            maskRight: overlay.querySelector('.mask-right'),
            cropSvgMask: overlay.querySelector('[data-role="crop-svg-mask"]'),
            cropSvgMaskPath: overlay.querySelector('[data-role="crop-svg-mask"] path'),
            cropHud: overlay.querySelector('[data-role="crop-hud"]'),
            cropHudSize: overlay.querySelector('[data-role="crop-hud-size"]'),
            cropHudAngle: overlay.querySelector('[data-role="crop-hud-angle"]'),
            cropHudAngleVal: overlay.querySelector('[data-role="crop-hud-angle-val"]'),
            cropRatioSelect: overlay.querySelector('[data-role="crop-ratio-select"]'),
            cropMenu: overlay.querySelector('[data-role="crop-menu"]'),
            cropRotPanel: overlay.querySelector('[data-role="crop-rotate-panel"]'),
            cropRotSlider: overlay.querySelector('[data-role="crop-rotate-slider"]'),
            cropRotBadge: overlay.querySelector('[data-role="crop-rotate-badge"]')
        };

        // 填充快捷色板
        COLOR_PALETTE.forEach(c => {
            const sw = document.createElement('div');
            sw.className = 'sketch-quick-swatch';
            sw.dataset.color = c;
            sw.style.background = c;
            sw.title = c;
            sw.addEventListener('click', () => setColor(c));
            dom.quickPalette.appendChild(sw);
        });

        // 初始化颜色轮 UI
        updatePickerUI();

        bindEvents();
        return dom;
    }

    // ================================================================
    //  Material 色环 — Hue 滑条 + S/B 矩形 (纯 CSS 渐变，无 Canvas)
    //  模型: HSB (Hue-Saturation-Brightness)
    // ================================================================

    // HSB 三通道缓存（交互期间保持自洽，外部 setColor 时从 hex 同步）
    let _hue = 0, _sat = 1, _bri = 0.5;
    let _bgHue = 0, _bgSat = 0, _bgBri = 1;
    let _pickerDragging = false;
    let _bgPickerDragging = false;
    let _bgPickerTarget = null;

    // ---- HSV/HSB 颜色转换 ----
    function hsvToRgb(h, s, v) {
        h = ((h % 360) + 360) % 360;
        s = clamp(s, 0, 1); v = clamp(v, 0, 1);
        const c = v * s;
        const x = c * (1 - Math.abs((h / 60) % 2 - 1));
        const m = v - c;
        let r, g, b;
        if (h < 60)      { r = c; g = x; b = 0; }
        else if (h < 120) { r = x; g = c; b = 0; }
        else if (h < 180) { r = 0; g = c; b = x; }
        else if (h < 240) { r = 0; g = x; b = c; }
        else if (h < 300) { r = x; g = 0; b = c; }
        else              { r = c; g = 0; b = x; }
        return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
    }

    function rgbToHsv(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const d = max - min;
        let h = 0;
        const s = max === 0 ? 0 : d / max;
        const v = max;
        if (d !== 0) {
            if (max === r)      h = ((g - b) / d) % 6;
            else if (max === g) h = (b - r) / d + 2;
            else                h = (r - g) / d + 4;
            h = (h * 60 + 360) % 360;
        }
        return { h, s, v };
    }

    function hsvToHex(h, s, v) {
        const [r, g, b] = hsvToRgb(h, s, v);
        return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
    }

    function hexToHsv(hex) {
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        return rgbToHsv(r, g, b);
    }

    // ---- 从当前 HSB 计算颜色并推送到 padState ----
    function pickerCommit() {
        const hex = hsvToHex(_hue, _sat, _bri);
        if (!isHex(hex)) return;
        const lowerColor = hex.toLowerCase();
        
        if (padState.activeColorTarget === 'stroke') {
            padState.strokeColor = lowerColor;
            padState.strokeEnabled = true;
        } else {
            padState.fillColor = lowerColor;
            padState.fillEnabled = true;
        }
        padState.color = lowerColor;

        updateColorUI();
        updateBrushCursor();
    }

    // ---- 更新 Hue 滑条 UI ----
    function updateHueUI() {
        const pct = (_hue / 360) * 100;
        dom.cwHueThumb.style.left = pct + '%';
        // 同步 S/B 矩形底色渐变（白 → 当前色相纯色）
        const pure = hsvToHex(_hue, 1, 1);
        dom.cwSBField.style.background = 'linear-gradient(to right, #fff, ' + pure + ')';
    }

    // ---- 更新 S/B 矩形 UI ----
    function updateSBUI() {
        dom.cwSBDot.style.left = (_sat * 100) + '%';
        dom.cwSBDot.style.top = ((1 - _bri) * 100) + '%';
    }

    // ---- 统一更新 picker 全部 UI ----
    function updatePickerUI() {
        updateHueUI();
        updateSBUI();
    }

    // ---- 从外部 hex 同步 HSB 三通道 ----
    function syncHsvFromColor() {
        const activeColor = padState.activeColorTarget === 'stroke' ? padState.strokeColor : padState.fillColor;
        const hsv = hexToHsv(activeColor || '#000000');
        _hue = hsv.h;
        _sat = hsv.s;
        _bri = hsv.v;
    }

    // ---- Hue 滑条交互 ----
    function hueFromEvent(e) {
        const rect = dom.cwHueBar.getBoundingClientRect();
        return clamp((e.clientX - rect.left) / rect.width, 0, 1) * 360;
    }

    function onHueBarDown(e) {
        e.preventDefault();
        _pickerDragging = true;
        _hue = hueFromEvent(e);
        updateHueUI();
        pickerCommit();
        updateSBUI();
        try { dom.cwHueBar.setPointerCapture(e.pointerId); } catch (_) {}
    }

    function onHueBarMove(e) {
        if (!_pickerDragging) return;
        _hue = hueFromEvent(e);
        updateHueUI();
        pickerCommit();
        updateSBUI();
    }

    function onHueBarUp(e) {
        if (!_pickerDragging) return;
        _pickerDragging = false;
        try { dom.cwHueBar.releasePointerCapture(e.pointerId); } catch (_) {}
        savePrefs();
    }

    // ---- S/B 矩形交互 ----
    function sbFromEvent(e) {
        const rect = dom.cwSBField.getBoundingClientRect();
        return {
            s: clamp((e.clientX - rect.left) / rect.width, 0, 1),
            b: 1 - clamp((e.clientY - rect.top) / rect.height, 0, 1),
        };
    }

    function onSBFieldDown(e) {
        e.preventDefault();
        _pickerDragging = true;
        const sb = sbFromEvent(e);
        _sat = sb.s; _bri = sb.b;
        updateSBUI();
        pickerCommit();
        try { dom.cwSBField.setPointerCapture(e.pointerId); } catch (_) {}
    }

    function onSBFieldMove(e) {
        if (!_pickerDragging) return;
        const sb = sbFromEvent(e);
        _sat = sb.s; _bri = sb.b;
        updateSBUI();
        pickerCommit();
    }

    function onSBFieldUp(e) {
        if (!_pickerDragging) return;
        _pickerDragging = false;
        try { dom.cwSBField.releasePointerCapture(e.pointerId); } catch (_) {}
        savePrefs();
    }

    function syncBgHsvFromColor() {
        const hsv = hexToHsv(padState.bgColor || '#ffffff');
        _bgHue = hsv.h;
        _bgSat = hsv.s;
        _bgBri = hsv.v;
    }

    function updateBgPickerUI() {
        if (!dom || !dom.bgCwHueThumb || !dom.bgCwSBField || !dom.bgCwSBDot) return;
        dom.bgCwHueThumb.style.left = ((_bgHue / 360) * 100) + '%';
        dom.bgCwSBField.style.background = 'linear-gradient(to right, #fff, ' + hsvToHex(_bgHue, 1, 1) + ')';
        dom.bgCwSBDot.style.left = (_bgSat * 100) + '%';
        dom.bgCwSBDot.style.top = ((1 - _bgBri) * 100) + '%';
        const hex = hsvToHex(_bgHue, _bgSat, _bgBri);
        if (dom.bgPickerPreview) dom.bgPickerPreview.style.background = hex;
    }

    function commitBgPicker() {
        const hex = hsvToHex(_bgHue, _bgSat, _bgBri);
        setBgColor(hex);
        updateBgPickerUI();
    }

    function toggleBgPicker(show) {
        if (!dom || !dom.bgPickerPopover) return;
        if (show) {
            syncBgHsvFromColor();
            updateBgPickerUI();
        }
        dom.bgPickerPopover.classList.toggle('show', !!show);
    }

    function bgHueFromEvent(e) {
        const rect = dom.bgCwHueBar.getBoundingClientRect();
        return clamp((e.clientX - rect.left) / rect.width, 0, 1) * 360;
    }

    function bgSBFromEvent(e) {
        const rect = dom.bgCwSBField.getBoundingClientRect();
        return {
            s: clamp((e.clientX - rect.left) / rect.width, 0, 1),
            b: 1 - clamp((e.clientY - rect.top) / rect.height, 0, 1)
        };
    }

    function onBgHueBarDown(e) {
        e.preventDefault();
        _bgPickerDragging = true;
        _bgPickerTarget = 'hue';
        _bgHue = bgHueFromEvent(e);
        commitBgPicker();
        try { dom.bgCwHueBar.setPointerCapture(e.pointerId); } catch (_) {}
    }

    function onBgHueBarMove(e) {
        if (!_bgPickerDragging || _bgPickerTarget !== 'hue') return;
        _bgHue = bgHueFromEvent(e);
        commitBgPicker();
    }

    function onBgHueBarUp(e) {
        if (!_bgPickerDragging || _bgPickerTarget !== 'hue') return;
        _bgPickerDragging = false;
        _bgPickerTarget = null;
        try { dom.bgCwHueBar.releasePointerCapture(e.pointerId); } catch (_) {}
    }

    function onBgSBFieldDown(e) {
        e.preventDefault();
        _bgPickerDragging = true;
        _bgPickerTarget = 'sb';
        const sb = bgSBFromEvent(e);
        _bgSat = sb.s; _bgBri = sb.b;
        commitBgPicker();
        try { dom.bgCwSBField.setPointerCapture(e.pointerId); } catch (_) {}
    }

    function onBgSBFieldMove(e) {
        if (!_bgPickerDragging || _bgPickerTarget !== 'sb') return;
        const sb = bgSBFromEvent(e);
        _bgSat = sb.s; _bgBri = sb.b;
        commitBgPicker();
    }

    function onBgSBFieldUp(e) {
        if (!_bgPickerDragging || _bgPickerTarget !== 'sb') return;
        _bgPickerDragging = false;
        _bgPickerTarget = null;
        try { dom.bgCwSBField.releasePointerCapture(e.pointerId); } catch (_) {}
    }

    function updateRangeFill(slider) {
        if (!slider) return;
        const min = parseFloat(slider.min || '0');
        const max = parseFloat(slider.max || '100');
        const val = parseFloat(slider.value || '0');
        const pct = max > min ? clamp((val - min) / (max - min) * 100, 0, 100) : 0;
        slider.style.setProperty('--range-pct', pct + '%');
    }

    function updateAllRangeFills() {
        updateRangeFill(dom.sizeSlider);
        updateRangeFill(dom.opacitySlider);
        updateRangeFill(dom.smoothSlider);
        updateRangeFill(dom.hardnessSlider);
    }

    function applyWindowMode() {
        if (!dom || !dom.window) return;
        const isLarge = padState.windowMode === 'large';
        dom.window.classList.toggle('is-large', isLarge);
        if (dom.windowToggleBtn) {
            dom.windowToggleBtn.classList.toggle('is-large', isLarge);
            dom.windowToggleBtn.title = isLarge ? '还原窗口' : '放大窗口';
            dom.windowToggleBtn.setAttribute('aria-label', isLarge ? '还原窗口' : '放大窗口');
        }
        requestAnimationFrame(() => {
            applyCanvasViewport();
            updateBrushCursor();
            renderAll();
        });
    }

    function toggleWindowMode() {
        padState.windowMode = padState.windowMode === 'large' ? 'default' : 'large';
        applyWindowMode();
        savePrefs();
    }

    // ----- 事件绑定 -----
    function bindEvents() {
        // 操作按钮；点击遮罩空白走关闭流程（有未保存修改时弹出自定义确认）
        dom.overlay.addEventListener('click', (e) => {
            if (e.target === dom.overlay) { requestClosePad(); return; }
            const btn = e.target.closest('[data-action]');
            if (!btn) return;
            const action = btn.dataset.action;
            if (action === 'save') { saveAndClose(); return; }
            if (action === 'close') { requestClosePad(); return; }
            if (action === 'toggle-window') { toggleWindowMode(); return; }
            if (action === 'unsaved-save') { hideUnsavedModal(); saveAndClose(); return; }
            if (action === 'unsaved-discard') { hideUnsavedModal(); closePad(false); return; }
            if (action === 'unsaved-cancel') { hideUnsavedModal(); return; }
            if (action === 'undo') { undo(); return; }
            if (action === 'redo') { redo(); return; }
            if (action === 'clear') { clearCanvas(); return; }
            if (action === 'export') { exportPng(); return; }
            if (action === 'crop-apply') { applyCrop(); return; }
            if (action === 'crop-cancel') { cancelCrop(); return; }
            if (action === 'crop-reset') { resetCropBox(); return; }
            if (action === 'crop-rotate-ccw') { rotateCanvas90('ccw'); return; }
            if (action === 'crop-rotate-cw') { rotateCanvas90('cw'); return; }
            if (action === 'crop-flip-h') { flipCanvasHorizontal(); return; }
            if (action === 'crop-flip-v') { flipCanvasVertical(); return; }
            if (action === 'crop-angle-reset') { resetCropRotation(); return; }
            if (action === 'set-crop-rot-target') {
                const target = btn.dataset.target || 'image';
                setCropRotateTarget(target);
                return;
            }
            if (action === 'crop-angle-toggle-panel') {
                toggleCropRotatePanel();
                return;
            }
            if (action === 'crop-rot-panel-close') {
                if (dom.cropRotPanel) dom.cropRotPanel.classList.remove('show');
                return;
            }
            if (action === 'apply-rotate-image-only') {
                applyCropRotationToImage();
                return;
            }
        });
        dom.overlay.querySelector('.sketch-topbar-btn[data-action="close"]')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            requestClosePad();
        });

        // 裁剪比例与裁剪交互
        dom.cropRatioSelect?.addEventListener('change', (e) => {
            setCropRatio(e.target.value);
        });

        dom.cropBox?.addEventListener('dblclick', (e) => {
            e.preventDefault();
            e.stopPropagation();
            applyCrop();
        });

        // 自由旋转面板滑动条与步进
        if (dom.cropRotSlider) {
            dom.cropRotSlider.addEventListener('input', (e) => {
                const val = parseFloat(e.target.value) || 0;
                setCropRotationAngle(val);
            });
        }
        if (dom.cropRotPanel) {
            dom.cropRotPanel.addEventListener('click', (e) => {
                const stepBtn = e.target.closest('[data-rot-step]');
                if (stepBtn) {
                    const step = parseFloat(stepBtn.dataset.rotStep);
                    if (step === 0) {
                        setCropRotationAngle(0);
                    } else {
                        const current = padState.crop ? (padState.crop.rotation || 0) : 0;
                        setCropRotationAngle(Math.round((current + step) * 10) / 10);
                    }
                }
            });
        }

        if (dom.cropOverlay) {
            dom.cropOverlay.addEventListener('pointerdown', onCropPointerDown);
            dom.cropOverlay.addEventListener('pointermove', onCropPointerMove);
            dom.cropOverlay.addEventListener('pointerup', onCropPointerUp);
            dom.cropOverlay.addEventListener('pointercancel', onCropPointerUp);
            dom.cropOverlay.addEventListener('contextmenu', onCropContextMenu);
        }
        if (dom.stage) {
            dom.stage.addEventListener('pointerdown', (e) => {
                if (padState.tool === 'crop') onCropPointerDown(e);
            });
            dom.stage.addEventListener('pointermove', (e) => {
                if (padState.tool === 'crop') onCropPointerMove(e);
            });
            dom.stage.addEventListener('pointerup', (e) => {
                if (padState.tool === 'crop') onCropPointerUp(e);
            });
            dom.stage.addEventListener('pointercancel', (e) => {
                if (padState.tool === 'crop') onCropPointerUp(e);
            });
        }
        if (dom.cropMenu) {
            dom.cropMenu.addEventListener('click', onCropMenuItemClick);
        }
        document.addEventListener('pointerdown', (e) => {
            if (dom.cropMenu && !dom.cropMenu.contains(e.target)) {
                dom.cropMenu.style.display = 'none';
            }
            if (dom.cropRotPanel && dom.cropRotPanel.classList.contains('show')) {
                if (!dom.cropRotPanel.contains(e.target) && !e.target.closest('[data-action="crop-angle-toggle-panel"]')) {
                    dom.cropRotPanel.classList.remove('show');
                }
            }
        });
        window.addEventListener('pointermove', (e) => {
            if (padState.cropDragging) onCropPointerMove(e);
        }, true);
        window.addEventListener('pointerup', (e) => {
            if (padState.cropDragging) onCropPointerUp(e);
        }, true);

        // 左侧工具栏
        dom.toolbar.querySelectorAll('.sketch-tool-btn').forEach(btn => {
            btn.tabIndex = -1;
            btn.addEventListener('mousedown', (e) => e.preventDefault());
        });
        dom.toolbar.addEventListener('click', (e) => {
            const btn = e.target.closest('.sketch-tool-btn[data-tool]');
            if (!btn) return;
            setTool(btn.dataset.tool);
            if (typeof btn.blur === 'function') btn.blur();
            if (dom.liveCanvas && typeof dom.liveCanvas.focus === 'function') dom.liveCanvas.focus({ preventScroll: true });
        });


        // 颜色轮 (Hue bar + S/B field)
        dom.cwHueBar.addEventListener('pointerdown', onHueBarDown);
        dom.cwHueBar.addEventListener('pointermove', onHueBarMove);
        dom.cwHueBar.addEventListener('pointerup', onHueBarUp);
        dom.cwHueBar.addEventListener('pointercancel', onHueBarUp);
        dom.cwSBField.addEventListener('pointerdown', onSBFieldDown);
        dom.cwSBField.addEventListener('pointermove', onSBFieldMove);
        dom.cwSBField.addEventListener('pointerup', onSBFieldUp);
        dom.cwSBField.addEventListener('pointercancel', onSBFieldUp);

        // 颜色 Hex 输入
        dom.colorHex.addEventListener('change', () => {
            const v = dom.colorHex.value.trim();
            if (isHex(v)) {
                setColor(v);
            }
            else {
                const isStroke = padState.activeColorTarget === 'stroke';
                const activeEnabled = isStroke ? padState.strokeEnabled : padState.fillEnabled;
                dom.colorHex.value = activeEnabled ? padState.color.toUpperCase() : '';
            }
        });

        // 描边/填充选项卡切换
        dom.colorTabs.addEventListener('click', (e) => {
            const tab = e.target.closest('.sketch-color-tab');
            if (!tab) return;
            const target = tab.dataset.colorTarget;
            if (target === padState.activeColorTarget) return;
            padState.activeColorTarget = target;
            const isStroke = target === 'stroke';
            padState.color = isStroke ? padState.strokeColor : padState.fillColor;
            updateColorUI();
            updateBrushCursor();
        });

        // 无（透明）颜色按钮
        dom.colorNoneBtn.addEventListener('click', () => {
            const isStroke = padState.activeColorTarget === 'stroke';
            if (isStroke) {
                if (!padState.fillEnabled) {
                    if (typeof showToast === 'function') showToast('描边与填充必须至少保留一项');
                    return;
                }
                padState.strokeEnabled = !padState.strokeEnabled;
            } else {
                if (!padState.strokeEnabled) {
                    if (typeof showToast === 'function') showToast('描边与填充必须至少保留一项');
                    return;
                }
                padState.fillEnabled = !padState.fillEnabled;
            }
            updateColorUI();
            updateBrushCursor();
            savePrefs();
        });

        // 背景色：使用自定义 HSB 弹出拾色器，避免原生系统拾色器样式不统一
        dom.bgPicker.addEventListener('click', (e) => {
            e.preventDefault();
            toggleBgPicker(true);
        });
        dom.bgPickerClose.addEventListener('click', () => toggleBgPicker(false));
        dom.bgCwHueBar.addEventListener('pointerdown', onBgHueBarDown);
        dom.bgCwHueBar.addEventListener('pointermove', onBgHueBarMove);
        dom.bgCwHueBar.addEventListener('pointerup', onBgHueBarUp);
        dom.bgCwHueBar.addEventListener('pointercancel', onBgHueBarUp);
        dom.bgCwSBField.addEventListener('pointerdown', onBgSBFieldDown);
        dom.bgCwSBField.addEventListener('pointermove', onBgSBFieldMove);
        dom.bgCwSBField.addEventListener('pointerup', onBgSBFieldUp);
        dom.bgCwSBField.addEventListener('pointercancel', onBgSBFieldUp);
        dom.bgHex.addEventListener('change', () => {
            const v = dom.bgHex.value.trim();
            if (isHex(v)) setBgColor(v);
            else dom.bgHex.value = padState.bgColor.toUpperCase();
        });

        // 笔刷大小
        const onSize = (val) => {
            const v = normalizeBrushSize(val, padState.size || 8);
            padState.size = v;
            syncSizeUI();
            updateBrushCursor();
            savePrefs();
        };
        dom.sizeSlider.addEventListener('input', (e) => onSize(e.target.value));
        dom.sizeInput.addEventListener('change', (e) => onSize(e.target.value));

        // 不透明度
        const onOpacity = (val) => {
            const v = clamp(parseInt(val, 10) || 5, 5, 100);
            padState.opacity = v / 100;
            dom.opacitySlider.value = v;
            dom.opacityInput.value = v;
            dom.opacityValue.textContent = v + '%';
            updateRangeFill(dom.opacitySlider);
            savePrefs();
        };
        dom.opacitySlider.addEventListener('input', (e) => onOpacity(e.target.value));
        dom.opacityInput.addEventListener('change', (e) => onOpacity(e.target.value));

        // 平滑
        const onSmooth = (val) => {
            const v = clamp(parseInt(val, 10) || 0, 0, 100);
            padState.smoothing = v;
            dom.smoothSlider.value = v;
            dom.smoothInput.value = v;
            dom.smoothValue.textContent = v;
            updateRangeFill(dom.smoothSlider);
            savePrefs();
        };
        dom.smoothSlider.addEventListener('input', (e) => onSmooth(e.target.value));
        dom.smoothInput.addEventListener('change', (e) => onSmooth(e.target.value));

        // 画笔硬度（仅 brush 使用；pencil 固定硬边）
        const onHardness = (val) => {
            const v = clamp(parseInt(val, 10) || 0, 0, 100);
            padState.hardness = v / 100;
            dom.hardnessSlider.value = v;
            dom.hardnessInput.value = v;
            dom.hardnessValue.textContent = v + '%';
            updateRangeFill(dom.hardnessSlider);
            updateHudPreview();
            savePrefs();
        };
        dom.hardnessSlider.addEventListener('input', (e) => onHardness(e.target.value));
        dom.hardnessInput.addEventListener('change', (e) => onHardness(e.target.value));

        // 压感开关
        dom.pressureToggle.addEventListener('click', () => {
            padState.usePressure = !padState.usePressure;
            dom.pressureToggle.classList.toggle('active', padState.usePressure);
            savePrefs();
        });

        // 画布尺寸
        dom.canvasW.addEventListener('change', () => updateCanvasSize());
        dom.canvasH.addEventListener('change', () => updateCanvasSize());

        // 名称编辑
        dom.nameLabel.addEventListener('click', () => {
            dom.nameLabel.contentEditable = 'true';
            dom.nameLabel.classList.add('editing');
            dom.nameLabel.focus();
            const range = document.createRange();
            range.selectNodeContents(dom.nameLabel);
            const sel = window.getSelection();
            if (sel) { sel.removeAllRanges(); sel.addRange(range); }
        });
        dom.nameLabel.addEventListener('blur', () => commitName());
        dom.nameLabel.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); dom.nameLabel.blur(); }
            if (e.key === 'Escape') { e.preventDefault(); dom.nameLabel.textContent = padState.title || '草图'; dom.nameLabel.blur(); }
        });

        // 画布输入：PointerEvents
        const live = dom.liveCanvas;
        live.addEventListener('pointerdown', onPointerDown);
        live.addEventListener('pointermove', onPointerMove);
        live.addEventListener('pointerup', onPointerUp);
        live.addEventListener('pointercancel', onPointerUp);
        live.addEventListener('pointerleave', onPointerLeave);
        live.addEventListener('contextmenu', onSketchContextMenu);
        dom.overlay.addEventListener('contextmenu', onSketchContextMenu);
        // capture 阶段只需在 window 上拦一道即可覆盖整棵文档树，
        // 同时挂 window + document 会让同一次右键重复进入处理函数
        window.addEventListener('contextmenu', onSketchContextMenu, true);
        window.addEventListener('pointerdown', onSketchPointerFirewall, true);
        window.addEventListener('pointerup', onSketchPointerFirewall, true);
        window.addEventListener('mousedown', onSketchPointerFirewall, true);
        window.addEventListener('mouseup', onSketchPointerFirewall, true);
        window.addEventListener('auxclick', onSketchPointerFirewall, true);
        // 光标跟踪
        live.addEventListener('pointermove', updateBrushCursorPos);
        live.addEventListener('pointerenter', () => updateBrushCursorVisibility(true));
        live.addEventListener('pointerleave', () => updateBrushCursorVisibility(false));

        // 滚轮缩放：在 window capture 阶段全局精准调度画板与裁剪视图缩放，彻底杜绝穿透与子元素吞噬
        window.addEventListener('wheel', onSketchWheelFirewall, { capture: true, passive: false });

        // 全局键盘：capture 阶段建立草图画板快捷键防火墙，避免主画布先消费 Ctrl+Z / Ctrl+Y 等快捷键
        window.addEventListener('keydown', onKeydown, true);
        window.addEventListener('keyup', onKeyup, true);
        document.addEventListener('keydown', onKeydown, true);
        document.addEventListener('keyup', onKeyup, true);
    }

    // ----- 笔刷光标环 -----
    function getCanvasScale() {
        if (!dom || !dom.mainCanvas) return 1;
        return dom.mainCanvas.getBoundingClientRect().width / padState.canvasW;
    }

    function smoothstep(edge0, edge1, x) {
        if (Math.abs(edge1 - edge0) < 0.0001) return x < edge0 ? 0 : 1;
        const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
        return t * t * (3 - 2 * t);
    }

    function brushTipAlpha(radiusRatio, hardness) {
        const q = clamp(radiusRatio, 0, 1);
        const hard = clamp(typeof hardness === 'number' ? hardness : 0.8, 0, 1);
        if (hard >= 0.995) return 1 - smoothstep(0.985, 1, q);
        // 设计软件式画笔遮罩：hardness 是不透明核心半径的比例。
        // 0%：中心仍为 100%，但更快衰减到柔边；100%：接近硬边，只保留极窄抗锯齿过渡。
        const t = clamp((q - hard) / Math.max(0.0001, 1 - hard), 0, 1);
        const featherT = Math.pow(t, 0.8);
        return 1 - smoothstep(0, 1, featherT);
    }

    function updateBrushCursor() {
        if (!dom || !dom.brushCursor) return;
        const canvasScale = getCanvasScale();
        const displaySize = padState.size * canvasScale;
        const pxSize = Math.round(Math.max(4, Math.min(BRUSH_CURSOR_DISPLAY_MAX, displaySize)));

        dom.brushCursor.style.width = pxSize + 'px';
        dom.brushCursor.style.height = pxSize + 'px';

        // 颜色
        const isErase = padState.tool === 'eraser';
        const color = isErase ? '#ffffff' : padState.color;
        dom.brushCursor.style.setProperty('--cursor-color', color);
        if (padState.showHardnessPreview && !isErase) {
            dom.brushCursor.style.setProperty('--cursor-color-bg', 'transparent');
            drawBrushHardnessPreview(pxSize);
        } else {
            dom.brushCursor.style.setProperty('--cursor-color-bg', isErase ? 'rgba(255,255,255,0.15)' : hexToRgba(color, 0.12));
            clearBrushHardnessPreview();
        }

        const showAdjustGuide = padState.hudActive && padState.hudType === 'brushAdjust';

        // 十字准星：普通绘画只在小笔刷显示；HUD 调参时强制显示，方便看中心点和半径。
        const crossOpacity = showAdjustGuide ? 0.92 : (pxSize < 40 ? 0.55 : 0);
        const crossEls = dom.brushCursor.querySelectorAll('.crosshair-h, .crosshair-v');
        crossEls.forEach(el => { el.style.opacity = crossOpacity; });

        // 内部点：HUD 调参时也强制显示。
        const inner = dom.brushCursor.querySelector('.sketch-brush-cursor-inner');
        if (inner) inner.style.opacity = showAdjustGuide || pxSize < 20 ? '1' : '0';
    }

    function drawBrushHardnessPreview(pxSize) {
        if (!dom || !dom.brushHardnessPreview) return;
        const cv = dom.brushHardnessPreview;
        const size = Math.max(8, Math.ceil(pxSize));
        const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1, 1536 / size));
        const pixelSize = Math.max(8, Math.ceil(size * dpr));
        if (cv.width !== pixelSize || cv.height !== pixelSize) {
            cv.width = pixelSize;
            cv.height = pixelSize;
        }
        cv.style.width = size + 'px';
        cv.style.height = size + 'px';
        const ctx = cv.getContext('2d');
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const tip = getBrushTipMask(size, padState.hardness, dpr);
        const previewColor = getSketchThemeColor('--danger') || padState.color || '#000000';
        const colored = getColoredBrushTip(tip, previewColor);
        const srcSize = tip.size * tip.dpr;
        const srcX = (colored.width - srcSize) / 2;
        const srcY = (colored.height - srcSize) / 2;
        // tip mask 内部带 padding；预览时裁掉 padding，只把真实笔刷直径居中铺满圆圈。
        ctx.drawImage(colored, srcX, srcY, srcSize, srcSize, 0, 0, pixelSize, pixelSize);
        const cx = pixelSize / 2;
        const cy = pixelSize / 2;
        const r = Math.max(0.5, pixelSize / 2 - 1);
        ctx.lineWidth = Math.max(1, dpr);
        ctx.strokeStyle = 'rgba(255,255,255,0.86)';
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = Math.max(1, dpr * 0.75);
        ctx.strokeStyle = 'rgba(0,0,0,0.72)';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0.5, r - ctx.lineWidth), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    function clearBrushHardnessPreview() {
        if (!dom || !dom.brushHardnessPreview) return;
        const cv = dom.brushHardnessPreview;
        const ctx = cv.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, cv.width || 1, cv.height || 1);
    }

    function hexToRgba(hex, alpha) {
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        return `rgba(${r},${g},${b},${alpha})`;
    }

    function getSketchThemeColor(name) {
        const rootValue = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        if (rootValue) return rootValue;
        return dom && dom.overlay ? getComputedStyle(dom.overlay).getPropertyValue(name).trim() : '';
    }

    function hexToRgb(hex) {
        if (!isHex(hex)) return { r: 0, g: 0, b: 0 };
        return {
            r: parseInt(hex.slice(1, 3), 16),
            g: parseInt(hex.slice(3, 5), 16),
            b: parseInt(hex.slice(5, 7), 16)
        };
    }

    function updateBrushCursorPos(e) {
        if (!dom || !dom.brushCursor) return;
        if (padState.hudActive && padState.hudType === 'brushAdjust') {
            dom.brushCursor.style.left = padState.hudCursorX + 'px';
            dom.brushCursor.style.top = padState.hudCursorY + 'px';
            return;
        }
        dom.brushCursor.style.left = e.clientX + 'px';
        dom.brushCursor.style.top = e.clientY + 'px';
    }

    function updateBrushCursorVisibility(visible) {
        if (!dom || !dom.brushCursor) return;
        if (!visible) {
            dom.brushCursor.classList.remove('visible');
            return;
        }
        // 仅画笔类与形状类工具显示光标环
        if (['brush', 'pencil', 'marker', 'eraser', 'line', 'rect', 'ellipse'].includes(padState.tool)) {
            dom.brushCursor.classList.add('visible');
        } else {
            dom.brushCursor.classList.remove('visible');
        }
    }

    function syncSizeUI() {
        if (!dom) return;
        const size = normalizeBrushSize(padState.size, 8);
        padState.size = size;
        dom.sizeSlider.min = BRUSH_SIZE_MIN;
        dom.sizeSlider.max = BRUSH_SIZE_SLIDER_MAX;
        dom.sizeInput.min = BRUSH_SIZE_MIN;
        dom.sizeInput.max = BRUSH_SIZE_MAX;
        dom.sizeSlider.value = clamp(size, BRUSH_SIZE_MIN, BRUSH_SIZE_SLIDER_MAX);
        dom.sizeInput.value = size;
        dom.sizeValue.textContent = size + ' px';
        updateRangeFill(dom.sizeSlider);
    }

    function syncBrushParamUI() {
        if (!dom) return;
        syncSizeUI();
        const hardPct = Math.round(padState.hardness * 100);
        dom.hardnessSlider.value = hardPct;
        dom.hardnessInput.value = hardPct;
        dom.hardnessValue.textContent = hardPct + '%';
        updateRangeFill(dom.hardnessSlider);
    }

    function updateHudPreview() {
        if (!dom || !dom.hudPreview) return;
        const size = Math.max(6, Math.min(42, padState.size * 0.6));
        dom.hudPreview.style.width = size + 'px';
        dom.hudPreview.style.height = size + 'px';
        dom.hudPreview.style.opacity = padState.opacity;
        const hard = clamp(padState.hardness, 0, 1);
        const inner = Math.round(hard * 78);
        dom.hudPreview.style.background = `radial-gradient(circle, var(--sk-accent-dim) 0 ${inner}%, color-mix(in srgb, var(--sk-accent-dim) 30%, transparent) 88%, transparent 100%)`;
    }

    // ----- HUD 交互（Alt + 拖拽）-----
    function startHud(e, type) {
        padState.hudActive = true;
        padState.hudType = type;
        padState.hudStartX = e.clientX;
        padState.hudStartY = e.clientY;
        padState.hudCursorX = e.clientX;
        padState.hudCursorY = e.clientY;
        if (type === 'size') {
            padState.hudStartValue = padState.size;
            dom.hud.querySelector('.sketch-hud-label').textContent = '笔刷大小';
            dom.hudValue.textContent = padState.size;
        } else if (type === 'hardness') {
            padState.hudStartValue = Math.round(padState.hardness * 100);
            dom.hud.querySelector('.sketch-hud-label').textContent = '画笔硬度';
            dom.hudValue.textContent = padState.hudStartValue + '%';
        } else if (type === 'brushAdjust') {
            padState.hudStartSize = padState.size;
            padState.hudStartHardness = Math.round(padState.hardness * 100);
        } else if (type === 'opacity') {
            padState.hudStartValue = Math.round(padState.opacity * 100);
            dom.hud.querySelector('.sketch-hud-label').textContent = '不透明度';
            dom.hudValue.textContent = padState.hudStartValue + '%';
        }
        updateHudPreview();
        if (type === 'brushAdjust') {
            dom.hud.classList.remove('show');
            padState.showHardnessPreview = true;
            dom.overlay.classList.add('sketch-show-system-cursor');
            dom.brushCursor.style.left = padState.hudCursorX + 'px';
            dom.brushCursor.style.top = padState.hudCursorY + 'px';
            updateBrushCursor();
            updateBrushCursorVisibility(true);
        } else {
            dom.hud.classList.add('show');
            dom.hud.style.left = e.clientX + 'px';
            dom.hud.style.top = (e.clientY - 60) + 'px';
            dom.brushCursor.classList.remove('visible');
        }
        try { dom.liveCanvas.setPointerCapture(e.pointerId); } catch (_) {}
    }

    function updateHud(e) {
        if (!padState.hudActive) return;
        const dx = e.clientX - padState.hudStartX;
        const dy = e.clientY - padState.hudStartY;

        if (padState.hudType === 'size') {
            const delta = Math.round(dx * 0.4);
            const newSize = clamp(padState.hudStartValue + delta, BRUSH_SIZE_MIN, BRUSH_SIZE_MAX);
            padState.size = newSize;
            dom.hudValue.textContent = newSize;
        } else if (padState.hudType === 'hardness') {
            const delta = Math.round(dy * -0.45);
            const newHardness = clamp(padState.hudStartValue + delta, 0, 100);
            padState.hardness = newHardness / 100;
            dom.hudValue.textContent = newHardness + '%';
        } else if (padState.hudType === 'brushAdjust') {
            const sizeDelta = Math.round(dx * 0.4);
            const hardDelta = Math.round(dy * 0.45);
            const newSize = clamp(padState.hudStartSize + sizeDelta, BRUSH_SIZE_MIN, BRUSH_SIZE_MAX);
            const newHardness = clamp(padState.hudStartHardness + hardDelta, 0, 100);
            padState.size = newSize;
            padState.hardness = newHardness / 100;
            padState.showHardnessPreview = true;
            syncBrushParamUI();
            if (padState.hudType === 'brushAdjust') {
                dom.brushCursor.style.left = padState.hudCursorX + 'px';
                dom.brushCursor.style.top = padState.hudCursorY + 'px';
            } else {
                updateBrushCursorPos(e);
            }
            updateBrushCursor();
            updateBrushCursorVisibility(true);
        } else if (padState.hudType === 'opacity') {
            const delta = Math.round(dy * -0.4);
            const newOpacity = clamp(padState.hudStartValue + delta, 5, 100);
            padState.opacity = newOpacity / 100;
            dom.hudValue.textContent = newOpacity + '%';
            dom.hudPreview.style.opacity = newOpacity / 100;
        }
        updateHudPreview();

        if (padState.hudType !== 'brushAdjust') {
            dom.hud.style.left = e.clientX + 'px';
            dom.hud.style.top = (e.clientY - 60) + 'px';
        }
    }

    function endHud() {
        if (!padState.hudActive) return;
        padState.hudActive = false;
        dom.hud.classList.remove('show');
        padState.showHardnessPreview = false;
        if (dom.overlay) dom.overlay.classList.remove('sketch-show-system-cursor');
        updateBrushCursor();
        updateBrushCursorVisibility(true);
        // 同步 UI
        syncSizeUI();
        const opPct = Math.round(padState.opacity * 100);
        dom.opacitySlider.value = opPct;
        dom.opacityInput.value = opPct;
        dom.opacityValue.textContent = opPct + '%';
        const hardPct = Math.round(padState.hardness * 100);
        dom.hardnessSlider.value = hardPct;
        dom.hardnessInput.value = hardPct;
        dom.hardnessValue.textContent = hardPct + '%';
        updateAllRangeFills();
        updateHudPreview();
        savePrefs();
    }

    // ----- 名称提交 -----
    function commitName() {
        dom.nameLabel.contentEditable = 'false';
        dom.nameLabel.classList.remove('editing');
        const next = (dom.nameLabel.textContent || '').trim() || '草图';
        padState.title = next;
        dom.nameLabel.textContent = next;
    }

    // ----- 设置工具 -----
    function setTool(tool) {
        if (!TOOLS.includes(tool)) return;
        // 切换到辅助工具前记住当前绘画工具
        if (tool === 'picker' || tool === 'crop') {
            if (padState.tool !== 'picker' && padState.tool !== 'crop') padState._prevTool = padState.tool;
        } else {
            padState._prevTool = tool;
        }
        const prevTool = padState.tool;
        padState.tool = tool;
        dom.toolbar.querySelectorAll('.sketch-tool-btn[data-tool]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tool === tool);
        });
        dom.host.dataset.tool = tool;
        if (dom.overlay) dom.overlay.classList.toggle('sketch-tool-crop', tool === 'crop');
        if (tool === 'crop') {
            initCropBox();
        } else if (prevTool === 'crop') {
            if (dom.cropOverlay) dom.cropOverlay.style.display = '';
            dom.stage?.classList.remove('sketch-crop-rot-cursor');
            dom.cropOverlay?.classList.remove('sketch-crop-rot-cursor');
        }
        updateBrushCursor();
        updateBrushCursorVisibility(true);
        if (tool !== 'picker' && tool !== 'crop') savePrefs();
    }

    function updateColorUI() {
        if (!dom) return;
        const isStroke = padState.activeColorTarget === 'stroke';
        const activeColor = isStroke ? padState.strokeColor : padState.fillColor;
        const activeEnabled = isStroke ? padState.strokeEnabled : padState.fillEnabled;

        // 1. 更新选项卡的激活状态
        dom.colorTabs.querySelectorAll('.sketch-color-tab').forEach(tab => {
            tab.classList.toggle('active', tab.dataset.colorTarget === padState.activeColorTarget);
        });

        // 2. 更新小色圈背景与禁用标识
        if (dom.tabStrokeDot) {
            dom.tabStrokeDot.style.background = padState.strokeColor;
            dom.tabStrokeDot.classList.toggle('disabled', !padState.strokeEnabled);
        }
        if (dom.tabFillDot) {
            dom.tabFillDot.style.background = padState.fillColor;
            dom.tabFillDot.classList.toggle('disabled', !padState.fillEnabled);
        }

        // 3. 更新大色点和 Hex 输入框
        if (activeEnabled) {
            dom.currentColorDot.style.background = activeColor;
            dom.colorHex.value = activeColor.toUpperCase();
        } else {
            dom.currentColorDot.style.background = 'transparent';
            dom.colorHex.value = '';
        }

        // 4. 更新“无”按钮状态
        if (dom.colorNoneBtn) {
            dom.colorNoneBtn.classList.toggle('active', !activeEnabled);
        }

        // 5. 置灰禁用色轮与色板
        const wheelWrap = dom.overlay.querySelector('.sketch-color-wheel-wrap');
        if (wheelWrap) {
            wheelWrap.classList.toggle('disabled', !activeEnabled);
        }
        if (dom.quickPalette) {
            dom.quickPalette.classList.toggle('disabled', !activeEnabled);
        }

        // 6. 色板 Swatch 的激活态同步
        dom.quickPalette.querySelectorAll('.sketch-quick-swatch').forEach(sw => {
            const isMatch = activeEnabled && (sw.dataset.color || '').toLowerCase() === activeColor;
            sw.classList.toggle('active', isMatch);
        });

        // 同步 HSB，以便色轮能指到对的色值上（当有颜色且启用时）
        if (activeEnabled) {
            const hsv = hexToHsv(activeColor);
            _hue = hsv.h;
            _sat = hsv.s;
            _bri = hsv.v;
            updatePickerUI();
        }
    }

    function setColor(color) {
        if (!isHex(color)) return;
        const lowerColor = color.toLowerCase();
        if (padState.activeColorTarget === 'stroke') {
            padState.strokeColor = lowerColor;
            padState.strokeEnabled = true;
        } else {
            padState.fillColor = lowerColor;
            padState.fillEnabled = true;
        }
        padState.color = lowerColor;
        updateColorUI();
        updateBrushCursor();
        savePrefs();
    }

    function setBgColor(color) {
        if (!isHex(color)) return;
        padState.bgColor = color.toLowerCase();
        dom.bgHex.value = padState.bgColor.toUpperCase();
        if (dom.bgPreview) dom.bgPreview.style.background = padState.bgColor;
        if (dom.bgPickerPreview) dom.bgPickerPreview.style.background = padState.bgColor;
        renderAll();
    }

    // ----- 画布尺寸 -----
    function updateCanvasSize(skipRender) {
        const w = clamp(parseInt(dom.canvasW.value, 10) || padState.canvasW, 64, 8192);
        const h = clamp(parseInt(dom.canvasH.value, 10) || padState.canvasH, 64, 8192);
        padState.canvasW = w;
        padState.canvasH = h;
        dom.canvasW.value = w;
        dom.canvasH.value = h;
        if (dom.canvasInfo) dom.canvasInfo.textContent = w + ' × ' + h;
        if (!skipRender) {
            applyCanvasViewport();
            updateBrushCursor();
            renderAll();
        }
    }

    function applyCanvasViewport() {
        const stageW = dom.stage.clientWidth;
        const stageH = dom.stage.clientHeight;
        if (stageW <= 0 || stageH <= 0) return;
        const margin = 24;
        const availW = Math.max(64, stageW - margin * 2);
        const availH = Math.max(64, stageH - margin * 2);
        const baseScale = Math.min(availW / padState.canvasW, availH / padState.canvasH);
        padState.baseScale = baseScale;
        // host 的布局尺寸永远只表示“适配舞台”的基础尺寸；用户缩放只走 CSS 等比 scale，
        // 避免反复改宽高参与 flex 布局导致画布比例看起来被拉伸/变形。
        dom.host.style.width = (padState.canvasW * baseScale) + 'px';
        dom.host.style.height = (padState.canvasH * baseScale) + 'px';
        constrainViewOffset();
        applyHostTransform();
        const dpr = window.devicePixelRatio || 1;
        const pixelW = Math.round(padState.canvasW * Math.min(2, dpr));
        const pixelH = Math.round(padState.canvasH * Math.min(2, dpr));
        [dom.mainCanvas, dom.liveCanvas].forEach(cv => {
            if (cv.width !== pixelW || cv.height !== pixelH) {
                cv.width = pixelW;
                cv.height = pixelH;
            }
        });
        const effectiveZoom = baseScale * padState.viewZoom;
        const pixelView = effectiveZoom >= 4;
        dom.host.classList.toggle('pixel-view', pixelView);
        [dom.mainCanvas, dom.liveCanvas].forEach(cv => {
            cv.style.imageRendering = pixelView ? 'pixelated' : 'auto';
        });
        dom.statusZoom.textContent = Math.round(padState.viewZoom * 100) + '%';
        updateBrushCursor();
        if (padState.tool === 'crop') updateCropUI();
    }

    // ----- 渲染（核心绘制引擎，保持不变）-----
    function clearCanvasContext(ctx, w, h, fillColor) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, w, h);
        if (fillColor) {
            ctx.fillStyle = fillColor;
            ctx.fillRect(0, 0, w, h);
        }
        ctx.restore();
    }

    function ensurePaintLayerCanvas(width, height) {
        if (!paintLayerCanvas) paintLayerCanvas = document.createElement('canvas');
        if (paintLayerCanvas.width !== width || paintLayerCanvas.height !== height) {
            paintLayerCanvas.width = width;
            paintLayerCanvas.height = height;
        }
        return paintLayerCanvas;
    }

    // 半透明笔触需要先画进离屏层再整体合成，避免同一笔内部自相叠加加深。
    // 该离屏层全局复用一张：此前每次 drawStroke 都新建全尺寸 canvas，
    // renderAll 重绘 N 条半透明笔触就会瞬时产生 N 张等尺寸位图。
    function acquireStrokeBlendCanvas(width, height) {
        if (!strokeBlendCanvas) strokeBlendCanvas = document.createElement('canvas');
        if (strokeBlendCanvas.width !== width || strokeBlendCanvas.height !== height) {
            strokeBlendCanvas.width = width;
            strokeBlendCanvas.height = height;
        } else {
            const ctx = strokeBlendCanvas.getContext('2d');
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, width, height);
            ctx.restore();
        }
        return strokeBlendCanvas;
    }

    function getPaintLayerContext() {
        if (!dom || !dom.mainCanvas) return null;
        const layer = ensurePaintLayerCanvas(dom.mainCanvas.width, dom.mainCanvas.height);
        return layer.getContext('2d');
    }

    function clearPaintLayer() {
        const layerCtx = getPaintLayerContext();
        if (!layerCtx || !paintLayerCanvas) return;
        clearCanvasContext(layerCtx, paintLayerCanvas.width, paintLayerCanvas.height, null);
    }

    function renderBaseToMain() {
        if (!dom || !dom.mainCanvas) return null;
        const main = dom.mainCanvas.getContext('2d');
        clearCanvasContext(main, dom.mainCanvas.width, dom.mainCanvas.height, isImageSketchMode() ? null : padState.bgColor);
        if (isImageSketchMode()) drawBaseImage(main);
        return main;
    }

    function compositePaintLayerToMain() {
        if (!paintLayerCanvas || !dom || !dom.mainCanvas) return;
        const main = dom.mainCanvas.getContext('2d');
        main.save();
        main.setTransform(1, 0, 0, 1, 0, 0);
        main.globalCompositeOperation = 'source-over';
        main.globalAlpha = 1;
        main.drawImage(paintLayerCanvas, 0, 0);
        main.restore();
    }

    function repaintMainFromLayer() {
        renderBaseToMain();
        compositePaintLayerToMain();
    }

    function transparentColorFor(color) {
        if (isHex(color)) {
            const r = parseInt(color.slice(1, 3), 16);
            const g = parseInt(color.slice(3, 5), 16);
            const b = parseInt(color.slice(5, 7), 16);
            return `rgba(${r},${g},${b},0)`;
        }
        return 'rgba(0,0,0,0)';
    }

    function drawSoftStamp(ctx, x, y, r, color, hardness) {
        const rr = Math.max(0.5, r);
        const hard = clamp(typeof hardness === 'number' ? hardness : 0.8, 0, 1);
        if (hard >= 0.995) {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(x, y, rr, 0, Math.PI * 2);
            ctx.fill();
            return;
        }
        const grad = ctx.createRadialGradient(x, y, 0, x, y, rr);
        for (let i = 0; i <= 16; i++) {
            const q = i / 16;
            grad.addColorStop(q, hexToRgba(color, brushTipAlpha(q, hard)));
        }
        grad.addColorStop(1, transparentColorFor(color));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, Math.PI * 2);
        ctx.fill();
    }

    function drawHardStamp(ctx, x, y, r) {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0.5, r), 0, Math.PI * 2);
        ctx.fill();
    }

    function getBrushTipScale(size, dpr) {
        const desired = Math.max(1, Math.min(4, dpr || 2));
        if (size >= 768) return 1;
        if (size >= 384) return Math.min(desired, 1.5);
        return desired;
    }

    function getBrushTipMask(size, hardness, dpr) {
        const s = Math.max(1, Math.round(size));
        const h = Math.round(clamp(hardness, 0, 1) * 1000) / 1000;
        const scale = getBrushTipScale(s, dpr);
        const key = `${s}:${h}:${scale}`;
        if (brushTipCache.has(key)) return brushTipCache.get(key);
        const pad = 2;
        const pixelSize = Math.max(4, Math.ceil((s + pad * 2) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = pixelSize;
        canvas.height = pixelSize;
        const ctx = canvas.getContext('2d');
        const cssSize = pixelSize / scale;
        const cx = pixelSize / 2;
        const cy = pixelSize / 2;
        const r = (s * scale) / 2;
        const img = ctx.createImageData(pixelSize, pixelSize);
        for (let y = 0; y < pixelSize; y++) {
            for (let x = 0; x < pixelSize; x++) {
                const dx = (x + 0.5) - cx;
                const dy = (y + 0.5) - cy;
                const q = Math.hypot(dx, dy) / r;
                const a = q >= 1 ? 0 : brushTipAlpha(q, h);
                const idx = (y * pixelSize + x) * 4;
                img.data[idx] = 255;
                img.data[idx + 1] = 255;
                img.data[idx + 2] = 255;
                img.data[idx + 3] = Math.round(clamp(a, 0, 1) * 255);
            }
        }
        ctx.putImageData(img, 0, 0);
        const tip = { canvas, size: s, hardness: h, dpr: scale, cssSize, radius: s / 2 };
        if (s <= 768) {
            brushTipCache.set(key, tip);
            if (brushTipCache.size > 80) {
                const first = brushTipCache.keys().next().value;
                const evicted = brushTipCache.get(first);
                brushTipCache.delete(first);
                // 淘汰笔尖时同时释放其着色副本，避免 80 项上限被隐性放大 17 倍
                if (evicted && evicted.colorCache) evicted.colorCache.clear();
            }
        }
        return tip;
    }

    function getColoredBrushTip(tip, color) {
        if (!tip.colorCache) tip.colorCache = new Map();
        const key = color || '#000000';
        if (tip.colorCache.has(key)) return tip.colorCache.get(key);
        const cv = document.createElement('canvas');
        cv.width = tip.canvas.width;
        cv.height = tip.canvas.height;
        const c = cv.getContext('2d');
        c.drawImage(tip.canvas, 0, 0);
        c.globalCompositeOperation = 'source-in';
        c.fillStyle = key;
        c.fillRect(0, 0, cv.width, cv.height);
        tip.colorCache.set(key, cv);
        if (tip.colorCache.size > 16) {
            const first = tip.colorCache.keys().next().value;
            tip.colorCache.delete(first);
        }
        return cv;
    }

    function drawBrushTip(ctx, tip, x, y, color, alpha) {
        const colored = getColoredBrushTip(tip, color);
        ctx.save();
        ctx.globalAlpha *= alpha;
        ctx.drawImage(colored, x - tip.cssSize / 2, y - tip.cssSize / 2, tip.cssSize, tip.cssSize);
        ctx.restore();
    }

    function smoothBrushPathV2(pts, smoothing) {
        if (!pts || pts.length <= 2) return pts || [];
        const amount = clamp(typeof smoothing === 'number' ? smoothing : 30, 0, 100) / 100;
        const samplesPerSegment = Math.max(2, Math.round(2 + amount * 8));
        const out = [pts[0]];
        for (let i = 1; i < pts.length - 1; i++) {
            const cur = pts[i];
            const next = pts[i + 1];
            const mid = { x: (cur.x + next.x) / 2, y: (cur.y + next.y) / 2, p: cur.p, pointerType: cur.pointerType };
            const start = out[out.length - 1];
            for (let s = 1; s <= samplesPerSegment; s++) {
                const t = s / samplesPerSegment;
                const mt = 1 - t;
                out.push({
                    x: mt * mt * start.x + 2 * mt * t * cur.x + t * t * mid.x,
                    y: mt * mt * start.y + 2 * mt * t * cur.y + t * t * mid.y,
                    p: cur.p,
                    pointerType: cur.pointerType
                });
            }
        }
        out.push(pts[pts.length - 1]);
        return out;
    }

    function drawBrushStrokeV2(ctx, pts, baseSize, color, hardness, alpha, flow, spacingRatio, smoothing) {
        if (!pts || pts.length === 0) return;
        const path = smoothBrushPathV2(pts, smoothing);
        const tr = ctx.getTransform ? ctx.getTransform() : { a: 1, d: 1 };
        const sx = Math.abs(tr.a || 1);
        const sy = Math.abs(tr.d || sx || 1);
        const scale = Math.max(1, Math.min(2, (sx + sy) / 2));
        const tip = getBrushTipMask(baseSize, hardness, scale);
        const spacing = clamp(typeof spacingRatio === 'number' ? spacingRatio : 0.05, 0.01, 0.5);
        const step = Math.max(0.35, baseSize * spacing);
        const stampAlpha = clamp(typeof flow === 'number' ? flow : 1, 0.02, 1);
        let last = path[0];
        drawBrushTip(ctx, tip, last.x, last.y, color, alpha * stampAlpha);
        let carry = 0;
        for (let i = 1; i < path.length; i++) {
            const a = last;
            const b = path[i];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 0.0001) continue;
            let d = step - carry;
            while (d <= dist) {
                const t = d / dist;
                drawBrushTip(ctx, tip, a.x + dx * t, a.y + dy * t, color, alpha * stampAlpha);
                d += step;
            }
            carry = dist - (d - step);
            last = b;
        }
    }

    function traceSmoothPath(ctx, pts) {
        if (!pts || pts.length === 0) return;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        if (pts.length === 1) {
            ctx.lineTo(pts[0].x + 0.01, pts[0].y + 0.01);
            return;
        }
        if (pts.length === 2) {
            ctx.lineTo(pts[1].x, pts[1].y);
            return;
        }
        for (let i = 1; i < pts.length - 1; i++) {
            const cur = pts[i];
            const next = pts[i + 1];
            const midX = (cur.x + next.x) / 2;
            const midY = (cur.y + next.y) / 2;
            ctx.quadraticCurveTo(cur.x, cur.y, midX, midY);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
    }

    function drawSoftPathBrush(ctx, pts, baseSize, color, hardness, alpha) {
        if (!pts || pts.length === 0) return;
        if (pts.length === 1) {
            drawSoftStamp(ctx, pts[0].x, pts[0].y, Math.max(0.5, baseSize / 2), color, hardness);
            return;
        }
        const hard = clamp(typeof hardness === 'number' ? hardness : 0.8, 0, 1);
        const layers = hard >= 0.995 ? 1 : 48;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = color;
        if (layers === 1) {
            ctx.globalAlpha = alpha;
            ctx.lineWidth = baseSize;
            traceSmoothPath(ctx, pts);
            ctx.stroke();
            ctx.restore();
            return;
        }
        // 设计软件式硬度遮罩：目标 alpha 是中心 100%，边缘 0%，硬度只改变衰减曲线。
        // Canvas source-over 不是线性相加，必须用合成公式反推每层 source alpha，
        // 否则最低硬度会变成整体半透明、中心也叠不到 100%。
        let accumulatedAlpha = 0;
        for (let i = layers; i >= 1; i--) {
            const inner = (i - 1) / layers;
            const targetAlpha = brushTipAlpha(inner, hard);
            const sourceAlpha = accumulatedAlpha >= 0.999
                ? 0
                : clamp((targetAlpha - accumulatedAlpha) / (1 - accumulatedAlpha), 0, 1);
            accumulatedAlpha = targetAlpha;
            if (sourceAlpha <= 0.0001) continue;
            ctx.globalAlpha = alpha * sourceAlpha;
            ctx.lineWidth = Math.max(0.5, baseSize * (i / layers));
            traceSmoothPath(ctx, pts);
            ctx.stroke();
        }
        ctx.restore();
    }

    function getStampRadii(pts, baseSize, pressureEnabled) {
        return pts.map(p => {
            const pp = pressureEnabled ? (p.p || 0.5) : 1;
            const w = pressureEnabled ? baseSize * (0.25 + pp * 0.85) : baseSize;
            return Math.max(0.4, w / 2);
        });
    }

    function stampAlongPathWith(ctx, pts, radii, stampFn) {
        if (pts.length === 1) {
            stampFn(pts[0].x, pts[0].y, radii[0]);
            return;
        }
        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1];
            const b = pts[i];
            const rA = radii[i - 1];
            const rB = radii[i];
            const dist = Math.hypot(b.x - a.x, b.y - a.y);
            // 更密集采样，避免软笔刷表现成一个个盖章点。
            const step = Math.max(0.18, Math.min(rA, rB) * 0.18);
            const samples = Math.max(1, Math.ceil(dist / step));
            for (let s = 0; s <= samples; s++) {
                const t = s / samples;
                const x = a.x + (b.x - a.x) * t;
                const y = a.y + (b.y - a.y) * t;
                const r = rA + (rB - rA) * t;
                stampFn(x, y, r);
            }
        }
    }

    function drawStroke(ctx, stroke, opts = {}) {
        if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;
        const tool = stroke.tool;
        const targetW = ctx.canvas.width;
        const targetH = ctx.canvas.height;
        const sx = targetW / padState.canvasW;
        const sy = targetH / padState.canvasH;

        let alpha = typeof stroke.opacity === 'number' ? stroke.opacity : 1;
        if (tool === 'marker') alpha = Math.min(alpha, 0.55);
        const isErase = tool === 'eraser';
        const isHalfTransparent = !isErase && alpha < 0.999;

        let drawCtx = ctx;
        let needsBlit = false;
        let offCanvas = null;
        if (isHalfTransparent) {
            offCanvas = acquireStrokeBlendCanvas(targetW, targetH);
            drawCtx = offCanvas.getContext('2d');
            needsBlit = true;
        }

        drawCtx.save();
        drawCtx.setTransform(sx, 0, 0, sy, 0, 0);
        drawCtx.lineCap = 'round';
        drawCtx.lineJoin = 'round';
        drawCtx.miterLimit = 2;

        if (isErase) {
            drawCtx.globalCompositeOperation = 'destination-out';
            drawCtx.strokeStyle = '#000';
            drawCtx.fillStyle = '#000';
            drawCtx.globalAlpha = 1;
        } else {
            drawCtx.globalCompositeOperation = 'source-over';
            drawCtx.strokeStyle = stroke.color || '#000000';
            drawCtx.fillStyle = stroke.color || '#000000';
            drawCtx.globalAlpha = isHalfTransparent ? 1 : alpha;
        }

        const pts = stroke.points;
        const baseSize = stroke.size || 4;
        const pressureEnabled = !!stroke.pressure;
        const pencilFactor = 1;

        if (tool === 'eraser' && stroke.engineVersion === BRUSH_ENGINE_VERSION && !pressureEnabled) {
            drawBrushStrokeV2(drawCtx, pts, baseSize, '#000000', typeof stroke.hardness === 'number' ? stroke.hardness : 0.8, 1, stroke.flow || 1, stroke.spacing, stroke.smoothing);
            drawCtx.restore();
            return;
        }

        if (tool === 'brush') {
            const color = stroke.color || '#000000';
            const hardness = typeof stroke.hardness === 'number' ? stroke.hardness : 0.8;
            if (stroke.engineVersion === BRUSH_ENGINE_VERSION && !pressureEnabled) {
                drawBrushStrokeV2(drawCtx, pts, baseSize, color, hardness, isHalfTransparent ? 1 : alpha, stroke.flow, stroke.spacing, stroke.smoothing);
            } else if (!pressureEnabled) {
                drawSoftPathBrush(drawCtx, pts, baseSize, color, hardness, isHalfTransparent ? 1 : alpha);
            } else {
                const radii = getStampRadii(pts, baseSize, pressureEnabled);
                stampAlongPathWith(drawCtx, pts, radii, (x, y, r) => drawSoftStamp(drawCtx, x, y, r, color, hardness));
            }
            drawCtx.restore();
            if (needsBlit) blitOffscreen(ctx, offCanvas, alpha);
            return;
        }

        if (tool === 'pencil') {
            drawCtx.imageSmoothingEnabled = false;
            const radii = getStampRadii(pts, baseSize, pressureEnabled);
            stampAlongPathWith(drawCtx, pts, radii, (x, y, r) => drawHardStamp(drawCtx, x, y, r));
            drawCtx.restore();
            if (needsBlit) blitOffscreen(ctx, offCanvas, alpha);
            return;
        }

        if (tool === 'rect' && pts.length >= 2) {
            const a = pts[0];
            const b = pts[pts.length - 1];
            const x = Math.min(a.x, b.x);
            const y = Math.min(a.y, b.y);
            const w = Math.abs(b.x - a.x);
            const h = Math.abs(b.y - a.y);
            drawCtx.beginPath();
            drawCtx.rect(x, y, w, h);
            if (stroke.fillEnabled && stroke.fillColor) {
                drawCtx.fillStyle = stroke.fillColor;
                drawCtx.fill();
            }
            if (stroke.strokeEnabled && stroke.strokeColor) {
                drawCtx.lineWidth = baseSize;
                drawCtx.strokeStyle = stroke.strokeColor;
                drawCtx.stroke();
            }
            drawCtx.restore();
            if (needsBlit) blitOffscreen(ctx, offCanvas, alpha);
            return;
        }

        if (tool === 'ellipse' && pts.length >= 2) {
            const a = pts[0];
            const b = pts[pts.length - 1];
            const cx = (a.x + b.x) / 2;
            const cy = (a.y + b.y) / 2;
            // 单击不拖拽时 rx/ry 为 0，部分实现下 ellipse() 会抛异常，下限保底一个亚像素半径
            const rx = Math.max(0.01, Math.abs(b.x - a.x) / 2);
            const ry = Math.max(0.01, Math.abs(b.y - a.y) / 2);
            drawCtx.beginPath();
            drawCtx.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI);
            if (stroke.fillEnabled && stroke.fillColor) {
                drawCtx.fillStyle = stroke.fillColor;
                drawCtx.fill();
            }
            if (stroke.strokeEnabled && stroke.strokeColor) {
                drawCtx.lineWidth = baseSize;
                drawCtx.strokeStyle = stroke.strokeColor;
                drawCtx.stroke();
            }
            drawCtx.restore();
            if (needsBlit) blitOffscreen(ctx, offCanvas, alpha);
            return;
        }

        if (tool === 'line' && pts.length >= 2) {
            const a = pts[0];
            const b = pts[pts.length - 1];
            drawCtx.lineWidth = Math.max(0.4, baseSize * pencilFactor);
            drawCtx.beginPath();
            drawCtx.moveTo(a.x, a.y);
            drawCtx.lineTo(b.x, b.y);
            drawCtx.stroke();
            drawCtx.restore();
            if (needsBlit) blitOffscreen(ctx, offCanvas, alpha);
            return;
        }

        if (pts.length === 1) {
            const p = pts[0];
            const r = (pressureEnabled ? Math.max(0.3, p.p || 0.5) : 1) * baseSize * pencilFactor / 2;
            drawCtx.beginPath();
            drawCtx.arc(p.x, p.y, Math.max(0.5, r), 0, Math.PI * 2);
            drawCtx.fill();
            drawCtx.restore();
            if (needsBlit) blitOffscreen(ctx, offCanvas, alpha);
            return;
        }

        if (!pressureEnabled) {
            drawCtx.lineWidth = Math.max(0.4, baseSize * pencilFactor);
            drawCtx.beginPath();
            drawCtx.moveTo(pts[0].x, pts[0].y);
            if (pts.length === 2) {
                drawCtx.lineTo(pts[1].x, pts[1].y);
            } else {
                for (let i = 1; i < pts.length - 1; i++) {
                    const cur = pts[i];
                    const next = pts[i + 1];
                    const midX = (cur.x + next.x) / 2;
                    const midY = (cur.y + next.y) / 2;
                    drawCtx.quadraticCurveTo(cur.x, cur.y, midX, midY);
                }
                drawCtx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
            }
            drawCtx.stroke();
        } else {
            const radii = pts.map(p => {
                const pp = p.p || 0.5;
                const w = baseSize * (0.25 + pp * 0.85) * pencilFactor;
                return Math.max(0.4, w / 2);
            });
            stampAlongPath(drawCtx, pts, radii);
        }

        drawCtx.restore();
        if (needsBlit) blitOffscreen(ctx, offCanvas, alpha);
    }

    function blitOffscreen(ctx, offCanvas, alpha) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = alpha;
        ctx.drawImage(offCanvas, 0, 0);
        ctx.restore();
    }

    function stampAlongPath(ctx, pts, radii) {
        if (pts.length < 2) return;
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, radii[0], 0, Math.PI * 2);
        ctx.fill();

        for (let i = 1; i < pts.length; i++) {
            const prev = pts[i - 1];
            const cur = pts[i];
            const next = pts[i + 1] || cur;
            const endX = (cur.x + next.x) / 2;
            const endY = (cur.y + next.y) / 2;
            const realStartX = (i === 1) ? prev.x : (prev.x + cur.x) / 2;
            const realStartY = (i === 1) ? prev.y : (prev.y + cur.y) / 2;
            const realEndX = (i === pts.length - 1) ? cur.x : endX;
            const realEndY = (i === pts.length - 1) ? cur.y : endY;

            const rA = radii[i - 1];
            const rB = radii[i];

            const seg1 = Math.hypot(cur.x - realStartX, cur.y - realStartY);
            const seg2 = Math.hypot(realEndX - cur.x, realEndY - cur.y);
            const approxLen = seg1 + seg2;
            const minRadius = Math.min(rA, rB);
            const step = Math.max(0.7, minRadius * 0.4);
            const samples = Math.max(2, Math.ceil(approxLen / step));

            for (let s = 1; s <= samples; s++) {
                const t = s / samples;
                const it = 1 - t;
                const bx = it * it * realStartX + 2 * it * t * cur.x + t * t * realEndX;
                const by = it * it * realStartY + 2 * it * t * cur.y + t * t * realEndY;
                const r = rA + (rB - rA) * t;
                ctx.beginPath();
                ctx.arc(bx, by, r, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    function drawBaseImage(ctx) {
        if (!isImageSketchMode() || !padState.baseImageEl || !padState.baseImageLoaded) return false;
        try {
            ctx.drawImage(padState.baseImageEl, 0, 0, ctx.canvas.width, ctx.canvas.height);
            return true;
        } catch (_) {
            return false;
        }
    }

    function renderAll() {
        const layerCtx = getPaintLayerContext();
        if (!layerCtx || !paintLayerCanvas) return;
        clearCanvasContext(layerCtx, paintLayerCanvas.width, paintLayerCanvas.height, null);
        padState.strokes.forEach(s => drawStroke(layerCtx, s));
        repaintMainFromLayer();
        clearLive();
        updateStatus();
        updateHistoryButtons();
    }

    function clearLive() {
        const live = dom.liveCanvas.getContext('2d');
        clearCanvasContext(live, dom.liveCanvas.width, dom.liveCanvas.height, null);
    }

    function commitCurrentStrokeToMain() {
        if (!padState.currentStroke) return;
        const layerCtx = getPaintLayerContext();
        if (!layerCtx) return;
        drawStroke(layerCtx, padState.currentStroke);
        repaintMainFromLayer();
    }

    function drawCurrentStrokeSegmentToMain(fromIndex) {
        const stroke = padState.currentStroke;
        if (!stroke || !stroke.points || stroke.points.length === 0) return;
        const start = Math.max(0, Math.min(fromIndex - 1, stroke.points.length - 1));
        const pts = stroke.points.slice(start);
        if (pts.length === 0) return;
        const seg = {
            tool: stroke.tool,
            color: stroke.color,
            size: stroke.size,
            opacity: stroke.opacity,
            pressure: stroke.pressure,
            smoothing: stroke.smoothing,
            hardness: stroke.hardness,
            engineVersion: stroke.engineVersion,
            flow: stroke.flow,
            spacing: stroke.spacing,
            points: pts
        };
        const layerCtx = getPaintLayerContext();
        if (!layerCtx) return;
        drawStroke(layerCtx, seg);
        repaintMainFromLayer();
    }

    // ----- PointerEvents -----
    function eventToCanvasPoint(e, clampToCanvas = true) {
        if (!dom || !dom.host) return { x: 0, y: 0, rawX: 0, rawY: 0, p: 0.5, pointerType: e?.pointerType || 'mouse' };
        const rect = dom.host.getBoundingClientRect();
        const rawX = rect.width > 0 ? (e.clientX - rect.left) / rect.width * padState.canvasW : 0;
        const rawY = rect.height > 0 ? (e.clientY - rect.top) / rect.height * padState.canvasH : 0;
        return {
            x: clampToCanvas ? clamp(rawX, 0, padState.canvasW) : rawX,
            y: clampToCanvas ? clamp(rawY, 0, padState.canvasH) : rawY,
            rawX,
            rawY,
            p: e.pointerType === 'mouse' ? 0.5 : (typeof e.pressure === 'number' && e.pressure > 0 ? e.pressure : 0.5),
            pointerType: e.pointerType || 'mouse'
        };
    }

    function onPointerDown(e) {
        e.preventDefault();

        // HUD 激活中，结束 HUD
        if (padState.hudActive) {
            endHud();
            return;
        }

        if (padState.spaceDown && e.button === 0) {
            startPan(e);
            return;
        }

        // 裁剪工具拦截
        if (padState.tool === 'crop') {
            onCropPointerDown(e);
            return;
        }

        // Alt 交互：左键单击临时取色；右键拖动 HUD 左右调大小、上下调硬度。
        const pt = eventToCanvasPoint(e);
        if (e.altKey && e.button === 2 && ['brush', 'pencil', 'marker', 'eraser'].includes(padState.tool)) {
            e.preventDefault();
            startHud(e, 'brushAdjust');
            return;
        }
        if (e.altKey && e.button === 0) {
            pickColorAt(pt, true);
            return;
        }

        if (e.button !== 0) return;

        if (padState.tool === 'picker') {
            pickColorAt(pt);
            return;
        }

        try { dom.liveCanvas.setPointerCapture(e.pointerId); } catch (_) {}
        padState.building = true;
        const isPressureStroke = padState.usePressure && pt.pointerType !== 'mouse';
        const isV2Brush = padState.tool === 'brush' && !isPressureStroke;
        const isV2Eraser = padState.tool === 'eraser' && !isPressureStroke;
        const isShape = ['rect', 'ellipse'].includes(padState.tool);
        padState.currentStroke = {
            tool: padState.tool,
            color: padState.color,
            strokeColor: padState.strokeColor,
            fillColor: padState.fillColor,
            strokeEnabled: padState.strokeEnabled,
            fillEnabled: padState.fillEnabled,
            size: padState.size,
            opacity: padState.opacity,
            pressure: isPressureStroke,
            smoothing: padState.smoothing,
            hardness: padState.hardness,
            engineVersion: (!isShape && (isV2Brush || isV2Eraser)) ? BRUSH_ENGINE_VERSION : undefined,
            flow: (!isShape && isV2Brush) ? 1 : ((!isShape && isV2Eraser) ? 1 : undefined),
            spacing: (!isShape && isV2Brush) ? 0.05 : ((!isShape && isV2Eraser) ? 0.04 : undefined),
            points: [pt]
        };
        padState.rawPoints = [pt];
        padState.smoothedPoints = [{ x: pt.x, y: pt.y, p: pt.p, pointerType: pt.pointerType }];
        clearLive();
        if (padState.currentStroke.tool === 'eraser') {
            drawCurrentStrokeSegmentToMain(0);
        } else {
            drawStroke(dom.liveCanvas.getContext('2d'), padState.currentStroke);
        }
        updateCursorStatus(pt);
        updateBrushCursorPos(e);
        updateBrushCursorVisibility(true);
    }

    function constrainLinePoint(start, pt) {
        if (!start || !pt) return pt;
        const dx = pt.x - start.x;
        const dy = pt.y - start.y;
        if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return pt;
        const angle = Math.atan2(dy, dx);
        const step = Math.PI / 4;
        const snapped = Math.round(angle / step) * step;
        const len = Math.hypot(dx, dy);
        return {
            x: clamp(start.x + Math.cos(snapped) * len, 0, padState.canvasW),
            y: clamp(start.y + Math.sin(snapped) * len, 0, padState.canvasH),
            p: pt.p,
            pointerType: pt.pointerType
        };
    }

    function constrainShapePoint(start, pt, tool) {
        if (!start || !pt) return pt;
        if (tool === 'line') return constrainLinePoint(start, pt);
        const dx = pt.x - start.x;
        const dy = pt.y - start.y;
        const maxLen = Math.max(Math.abs(dx), Math.abs(dy));
        return {
            x: clamp(start.x + Math.sign(dx) * maxLen, 0, padState.canvasW),
            y: clamp(start.y + Math.sign(dy) * maxLen, 0, padState.canvasH),
            p: pt.p,
            pointerType: pt.pointerType
        };
    }

    function pushSmoothedPoint(pt, isFinal) {
        const stroke = padState.currentStroke;
        if (!stroke) return null;
        const s = stroke.tool === 'pencil' ? 0 : clamp(padState.smoothing, 0, 100);
        const alpha = s === 0 ? 1 : Math.max(0.08, 1 - (s / 100) * 0.92);
        const last = padState.smoothedPoints[padState.smoothedPoints.length - 1] || pt;
        let nx, ny, np;
        if (isFinal) {
            nx = pt.x; ny = pt.y; np = pt.p;
        } else {
            nx = last.x + (pt.x - last.x) * alpha;
            ny = last.y + (pt.y - last.y) * alpha;
            np = last.p + ((pt.p || 0.5) - (last.p || 0.5)) * alpha;
        }
        const smoothed = { x: nx, y: ny, p: np, pointerType: pt.pointerType };
        padState.smoothedPoints.push(smoothed);
        const lastInStroke = stroke.points[stroke.points.length - 1];
        if (lastInStroke) {
            const dx = nx - lastInStroke.x;
            const dy = ny - lastInStroke.y;
            if (!isFinal && dx * dx + dy * dy < 0.25) return smoothed;
        }
        stroke.points.push(smoothed);
        return smoothed;
    }

    function onPointerMove(e) {
        const pt = eventToCanvasPoint(e);
        updateCursorStatus(pt);
        updateBrushCursorPos(e);
        if (!padState.hudActive && !padState.suppressPan) updateBrushCursorVisibility(true);

        // HUD 更新
        if (padState.hudActive) {
            updateHud(e);
            return;
        }

        if (padState.suppressPan) {
            doPan(e);
            return;
        }

        // 裁剪拖拽更新
        if (padState.tool === 'crop' || padState.cropDragging) {
            onCropPointerMove(e);
            return;
        }

        if (!padState.building || !padState.currentStroke) return;

        padState.rawPoints.push(pt);

        const beforePointCount = padState.currentStroke.points.length;
        if (['line', 'rect', 'ellipse'].includes(padState.currentStroke.tool)) {
            const pts = padState.currentStroke.points;
            const nextPt = padState.shiftDown ? constrainShapePoint(pts[0], pt, padState.currentStroke.tool) : pt;
            if (pts.length === 1) pts.push(nextPt);
            else pts[pts.length - 1] = nextPt;
        } else {
            pushSmoothedPoint(pt, false);
        }

        if (padState.currentStroke.tool === 'eraser') {
            drawCurrentStrokeSegmentToMain(beforePointCount);
        } else {
            clearLive();
            const live = dom.liveCanvas.getContext('2d');
            drawStroke(live, padState.currentStroke);
        }
    }

    function onPointerUp(e) {
        if (padState.hudActive) {
            endHud();
            return;
        }
        if (padState.suppressPan) {
            endPan();
            return;
        }
        if (padState.tool === 'crop' || padState.cropDragging) {
            onCropPointerUp(e);
            return;
        }
        if (!padState.building) return;
        padState.building = false;
        try { dom.liveCanvas.releasePointerCapture(e.pointerId); } catch (_) {}
        if (padState.currentStroke && padState.currentStroke.points.length > 0) {
            const lastRaw = padState.rawPoints[padState.rawPoints.length - 1];
            const isEraserStroke = padState.currentStroke.tool === 'eraser';
            if (lastRaw && !['line', 'rect', 'ellipse'].includes(padState.currentStroke.tool)) {
                const beforeFinalCount = padState.currentStroke.points.length;
                const steps = isEraserStroke ? 1 : 4;
                for (let i = 1; i <= steps; i++) pushSmoothedPoint(lastRaw, false);
                pushSmoothedPoint(lastRaw, true);
                if (isEraserStroke) drawCurrentStrokeSegmentToMain(beforeFinalCount);
            }
            if (!isEraserStroke) commitCurrentStrokeToMain();
            padState.strokes.push(padState.currentStroke);
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push({ type: 'stroke', stroke: padState.currentStroke });
            padState.redoStack = [];
        }
        padState.currentStroke = null;
        padState.rawPoints = [];
        padState.smoothedPoints = [];
        clearLive();
        updateStatus();
        dom.brushCursor.classList.add('visible');
    }

    function onPointerLeave() {}

    // ----- 平移 -----
    function startPan(e) {
        padState.suppressPan = true;
        padState.lastPanX = e.clientX;
        padState.lastPanY = e.clientY;
        dom.brushCursor.classList.remove('visible');
        updateGrabMode();
        try { dom.liveCanvas.setPointerCapture(e.pointerId); } catch (_) {}
    }

    function doPan(e) {
        const dx = e.clientX - padState.lastPanX;
        const dy = e.clientY - padState.lastPanY;
        padState.lastPanX = e.clientX;
        padState.lastPanY = e.clientY;
        padState.viewOffsetX += dx;
        padState.viewOffsetY += dy;
        constrainViewOffset();
        applyHostTransform();
        dom.brushCursor.classList.remove('visible');
    }

    function endPan() {
        padState.suppressPan = false;
        updateGrabMode();
        if (['brush', 'pencil', 'marker', 'eraser', 'line'].includes(padState.tool) && !padState.spaceDown) {
            dom.brushCursor.classList.add('visible');
        }
    }

    function constrainViewOffset() {
        if (!dom || !dom.stage || !dom.host) return;
        const baseW = dom.host.offsetWidth || 0;
        const baseH = dom.host.offsetHeight || 0;
        const zoom = padState.viewZoom || 1;
        const hostW = baseW * zoom;
        const hostH = baseH * zoom;
        const stageW = dom.stage.clientWidth || 0;
        const stageH = dom.stage.clientHeight || 0;
        const maxX = Math.max(80, Math.abs(hostW - stageW) / 2 + stageW * 0.45);
        const maxY = Math.max(80, Math.abs(hostH - stageH) / 2 + stageH * 0.45);
        padState.viewOffsetX = clamp(padState.viewOffsetX || 0, -maxX, maxX);
        padState.viewOffsetY = clamp(padState.viewOffsetY || 0, -maxY, maxY);
    }

    function applyHostTransform() {
        if (!dom || !dom.host) return;
        const x = Math.round((padState.viewOffsetX || 0) * 100) / 100;
        const y = Math.round((padState.viewOffsetY || 0) * 100) / 100;
        const z = padState.viewZoom || 1;
        dom.host.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    }

    // ----- 滚轮缩放 -----
    function onSketchWheelFirewall(e) {
        if (!isPadOpen()) return;
        // 如果在侧边面板内部滚动，允许其自身原生滚动
        if (e.target.closest && (
            e.target.closest('.sketch-panel') || 
            e.target.closest('.sketch-toolbar') || 
            e.target.closest('.sketch-crop-rotate-panel') || 
            e.target.closest('.sketch-crop-menu') ||
            e.target.closest('.sketch-custom-dropdown-list')
        )) {
            return;
        }
        e.preventDefault();
        stopCanvasShortcut(e);
        // 直接在 capture 阶段调度画板与裁剪全周期缩放，避免被任何子元素拦截吞噬
        onWheel(e);
    }

    function onWheel(e) {
        if (!isPadOpen()) return;
        if (e.target.closest && (
            e.target.closest('.sketch-panel') || 
            e.target.closest('.sketch-toolbar') || 
            e.target.closest('.sketch-crop-rotate-panel') || 
            e.target.closest('.sketch-crop-menu') ||
            e.target.closest('.sketch-custom-dropdown-list')
        )) {
            return;
        }

        e.preventDefault();
        stopCanvasShortcut(e);

        const before = padState.viewZoom || 1;
        const factor = e.deltaY > 0 ? 0.86 : 1.18;
        const next = clamp(before * factor, 0.1, 64);
        if (Math.abs(next - before) < 0.0001) return;

        const stageRect = dom.stage ? dom.stage.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
        const cx = e.clientX - (stageRect.left + stageRect.width / 2);
        const cy = e.clientY - (stageRect.top + stageRect.height / 2);
        const ratio = next / before;
        padState.viewOffsetX = cx - (cx - (padState.viewOffsetX || 0)) * ratio;
        padState.viewOffsetY = cy - (cy - (padState.viewOffsetY || 0)) * ratio;
        padState.viewZoom = next;
        applyCanvasViewport();
        updateBrushCursor();
        renderAll();
        if (padState.tool === 'crop') {
            updateCropUI();
        }
    }

    // ----- 取色 -----
    function pickColorAt(pt, temporary) {
        const main = dom.mainCanvas;
        const ctx = main.getContext('2d');
        const sx = main.width / padState.canvasW;
        const sy = main.height / padState.canvasH;
        try {
            const data = ctx.getImageData(Math.floor(pt.x * sx), Math.floor(pt.y * sy), 1, 1).data;
            const hex = '#' + [data[0], data[1], data[2]].map(v => v.toString(16).padStart(2, '0')).join('');
            const prevTool = padState.tool;
            setColor(hex);
            if (temporary) {
                if (prevTool && prevTool !== 'picker') setTool(prevTool);
            } else {
                setTool('brush');
            }
        } catch (_) {}
    }

    // ----- 裁剪系统 (Photoshop 风格框选与空间变换) -----
    function getNumericRatio(ratioStr) {
        if (!ratioStr || ratioStr === 'free') return null;
        if (ratioStr === 'original') return padState.canvasW / padState.canvasH;
        if (ratioStr === '1:1') return 1;
        if (ratioStr === '4:3') return 4 / 3;
        if (ratioStr === '16:9') return 16 / 9;
        if (ratioStr === '3:4') return 3 / 4;
        if (ratioStr === '9:16') return 9 / 16;
        return null;
    }

    function initCropBox() {
        const ratio = padState.crop ? (padState.crop.ratio || 'free') : 'free';
        padState.crop = { active: false, x: 0, y: 0, w: 0, h: 0, ratio, rotation: 0 };
        if (dom && dom.cropRatioSelect) dom.cropRatioSelect.value = ratio;
        resetCropPreviewTransform();
        updateCropUI();
    }

    function resetCropPreviewTransform() {
        if (dom && dom.mainCanvas) {
            dom.mainCanvas.style.transform = '';
            dom.mainCanvas.style.transformOrigin = '';
        }
        if (dom && dom.liveCanvas) {
            dom.liveCanvas.style.transform = '';
            dom.liveCanvas.style.transformOrigin = '';
        }
    }

    function toggleCropRotatePanel() {
        if (!dom || !dom.cropRotPanel) return;
        const isOpen = dom.cropRotPanel.classList.toggle('show');
        if (isOpen) {
            const rot = padState.crop ? (padState.crop.rotation || 0) : 0;
            if (dom.cropRotSlider) dom.cropRotSlider.value = rot;
            if (dom.cropRotBadge) dom.cropRotBadge.textContent = (rot === 0 ? '0.0°' : ((rot > 0 ? '+' : '') + rot.toFixed(1) + '°'));
        }
    }

    function setCropRotationAngle(deg) {
        if (!padState.crop) return;
        deg = clamp(Number(deg) || 0, -180, 180);
        padState.crop.rotation = Math.round(deg * 10) / 10;
        updateCropUI();
    }

    // 将当前裁剪旋转角度永久应用到整张图片本身 (自适应外接矩形扩充画布)
    function applyCropRotationToImage() {
        const deg = padState.crop ? (padState.crop.rotation || 0) : 0;
        if (Math.abs(deg) < 0.05) {
            if (typeof showToast === 'function') showToast('当前旋转角度为 0°，无需旋转图片');
            return;
        }
        rotateImageFree(deg, true);
        if (padState.crop) padState.crop.rotation = 0;
        if (dom && dom.cropRotPanel) dom.cropRotPanel.classList.remove('show');
        updateCropUI();
    }

    // 直接旋转图片本身 (支持任意角度并自动以 Bounding Box 扩充画布，完全无损)
    function rotateImageFree(degrees, recordHistory = true) {
        degrees = Number(degrees) || 0;
        if (Math.abs(degrees) < 0.001) return;

        const prevW = padState.canvasW;
        const prevH = padState.canvasH;
        const rad = Math.abs(degrees) * Math.PI / 180;
        const rotRad = degrees * Math.PI / 180;

        // 计算新外接矩形尺寸 (Bounding Box)
        const newW = Math.max(16, Math.ceil(prevW * Math.cos(rad) + prevH * Math.sin(rad)));
        const newH = Math.max(16, Math.ceil(prevW * Math.sin(rad) + prevH * Math.cos(rad)));

        const prevBaseDataUrl = padState.baseImageDataUrl;
        let newBaseDataUrl = '';

        // 1. 底图无损旋转并居中绘制于新外接画布
        if (isImageSketchMode() && padState.baseImageEl && padState.baseImageLoaded) {
            try {
                const off = document.createElement('canvas');
                off.width = newW;
                off.height = newH;
                const ctx = off.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';

                ctx.translate(newW / 2, newH / 2);
                ctx.rotate(rotRad);
                ctx.drawImage(padState.baseImageEl, -prevW / 2, -prevH / 2, prevW, prevH);

                padState.baseImageEl = off;
                newBaseDataUrl = off.toDataURL('image/png');
                padState.baseImageDataUrl = newBaseDataUrl;
            } catch (err) {
                console.error('底图自由旋转异常', err);
            }
        }

        // 2. 存量笔触绕旧画布中心旋转并平移至新画布中心
        const cxOld = prevW / 2;
        const cyOld = prevH / 2;
        const cxNew = newW / 2;
        const cyNew = newH / 2;
        const cosR = Math.cos(rotRad);
        const sinR = Math.sin(rotRad);

        padState.strokes.forEach(stroke => {
            if (Array.isArray(stroke.points)) {
                stroke.points.forEach(pt => {
                    const dx = pt.x - cxOld;
                    const dy = pt.y - cyOld;
                    pt.x = cxNew + dx * cosR - dy * sinR;
                    pt.y = cyNew + dx * sinR + dy * cosR;
                });
            }
        });

        // 3. 裁剪选区变换
        if (padState.crop) {
            if (padState.crop.active) {
                const cropCxOld = padState.crop.x + padState.crop.w / 2;
                const cropCyOld = padState.crop.y + padState.crop.h / 2;
                const dx = cropCxOld - cxOld;
                const dy = cropCyOld - cyOld;
                const cropCxNew = cxNew + dx * cosR - dy * sinR;
                const cropCyNew = cyNew + dx * sinR + dy * cosR;
                padState.crop.x = clamp(Math.round(cropCxNew - padState.crop.w / 2), 0, newW - padState.crop.w);
                padState.crop.y = clamp(Math.round(cropCyNew - padState.crop.h / 2), 0, newH - padState.crop.h);
            }
            padState.crop.rotation = 0;
        }

        // 4. 更新画布尺寸与界面
        padState.canvasW = newW;
        padState.canvasH = newH;
        if (dom.canvasW) dom.canvasW.value = newW;
        if (dom.canvasH) dom.canvasH.value = newH;
        if (dom.canvasInfo) dom.canvasInfo.textContent = newW + ' × ' + newH;

        // 5. 记录历史
        if (recordHistory) {
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push({
                type: 'rotate_image_free',
                degrees,
                prevW,
                prevH,
                newW,
                newH,
                prevBaseDataUrl,
                newBaseDataUrl
            });
            padState.redoStack = [];
            updateHistoryButtons();
        }

        resetCropPreviewTransform();
        applyCanvasViewport();
        renderAll();
        updateCropUI();
        if (typeof showToast === 'function') {
            showToast(`图片已旋转 ${degrees > 0 ? '+' : ''}${degrees.toFixed(1)}° (${newW} × ${newH})`);
        }
    }

    function updateCropUI() {
        if (!dom || !dom.cropBox || !padState.crop) return;
        const crop = padState.crop;
        const cw = padState.canvasW;
        const ch = padState.canvasH;
        if (cw <= 0 || ch <= 0) return;

        const applyBtn = dom.cropHud?.querySelector('[data-action="crop-apply"]');
        const resetBtn = dom.cropHud?.querySelector('[data-action="crop-reset"]');
        const rot = crop.rotation || 0;
        const hasRot = Math.abs(rot) > 0.05;
        const rotTarget = padState.cropRotateTarget || 'image';

        // 更新 HUD 角度徽章与自由旋转面板
        const rotText = (rot === 0 ? '0.0°' : ((rot > 0 ? '+' : '') + rot.toFixed(1) + '°'));
        if (dom.cropHudAngleVal) dom.cropHudAngleVal.textContent = rotText;
        if (dom.cropHudAngle) dom.cropHudAngle.classList.toggle('active', hasRot);
        if (dom.cropRotBadge) dom.cropRotBadge.textContent = rotText;
        if (dom.cropRotSlider && document.activeElement !== dom.cropRotSlider) dom.cropRotSlider.value = rot;

        if (!crop.active || crop.w <= 0 || crop.h <= 0) {
            dom.cropBox.style.display = 'none';
            dom.cropBox.style.transform = '';
            resetCropPreviewTransform();
            if (dom.maskTop) dom.maskTop.style.display = 'none';
            if (dom.maskBottom) dom.maskBottom.style.display = 'none';
            if (dom.maskLeft) dom.maskLeft.style.display = 'none';
            if (dom.maskRight) dom.maskRight.style.display = 'none';
            if (dom.cropSvgMask) dom.cropSvgMask.style.display = 'none';

            if (dom.cropHudSize) {
                dom.cropHudSize.textContent = '拖动框选';
                dom.cropHudSize.title = '拖动以框选区域 (外缘拖动旋转图片)';
                dom.cropHudSize.style.opacity = '0.7';
            }
            if (applyBtn) {
                applyBtn.disabled = true;
                applyBtn.style.opacity = '0.45';
                applyBtn.style.pointerEvents = 'none';
            }
            if (resetBtn) {
                resetBtn.disabled = true;
                resetBtn.style.opacity = '0.45';
                resetBtn.style.pointerEvents = 'none';
            }
            return;
        }

        // 处于有效选区状态：选区旋转渲染
        dom.cropBox.style.display = 'block';
        resetCropPreviewTransform();
        dom.cropBox.style.transform = hasRot ? `rotate(${rot}deg)` : '';
        dom.cropBox.style.transformOrigin = 'center center';

        const leftPct = (crop.x / cw * 100);
        const topPct = (crop.y / ch * 100);
        const widthPct = (crop.w / cw * 100);
        const heightPct = (crop.h / ch * 100);

        dom.cropBox.style.left = leftPct + '%';
        dom.cropBox.style.top = topPct + '%';
        dom.cropBox.style.width = widthPct + '%';
        dom.cropBox.style.height = heightPct + '%';

        // 遮罩渲染
        if (hasRot && dom.cropSvgMask && dom.cropSvgMaskPath) {
            if (dom.maskTop) dom.maskTop.style.display = 'none';
            if (dom.maskBottom) dom.maskBottom.style.display = 'none';
            if (dom.maskLeft) dom.maskLeft.style.display = 'none';
            if (dom.maskRight) dom.maskRight.style.display = 'none';

            const cx = crop.x + crop.w / 2;
            const cy = crop.y + crop.h / 2;
            const rad = rot * Math.PI / 180;
            const cosT = Math.cos(rad);
            const sinT = Math.sin(rad);
            const hw = crop.w / 2;
            const hh = crop.h / 2;

            const corners = [
                { x: -hw, y: -hh },
                { x: hw, y: -hh },
                { x: hw, y: hh },
                { x: -hw, y: hh }
            ].map(pt => ({
                x: cx + pt.x * cosT - pt.y * sinT,
                y: cy + pt.x * sinT + pt.y * cosT
            }));

            dom.cropSvgMask.setAttribute('viewBox', `0 0 ${cw} ${ch}`);
            const d = `M 0 0 L ${cw} 0 L ${cw} ${ch} L 0 ${ch} Z M ${corners[0].x.toFixed(1)} ${corners[0].y.toFixed(1)} L ${corners[1].x.toFixed(1)} ${corners[1].y.toFixed(1)} L ${corners[2].x.toFixed(1)} ${corners[2].y.toFixed(1)} L ${corners[3].x.toFixed(1)} ${corners[3].y.toFixed(1)} Z`;
            dom.cropSvgMaskPath.setAttribute('d', d);
            dom.cropSvgMask.style.display = 'block';
        } else {
            if (dom.cropSvgMask) dom.cropSvgMask.style.display = 'none';
            if (dom.maskTop) dom.maskTop.style.cssText = `top:0; left:0; right:0; height:${topPct}%; display:block;`;
            if (dom.maskBottom) dom.maskBottom.style.cssText = `top:${topPct + heightPct}%; left:0; right:0; bottom:0; display:block;`;
            if (dom.maskLeft) dom.maskLeft.style.cssText = `top:${topPct}%; left:0; width:${leftPct}%; height:${heightPct}%; display:block;`;
            if (dom.maskRight) dom.maskRight.style.cssText = `top:${topPct}%; left:${leftPct + widthPct}%; right:0; height:${heightPct}%; display:block;`;
        }

        if (dom.cropHudSize) {
            const rotLabel = hasRot ? ` (${(rot > 0 ? '+' : '') + rot.toFixed(1)}°)` : '';
            const sizeText = `${Math.round(crop.w)} × ${Math.round(crop.h)} px${rotLabel}`;
            dom.cropHudSize.textContent = sizeText;
            dom.cropHudSize.title = `选区尺寸: ${sizeText}`;
            dom.cropHudSize.style.opacity = '1';
        }
        if (applyBtn) {
            applyBtn.disabled = false;
            applyBtn.style.opacity = '1';
            applyBtn.style.pointerEvents = '';
        }
        if (resetBtn) {
            resetBtn.disabled = false;
            resetBtn.style.opacity = '1';
            resetBtn.style.pointerEvents = '';
        }
    }

    function setCropRatio(ratio) {
        if (!padState.crop) return;
        padState.crop.ratio = ratio;
        if (padState.crop.active && ratio !== 'free') {
            const r = getNumericRatio(ratio);
            if (r) {
                const cx = padState.crop.x + padState.crop.w / 2;
                const cy = padState.crop.y + padState.crop.h / 2;
                let w = padState.crop.w;
                let h = padState.crop.h;
                if (w / r > h) {
                    w = Math.round(h * r);
                } else {
                    h = Math.round(w / r);
                }
                if (w > padState.canvasW) {
                    w = padState.canvasW;
                    h = Math.round(w / r);
                }
                if (h > padState.canvasH) {
                    h = padState.canvasH;
                    w = Math.round(h * r);
                }
                padState.crop.w = clamp(w, 16, padState.canvasW);
                padState.crop.h = clamp(h, 16, padState.canvasH);
                padState.crop.x = clamp(Math.round(cx - padState.crop.w / 2), 0, padState.canvasW - padState.crop.w);
                padState.crop.y = clamp(Math.round(cy - padState.crop.h / 2), 0, padState.canvasH - padState.crop.h);
            }
        }
        updateCropUI();
    }

    function resetCropBox() {
        if (!padState.crop) return;
        padState.crop.active = false;
        padState.crop.x = 0;
        padState.crop.y = 0;
        padState.crop.w = 0;
        padState.crop.h = 0;
        padState.crop.rotation = 0;
        resetCropPreviewTransform();
        updateCropUI();
    }

    function cancelCrop() {
        if (padState.crop) padState.crop.rotation = 0;
        resetCropPreviewTransform();
        if (dom && dom.cropRotPanel) dom.cropRotPanel.classList.remove('show');
        setTool(padState._prevTool && padState._prevTool !== 'crop' ? padState._prevTool : 'brush');
    }

    function resetCropRotation() {
        if (!padState.crop) return;
        if (Math.abs(padState.crop.rotation || 0) < 0.05) return;
        padState.crop.rotation = 0;
        resetCropPreviewTransform();
        updateCropUI();
        if (typeof showToast === 'function') showToast('已重置旋转角度 (0°)');
    }

    function nudgeCrop(dx, dy) {
        if (!padState.crop || !padState.crop.active) return;
        padState.crop.x = clamp(padState.crop.x + dx, 0, padState.canvasW - padState.crop.w);
        padState.crop.y = clamp(padState.crop.y + dy, 0, padState.canvasH - padState.crop.h);
        updateCropUI();
    }

    // 水平镜像翻转 (左右对称)
    function flipCanvasHorizontal(recordHistory = true) {
        const prevW = padState.canvasW;
        const prevH = padState.canvasH;
        const prevBaseDataUrl = padState.baseImageDataUrl;
        let newBaseDataUrl = '';

        // 1. 翻转底图
        if (isImageSketchMode() && padState.baseImageEl && padState.baseImageLoaded) {
            try {
                const off = document.createElement('canvas');
                off.width = prevW;
                off.height = prevH;
                const ctx = off.getContext('2d');
                ctx.translate(prevW, 0);
                ctx.scale(-1, 1);
                ctx.drawImage(padState.baseImageEl, 0, 0, prevW, prevH);
                padState.baseImageEl = off;
                newBaseDataUrl = off.toDataURL('image/png');
                padState.baseImageDataUrl = newBaseDataUrl;
            } catch (err) {
                console.error('底图水平镜像异常', err);
            }
        }

        // 2. 翻转所有笔触坐标
        padState.strokes.forEach(stroke => {
            if (Array.isArray(stroke.points)) {
                stroke.points.forEach(pt => {
                    pt.x = prevW - pt.x;
                });
            }
        });

        // 3. 翻转裁剪框选区坐标
        if (padState.crop && padState.crop.active) {
            padState.crop.x = prevW - padState.crop.x - padState.crop.w;
            if (padState.crop.rotation) {
                padState.crop.rotation = -padState.crop.rotation;
            }
        }

        // 4. 记录历史记录
        if (recordHistory) {
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push({
                type: 'flip_h',
                prevBaseDataUrl,
                newBaseDataUrl
            });
            padState.redoStack = [];
            updateHistoryButtons();
        }

        resetCropPreviewTransform();
        renderAll();
        updateCropUI();
        if (typeof showToast === 'function') showToast('已水平镜像图片');
    }

    // 垂直镜像翻转 (上下对称)
    function flipCanvasVertical(recordHistory = true) {
        const prevW = padState.canvasW;
        const prevH = padState.canvasH;
        const prevBaseDataUrl = padState.baseImageDataUrl;
        let newBaseDataUrl = '';

        // 1. 翻转底图
        if (isImageSketchMode() && padState.baseImageEl && padState.baseImageLoaded) {
            try {
                const off = document.createElement('canvas');
                off.width = prevW;
                off.height = prevH;
                const ctx = off.getContext('2d');
                ctx.translate(0, prevH);
                ctx.scale(1, -1);
                ctx.drawImage(padState.baseImageEl, 0, 0, prevW, prevH);
                padState.baseImageEl = off;
                newBaseDataUrl = off.toDataURL('image/png');
                padState.baseImageDataUrl = newBaseDataUrl;
            } catch (err) {
                console.error('底图垂直镜像异常', err);
            }
        }

        // 2. 翻转所有笔触坐标
        padState.strokes.forEach(stroke => {
            if (Array.isArray(stroke.points)) {
                stroke.points.forEach(pt => {
                    pt.y = prevH - pt.y;
                });
            }
        });

        // 3. 翻转裁剪框选区坐标
        if (padState.crop && padState.crop.active) {
            padState.crop.y = prevH - padState.crop.y - padState.crop.h;
            if (padState.crop.rotation) {
                padState.crop.rotation = -padState.crop.rotation;
            }
        }

        // 4. 记录历史记录
        if (recordHistory) {
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push({
                type: 'flip_v',
                prevBaseDataUrl,
                newBaseDataUrl
            });
            padState.redoStack = [];
            updateHistoryButtons();
        }

        resetCropPreviewTransform();
        renderAll();
        updateCropUI();
        if (typeof showToast === 'function') showToast('已垂直镜像图片');
    }

    // 旋转 90 度 (cw: 顺时针, ccw: 逆时针)
    function rotateCanvas90(direction = 'cw', recordHistory = true) {
        const prevW = padState.canvasW;
        const prevH = padState.canvasH;
        const newW = prevH;
        const newH = prevW;
        const prevBaseDataUrl = padState.baseImageDataUrl;
        let newBaseDataUrl = '';

        // 1. 底图旋转
        if (isImageSketchMode() && padState.baseImageEl && padState.baseImageLoaded) {
            try {
                const off = document.createElement('canvas');
                off.width = newW;
                off.height = newH;
                const ctx = off.getContext('2d');
                if (direction === 'cw') {
                    ctx.translate(newW, 0);
                    ctx.rotate(Math.PI / 2);
                } else {
                    ctx.translate(0, newH);
                    ctx.rotate(-Math.PI / 2);
                }
                ctx.drawImage(padState.baseImageEl, 0, 0, prevW, prevH);
                padState.baseImageEl = off;
                newBaseDataUrl = off.toDataURL('image/png');
                padState.baseImageDataUrl = newBaseDataUrl;
            } catch (err) {
                console.error('底图旋转异常', err);
            }
        }

        // 2. 笔触旋转
        padState.strokes.forEach(stroke => {
            if (Array.isArray(stroke.points)) {
                stroke.points.forEach(pt => {
                    const ox = pt.x;
                    const oy = pt.y;
                    if (direction === 'cw') {
                        pt.x = prevH - oy;
                        pt.y = ox;
                    } else {
                        pt.x = oy;
                        pt.y = prevW - ox;
                    }
                });
            }
        });

        // 3. 选区旋转
        if (padState.crop && padState.crop.active) {
            const ox = padState.crop.x;
            const oy = padState.crop.y;
            const ow = padState.crop.w;
            const oh = padState.crop.h;
            if (direction === 'cw') {
                padState.crop.x = prevH - oy - oh;
                padState.crop.y = ox;
            } else {
                padState.crop.x = oy;
                padState.crop.y = prevW - ox - ow;
            }
            padState.crop.w = oh;
            padState.crop.h = ow;
        }

        // 4. 更新画布尺寸
        padState.canvasW = newW;
        padState.canvasH = newH;
        if (dom.canvasW) dom.canvasW.value = newW;
        if (dom.canvasH) dom.canvasH.value = newH;
        if (dom.canvasInfo) dom.canvasInfo.textContent = newW + ' × ' + newH;

        // 5. 历史记录
        if (recordHistory) {
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push({
                type: 'rotate_90',
                direction,
                prevW,
                prevH,
                newW,
                newH,
                prevBaseDataUrl,
                newBaseDataUrl
            });
            padState.redoStack = [];
            updateHistoryButtons();
        }

        resetCropPreviewTransform();
        applyCanvasViewport();
        renderAll();
        updateCropUI();
        if (typeof showToast === 'function') {
            showToast(direction === 'cw' ? '已顺时针旋转图片 90°' : '已逆时针旋转图片 90°');
        }
    }

    // Photoshop 风格裁剪右键菜单处理
    function onCropContextMenu(e) {
        if (!isPadOpen() || padState.tool !== 'crop' || !dom.cropMenu) return;
        e.preventDefault();
        e.stopPropagation();
        const menu = dom.cropMenu;
        menu.style.display = 'block';
        const rect = menu.getBoundingClientRect();
        const winW = window.innerWidth;
        const winH = window.innerHeight;
        let left = e.clientX + 2;
        let top = e.clientY + 2;
        if (left + rect.width > winW - 8) left = winW - rect.width - 8;
        if (top + rect.height > winH - 8) top = winH - rect.height - 8;
        menu.style.left = Math.max(8, left) + 'px';
        menu.style.top = Math.max(8, top) + 'px';
    }

    function onCropMenuItemClick(e) {
        const item = e.target.closest('[data-menu-action]');
        if (!item) return;
        e.preventDefault();
        e.stopPropagation();
        if (dom.cropMenu) dom.cropMenu.style.display = 'none';
        const action = item.dataset.menuAction;
        if (action === 'apply') applyCrop();
        else if (action === 'cancel') cancelCrop();
        else if (action === 'reset') resetCropBox();
        else if (action === 'open-rotate-panel') toggleCropRotatePanel();
        else if (action === 'rotate-cw') rotateCanvas90('cw');
        else if (action === 'rotate-ccw') rotateCanvas90('ccw');
        else if (action === 'rotate-180') { rotateCanvas90('cw'); rotateCanvas90('cw'); }
        else if (action === 'flip-h') flipCanvasHorizontal();
        else if (action === 'flip-v') flipCanvasVertical();
        else if (action === 'reset-angle') resetCropRotation();
    }

    function applyCrop() {
        if (!padState.crop || !padState.crop.active || padState.crop.w < 8 || padState.crop.h < 8) {
            if (typeof showToast === 'function') showToast('请先在画布上拖拽框选裁剪区域');
            return;
        }
        const crop = padState.crop;
        const cropX = Math.max(0, Math.round(crop.x));
        const cropY = Math.max(0, Math.round(crop.y));
        const cropW = Math.min(padState.canvasW - cropX, Math.max(16, Math.round(crop.w)));
        const cropH = Math.min(padState.canvasH - cropY, Math.max(16, Math.round(crop.h)));
        const rotationDeg = Number(crop.rotation) || 0;
        const hasRotation = Math.abs(rotationDeg) > 0.05;
        const rad = rotationDeg * Math.PI / 180;
        const effectiveRad = hasRotation ? -rad : 0;
        const cx = crop.x + crop.w / 2;
        const cy = crop.y + crop.h / 2;

        if (!hasRotation && cropX === 0 && cropY === 0 && cropW === padState.canvasW && cropH === padState.canvasH) {
            cancelCrop();
            return;
        }

        const prevW = padState.canvasW;
        const prevH = padState.canvasH;
        const prevBaseDataUrl = padState.baseImageDataUrl;
        const prevBaseUrl = padState.baseImageUrl;

        let newBaseEl = null;
        let newBaseDataUrl = '';

        if (isImageSketchMode() && padState.baseImageEl && padState.baseImageLoaded) {
            try {
                const off = document.createElement('canvas');
                off.width = cropW;
                off.height = cropH;
                const octx = off.getContext('2d');
                octx.imageSmoothingEnabled = true;
                octx.imageSmoothingQuality = 'high';

                const srcEl = padState.baseImageEl;
                const naturalW = srcEl.naturalWidth || srcEl.width || prevW;
                const naturalH = srcEl.naturalHeight || srcEl.height || prevH;
                const scaleX = naturalW / prevW;
                const scaleY = naturalH / prevH;

                if (hasRotation) {
                    // 带旋转角的高精度切片取样 (双模式：转图片顺转采样，转选框逆转回正)
                    octx.save();
                    octx.translate(cropW / 2, cropH / 2);
                    octx.rotate(effectiveRad);
                    octx.drawImage(srcEl, -cx * scaleX, -cy * scaleY, naturalW, naturalH);
                    octx.restore();
                } else {
                    const sx = cropX * scaleX;
                    const sy = cropY * scaleY;
                    const sw = cropW * scaleX;
                    const sh = cropH * scaleY;
                    octx.drawImage(srcEl, sx, sy, sw, sh, 0, 0, cropW, cropH);
                }
                newBaseEl = off;
                newBaseDataUrl = off.toDataURL('image/png');
                padState.baseImageEl = newBaseEl;
                padState.baseImageDataUrl = newBaseDataUrl;
            } catch (err) {
                if (typeof showToast === 'function') showToast('底图裁剪异常：' + (err.message || ''));
            }
        }

        // 平移或旋转映射已有笔触
        const cosTheta = Math.cos(effectiveRad);
        const sinTheta = Math.sin(effectiveRad);
        padState.strokes.forEach(stroke => {
            if (Array.isArray(stroke.points)) {
                stroke.points.forEach(pt => {
                    if (hasRotation) {
                        const dx = pt.x - cx;
                        const dy = pt.y - cy;
                        pt.x = dx * cosTheta - dy * sinTheta + cropW / 2;
                        pt.y = dx * sinTheta + dy * cosTheta + cropH / 2;
                    } else {
                        pt.x -= cropX;
                        pt.y -= cropY;
                    }
                });
            }
        });

        // 裁剪历史入栈
        const historyAction = {
            type: 'crop',
            prevW,
            prevH,
            newW: cropW,
            newH: cropH,
            cropX,
            cropY,
            cropW,
            cropH,
            rotationDeg,
            effectiveRad,
            cx,
            cy,
            prevBaseDataUrl,
            prevBaseUrl,
            newBaseDataUrl
        };

        if (!padState.undoStack) padState.undoStack = [];
        padState.undoStack.push(historyAction);
        padState.redoStack = [];

        padState.canvasW = cropW;
        padState.canvasH = cropH;
        dom.canvasW.value = cropW;
        dom.canvasH.value = cropH;
        if (dom.canvasInfo) dom.canvasInfo.textContent = cropW + ' × ' + cropH;

        cancelCrop();

        applyCanvasViewport();
        renderAll();
        updateHistoryButtons();
        if (typeof showToast === 'function') {
            const rotNote = hasRotation ? ` · 旋转 ${rotationDeg.toFixed(1)}°` : '';
            showToast(`已完成裁剪 (${cropW} × ${cropH}${rotNote})`);
        }
    }

    function onCropPointerDown(e) {
        if (e.__cropHandled) return;
        // 如果点击发生在底部裁剪控制栏、旋转面板、裁剪右键菜单或侧边栏工具栏内部，允许其原生点击与交互，绝不拦截！
        if (e.target.closest && (
            e.target.closest('.sketch-crop-hud') ||
            e.target.closest('.sketch-crop-rotate-panel') ||
            e.target.closest('.sketch-crop-menu') ||
            e.target.closest('.sketch-panel') ||
            e.target.closest('.sketch-toolbar') ||
            e.target.closest('.sketch-custom-dropdown-list')
        )) {
            return;
        }

        e.__cropHandled = true;
        if (e.button === 2) return; // 右键由 contextmenu 处理

        // 缩放/平移快捷手势支持：按住空格+左键，或者鼠标中键拖拽画布
        if (e.button === 1 || (padState.spaceDown && e.button === 0)) {
            startPan(e);
            return;
        }

        const rotHandleEl = e.target.closest ? e.target.closest('.sketch-crop-rot-handle') : null;
        const handleEl = e.target.closest ? e.target.closest('.sketch-crop-handle') : null;
        const boxEl = e.target.closest ? e.target.closest('.sketch-crop-box') : null;
        const pt = eventToCanvasPoint(e, false);
        const cw = padState.canvasW;
        const ch = padState.canvasH;

        // 场景 1：有选区状态 (Has active crop selection)
        if (padState.crop && padState.crop.active && padState.crop.w > 0 && padState.crop.h > 0) {
            // 1.1 选区四角外围手柄 -> 旋转选区！
            if (rotHandleEl && rotHandleEl.dataset.rotHandle) {
                e.preventDefault();
                e.stopPropagation();
                const cx = padState.crop.x + padState.crop.w / 2;
                const cy = padState.crop.y + padState.crop.h / 2;
                const initialAngleRad = Math.atan2(pt.rawY - cy, pt.rawX - cx);
                padState.cropDragging = {
                    mode: 'rotate',
                    handle: rotHandleEl.dataset.rotHandle,
                    cx,
                    cy,
                    initialAngleRad,
                    origRotation: padState.crop.rotation || 0
                };
                try { rotHandleEl.setPointerCapture(e.pointerId); } catch (_) {}
                return;
            }

            // 1.2 缩放选区手柄
            if (handleEl && handleEl.dataset.handle) {
                e.preventDefault();
                e.stopPropagation();
                const handle = handleEl.dataset.handle;
                padState.cropDragging = {
                    mode: 'handle',
                    handle,
                    startX: pt.x,
                    startY: pt.y,
                    origCrop: {
                        x: padState.crop.x,
                        y: padState.crop.y,
                        w: padState.crop.w,
                        h: padState.crop.h,
                        r: padState.crop.x + padState.crop.w,
                        b: padState.crop.y + padState.crop.h,
                        cx: padState.crop.x + padState.crop.w / 2,
                        cy: padState.crop.y + padState.crop.h / 2
                    }
                };
                try { handleEl.setPointerCapture(e.pointerId); } catch (_) {}
                return;
            }

            // 1.3 选框内部 -> 平移选区位置
            if (boxEl) {
                e.preventDefault();
                e.stopPropagation();
                padState.cropDragging = {
                    mode: 'move',
                    startX: pt.x,
                    startY: pt.y,
                    origCrop: {
                        x: padState.crop.x,
                        y: padState.crop.y,
                        w: padState.crop.w,
                        h: padState.crop.h
                    }
                };
                try { boxEl.setPointerCapture(e.pointerId); } catch (_) {}
                return;
            }
        }

        // 场景 2：无选区状态 (或者在有选区时点击了选框外部)
        const cornerMargin = 32;
        const isOutsideImage = pt.rawX < 0 || pt.rawX > cw || pt.rawY < 0 || pt.rawY > ch;
        const isNearImageCorner = (
            (pt.rawX < cornerMargin || pt.rawX > cw - cornerMargin) &&
            (pt.rawY < cornerMargin || pt.rawY > ch - cornerMargin)
        );

        const hasActiveSelection = !!(padState.crop && padState.crop.active && padState.crop.w > 0 && padState.crop.h > 0);

        // 如果【没有选区】且【鼠标在图片外部边缘】：直接旋转图片本身！
        if (!hasActiveSelection && (isOutsideImage || isNearImageCorner)) {
            e.preventDefault();
            const cx = cw / 2;
            const cy = ch / 2;
            const initialAngleRad = Math.atan2(pt.rawY - cy, pt.rawX - cx);
            padState.cropDragging = {
                mode: 'rotate_image_direct',
                cx,
                cy,
                initialAngleRad,
                currentDiffDeg: 0
            };
            try {
                if (dom.stage && typeof dom.stage.setPointerCapture === 'function') {
                    dom.stage.setPointerCapture(e.pointerId);
                } else if (e.target && typeof e.target.setPointerCapture === 'function') {
                    e.target.setPointerCapture(e.pointerId);
                }
            } catch (_) {}
            return;
        }

        // 否则（在图片内部点击）：开始拖拽创建新的裁剪选区
        e.preventDefault();
        padState.cropDragging = {
            mode: 'create',
            startX: pt.x,
            startY: pt.y,
            origCrop: { x: pt.x, y: pt.y, w: 0, h: 0 }
        };
        if (!padState.crop) {
            padState.crop = { active: true, x: Math.round(pt.x), y: Math.round(pt.y), w: 0, h: 0, rotation: 0 };
        } else {
            padState.crop.active = true;
            padState.crop.x = Math.round(pt.x);
            padState.crop.y = Math.round(pt.y);
            padState.crop.w = 0;
            padState.crop.h = 0;
            padState.crop.rotation = 0;
        }
        resetCropPreviewTransform();
        updateCropUI();
        try {
            if (dom.stage && typeof dom.stage.setPointerCapture === 'function') {
                dom.stage.setPointerCapture(e.pointerId);
            } else if (e.target && typeof e.target.setPointerCapture === 'function') {
                e.target.setPointerCapture(e.pointerId);
            }
        } catch (_) {}
    }

    function onCropPointerMove(e) {
        if (!padState.cropDragging) {
            // 如果鼠标移动在底部控制栏或弹窗面板上，恢复默认指针，不显示旋转光标
            if (e.target.closest && (
                e.target.closest('.sketch-crop-hud') ||
                e.target.closest('.sketch-crop-rotate-panel') ||
                e.target.closest('.sketch-crop-menu') ||
                e.target.closest('.sketch-panel') ||
                e.target.closest('.sketch-toolbar') ||
                e.target.closest('.sketch-custom-dropdown-list')
            )) {
                dom.stage?.classList.remove('sketch-crop-rot-cursor');
                dom.cropOverlay?.classList.remove('sketch-crop-rot-cursor');
                return;
            }

            // 未拖拽时更新光标形态
            const hasSelection = !!(padState.crop && padState.crop.active && padState.crop.w > 0 && padState.crop.h > 0);
            if (!hasSelection) {
                const pt = eventToCanvasPoint(e, false);
                const cw = padState.canvasW;
                const ch = padState.canvasH;
                const cornerMargin = 32;
                const isOutsideImage = pt.rawX < 0 || pt.rawX > cw || pt.rawY < 0 || pt.rawY > ch;
                const isNearImageCorner = (
                    (pt.rawX < cornerMargin || pt.rawX > cw - cornerMargin) &&
                    (pt.rawY < cornerMargin || pt.rawY > ch - cornerMargin)
                );
                if (isOutsideImage || isNearImageCorner) {
                    dom.stage?.classList.add('sketch-crop-rot-cursor');
                    dom.cropOverlay?.classList.add('sketch-crop-rot-cursor');
                } else {
                    dom.stage?.classList.remove('sketch-crop-rot-cursor');
                    dom.cropOverlay?.classList.remove('sketch-crop-rot-cursor');
                }
            } else {
                dom.stage?.classList.remove('sketch-crop-rot-cursor');
                dom.cropOverlay?.classList.remove('sketch-crop-rot-cursor');
            }
            return;
        }

        const drag = padState.cropDragging;
        const pt = eventToCanvasPoint(e, false);

        // 1. 无选区：直接旋转整张图片本身 (60fps GPU 预览)
        if (drag.mode === 'rotate_image_direct') {
            const currentAngleRad = Math.atan2(pt.rawY - drag.cy, pt.rawX - drag.cx);
            let diffDeg = (currentAngleRad - drag.initialAngleRad) * 180 / Math.PI;
            while (diffDeg > 180) diffDeg -= 360;
            while (diffDeg < -180) diffDeg += 360;
            if (padState.shiftDown || e.shiftKey) {
                diffDeg = Math.round(diffDeg / 15) * 15;
            }
            drag.currentDiffDeg = Math.round(diffDeg * 10) / 10;
            const curDeg = drag.currentDiffDeg;

            dom.mainCanvas.style.transformOrigin = 'center center';
            dom.mainCanvas.style.transform = `rotate(${curDeg}deg)`;
            dom.liveCanvas.style.transformOrigin = 'center center';
            dom.liveCanvas.style.transform = `rotate(${curDeg}deg)`;

            const rotText = (curDeg === 0 ? '0.0°' : ((curDeg > 0 ? '+' : '') + curDeg.toFixed(1) + '°'));
            if (dom.cropHudAngleVal) dom.cropHudAngleVal.textContent = rotText;
            if (dom.cropHudAngle) dom.cropHudAngle.classList.toggle('active', Math.abs(curDeg) > 0.05);
            if (dom.cropRotBadge) dom.cropRotBadge.textContent = rotText;
            if (dom.cropRotSlider) dom.cropRotSlider.value = curDeg;
            return;
        }

        // 2. 有选区：旋转裁剪选区
        if (drag.mode === 'rotate') {
            const currentAngleRad = Math.atan2(pt.rawY - drag.cy, pt.rawX - drag.cx);
            let diffDeg = (currentAngleRad - drag.initialAngleRad) * 180 / Math.PI;
            let nextRotation = drag.origRotation + diffDeg;
            while (nextRotation > 180) nextRotation -= 360;
            while (nextRotation < -180) nextRotation += 360;
            // 按住 Shift 锁定 15° 步进
            if (padState.shiftDown || e.shiftKey) {
                nextRotation = Math.round(nextRotation / 15) * 15;
            }
            padState.crop.rotation = Math.round(nextRotation * 10) / 10;
            updateCropUI();
            return;
        }

        const orig = drag.origCrop;
        const dx = pt.x - drag.startX;
        const dy = pt.y - drag.startY;
        const isShift = padState.shiftDown;
        const isAlt = e.altKey;
        const ratioVal = padState.crop.ratio !== 'free' ? getNumericRatio(padState.crop.ratio) : (isShift ? (orig.w && orig.h ? orig.w / orig.h : 1) : null);

        if (drag.mode === 'move') {
            const nx = clamp(orig.x + dx, 0, padState.canvasW - orig.w);
            const ny = clamp(orig.y + dy, 0, padState.canvasH - orig.h);
            padState.crop.x = Math.round(nx);
            padState.crop.y = Math.round(ny);
            updateCropUI();
            return;
        }

        if (drag.mode === 'create') {
            let x1 = Math.min(drag.startX, pt.x);
            let y1 = Math.min(drag.startY, pt.y);
            let x2 = Math.max(drag.startX, pt.x);
            let y2 = Math.max(drag.startY, pt.y);
            let w = x2 - x1;
            let h = y2 - y1;
            if (ratioVal) {
                if (w / ratioVal > h) h = w / ratioVal;
                else w = h * ratioVal;
                if (pt.x < drag.startX) x1 = drag.startX - w;
                else x2 = drag.startX + w;
                if (pt.y < drag.startY) y1 = drag.startY - h;
                else y2 = drag.startY + h;
            }
            padState.crop.active = true;
            padState.crop.x = clamp(Math.round(x1), 0, padState.canvasW);
            padState.crop.y = clamp(Math.round(y1), 0, padState.canvasH);
            padState.crop.w = clamp(Math.round(w), 0, padState.canvasW - padState.crop.x);
            padState.crop.h = clamp(Math.round(h), 0, padState.canvasH - padState.crop.y);
            updateCropUI();
            return;
        }

        if (drag.mode === 'handle') {
            const hKey = drag.handle;
            let x = orig.x, y = orig.y, w = orig.w, h = orig.h;

            if (hKey === 'se') {
                if (isAlt) {
                    w = Math.max(16, orig.w + dx * 2);
                    h = Math.max(16, orig.h + dy * 2);
                    if (ratioVal) { if (w / ratioVal > h) h = w / ratioVal; else w = h * ratioVal; }
                    x = orig.cx - w / 2;
                    y = orig.cy - h / 2;
                } else {
                    w = Math.max(16, orig.w + dx);
                    h = Math.max(16, orig.h + dy);
                    if (ratioVal) { if (w / ratioVal > h) h = w / ratioVal; else w = h * ratioVal; }
                }
            } else if (hKey === 'nw') {
                if (isAlt) {
                    w = Math.max(16, orig.w - dx * 2);
                    h = Math.max(16, orig.h - dy * 2);
                    if (ratioVal) { if (w / ratioVal > h) h = w / ratioVal; else w = h * ratioVal; }
                    x = orig.cx - w / 2;
                    y = orig.cy - h / 2;
                } else {
                    w = Math.max(16, orig.w - dx);
                    h = Math.max(16, orig.h - dy);
                    if (ratioVal) { if (w / ratioVal > h) h = w / ratioVal; else w = h * ratioVal; }
                    x = orig.r - w;
                    y = orig.b - h;
                }
            } else if (hKey === 'ne') {
                if (isAlt) {
                    w = Math.max(16, orig.w + dx * 2);
                    h = Math.max(16, orig.h - dy * 2);
                    if (ratioVal) { if (w / ratioVal > h) h = w / ratioVal; else w = h * ratioVal; }
                    x = orig.cx - w / 2;
                    y = orig.cy - h / 2;
                } else {
                    w = Math.max(16, orig.w + dx);
                    h = Math.max(16, orig.h - dy);
                    if (ratioVal) { if (w / ratioVal > h) h = w / ratioVal; else w = h * ratioVal; }
                    y = orig.b - h;
                }
            } else if (hKey === 'sw') {
                if (isAlt) {
                    w = Math.max(16, orig.w - dx * 2);
                    h = Math.max(16, orig.h + dy * 2);
                    if (ratioVal) { if (w / ratioVal > h) h = w / ratioVal; else w = h * ratioVal; }
                    x = orig.cx - w / 2;
                    y = orig.cy - h / 2;
                } else {
                    w = Math.max(16, orig.w - dx);
                    h = Math.max(16, orig.h + dy);
                    if (ratioVal) { if (w / ratioVal > h) h = w / ratioVal; else w = h * ratioVal; }
                    x = orig.r - w;
                }
            } else if (hKey === 'e') {
                w = Math.max(16, orig.w + (isAlt ? dx * 2 : dx));
                if (ratioVal) h = w / ratioVal;
                if (isAlt) { x = orig.cx - w / 2; y = orig.cy - h / 2; }
                else if (ratioVal) { y = orig.cy - h / 2; }
            } else if (hKey === 'w') {
                w = Math.max(16, orig.w - (isAlt ? dx * 2 : dx));
                if (ratioVal) h = w / ratioVal;
                if (isAlt) { x = orig.cx - w / 2; y = orig.cy - h / 2; }
                else { x = orig.r - w; if (ratioVal) y = orig.cy - h / 2; }
            } else if (hKey === 's') {
                h = Math.max(16, orig.h + (isAlt ? dy * 2 : dy));
                if (ratioVal) w = h * ratioVal;
                if (isAlt) { x = orig.cx - w / 2; y = orig.cy - h / 2; }
                else if (ratioVal) { x = orig.cx - w / 2; }
            } else if (hKey === 'n') {
                h = Math.max(16, orig.h - (isAlt ? dy * 2 : dy));
                if (ratioVal) w = h * ratioVal;
                if (isAlt) { x = orig.cx - w / 2; y = orig.cy - h / 2; }
                else { y = orig.b - h; if (ratioVal) x = orig.cx - w / 2; }
            }

            // 边界约束
            if (x < 0) { w += x; x = 0; }
            if (y < 0) { h += y; y = 0; }
            if (x + w > padState.canvasW) { w = padState.canvasW - x; }
            if (y + h > padState.canvasH) { h = padState.canvasH - y; }

            padState.crop.x = Math.round(x);
            padState.crop.y = Math.round(y);
            padState.crop.w = Math.max(16, Math.round(w));
            padState.crop.h = Math.max(16, Math.round(h));
            updateCropUI();
        }
    }

    function onCropPointerUp(e) {
        if (!padState.cropDragging) return;
        try {
            if (e && e.target && typeof e.target.releasePointerCapture === 'function') {
                e.target.releasePointerCapture(e.pointerId);
            }
            if (dom.stage && typeof dom.stage.releasePointerCapture === 'function') {
                dom.stage.releasePointerCapture(e.pointerId);
            }
        } catch (_) {}

        const drag = padState.cropDragging;
        const mode = drag.mode;
        padState.cropDragging = null;

        // 1. 无选区下的图片直接旋转提交
        if (mode === 'rotate_image_direct') {
            const deg = drag.currentDiffDeg || 0;
            resetCropPreviewTransform();
            if (Math.abs(deg) >= 0.1) {
                // 自动以 Bounding Box 扩宽画布无损旋转整张图片本身
                rotateImageFree(deg, true);
            } else {
                updateCropUI();
            }
            return;
        }

        // 2. 选区操作
        if (mode === 'create') {
            if (padState.crop.w < 10 || padState.crop.h < 10) {
                // 点击但未实质拖拽，重置为无选区状态
                padState.crop.active = false;
                padState.crop.w = 0;
                padState.crop.h = 0;
                padState.crop.rotation = 0;
                updateCropUI();
            }
        } else if (padState.crop.w < 16 || padState.crop.h < 16) {
            padState.crop.w = Math.max(16, padState.crop.w);
            padState.crop.h = Math.max(16, padState.crop.h);
            updateCropUI();
        }
    }

    // ----- 撤销 / 重做 / 清空 -----
    // 裁剪历史只存 dataURL，撤销/重做时按需重建底图元素
    async function restoreCropBaseImage(dataUrl, fallbackUrl) {
        padState.baseImageDataUrl = dataUrl || '';
        padState.baseImageUrl = fallbackUrl != null ? fallbackUrl : padState.baseImageUrl;
        const src = dataUrl || fallbackUrl || '';
        if (!src) {
            padState.baseImageEl = null;
            padState.baseImageLoaded = false;
            return;
        }
        try {
            padState.baseImageEl = await loadSketchBaseImage(src);
            padState.baseImageLoaded = true;
            padState.baseImageError = false;
        } catch (err) {
            padState.baseImageEl = null;
            padState.baseImageLoaded = false;
            padState.baseImageError = true;
            if (typeof showToast === 'function') showToast('底图恢复失败');
        }
        applyCanvasViewport();
        renderAll();
    }

    function undo() {
        if (!padState.undoStack || padState.undoStack.length === 0) return;
        const action = padState.undoStack.pop();
        if (action.type === 'stroke') {
            const idx = padState.strokes.indexOf(action.stroke);
            if (idx !== -1) {
                padState.strokes.splice(idx, 1);
            } else {
                padState.strokes.pop();
            }
            if (!padState.redoStack) padState.redoStack = [];
            padState.redoStack.push(action);
            renderAll();
        } else if (action.type === 'flip_h') {
            flipCanvasHorizontal(false);
            restoreCropBaseImage(action.prevBaseDataUrl, padState.baseImageUrl);
            if (!padState.redoStack) padState.redoStack = [];
            padState.redoStack.push(action);
            if (typeof showToast === 'function') showToast('已撤销水平镜像');
        } else if (action.type === 'flip_v') {
            flipCanvasVertical(false);
            restoreCropBaseImage(action.prevBaseDataUrl, padState.baseImageUrl);
            if (!padState.redoStack) padState.redoStack = [];
            padState.redoStack.push(action);
            if (typeof showToast === 'function') showToast('已撤销垂直镜像');
        } else if (action.type === 'rotate_90') {
            const reverseDir = action.direction === 'cw' ? 'ccw' : 'cw';
            rotateCanvas90(reverseDir, false);
            restoreCropBaseImage(action.prevBaseDataUrl, padState.baseImageUrl);
            if (!padState.redoStack) padState.redoStack = [];
            padState.redoStack.push(action);
            if (typeof showToast === 'function') showToast('已撤销旋转');
        } else if (action.type === 'rotate_image_free') {
            padState.canvasW = action.prevW;
            padState.canvasH = action.prevH;
            if (dom.canvasW) dom.canvasW.value = action.prevW;
            if (dom.canvasH) dom.canvasH.value = action.prevH;
            if (dom.canvasInfo) dom.canvasInfo.textContent = action.prevW + ' × ' + action.prevH;
            const cxOld = action.prevW / 2;
            const cyOld = action.prevH / 2;
            const cxNew = action.newW / 2;
            const cyNew = action.newH / 2;
            const revRad = -action.degrees * Math.PI / 180;
            const cosR = Math.cos(revRad);
            const sinR = Math.sin(revRad);
            padState.strokes.forEach(stroke => {
                if (Array.isArray(stroke.points)) {
                    stroke.points.forEach(pt => {
                        const dx = pt.x - cxNew;
                        const dy = pt.y - cyNew;
                        pt.x = cxOld + dx * cosR - dy * sinR;
                        pt.y = cyOld + dx * sinR + dy * cosR;
                    });
                }
            });
            restoreCropBaseImage(action.prevBaseDataUrl, padState.baseImageUrl);
            if (!padState.redoStack) padState.redoStack = [];
            padState.redoStack.push(action);
            applyCanvasViewport();
            renderAll();
            if (padState.tool === 'crop') initCropBox();
            if (typeof showToast === 'function') showToast('已撤销自由旋转');
        } else if (action.type === 'crop') {
            padState.canvasW = action.prevW;
            padState.canvasH = action.prevH;
            const revRad = action.effectiveRad !== undefined ? -action.effectiveRad : ((action.rotationDeg || 0) * Math.PI / 180);
            const hasRotation = Math.abs(revRad) > 0.0001;
            const cosTheta = Math.cos(revRad);
            const sinTheta = Math.sin(revRad);
            padState.strokes.forEach(stroke => {
                if (Array.isArray(stroke.points)) {
                    stroke.points.forEach(pt => {
                        if (hasRotation) {
                            const nx = pt.x - action.newW / 2;
                            const ny = pt.y - action.newH / 2;
                            pt.x = nx * cosTheta - ny * sinTheta + action.cx;
                            pt.y = nx * sinTheta + ny * cosTheta + action.cy;
                        } else {
                            pt.x += action.cropX;
                            pt.y += action.cropY;
                        }
                    });
                }
            });
            dom.canvasW.value = action.prevW;
            dom.canvasH.value = action.prevH;
            if (dom.canvasInfo) dom.canvasInfo.textContent = action.prevW + ' × ' + action.prevH;
            if (!padState.redoStack) padState.redoStack = [];
            padState.redoStack.push(action);
            applyCanvasViewport();
            renderAll();
            restoreCropBaseImage(action.prevBaseDataUrl, action.prevBaseUrl);
            if (padState.tool === 'crop') initCropBox();
            if (typeof showToast === 'function') showToast('已撤销裁剪');
        } else if (action.type === 'clear') {
            padState.strokes = action.strokes.slice();
            if (!padState.redoStack) padState.redoStack = [];
            padState.redoStack.push(action);
            renderAll();
        }
        updateStatus();
    }

    function redo() {
        if (!padState.redoStack || padState.redoStack.length === 0) return;
        const action = padState.redoStack.pop();
        if (action.type === 'stroke') {
            padState.strokes.push(action.stroke);
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push(action);
            renderAll();
        } else if (action.type === 'flip_h') {
            flipCanvasHorizontal(false);
            restoreCropBaseImage(action.newBaseDataUrl, padState.baseImageUrl);
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push(action);
            if (typeof showToast === 'function') showToast('已重做水平镜像');
        } else if (action.type === 'flip_v') {
            flipCanvasVertical(false);
            restoreCropBaseImage(action.newBaseDataUrl, padState.baseImageUrl);
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push(action);
            if (typeof showToast === 'function') showToast('已重做垂直镜像');
        } else if (action.type === 'rotate_90') {
            rotateCanvas90(action.direction, false);
            restoreCropBaseImage(action.newBaseDataUrl, padState.baseImageUrl);
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push(action);
            if (typeof showToast === 'function') showToast('已重做旋转');
        } else if (action.type === 'rotate_image_free') {
            padState.canvasW = action.newW;
            padState.canvasH = action.newH;
            if (dom.canvasW) dom.canvasW.value = action.newW;
            if (dom.canvasH) dom.canvasH.value = action.newH;
            if (dom.canvasInfo) dom.canvasInfo.textContent = action.newW + ' × ' + action.newH;
            const cxOld = action.prevW / 2;
            const cyOld = action.prevH / 2;
            const cxNew = action.newW / 2;
            const cyNew = action.newH / 2;
            const rotRad = action.degrees * Math.PI / 180;
            const cosR = Math.cos(rotRad);
            const sinR = Math.sin(rotRad);
            padState.strokes.forEach(stroke => {
                if (Array.isArray(stroke.points)) {
                    stroke.points.forEach(pt => {
                        const dx = pt.x - cxOld;
                        const dy = pt.y - cyOld;
                        pt.x = cxNew + dx * cosR - dy * sinR;
                        pt.y = cyNew + dx * sinR + dy * cosR;
                    });
                }
            });
            restoreCropBaseImage(action.newBaseDataUrl, padState.baseImageUrl);
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push(action);
            applyCanvasViewport();
            renderAll();
            if (padState.tool === 'crop') initCropBox();
            if (typeof showToast === 'function') showToast('已重做自由旋转');
        } else if (action.type === 'crop') {
            padState.canvasW = action.newW;
            padState.canvasH = action.newH;
            const fwdRad = action.effectiveRad !== undefined ? action.effectiveRad : -((action.rotationDeg || 0) * Math.PI / 180);
            const hasRotation = Math.abs(fwdRad) > 0.0001;
            const cosTheta = Math.cos(fwdRad);
            const sinTheta = Math.sin(fwdRad);
            padState.strokes.forEach(stroke => {
                if (Array.isArray(stroke.points)) {
                    stroke.points.forEach(pt => {
                        if (hasRotation) {
                            const dx = pt.x - action.cx;
                            const dy = pt.y - action.cy;
                            pt.x = dx * cosTheta - dy * sinTheta + action.newW / 2;
                            pt.y = dx * sinTheta + dy * cosTheta + action.newH / 2;
                        } else {
                            pt.x -= action.cropX;
                            pt.y -= action.cropY;
                        }
                    });
                }
            });
            dom.canvasW.value = action.newW;
            dom.canvasH.value = action.newH;
            if (dom.canvasInfo) dom.canvasInfo.textContent = action.newW + ' × ' + action.newH;
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push(action);
            applyCanvasViewport();
            renderAll();
            restoreCropBaseImage(action.newBaseDataUrl, padState.baseImageUrl);
            if (padState.tool === 'crop') initCropBox();
            if (typeof showToast === 'function') showToast('已重做裁剪');
        } else if (action.type === 'clear') {
            padState.strokes = [];
            if (!padState.undoStack) padState.undoStack = [];
            padState.undoStack.push(action);
            renderAll();
        }
        updateStatus();
    }

    function clearCanvas() {
        if (padState.strokes.length === 0) return;
        if (!padState.undoStack) padState.undoStack = [];
        padState.undoStack.push({ type: 'clear', strokes: padState.strokes.slice() });
        padState.strokes = [];
        padState.redoStack = [];
        renderAll();
        updateStatus();
    }

    // ----- 状态栏 -----
    function updateStatus() {
        dom.statusStrokes.textContent = padState.strokes.length;
        if (dom.canvasInfo) dom.canvasInfo.textContent = padState.canvasW + ' × ' + padState.canvasH;
        updateHistoryButtons();
    }

    function updateHistoryButtons() {
        if (!dom) return;
        // 撤销能力只由 undoStack 决定：打开已保存草图时不再把既有笔触塞入撤销栈，
        // 因此不能再用 strokes.length 兜底，否则按钮会在无可撤销动作时仍处于可点状态
        const canUndo = !!(padState.undoStack && padState.undoStack.length > 0);
        const canRedo = !!(padState.redoStack && padState.redoStack.length > 0);
        if (dom.undoBtn) dom.undoBtn.disabled = !canUndo;
        if (dom.redoBtn) dom.redoBtn.disabled = !canRedo;
    }

    function updateCursorStatus(pt) {
        dom.statusCursor.textContent = Math.round(pt.x) + ', ' + Math.round(pt.y);
        if (padState.usePressure && pt.pointerType !== 'mouse') {
            const p = pt.p || 0;
            dom.statusPressure.textContent = p.toFixed(2);
            dom.pressureBarFill.style.width = (p * 100) + '%';
        } else {
            dom.statusPressure.textContent = pt.pointerType === 'mouse' ? '鼠标' : '笔';
            dom.pressureBarFill.style.width = pt.pointerType === 'mouse' ? '0%' : '50%';
        }
    }

    // ----- 键盘 -----
    function isPadOpen() {
        return !!(dom && dom.overlay && dom.overlay.classList.contains('show'));
    }

    function isEditableTarget(target) {
        if (!target) return false;
        if (target.isContentEditable) return true;
        const tag = (target.tagName || '').toUpperCase();
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    }

    function stopCanvasShortcut(e) {
        e.__sketchPadShortcutHandled = true;
        e.__shortcutManagerHandled = true;
        e.__canvasHistoryShortcutHandled = true;
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    }

    function onSketchContextMenu(e) {
        if (!isPadOpen()) return;
        e.preventDefault();
        stopCanvasShortcut(e);
    }

    function onSketchPointerFirewall(e) {
        if (!isPadOpen()) return;
        const insidePad = dom && dom.overlay && dom.overlay.contains(e.target);
        const isLeftButton = e.button === 0;
        const isRightButton = e.button === 2;
        const isAuxOrContextButton = e.button === 1 || e.button === 2 || e.type === 'auxclick';

        // 画板内部 Space + 左键必须继续交给 liveCanvas 的 pointerdown/pointermove，才能启动平移。
        if (insidePad && isLeftButton && (padState.spaceDown || padState.suppressPan)) {
            e.preventDefault();
            return;
        }

        // 裁剪工具下，左键与中键全部允许正常流转，支持背景边缘旋转与中键画布平移
        if (insidePad && padState.tool === 'crop' && (isLeftButton || e.button === 1)) {
            return;
        }

        // 画板内部 Alt + 右键必须继续交给 liveCanvas，用于大小/硬度 HUD。
        if (insidePad && isRightButton && e.altKey) {
            e.preventDefault();
            return;
        }

        // 穿透到画板外、右键/中键/辅助点击全部吃掉，避免唤醒主画布或 WebView2 菜单。
        if (!insidePad || isAuxOrContextButton) {
            e.preventDefault();
            stopCanvasShortcut(e);
        }
    }

    function updateGrabMode() {
        if (!dom || !dom.stage || !dom.host) return;
        dom.stage.classList.toggle('sketch-space-pan', !!padState.spaceDown && !padState.suppressPan);
        dom.stage.classList.toggle('sketch-panning', !!padState.suppressPan);
        dom.host.classList.toggle('sketch-space-pan', !!padState.spaceDown && !padState.suppressPan);
        dom.host.classList.toggle('sketch-panning', !!padState.suppressPan);
    }

    function onKeydown(e) {
        if (!isPadOpen()) return;
        if (e.__sketchPadShortcutHandled) return;

        const key = String(e.key || '');
        const lower = key.toLowerCase();
        const isCtrl = e.ctrlKey || e.metaKey;
        const editable = isEditableTarget(e.target) || isEditableTarget(document.activeElement);

        // 画板打开时，所有键盘事件都不允许继续传给主画布。
        stopCanvasShortcut(e);

        if (key === 'Shift') padState.shiftDown = true;

        // Windows/WebView 会把 Alt → Space 当作窗口系统菜单链路。
        // 草图画板打开时必须在键盘层面直接取消 Alt、Alt+Space 和 Space 默认行为。
        if (key === 'Alt' || e.altKey) {
            e.preventDefault();
        }
        if (key === ' ' || e.code === 'Space') {
            padState.spaceDown = true;
            e.preventDefault();
            if (document.activeElement && !isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
                document.activeElement.blur();
            }
            updateGrabMode();
            return;
        }

        if (editable) {
            if (key === 'Escape') {
                e.preventDefault();
                if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
            }
            return;
        }

        // 裁剪模式独立快捷键处理
        if (padState.tool === 'crop') {
            if (key === 'Enter' || e.code === 'NumpadEnter') {
                e.preventDefault();
                applyCrop();
                return;
            }
            if (key === 'Escape') {
                e.preventDefault();
                cancelCrop();
                return;
            }
            if (key === 'ArrowLeft') {
                e.preventDefault();
                nudgeCrop(-1 * (e.shiftKey ? 10 : 1), 0);
                return;
            }
            if (key === 'ArrowRight') {
                e.preventDefault();
                nudgeCrop(1 * (e.shiftKey ? 10 : 1), 0);
                return;
            }
            if (key === 'ArrowUp') {
                e.preventDefault();
                nudgeCrop(0, -1 * (e.shiftKey ? 10 : 1));
                return;
            }
            if (key === 'ArrowDown') {
                e.preventDefault();
                nudgeCrop(0, 1 * (e.shiftKey ? 10 : 1));
                return;
            }
        }

        if (key === 'Escape') {
            e.preventDefault();
            requestClosePad();
            return;
        }
        if (isCtrl && !e.shiftKey && lower === 's') { e.preventDefault(); saveAndClose(); return; }
        if (isCtrl && e.shiftKey && lower === 's') { e.preventDefault(); saveAndClose(); setTimeout(() => { window.saveWorkspaceAs?.(); }, 80); return; }
        if (isCtrl && !e.shiftKey && lower === 'z') { e.preventDefault(); undo(); return; }
        if (isCtrl && (lower === 'y' || (e.shiftKey && lower === 'z'))) { e.preventDefault(); redo(); return; }
        if (!isCtrl && !e.altKey) {
            if (lower === 'b') { e.preventDefault(); setTool('brush'); }
            else if (lower === 'p') { e.preventDefault(); setTool('pencil'); }
            else if (lower === 'm') { e.preventDefault(); setTool('marker'); }
            else if (lower === 'e') { e.preventDefault(); setTool('eraser'); }
            else if (lower === 'c') { e.preventDefault(); setTool('crop'); }
            else if (lower === 'l') { e.preventDefault(); setTool('line'); }
            else if (lower === 'r') { e.preventDefault(); setTool('rect'); }
            else if (lower === 'o') { e.preventDefault(); setTool('ellipse'); }
            else if (lower === 'i') { e.preventDefault(); setTool('picker'); }
            else if (key === '[') { e.preventDefault(); setSizeBy(-2); }
            else if (key === ']') { e.preventDefault(); setSizeBy(+2); }
        }
    }

    function onKeyup(e) {
        if (!isPadOpen()) return;
        if (e.__sketchPadShortcutHandled) return;
        stopCanvasShortcut(e);
        const key = String(e.key || '');
        if (key === 'Shift') padState.shiftDown = false;
        if (key === 'Alt' || e.altKey) e.preventDefault();
        if (key === ' ' || e.code === 'Space') {
            padState.spaceDown = false;
            if (padState.suppressPan) endPan();
            updateGrabMode();
            e.preventDefault();
        }
    }

    function setSizeBy(delta) {
        const v = clamp(padState.size + delta, BRUSH_SIZE_MIN, BRUSH_SIZE_MAX);
        padState.size = v;
        syncSizeUI();
        updateBrushCursor();
        savePrefs();
    }

    // ----- 导出 / 保存 / 关闭 -----
    // 未保存判定使用轻量指纹，不再对全部笔触做完整 JSON 序列化：
    // 长时间绘画后 strokes 内的点数可达数十万，每次关闭画板都全量 stringify 会造成明显卡顿甚至内存峰值。
    // 笔触是追加/整条撤销的，不存在中段就地改写，因此按条摘要（工具、颜色、尺寸、点数与首末点）足以识别变化。
    function makeStrokeFingerprint(stroke) {
        if (!stroke) return '-';
        const pts = Array.isArray(stroke.points) ? stroke.points : [];
        const first = pts[0];
        const last = pts[pts.length - 1];
        return [
            stroke.tool || '',
            stroke.color || '',
            stroke.strokeColor || '',
            stroke.fillColor || '',
            stroke.size || 0,
            typeof stroke.opacity === 'number' ? stroke.opacity : 1,
            stroke.hardness ?? '',
            stroke.flow ?? '',
            stroke.strokeEnabled ? 1 : 0,
            stroke.fillEnabled ? 1 : 0,
            pts.length,
            first ? `${Math.round(first.x)},${Math.round(first.y)}` : '',
            last ? `${Math.round(last.x)},${Math.round(last.y)}` : ''
        ].join('|');
    }

    function makeSaveSnapshot() {
        const strokes = Array.isArray(padState.strokes) ? padState.strokes : [];
        return JSON.stringify({
            sourceMode: padState.sourceMode,
            sourceNodeId: padState.sourceNodeId,
            sourceResultIndex: padState.sourceResultIndex,
            title: padState.title || '草图',
            canvasW: padState.canvasW,
            canvasH: padState.canvasH,
            bgColor: padState.bgColor,
            baseImageUrl: padState.baseImageUrl,
            baseImageDataUrlLength: (padState.baseImageDataUrl || '').length,
            strokeCount: strokes.length,
            strokeFingerprints: strokes.map(makeStrokeFingerprint),
            redoCount: Array.isArray(padState.redoStack) ? padState.redoStack.length : 0,
            strokeColor: padState.strokeColor,
            fillColor: padState.fillColor,
            strokeEnabled: padState.strokeEnabled,
            fillEnabled: padState.fillEnabled,
            activeColorTarget: padState.activeColorTarget
        });
    }

    function hasUnsavedChanges() {
        return makeSaveSnapshot() !== (padState.savedSnapshot || '');
    }

    function showUnsavedModal() {
        if (!dom || !dom.unsavedModal) return;
        dom.unsavedModal.classList.add('show');
        dom.unsavedModal.setAttribute('aria-hidden', 'false');
    }

    function hideUnsavedModal() {
        if (!dom || !dom.unsavedModal) return;
        dom.unsavedModal.classList.remove('show');
        dom.unsavedModal.setAttribute('aria-hidden', 'true');
    }

    function requestClosePad() {
        if (!hasUnsavedChanges()) {
            closePad(false);
            return;
        }
        showUnsavedModal();
    }

    function exportToBlob() {
        const out = document.createElement('canvas');
        out.width = padState.canvasW;
        out.height = padState.canvasH;
        const ctx = out.getContext('2d');
        if (isImageSketchMode()) {
            clearCanvasContext(ctx, out.width, out.height, null);
            drawBaseImage(ctx);
        } else {
            ctx.fillStyle = padState.bgColor || '#ffffff';
            ctx.fillRect(0, 0, out.width, out.height);
        }
        const layer = document.createElement('canvas');
        layer.width = out.width;
        layer.height = out.height;
        const layerCtx = layer.getContext('2d');
        padState.strokes.forEach(s => drawStroke(layerCtx, s));
        ctx.drawImage(layer, 0, 0);
        return out;
    }

    function exportPng() {
        const cv = exportToBlob();
        cv.toBlob((blob) => {
            if (!blob) {
                if (typeof showToast === 'function') showToast('导出失败');
                return;
            }
            const a = document.createElement('a');
            a.download = (padState.title || '草图') + '.png';
            a.href = URL.createObjectURL(blob);
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
                URL.revokeObjectURL(a.href);
                document.body.removeChild(a);
            }, 200);
            if (typeof showToast === 'function') showToast('已导出 PNG');
        }, 'image/png');
    }

    function makeThumbnail(srcCanvas, maxSize = 480) {
        const w = srcCanvas.width;
        const h = srcCanvas.height;
        const scale = Math.min(1, maxSize / Math.max(w, h));
        const tw = Math.max(1, Math.round(w * scale));
        const th = Math.max(1, Math.round(h * scale));
        const out = document.createElement('canvas');
        out.width = tw;
        out.height = th;
        out.getContext('2d').drawImage(srcCanvas, 0, 0, tw, th);
        return out.toDataURL('image/png');
    }

    // 翻页只改变大图选择。编辑期间绑定打开时的对象，不依赖活动格或会变化的下标。
    let imageSketchTarget = null;
    let sketchTarget = null;
    function isCurrentSketchTarget(target) {
        if (!target?.owner.isCurrent(target.node)) return false;
        if (target.res && !target.node.results?.includes(target.res)) return false;
        const source = target.res || target.node;
        // 从同一资源重新取原图会产生新的 blob 地址，按资源编号判断这类刷新。
        return source.url === target.url && source.imageRef === target.imageRef &&
            (!!source.imageRef || source.fullImage === target.fullImage);
    }

    function makeImageSketchPayload() {
        const hasTransformedDataUrl = typeof padState.baseImageDataUrl === 'string' && padState.baseImageDataUrl.startsWith('data:image/');
        return {
            baseImageUrl: padState.baseImageUrl || '',
            baseImageDataUrl: padState.baseImageDataUrl || '',
            baseImageRef: hasTransformedDataUrl ? '' : (padState.baseImageRef || ''),
            strokes: deepClone(padState.strokes, []),
            redoStack: deepClone(padState.redoStack, []),
            canvasW: padState.canvasW,
            canvasH: padState.canvasH,
            updatedAt: Date.now()
        };
    }

    function finishSketchEdit({ owner, node }, message) {
        markNodeDirty(node.id);
        commitCanvasEdit({}, { owner, node, edges: true });
        padState.savedSnapshot = makeSaveSnapshot();
        closePad(true);
        window.showToast?.(message);
    }

    function saveImageSketchAndClose() {
        const target = imageSketchTarget;
        if (!isCurrentSketchTarget(target)) {
            window.showToast?.('原图已更换或移除，无法写回。草图仍在编辑器中');
            return;
        }
        let cv, fullDataUrl, thumbDataUrl;
        try {
            cv = exportToBlob();
            fullDataUrl = cv.toDataURL('image/png');
            thumbDataUrl = makeThumbnail(cv, 480);
            // 小图按原尺寸导出，避免在原件登记完成前被误判为仅剩缩略图。
            if (thumbDataUrl === fullDataUrl) thumbDataUrl = '';
        } catch (err) {
            if (typeof showToast === 'function') showToast('图片来源限制，无法导出合成图；请先保存/导入到本地后再编辑');
            return;
        }
        const sketchPayload = makeImageSketchPayload();
        const ownerResources = target.owner?.imageResources;
        const registerSketchBaseRef = () => {
            if (sketchPayload.baseImageRef || typeof window.registerWorkspaceImageBlobFromUrl !== 'function') return;
            const baseSourceForRef = sketchPayload.baseImageDataUrl || sketchPayload.baseImageUrl;
            if (!baseSourceForRef) return;
            window.registerWorkspaceImageBlobFromUrl(baseSourceForRef, {
                prefix: 'sketch_base',
                filename: 'sketch_base.png',
                resources: ownerResources
            }).then(baseRef => {
                const holder = target.type === 'preview-node' ? target.res : target.node;
                if (baseRef && holder?.imageSketch === sketchPayload) {
                    sketchPayload.baseImageRef = baseRef;
                }
            }).catch(() => {});
        };
        if (target.type === 'preview-node' && target.res) {
            target.res.imageSketch = sketchPayload;
            target.res.url = fullDataUrl;
            target.res.originalUrl = fullDataUrl;
            target.res.fullImage = fullDataUrl;
            target.res.thumb = thumbDataUrl;
            target.res.origW = padState.canvasW;
            target.res.origH = padState.canvasH;
            target.res.sourceQuality = 'image-sketch';
            target.res.imageRef = '';
            if (typeof window.registerWorkspaceImageBlobFromUrl === 'function') {
                window.registerWorkspaceImageBlobFromUrl(fullDataUrl, {
                    prefix: 'sketch',
                    filename: target.res.filename || 'sketch.png',
                    resources: ownerResources
                }).then(ref => {
                    if (ref && target.res.imageSketch === sketchPayload && target.res.fullImage === fullDataUrl) target.res.imageRef = ref;
                }).catch(() => {});
            }
            registerSketchBaseRef();
        } else {
            const node = target.node;
            node.imageSketch = sketchPayload;
            node.fullImage = fullDataUrl;
            node.original = fullDataUrl;
            node.content = fullDataUrl;
            node.thumb = thumbDataUrl;
            node.origW = padState.canvasW;
            node.origH = padState.canvasH;
            node.sourceQuality = 'image-sketch';
            node.imageRef = '';
            node.title = (padState.title || node.title || '图片').replace(/^图片草图：/, '') || node.title || '图片';
            if (typeof window.registerWorkspaceImageBlobFromUrl === 'function') {
                window.registerWorkspaceImageBlobFromUrl(fullDataUrl, {
                    prefix: 'sketch',
                    filename: (node.title || 'sketch.png'),
                    resources: ownerResources
                }).then(ref => {
                    if (ref && node.imageSketch === sketchPayload && node.fullImage === fullDataUrl) node.imageRef = ref;
                }).catch(() => {});
            }
            registerSketchBaseRef();
        }
        finishSketchEdit(target, '图片草图已保存');
    }

    function saveSketchNodeAndClose() {
        const { owner, node } = sketchTarget || {};
        if (!owner?.isCurrent(node)) {
            window.showToast?.('原图已更换或移除，无法写回。草图仍在编辑器中');
            return;
        }
        const cv = exportToBlob();
        const fullDataUrl = cv.toDataURL('image/png');
        const thumbDataUrl = makeThumbnail(cv, 480);
        node.title = padState.title || node.title || '草图';
        node.canvasW = padState.canvasW;
        node.canvasH = padState.canvasH;
        node.bgColor = padState.bgColor;
        node.strokes = deepClone(padState.strokes, []);
        node.fullImage = fullDataUrl;
        node.thumb = thumbDataUrl;
        node.content = thumbDataUrl;
        node.imageRef = '';
        node.origW = padState.canvasW;
        node.origH = padState.canvasH;
        node.sourceQuality = 'sketch';

        finishSketchEdit(sketchTarget, '草图已保存');
        if (typeof debugLog === 'function') debugLog('草图节点', '保存草图', '画板内容已写回节点。', 'success', { nodeId: node.id, strokes: node.strokes.length });
    }

    function saveAndClose() {
        if (isImageSketchMode()) saveImageSketchAndClose();
        else saveSketchNodeAndClose();
    }

    function closePad(saved) {
        if (!dom) return;
        dom.overlay.classList.remove('show');
        dom.overlay.classList.remove('sketch-tool-crop');
        window.__sketchPadOpen = false;
        padState.nodeId = null;
        padState.sourceMode = 'sketch-node';
        imageSketchTarget = null;
        sketchTarget = null;
        padState.sourceNodeId = null;
        padState.sourceResultIndex = null;
        padState.sourceType = '';
        padState.baseImageUrl = '';
        padState.baseImageDataUrl = '';
        padState.baseImageRef = '';
        padState.baseImageEl = null;
        padState.baseImageLoaded = false;
        padState.baseImageError = false;
        clearPaintLayer();
        // 笔尖蒙版缓存（每项自带最多 16 张着色副本）在会话结束后不再有意义，
        // 不清理会让反复开关画板时上千张笔尖位图常驻内存
        brushTipCache.forEach(tip => { if (tip && tip.colorCache) tip.colorCache.clear(); });
        brushTipCache.clear();
        if (strokeBlendCanvas) {
            strokeBlendCanvas.width = 0;
            strokeBlendCanvas.height = 0;
            strokeBlendCanvas = null;
        }
        padState.strokes = [];
        padState.undoStack = [];
        padState.redoStack = [];
        padState.cropDragging = null;
        padState.savedSnapshot = '';
        padState.currentStroke = null;
        padState.viewZoom = 1;
        padState.viewOffsetX = 0;
        padState.viewOffsetY = 0;
        padState.spaceDown = false;
        padState.shiftDown = false;
        padState.hudActive = false;
        updateGrabMode();
        if (dom.bgPickerPopover) dom.bgPickerPopover.classList.remove('show');
        hideUnsavedModal();
        dom.hud.classList.remove('show');
        dom.brushCursor.classList.remove('visible');
        applyHostTransform();
    }

    // ----- 打开入口 -----
    function open(nodeId) {
        if (!nodeId) return;
        const owner = CanvasDocument.active;
        const node = owner?.findNode(nodeId);
        if (!node || node.type !== 'sketch') return;

        buildDom();

        sketchTarget = { owner, node };
        padState.nodeId = nodeId;
        padState.sourceMode = 'sketch-node';
        padState.sourceNodeId = nodeId;
        padState.sourceResultIndex = null;
        padState.sourceType = 'sketch-node';
        padState.baseImageUrl = '';
        padState.baseImageDataUrl = '';
        padState.baseImageRef = '';
        padState.baseImageEl = null;
        padState.baseImageLoaded = false;
        padState.baseImageError = false;
        padState.canvasW = Number(node.canvasW) || 1280;
        padState.canvasH = Number(node.canvasH) || 800;
        padState.bgColor = node.bgColor || '#ffffff';
        padState.title = node.title || '草图';
        padState.strokes = Array.isArray(node.strokes) ? JSON.parse(JSON.stringify(node.strokes)) : [];
        padState.undoStack = [];
        padState.redoStack = [];
        padState.viewZoom = 1;
        padState.viewOffsetX = 0;
        padState.viewOffsetY = 0;
        padState.savedSnapshot = makeSaveSnapshot();

        const prefs = loadPrefs() || {};
        padState.tool = TOOLS.includes(prefs.tool) && prefs.tool !== 'crop' ? prefs.tool : 'brush';
        padState.strokeColor = isHex(prefs.strokeColor) ? prefs.strokeColor : '#000000';
        padState.fillColor = isHex(prefs.fillColor) ? prefs.fillColor : '#3b82f6';
        padState.strokeEnabled = prefs.strokeEnabled !== false;
        padState.fillEnabled = prefs.fillEnabled === true;
        padState.activeColorTarget = ['stroke', 'fill'].includes(prefs.activeColorTarget) ? prefs.activeColorTarget : 'stroke';
        padState.color = padState.activeColorTarget === 'stroke' ? padState.strokeColor : padState.fillColor;
        padState.size = normalizeBrushSize(prefs.size, 8);
        padState.opacity = typeof prefs.opacity === 'number' ? clamp(prefs.opacity, 0.05, 1) : 1;
        padState.usePressure = prefs.usePressure !== false;
        const sv = parseInt(prefs.smoothing, 10);
        padState.smoothing = Number.isFinite(sv) ? clamp(sv, 0, 100) : 30;
        const hv = parseInt(prefs.hardness, 10);
        padState.hardness = Number.isFinite(hv) ? clamp(hv, 0, 100) / 100 : (typeof prefs.hardness === 'number' ? clamp(prefs.hardness, 0, 1) : 0.8);
        padState.windowMode = prefs.windowMode === 'large' ? 'large' : 'default';

        // 同步 UI
        dom.nameLabel.textContent = padState.title;
        dom.canvasW.value = padState.canvasW;
        dom.canvasH.value = padState.canvasH;
        if (dom.canvasInfo) dom.canvasInfo.textContent = padState.canvasW + ' × ' + padState.canvasH;
        dom.bgHex.value = padState.bgColor.toUpperCase();
        if (dom.bgPreview) dom.bgPreview.style.background = padState.bgColor;
        if (dom.bgPickerPreview) dom.bgPickerPreview.style.background = padState.bgColor;
        syncBgHsvFromColor();
        updateBgPickerUI();
        updateColorUI();
        setTool(padState.tool);
        syncSizeUI();
        const opPct = Math.round(padState.opacity * 100);
        dom.opacitySlider.value = opPct;
        dom.opacityInput.value = opPct;
        dom.opacityValue.textContent = opPct + '%';
        dom.smoothSlider.value = padState.smoothing;
        dom.smoothInput.value = padState.smoothing;
        dom.smoothValue.textContent = padState.smoothing;
        const hardPct = Math.round(padState.hardness * 100);
        dom.hardnessSlider.value = hardPct;
        dom.hardnessInput.value = hardPct;
        dom.hardnessValue.textContent = hardPct + '%';
        dom.pressureToggle.classList.toggle('active', padState.usePressure);
        updateAllRangeFills();

        dom.overlay.classList.add('show');
        window.__sketchPadOpen = true;
        applyWindowMode();
        updateHistoryButtons();
        updateGrabMode();

        requestAnimationFrame(() => {
            applyCanvasViewport();
            updateBrushCursor();
            renderAll();
        });

        if (!initialized) {
            initialized = true;
            window.addEventListener('resize', () => {
                if (dom && dom.overlay.classList.contains('show')) {
                    applyCanvasViewport();
                    updateBrushCursor();
                    renderAll();
                }
            });
        }
    }

    function loadSketchBaseImage(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = src;
        });
    }

    function applyOpenUiState() {
        dom.nameLabel.textContent = padState.title;
        dom.canvasW.value = padState.canvasW;
        dom.canvasH.value = padState.canvasH;
        if (dom.canvasInfo) dom.canvasInfo.textContent = padState.canvasW + ' × ' + padState.canvasH;
        dom.bgHex.value = padState.bgColor.toUpperCase();
        if (dom.bgPreview) dom.bgPreview.style.background = padState.bgColor;
        if (dom.bgPickerPreview) dom.bgPickerPreview.style.background = padState.bgColor;
        syncBgHsvFromColor();
        updateBgPickerUI();
        updateColorUI();
        setTool(padState.tool);
        syncSizeUI();
        const opPct = Math.round(padState.opacity * 100);
        dom.opacitySlider.value = opPct;
        dom.opacityInput.value = opPct;
        dom.opacityValue.textContent = opPct + '%';
        dom.smoothSlider.value = padState.smoothing;
        dom.smoothInput.value = padState.smoothing;
        dom.smoothValue.textContent = padState.smoothing;
        const hardPct = Math.round(padState.hardness * 100);
        dom.hardnessSlider.value = hardPct;
        dom.hardnessInput.value = hardPct;
        dom.hardnessValue.textContent = hardPct + '%';
        dom.pressureToggle.classList.toggle('active', padState.usePressure);
        updateAllRangeFills();
    }

    function finishOpenPad() {
        dom.overlay.classList.add('show');
        window.__sketchPadOpen = true;
        applyWindowMode();
        updateHistoryButtons();
        updateGrabMode();
        requestAnimationFrame(() => {
            applyCanvasViewport();
            updateBrushCursor();
            renderAll();
        });
        if (!initialized) {
            initialized = true;
            window.addEventListener('resize', () => {
                if (dom && dom.overlay.classList.contains('show')) {
                    applyCanvasViewport();
                    updateBrushCursor();
                    renderAll();
                }
            });
        }
    }

    async function openImageSketch(entry) {
        if (!entry || !entry.nodeId) return;
        const owner = CanvasDocument.active;
        const node = owner?.findNode(entry.nodeId);
        if (!node) return;
        buildDom();
        const preview = entry.sourceType === 'preview-node';
        const res = preview ? (entry.sourceResult || node.results?.[entry.resultIndex]) : null;
        if (preview && (!res || !node.results?.includes(res) || res.type !== 'image')) {
            window.showToast?.('预览结果已变化，请重新打开图片');
            return;
        }
        const source = res || node;
        const target = { owner, node, res, type: entry.sourceType, url: source.url, imageRef: source.imageRef, fullImage: source.fullImage };
        const hasStoredSketch = !!source.imageSketch;
        const stored = source.imageSketch || {};
        const ref = source.imageRef || entry.imageRef;
        const resolveCurrentImageSrc = async () => {
            if (ref && getWorkspaceImageResource(ref)) {
                return await window.resolveWorkspaceOriginalUrl(ref, () => isCurrentSketchTarget(target));
            }
            if (preview) {
                return [res.fullImage, res.originalUrl, res.url].find(url => url && url !== res.thumb) || '';
            }
            const out = await getNodeOutputImageUrlAsync(node);
            if (out) return out;
            return entry.baseImageDataUrl || [entry.baseImageUrl, entry.url].find(url => url && url !== entry.thumbUrl) || '';
        };

        let img = null;
        let loadedSrc = '';
        let resolvedBaseImageRef = '';
        let fallbackToCurrentImage = false;
        let loadedViaStored = false;

        if (hasStoredSketch) {
            const candidates = [];
            if (stored.baseImageRef && getWorkspaceImageResource(stored.baseImageRef)) {
                const resolvedStoredRefUrl = await window.resolveWorkspaceOriginalUrl(stored.baseImageRef, () => isCurrentSketchTarget(target));
                if (resolvedStoredRefUrl) candidates.push({ src: resolvedStoredRefUrl, fromRef: true });
            }
            if (stored.baseImageDataUrl) {
                candidates.push({ src: stored.baseImageDataUrl, fromRef: false });
            }
            if (stored.baseImageUrl) {
                candidates.push({ src: stored.baseImageUrl, fromRef: false });
            }
            const seen = new Set();
            for (const cand of candidates) {
                if (!cand.src || seen.has(cand.src)) continue;
                seen.add(cand.src);
                try {
                    img = await loadSketchBaseImage(cand.src);
                    loadedSrc = cand.src;
                    resolvedBaseImageRef = cand.fromRef ? stored.baseImageRef : (stored.baseImageRef || '');
                    loadedViaStored = true;
                    break;
                } catch (_) {}
            }
        }

        if (!img) {
            const currentSrc = await resolveCurrentImageSrc();
            if (!currentSrc) {
                if (typeof showToast === 'function') showToast('当前图片无法进入草图模式');
                return;
            }
            try {
                img = await loadSketchBaseImage(currentSrc);
                loadedSrc = currentSrc;
                resolvedBaseImageRef = (ref && getWorkspaceImageResource(ref)) ? ref : '';
                if (hasStoredSketch) fallbackToCurrentImage = true;
            } catch (_) {
                if (typeof showToast === 'function') showToast('底图加载失败，无法进入草图模式');
                return;
            }
        }

        const prefs = loadPrefs() || {};
        if (!isCurrentSketchTarget(target)) {
            window.showToast?.('原图已更换或移除，请重新打开图片');
            return;
        }
        imageSketchTarget = target;
        const w = fallbackToCurrentImage
            ? (img.naturalWidth || Number(entry.width) || Number(source.origW) || 1280)
            : (Number(stored.canvasW) || img.naturalWidth || Number(entry.width) || Number(source.origW) || 1280);
        const h = fallbackToCurrentImage
            ? (img.naturalHeight || Number(entry.height) || Number(source.origH) || 800)
            : (Number(stored.canvasH) || img.naturalHeight || Number(entry.height) || Number(source.origH) || 800);
        padState.nodeId = null;
        padState.sourceMode = 'image-annotation';
        padState.sourceNodeId = entry.nodeId;
        padState.sourceResultIndex = entry.resultIndex != null ? Number(entry.resultIndex) : null;
        padState.sourceType = entry.sourceType || 'image-node';
        padState.baseImageRef = resolvedBaseImageRef;
        if (fallbackToCurrentImage) {
            padState.baseImageUrl = loadedSrc;
            padState.baseImageDataUrl = loadedSrc.startsWith('data:image/') ? loadedSrc : '';
        } else if (loadedViaStored) {
            padState.baseImageUrl = loadedSrc;
            padState.baseImageDataUrl = stored.baseImageDataUrl || (loadedSrc.startsWith('data:image/') ? loadedSrc : '');
        } else {
            padState.baseImageUrl = loadedSrc;
            padState.baseImageDataUrl = loadedSrc.startsWith('data:image/') ? loadedSrc : '';
        }
        padState.baseImageEl = img;
        padState.baseImageLoaded = true;
        padState.baseImageError = false;
        padState.canvasW = clamp(Math.round(w), 64, 8192);
        padState.canvasH = clamp(Math.round(h), 64, 8192);
        padState.bgColor = '#ffffff';
        padState.title = '图片草图：' + (entry.name || node.title || '图片');
        padState.strokes = (!fallbackToCurrentImage && Array.isArray(stored.strokes)) ? deepClone(stored.strokes, []) : [];
        padState.undoStack = [];
        padState.redoStack = (!fallbackToCurrentImage && Array.isArray(stored.redoStack)) ? deepClone(stored.redoStack, []) : [];
        padState.viewZoom = 1;
        padState.viewOffsetX = 0;
        padState.viewOffsetY = 0;
        padState.tool = TOOLS.includes(prefs.tool) && prefs.tool !== 'crop' ? prefs.tool : 'brush';
        padState.strokeColor = isHex(prefs.strokeColor) ? prefs.strokeColor : '#000000';
        padState.fillColor = isHex(prefs.fillColor) ? prefs.fillColor : '#3b82f6';
        padState.strokeEnabled = prefs.strokeEnabled !== false;
        padState.fillEnabled = prefs.fillEnabled === true;
        padState.activeColorTarget = ['stroke', 'fill'].includes(prefs.activeColorTarget) ? prefs.activeColorTarget : 'stroke';
        padState.color = padState.activeColorTarget === 'stroke' ? padState.strokeColor : padState.fillColor;
        padState.size = normalizeBrushSize(prefs.size, 8);
        padState.opacity = typeof prefs.opacity === 'number' ? clamp(prefs.opacity, 0.05, 1) : 1;
        padState.usePressure = prefs.usePressure !== false;
        const sv = parseInt(prefs.smoothing, 10);
        padState.smoothing = Number.isFinite(sv) ? clamp(sv, 0, 100) : 30;
        const hv = parseInt(prefs.hardness, 10);
        padState.hardness = Number.isFinite(hv) ? clamp(hv, 0, 100) / 100 : (typeof prefs.hardness === 'number' ? clamp(prefs.hardness, 0, 1) : 0.8);
        padState.windowMode = prefs.windowMode === 'large' ? 'large' : 'default';
        applyOpenUiState();
        padState.savedSnapshot = makeSaveSnapshot();
        finishOpenPad();
        if (fallbackToCurrentImage && typeof showToast === 'function') {
            showToast('原草图底图已失效，已基于当前图片进入草图模式');
        }
    }

    // ----- 暴露 -----
    window.SketchPad = {
        open,
        openImageSketch,
        close: () => requestClosePad(),
        isOpen: () => isPadOpen()
    };
})();
