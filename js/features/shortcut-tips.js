// ==========================================
// 快捷操作提示 (HUD 指引栏) 模块
// ==========================================

let shortcutTipsContainer = null;
let lastTipsHtml = '';
let shortcutTipsRafId = null;

/**
 * 获取或创建左下角操作提示栏 DOM 容器
 */
function getShortcutTipsContainer() {
    if (!shortcutTipsContainer) {
        shortcutTipsContainer = document.getElementById('shortcut-tips-bar');
    }
    return shortcutTipsContainer;
}

/**
 * 判断当前是否启用操作提示
 */
function isShortcutTipsEnabled() {
    return window.appSettings?.showShortcutTips !== false;
}

/**
 * 判断指定按键当前是否被物理按下
 * @param {string} keyName 
 */
function isKeyCurrentlyPressed(keyName) {
    if (!keyName) return false;
    const lower = keyName.toLowerCase().trim();
    if (lower === 'shift') return !!(state?.keys?.shift || window.pressedKeys?.has('Shift'));
    if (lower === 'ctrl' || lower === 'control') return !!(state?.keys?.ctrl || window.pressedKeys?.has('Control'));
    if (lower === 'alt') return !!(state?.keys?.alt || window.pressedKeys?.has('Alt'));
    if (lower === 'space' || lower === '空格') return !!(window.pressedKeys?.has(' ') || window.pressedKeys?.has('Space'));
    return false;
}

/**
 * 构造按键徽标 HTML
 * @param {string|string[]} keys 
 */
function renderKbdBadge(keys) {
    const list = Array.isArray(keys) ? keys : [keys];
    return list.map((k, index) => {
        const isPressed = isKeyCurrentlyPressed(k);
        const activeClass = isPressed ? ' active' : '';
        const kbd = `<kbd class="tip-kbd${activeClass}">${escapeHtml(k)}</kbd>`;
        return index > 0 ? `<span class="tip-plus">+</span>${kbd}` : kbd;
    }).join('');
}

/**
 * HTML 转义
 */
