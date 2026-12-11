window.container = document.getElementById('canvas-container');
window.viewport = document.getElementById('canvas-viewport');
window.edgesLayer = document.getElementById('edges-layer');
window.canvasPanShield = document.getElementById('canvas-pan-shield');
window.selectionBox = document.getElementById('selection-box');
window.snapGuides = document.getElementById('snap-guides');
window.promptRefTooltip = document.getElementById('prompt-ref-tooltip');
window.thumbnailLargePreview = document.getElementById('thumbnail-large-preview');
window.contextMenu = document.getElementById('context-menu');
window.alignPanel = document.getElementById('align-panel');
window.canvasNavigator = document.getElementById('canvas-navigator');
window.navigatorMap = document.getElementById('navigator-map');
window.CANVAS_VERSION = (() => {
    const pathMatch = decodeURIComponent(window.location.pathname || '').match(/_V(\d+(?:\.\d+)?)/i);
    const titleMatch = document.title.match(/v(\d+\.\d+)/i);
    const version = pathMatch?.[1] || titleMatch?.[1] || '8.83';
    return `v${version}`;
})();

window.switchHelpTab = function(tab) {
    const nextTab = tab || 'quickstart';
    document.querySelectorAll('[data-help-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.helpTab === nextTab);
    });
    document.querySelectorAll('[data-help-panel]').forEach(panel => {
        panel.classList.toggle('active', panel.dataset.helpPanel === nextTab);
    });
};

// 全局自定义确认弹窗异步函数，支持 Y/N 键盘快捷键
let _customConfirmHideTimer = null;
let _customConfirmActiveFinish = null;
window.showCustomConfirm = function(message, title = '确认操作') {
    return new Promise((resolve) => {
        const modal = document.getElementById('global-confirm-modal');
        if (!modal) {
            // 原生兜底
            resolve(window.confirm(message));
            return;
        }
        if (typeof _customConfirmActiveFinish === 'function') {
            _customConfirmActiveFinish(false, { skipHide: true });
        }
        if (_customConfirmHideTimer) {
            clearTimeout(_customConfirmHideTimer);
            _customConfirmHideTimer = null;
        }
        
        const titleEl = document.getElementById('global-confirm-title');
        const messageEl = document.getElementById('global-confirm-message');
        const okBtn = document.getElementById('global-confirm-ok-btn');
        const cancelBtn = document.getElementById('global-confirm-cancel-btn');
        const closeBtn = document.getElementById('global-confirm-close-btn');
        
        if (titleEl) titleEl.textContent = title;
        if (messageEl) messageEl.textContent = message;
        
        let settled = false;
        const finish = (result, opts = {}) => {
            if (settled) return;
            settled = true;
            if (_customConfirmActiveFinish === finish) _customConfirmActiveFinish = null;
            if (!opts.skipHide) {
                modal.classList.remove('show');
                if (_customConfirmHideTimer) clearTimeout(_customConfirmHideTimer);
                _customConfirmHideTimer = setTimeout(() => {
                    _customConfirmHideTimer = null;
                    if (!modal.classList.contains('show')) modal.style.display = 'none';
                }, 200);
            }
            
            // 清理事件监听
            okBtn?.removeEventListener('click', onOk);
            cancelBtn?.removeEventListener('click', onCancel);
            closeBtn?.removeEventListener('click', onCancel);
            document.removeEventListener('keydown', onKeydown);
            
            resolve(result);
        };
        _customConfirmActiveFinish = finish;
        
        const onOk = () => finish(true);
        const onCancel = () => finish(false);
        const onKeydown = (event) => {
            // 防御输入框输入，避免干扰正常文字录入
            const active = document.activeElement;
            const isEditing = active && (
                active.tagName === 'INPUT' || 
                (active.tagName === 'TEXTAREA' && !active.readOnly) ||
                active.isContentEditable
            );
            if (isEditing) return;
            
            if (event.key === 'Escape') {
                event.preventDefault();
                finish(false);
            } else if (event.key === 'Enter') {
                event.preventDefault();
                finish(true);
            } else if (event.key.toLowerCase() === 'y') {
                event.preventDefault();
                finish(true);
            } else if (event.key.toLowerCase() === 'n') {
                event.preventDefault();
                finish(false);
            }
        };
        
        okBtn?.addEventListener('click', onOk);
        cancelBtn?.addEventListener('click', onCancel);
        closeBtn?.addEventListener('click', onCancel);
        document.addEventListener('keydown', onKeydown);
        
        modal.style.display = 'flex';
        setTimeout(() => modal.classList.add('show'), 10);
        
        // 自动聚焦到“确定”按钮
        if (okBtn) setTimeout(() => okBtn.focus(), 50);
    });
};

