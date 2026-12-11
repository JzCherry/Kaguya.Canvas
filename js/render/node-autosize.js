const NODE_AUTOSIZE_EPSILON = 2;
const NODE_AUTOSIZE_OBSERVER_KEY = '__nodeAutoSizeObservers';
const NODE_AUTOSIZE_PENDING = new Map();

const NODE_AUTOSIZE_MIN_SIZE = {
    ai: { w: 400, h: 570 },
    chat: { w: 500, h: 260 },
    preview: { w: 220, h: 140 },
    compare: { w: 220, h: 140 },
    image: { w: 120, h: 80 },
    sketch: { w: 220, h: 160 },
    parallel: { w: 200, h: 180 },
    folder: { w: 340, h: 200 },
    crop: { w: 320, h: 300 },
    stitch: { w: 300, h: 240 },
    imageProcessor: { w: 560, h: 360 },
    camera: { w: 360, h: 730 },
    default: { w: 160, h: 80 }
};
const NODE_AUTOSIZE_MAX_SIZE = {
    ai: { w: 500, h: 1000 },
    chat: { w: 900, h: 800 },
    camera: { w: 900, h: 1400 },
    default: { w: 900, h: 720 }
};

const AI_PROMPT_AUTOGROW_MAX_WIDTH = 500;
const AI_PROMPT_AUTOGROW_MAX_HEIGHT = 1000;
const AI_PROMPT_AUTOGROW_PENDING = new Map();
let aiPromptAutoGrowRafId = null;

function getNodeAutoSizeMaxSize(node) {
    return NODE_AUTOSIZE_MAX_SIZE[node?.type] || NODE_AUTOSIZE_MAX_SIZE.default;
}

function getNodeAutoSizeMinSize(node) {
    if (typeof window.getBaseNodeResizeMinSize === 'function') {
        return window.getBaseNodeResizeMinSize(node);
    }
    return NODE_AUTOSIZE_MIN_SIZE[node?.type] || NODE_AUTOSIZE_MIN_SIZE.default;
}

function resolveNodeContentMinAxis(baseValue, previousValue, measuredValue, currentValue, maxValue) {
    const base = Math.max(0, Number(baseValue) || 0);
    const previous = Math.max(base, Number(previousValue) || 0);
    const measured = Math.min(Math.max(Math.ceil(Number(measuredValue) || 0), base), maxValue);
    const current = Math.max(base, Number(currentValue) || 0);
    if (measured > current + NODE_AUTOSIZE_EPSILON) return measured;
    return Math.min(previous, measured);
}

function syncNodeContentMinSize(node, measuredSize, currentSize = {}) {
    if (!node || !measuredSize) return getNodeAutoSizeMinSize(node);
    const baseSize = getNodeAutoSizeMinSize(node);
    const maxSize = getNodeAutoSizeMaxSize(node);
    const nextW = resolveNodeContentMinAxis(baseSize.w, node.contentMinWidth, measuredSize.w, currentSize.w, maxSize.w);
    const nextH = resolveNodeContentMinAxis(baseSize.h, node.contentMinHeight, measuredSize.h, currentSize.h, maxSize.h);
    node.contentMinWidth = nextW;
    node.contentMinHeight = nextH;
    return { w: nextW, h: nextH };
}

function shouldIgnoreNodeAutoSizeChild(child) {
    return !child
        || child.classList.contains('port')
        || child.classList.contains('node-size-badge')
        || child.classList.contains('node-resize-handle');
}

function canRunNodeAutoSize(el, node) {
    if (!el || !el.isConnected) return false;
    if (el.dataset.renderMode === 'light') return false;
    if (node && (node.type === 'preview' || node.type === 'compare' || node.type === 'image' || node.type === 'sketch' || node.type === 'text')) return false;
    if (node && node.userManualSize) return false;
    if (node && node.type === 'folder' && node.folderManualSize) return false;
    if (el.classList.contains('model-dropdown-open') || el.classList.contains('param-dropdown-open')) return false;

    // 当用户正在当前节点的输入框（如提示词富文本框）内打字或输入法合成时，坚决不进行动态尺寸重排，防止破坏光标与输入法锚点
    const activeEl = document.activeElement;
    if (activeEl && el.contains(activeEl)) {
        const isEditing = activeEl.isContentEditable ||
            activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            activeEl.closest?.('[contenteditable="true"], .rich-ref-editor, .node-ai-prompt');
        if (isEditing) return false;
    }

    return !window.state || window.state.interaction?.mode !== 'resizing';
}