function escapeHtml(str) {
    if (!str) return '';
    // 与 utils.js / gdrive.js 中的同名全局函数保持一致：必须连引号一起转义。
    // 这三处是顶层函数声明，谁最后加载谁生效；若此处漏转义引号，
    // 依赖 escapeHtml 做属性转义的调用方（如连线 SVG 的 data-source）会随加载顺序变化而失效
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * 探测当前交互上下文并生成提示项列表
 */
function detectCurrentInteractionTips() {
    // 0. 草图画板 / 图片编辑模式
    const elSketch = document.getElementById('sketch-pad-overlay');
    if (elSketch && elSketch.classList.contains('show')) {
        const isCrop = elSketch.classList.contains('sketch-tool-crop');
        if (isCrop) {
            const cropBox = elSketch.querySelector('.sketch-crop-box');
            const hasActiveBox = cropBox && cropBox.style.display !== 'none';
            if (hasActiveBox) {
                return [
                    { keys: ['Enter / 双击'], label: '确认裁剪' },
                    { keys: ['四角外侧'], label: '拖动旋转 (Shift 15°)' },
                    { keys: ['右键'], label: '旋转与镜像菜单' },
                    { keys: ['Shift'], label: '等比缩放' },
                    { keys: ['Esc'], label: '取消' }
                ];
            }
            return [
                { keys: ['拖拽'], label: '直接框选区域' },
                { keys: ['Shift'], label: '等比框选' },
                { keys: ['Esc'], label: '退出裁剪' }
            ];
        }
        return [
            { keys: ['C'], label: '裁剪' },
            { keys: ['B / P / E'], label: '笔刷/铅笔/橡皮' },
            { keys: ['Ctrl', 'Z / Y'], label: '撤销/重做' },
            { keys: ['Space', '拖拽'], label: '平移' },
            { keys: ['Ctrl', 'S'], label: '保存并关闭' },
            { keys: ['Esc'], label: '退出' }
        ];
    }

    // 1. 大图预览模式 (Lightbox)
    const elLightbox = document.getElementById('lightbox');
    if (elLightbox && elLightbox.classList.contains('show')) {
        return [
            { keys: ['←', '→'], label: '切换图片' },
            { keys: ['Space'], label: '编辑草图' },
            { keys: ['Esc'], label: '退出大图' }
        ];
    }

    // 2. 正在拉出连线
    if (state?.interaction?.mode === 'drawing_edge') {
        return [
            { keys: ['拖拽'], label: '至目标端口完成连接' },
            { keys: ['Esc'], label: '松开或按键取消' }
        ];
    }

    // 3. 悬停在连线上
    if (window.hoveredCanvasEdge) {
        return [
            { keys: ['双击'], label: '切断连线' },
            { keys: ['Ctrl', 'Shift', '点击'], label: '快速批量切断' }
        ];
    }

    // 4. 正在框选
    if (state?.interaction?.mode === 'selecting') {
        return [
            { keys: ['松开'], label: '完成框选' },
            { keys: ['Shift'], label: '保持并加选' }
        ];
    }

    // 5. 正在拖动节点
    if (state?.interaction?.mode === 'dragging_node') {
        const isCloning = state?.interaction?.shouldCloneOnDrag || state?.keys?.alt;
        if (isCloning) {
            return [
                { keys: ['Alt'], label: '拖动克隆中 (松开放置副本)' }
            ];
        }
        return [
            { keys: ['Alt'], label: '按住拖动复制副本' },
            { keys: ['松开'], label: '放置节点' }
        ];
    }

    // 6. 焦点在输入框/提示词编辑框内
    const activeEl = document.activeElement;
    if (activeEl && (
        activeEl.closest('.node-ai-prompt') ||
        activeEl.closest('.node-content-text') ||
        activeEl.isContentEditable ||
        activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA'
    )) {
        const isAiPrompt = activeEl.closest('.node-ai-prompt');
        if (isAiPrompt) {
            return [
                { keys: ['Ctrl', 'Enter'], label: '立即生成' },
                { keys: ['Ctrl/Alt+1~9'], label: '引用连线图' },
                { keys: ['Esc'], label: '退出编辑' }
            ];
        }
        return [
            { keys: ['Ctrl', 'Enter'], label: '确认提交' },
            { keys: ['Esc'], label: '退出编辑' }
        ];
    }

    // 7. 选中多个节点 (>= 2)
    const selectedCount = state?.selectedNodes?.size || 0;
    if (selectedCount >= 2) {
        return [
            { keys: ['Shift'], label: '按住节点拖动批量连线' },
            { keys: ['Alt'], label: '拖动复制副本' },
            { keys: ['Ctrl+G'], label: '编组' },
            { keys: ['Ctrl', '点击'], label: '减选/反选' },
            { keys: ['Del'], label: '删除' }
        ];
    }

    // 8. 选中单个节点
    if (selectedCount === 1) {
        const selectedId = Array.from(state.selectedNodes)[0];
        const node = (state.nodes || []).find(n => n.id === selectedId);

        if (node?.type === 'group') {
            return [
                { keys: ['Ctrl', 'Shift', 'G'], label: '解散编组' },
                { keys: ['双击'], label: '重命名编组' },
                { keys: ['Del'], label: '删除' }
            ];
        }

        if (node?.type === 'camera') {
            return [
                { keys: ['拖拽'], label: '3D视口旋转' },
                { keys: ['Shift'], label: '调倾斜角 / 连线' },
                { keys: ['Alt'], label: '拖动复制' },
                { keys: ['Del'], label: '删除' }
            ];
        }

        if (node?.type === 'sketch') {
            return [
                { keys: ['双击'], label: '进入画板' },
                { keys: ['Shift'], label: '按住拖动连线' },
                { keys: ['Alt'], label: '拖动复制' },
                { keys: ['Del'], label: '删除' }
            ];
        }

        if (['image', 'preview', 'compare', 'crop', 'stitch', 'imageProcessor'].includes(node?.type)) {
            return [
                { keys: ['Shift'], label: '按住拖动连线' },
                { keys: ['Alt'], label: '拖动复制' },
                { keys: ['Ctrl'], label: '加选' },
                { keys: ['双击'], label: '大图查看' },
                { keys: ['Del'], label: '删除' }
            ];
        }

        // 普通单个节点（绘图、文本、文件夹等）
        return [
            { keys: ['Shift'], label: '按住节点拖动连线' },
            { keys: ['Alt'], label: '拖动复制' },
            { keys: ['Ctrl'], label: '加选' },
            { keys: ['Del'], label: '删除' }
        ];
    }

    // 9. 默认空闲状态 (空白画布)
    return [
        { keys: ['空格', '拖拽'], label: '平移画布 (或鼠标中键)' },
        { keys: ['滚轮'], label: '缩放' },
        { keys: ['Ctrl', '拖拽'], label: '框选' },
        { keys: ['右键'], label: '新建节点' }
    ];
}

/**
 * 更新并渲染快捷提示栏
 */
function updateShortcutTips() {
    if (shortcutTipsRafId) {
        cancelAnimationFrame(shortcutTipsRafId);
    }
    shortcutTipsRafId = requestAnimationFrame(() => {
        shortcutTipsRafId = null;
        renderShortcutTips();
    });
}

/**
 * 实际渲染快捷操作提示内容
 */
function renderShortcutTips() {
    const container = getShortcutTipsContainer();
    if (!container) return;

    if (!isShortcutTipsEnabled()) {
        if (container.style.display !== 'none') {
            container.style.display = 'none';
            container.classList.remove('show');
            lastTipsHtml = '';
        }
        return;
    }

    const tips = detectCurrentInteractionTips();
    if (!tips || tips.length === 0) {
        if (container.style.display !== 'none') {
            container.style.display = 'none';
            container.classList.remove('show');
            lastTipsHtml = '';
        }
        return;
    }

    const itemsHtml = tips.map(tip => {
        const kbdHtml = renderKbdBadge(tip.keys);
        return `<span class="tip-item">${kbdHtml}<span class="tip-text">${escapeHtml(tip.label)}</span></span>`;
    }).join('<span class="tip-sep">·</span>');

    if (itemsHtml !== lastTipsHtml) {
        container.innerHTML = itemsHtml;
        lastTipsHtml = itemsHtml;
    }

    if (container.style.display !== 'flex') {
        container.style.display = 'flex';
        // 触发轻微平滑渐入
        requestAnimationFrame(() => {
            container.classList.add('show');
        });
    }
}

/**
 * 初始化快捷提示栏模块并挂载事件驱动监听
 */
function initShortcutTips() {
    // 监听按键按下与抬起以实时更新按键激活状态与提示
    window.addEventListener('keydown', () => {
        if (isShortcutTipsEnabled()) updateShortcutTips();
    }, { passive: true });

    window.addEventListener('keyup', () => {
        if (isShortcutTipsEnabled()) updateShortcutTips();
    }, { passive: true });

    // 监听输入焦点进入与移出
    document.addEventListener('focusin', () => {
        if (isShortcutTipsEnabled()) updateShortcutTips();
    }, { passive: true });

    document.addEventListener('focusout', () => {
        if (isShortcutTipsEnabled()) updateShortcutTips();
    }, { passive: true });

    // 优先注册到安全业务事件总线，彻底消除对全局 window.onNodeSelectionChange 的猴子补丁劫持
    if (window.CanvasBus && typeof window.CanvasBus.on === 'function') {
        window.CanvasBus.on('node:selection-changed', () => {
            if (isShortcutTipsEnabled()) updateShortcutTips();
        });
    } else {
        const prevOnSelectionChange = window.onNodeSelectionChange;
        window.onNodeSelectionChange = function () {
            if (typeof prevOnSelectionChange === 'function') {
                try { prevOnSelectionChange(); } catch (err) { console.error(err); }
            }
            if (isShortcutTipsEnabled()) updateShortcutTips();
        };
    }

    // 首次渲染
    updateShortcutTips();
}

// 导出全局接口
window.initShortcutTips = initShortcutTips;
window.updateShortcutTips = updateShortcutTips;
