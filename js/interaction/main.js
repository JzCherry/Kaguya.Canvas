window.updateCanvasVersionDisplay = function() {
    const display = document.getElementById('canvas-version-display');
    if (!display) return;
    
    let presetName = '';
    if (typeof window.getApiMemoryList === 'function' && window.aiConfig) {
        const memories = window.getApiMemoryList() || [];
        const activeMemory = memories.find(m => m.baseUrl === window.aiConfig.baseUrl && m.apiKey === window.aiConfig.apiKey);
        if (activeMemory && activeMemory.name) {
            presetName = activeMemory.name;
        } else {
            presetName = window.aiConfig.apiType === 'gemini' ? 'Gemini' : 'OpenAI';
        }
    }
    
    display.innerHTML = `
        <span class="version-text">${window.CANVAS_VERSION}</span>
        <span class="api-text">API: ${presetName}</span>
    `;
    display.removeAttribute('title');
};

window.autoCheckPendingPreviewTasksOnLoad = function() {
    if (!Array.isArray(window.state?.nodes)) return;
    const pendingNodes = window.state.nodes.filter(n => n && n.type === 'preview' && n.pendingTaskInfo && n.pendingTaskInfo.taskId && !n.isGenerating);
    if (pendingNodes.length > 0) {
        pendingNodes.forEach(node => {
            if (typeof window.reconnectPreviewPendingTask === 'function') {
                window.reconnectPreviewPendingTask(node.id);
            }
        });
    }
};

window.initCanvasApp = function() {
    document.title = `辉夜姬.Canvas ${CANVAS_VERSION}`;
    if (typeof updateCanvasVersionDisplay === 'function') updateCanvasVersionDisplay();
    if (typeof initHistorySidebarResize === 'function') initHistorySidebarResize();
    if (typeof initShortcutTips === 'function') initShortcutTips();
    updateNavigator();
    renderViewport(); renderNodes(); renderEdges(); updateAlignPanelVisibility();
    if (typeof window.scanAndApplyTransparency === 'function') {
        window.scanAndApplyTransparency();
    }
    setTimeout(() => {
        fetchApiModels(false);
        autoCheckPendingPreviewTasksOnLoad();
        if (typeof window.scanAndApplyTransparency === 'function') {
            window.scanAndApplyTransparency();
        }
    }, 500);
    recordHistory();
    markCanvasClean();
    window.canvasAppReady = true;
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', window.initCanvasApp, { once: true });
} else {
    window.initCanvasApp();
}