function measureNodeAutoContentSize(el, node) {
    const minSize = getNodeAutoSizeMinSize(node);
    const style = window.getComputedStyle(el);
    const paddingRight = parseFloat(style.paddingRight) || 0;
    const paddingBottom = parseFloat(style.paddingBottom) || 0;
    const borderX = (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
    const borderY = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);

    let neededW = minSize.w;
    let neededH = minSize.h;

    Array.from(el.children).forEach(child => {
        if (shouldIgnoreNodeAutoSizeChild(child)) return;
        const childStyle = window.getComputedStyle(child);
        if (childStyle.display === 'none' || childStyle.visibility === 'hidden') return;
        if (child.closest('.ms-dropdown.show, .ai-param-menu.open .ai-param-options')) return;

        let childW = Math.max(child.offsetWidth || 0, child.scrollWidth || 0);
        let childH = Math.max(child.offsetHeight || 0, child.scrollHeight || 0);

        // AI 提示词高度测量：直接读取 scrollHeight 即可，绝不在运行时强行篡改 child.style.flex 和 child.style.height
        if (node && node.type === 'ai' && child.classList.contains('node-ai-prompt')) {
            childH = Math.max(child.scrollHeight || 0, parseFloat(childStyle.minHeight) || 72);
        }

        // Avoid flex stretch feedback loop for folder node card
        if (node && node.type === 'folder' && child.classList.contains('folder-node-card')) {
            let cardContentH = 0;
            const gap = parseFloat(childStyle.gap) || 0;
            const cardChildren = Array.from(child.children);
            let visibleChildrenCount = 0;
            cardChildren.forEach(cardChild => {
                const cardChildStyle = window.getComputedStyle(cardChild);
                if (cardChildStyle.display === 'none' || cardChildStyle.visibility === 'hidden') return;
                const h = cardChild.offsetHeight || cardChild.scrollHeight || 0;
                cardContentH += h;
                visibleChildrenCount++;
            });
            if (visibleChildrenCount > 1) {
                cardContentH += gap * (visibleChildrenCount - 1);
            }
            childH = cardContentH;
        }

        // Avoid flex stretch feedback loop for chat container
        if (node && node.type === 'chat' && child.classList.contains('chat-container')) {
            let containerH = 0;
            const gap = parseFloat(childStyle.gap) || 0;
            const containerChildren = Array.from(child.children);
            let visibleChildrenCount = 0;
            containerChildren.forEach(item => {
                const itemStyle = window.getComputedStyle(item);
                if (itemStyle.display === 'none' || itemStyle.visibility === 'hidden') return;
                let h = 0;
                if (item.classList.contains('chat-list')) {
                    h = item.scrollHeight || 0;
                } else {
                    h = item.offsetHeight || item.scrollHeight || 0;
                }
                containerH += h;
                visibleChildrenCount++;
            });
            if (visibleChildrenCount > 1) {
                containerH += gap * (visibleChildrenCount - 1);
            }
            childH = containerH;
        }

        // Avoid flex stretch feedback loop for camera container
        if (node && node.type === 'camera' && child.classList.contains('camera-node-container')) {
            let containerH = 0;
            const gap = parseFloat(childStyle.gap) || 10;
            const containerChildren = Array.from(child.children);
            let visibleChildrenCount = 0;
            containerChildren.forEach(item => {
                const itemStyle = window.getComputedStyle(item);
                if (itemStyle.display === 'none' || itemStyle.visibility === 'hidden') return;
                const h = Math.max(item.offsetHeight || 0, item.scrollHeight || 0);
                containerH += h;
                visibleChildrenCount++;
            });
            if (visibleChildrenCount > 1) {
                containerH += gap * (visibleChildrenCount - 1);
            }
            childH = containerH;
        }

        neededW = Math.max(neededW, child.offsetLeft + childW + paddingRight + borderX);
        neededH = Math.max(neededH, child.offsetTop + childH + paddingBottom + borderY);
    });

    let resultH = Math.ceil(neededH);
    if (node && node.type === 'folder' && el.querySelector('.folder-preview-panel')) {
        resultH += 20;
    }
    if (node && node.type === 'camera') {
        resultH += 6;
    }

    return {
        w: Math.ceil(neededW),
        h: resultH
    };
}

function applyNodeAutoSize(node, el, measuredSize) {
    if (!node || !el || !measuredSize) return false;
    const currentW = Number(node.width) || Number(el.offsetWidth) || measuredSize.w;
    const currentH = Number(node.height) || Number(el.offsetHeight) || measuredSize.h;
    const contentMinSize = syncNodeContentMinSize(node, measuredSize, { w: currentW, h: currentH });
    const maxSize = getNodeAutoSizeMaxSize(node);
    const nextW = currentW > maxSize.w
        ? currentW
        : Math.min(Math.max(currentW, contentMinSize.w), maxSize.w);
    
    // 默认保持单向递增高度自适应，防止节点被自动缩小折叠
    let nextH = Math.min(Math.max(currentH, contentMinSize.h), maxSize.h);

    // 对于 folder、ai、chat 和 camera 节点，保留其双向高度自适应以平滑适应内容折叠/展开/面板收起
    if (node.type === 'folder' || node.type === 'ai' || node.type === 'chat' || node.type === 'camera') {
        const minSize = getNodeAutoSizeMinSize(node);
        nextH = Math.min(Math.max(contentMinSize.h, minSize.h), maxSize.h);
    }

    const hasWidthChanged = Math.abs(nextW - currentW) > NODE_AUTOSIZE_EPSILON;
    const hasHeightChanged = Math.abs(nextH - currentH) > NODE_AUTOSIZE_EPSILON;
    if (!hasWidthChanged && !hasHeightChanged) {
        return false;
    }

    node.width = nextW;
    node.height = nextH;
    window.invalidateEdgePortSizeCache?.(node.id);
    if (node.type === 'ai' && typeof window.saveLastAIParams === 'function') window.saveLastAIParams(node);
    el.style.width = `${nextW}px`;
    el.style.height = `${nextH}px`;

    const sizeBadge = el.querySelector('.node-size-badge');
    if (sizeBadge) {
        sizeBadge.textContent = `${Math.round(nextW)} ${String.fromCharCode(215)} ${Math.round(nextH)}`;
    }

    if (typeof window.renderEdges === 'function') window.renderEdges();
    else if (typeof window.scheduleRenderEdges === 'function') window.scheduleRenderEdges();
    if (typeof window.scheduleNavigatorUpdate === 'function') window.scheduleNavigatorUpdate();
    else if (typeof window.updateNavigator === 'function') window.updateNavigator();
    return true;
}

let nodeAutoSizeRafId = null;

function runPendingNodeAutoSizes() {
    nodeAutoSizeRafId = null;
    if (NODE_AUTOSIZE_PENDING.size === 0) return;

    // Clone current tasks and clear Map immediately to avoid re-entrancy / infinite loops during execution
    const tasks = Array.from(NODE_AUTOSIZE_PENDING.values());
    NODE_AUTOSIZE_PENDING.clear();

    const validTasks = [];

    // Phase 1: Read (Measure node content sizes)
    // Batching read operations avoids Forced Synchronous Layout thrashing
    tasks.forEach(task => {
        const nodeId = task.nodeId;
        const el = task.el?.isConnected ? task.el : document.getElementById(nodeId);
        const node = window.state?.nodes?.find(item => item.id === nodeId) || task.node;
        if (node && canRunNodeAutoSize(el, node)) {
            const measuredSize = measureNodeAutoContentSize(el, node);
            validTasks.push({ node, el, measuredSize });
        }
    });

    // Phase 2: Write (Apply node styles)
    // Batching write operations ensures clean browser rendering after all measurements are done
    validTasks.forEach(task => {
        applyNodeAutoSize(task.node, task.el, task.measuredSize);
    });
}

function scheduleNodeAutoSize(nodeOrId, el = null) {
    const nodeId = typeof nodeOrId === 'string' ? nodeOrId : nodeOrId?.id;
    if (!nodeId) return;
    const node = typeof nodeOrId === 'string'
        ? window.state?.nodes?.find(item => item.id === nodeId)
        : nodeOrId;
    const targetEl = el || document.getElementById(nodeId);

    // Save or update task in Pending Map
    NODE_AUTOSIZE_PENDING.set(nodeId, {
        nodeId,
        node,
        el: targetEl
    });

    // Schedule batch execution in next animation frame
    if (nodeAutoSizeRafId === null) {
        nodeAutoSizeRafId = requestAnimationFrame(runPendingNodeAutoSizes);
    }
}

function observeNodeContentSize(el, node) {
    if (!el || !node || el[NODE_AUTOSIZE_OBSERVER_KEY]) {
        scheduleNodeAutoSize(node, el);
        return;
    }

    const schedule = () => scheduleNodeAutoSize(node.id, el);
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    if (resizeObserver) {
        Array.from(el.children).forEach(child => {
            if (!shouldIgnoreNodeAutoSizeChild(child)) resizeObserver.observe(child);
        });
    }

    const mutationObserver = typeof MutationObserver === 'function'
        ? new MutationObserver(schedule)
        : null;
    if (mutationObserver) {
        mutationObserver.observe(el, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: false // Disable attributes observation to prevent infinite loop triggers when self style.width/height is modified and drag performance issue
        });
    }

    el.addEventListener('input', schedule, true);
    el.addEventListener('load', schedule, true);
    el[NODE_AUTOSIZE_OBSERVER_KEY] = { resizeObserver, mutationObserver, schedule };
    requestAnimationFrame(schedule);
}

function disconnectNodeAutoSize(el, nodeId) {
    const id = nodeId || el?.id;
    if (id && NODE_AUTOSIZE_PENDING.has(id)) {
        NODE_AUTOSIZE_PENDING.delete(id);
    }
    if (id && AI_PROMPT_AUTOGROW_PENDING.has(id)) {
        AI_PROMPT_AUTOGROW_PENDING.delete(id);
    }
    if (el) {
        const obs = el[NODE_AUTOSIZE_OBSERVER_KEY] || el._nodeAutoSizeObserver;
        if (obs) {
            obs.resizeObserver?.disconnect();
            obs.mutationObserver?.disconnect();
            // 观察者之外，捕获阶段的 input / load 监听同样需要撤销，否则回调闭包会一直持有旧节点
            if (typeof obs.schedule === 'function') {
                el.removeEventListener('input', obs.schedule, true);
                el.removeEventListener('load', obs.schedule, true);
            }
            delete el[NODE_AUTOSIZE_OBSERVER_KEY];
            delete el._nodeAutoSizeObserver;
        }
    }
}

function autoGrowAiNodeForPromptOverflow(node, el) {
    if (!node || node.type !== 'ai' || !el || !el.isConnected) return false;
    if (el.dataset.renderMode === 'light') return false;
    if (window.state && window.state.interaction?.mode === 'resizing') return false;

    const aiPrompt = el.querySelector('.node-ai-prompt');
    if (!aiPrompt || aiPrompt._isComposing) return false;

    const initialOverflowY = Math.ceil(aiPrompt.scrollHeight - aiPrompt.clientHeight);
    const initialOverflowX = Math.ceil(aiPrompt.scrollWidth - aiPrompt.clientWidth);
    if (initialOverflowY <= NODE_AUTOSIZE_EPSILON && initialOverflowX <= NODE_AUTOSIZE_EPSILON) {
        return false;
    }

    const currentW = Math.round(Number(node.width) || el.offsetWidth || NODE_AUTOSIZE_MIN_SIZE.ai.w);
    const currentH = Math.round(Number(node.height) || el.offsetHeight || NODE_AUTOSIZE_MIN_SIZE.ai.h);
    const maxW = Math.max(currentW, AI_PROMPT_AUTOGROW_MAX_WIDTH);
    const maxH = Math.max(currentH, AI_PROMPT_AUTOGROW_MAX_HEIGHT);

    let nextW = currentW;
    if (currentW < maxW) {
        const widthBoost = Math.max(
            initialOverflowX > NODE_AUTOSIZE_EPSILON ? initialOverflowX : 0,
            initialOverflowY > NODE_AUTOSIZE_EPSILON ? Math.ceil(initialOverflowY * 0.6) : 0
        );
        nextW = Math.min(maxW, currentW + widthBoost);
    }

    const prevInlineW = el.style.width;
    if (nextW > currentW + NODE_AUTOSIZE_EPSILON) {
        el.style.width = `${nextW}px`;
    }

    const remainingOverflowY = Math.ceil(aiPrompt.scrollHeight - aiPrompt.clientHeight);
    let nextH = currentH;
    if (remainingOverflowY > NODE_AUTOSIZE_EPSILON && currentH < maxH) {
        nextH = Math.min(maxH, currentH + remainingOverflowY);
    }

    const hasWidthGrow = nextW > currentW + NODE_AUTOSIZE_EPSILON;
    const hasHeightGrow = nextH > currentH + NODE_AUTOSIZE_EPSILON;
    if (!hasWidthGrow && !hasHeightGrow) {
        el.style.width = prevInlineW;
        return false;
    }

    const finalW = hasWidthGrow ? nextW : currentW;
    const finalH = hasHeightGrow ? nextH : currentH;
    node.width = finalW;
    node.height = finalH;
    el.style.width = `${finalW}px`;
    el.style.height = `${finalH}px`;
    window.invalidateEdgePortSizeCache?.(node.id);

    const sizeBadge = el.querySelector('.node-size-badge');
    if (sizeBadge) {
        sizeBadge.textContent = `${Math.round(finalW)} ${String.fromCharCode(215)} ${Math.round(finalH)}`;
    }

    if (typeof window.renderEdges === 'function') window.renderEdges();
    else if (typeof window.scheduleRenderEdges === 'function') window.scheduleRenderEdges();
    if (typeof window.scheduleNavigatorUpdate === 'function') window.scheduleNavigatorUpdate();
    else if (typeof window.updateNavigator === 'function') window.updateNavigator();
    return true;
}

function runPendingAiPromptAutoGrows() {
    aiPromptAutoGrowRafId = null;
    if (AI_PROMPT_AUTOGROW_PENDING.size === 0) return;

    const tasks = Array.from(AI_PROMPT_AUTOGROW_PENDING.values());
    AI_PROMPT_AUTOGROW_PENDING.clear();

    tasks.forEach(task => {
        const nodeId = task.nodeId;
        const el = task.el?.isConnected ? task.el : document.getElementById(nodeId);
        const node = window.state?.nodes?.find(item => item.id === nodeId) || task.node;
        autoGrowAiNodeForPromptOverflow(node, el);
    });
}

function scheduleAiPromptAutoGrow(nodeOrId, el = null) {
    const nodeId = typeof nodeOrId === 'string' ? nodeOrId : nodeOrId?.id;
    if (!nodeId) return;
    const node = typeof nodeOrId === 'string'
        ? window.state?.nodes?.find(item => item.id === nodeId)
        : nodeOrId;
    const targetEl = el || document.getElementById(nodeId);

    AI_PROMPT_AUTOGROW_PENDING.set(nodeId, {
        nodeId,
        node,
        el: targetEl
    });

    if (aiPromptAutoGrowRafId === null) {
        aiPromptAutoGrowRafId = requestAnimationFrame(runPendingAiPromptAutoGrows);
    }
}

window.observeNodeContentSize = observeNodeContentSize;
window.scheduleNodeAutoSize = scheduleNodeAutoSize;
window.measureNodeAutoContentSize = measureNodeAutoContentSize;
window.disconnectNodeAutoSize = disconnectNodeAutoSize;
window.scheduleAiPromptAutoGrow = scheduleAiPromptAutoGrow;
window.autoGrowAiNodeForPromptOverflow = autoGrowAiNodeForPromptOverflow;

