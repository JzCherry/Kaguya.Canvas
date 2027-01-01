// 系统通知和标签页提示不参与生图任务的成功判定。
CanvasBus.on(CanvasEvents.GENERATION_COMPLETED, ({ status, message }) => {
    const pending = window.notifyGenerationResult?.(status, { message });
    pending?.catch?.(error => console.warn('系统通知发送失败', error?.name));
});

window.requestGenerationNotificationPermission = async function requestGenerationNotificationPermission() {
    if (window.nativeBridge && window.nativeBridge.isAvailable()) return true;
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission !== 'default') return false;
    try {
        return await Notification.requestPermission() === 'granted';
    } catch (e) {
        return false;
    }
};

window.webTabAttentionState = {
    active: false,
    title: document.title || '辉夜姬.Canvas',
    faviconHref: ''
};

window.showWebTabAttention = function showWebTabAttention() {
    if (window.nativeBridge && window.nativeBridge.isAvailable()) return;
    const state = window.webTabAttentionState;
    const favicon = document.querySelector('link[rel~="icon"]');
    if (!state.active) {
        state.title = (document.title || state.title || '辉夜姬.Canvas').replace(/^●\s*/, '');
        state.faviconHref = favicon ? favicon.getAttribute('href') || '' : '';
    }
    state.active = true;
    document.title = `● ${state.title}`;
    const dotIcon = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#102033"/><circle cx="46" cy="18" r="12" fill="#ef4444"/></svg>');
    if (favicon) {
        favicon.setAttribute('href', dotIcon);
    } else {
        const link = document.createElement('link');
        link.rel = 'icon';
        link.href = dotIcon;
        document.head.appendChild(link);
    }
};

window.clearWebTabAttention = function clearWebTabAttention() {
    const state = window.webTabAttentionState;
    if (!state.active) return;
    state.active = false;
    document.title = state.title || (document.title || '').replace(/^●\s*/, '');
    const favicon = document.querySelector('link[rel~="icon"]');
    if (favicon && state.faviconHref) favicon.setAttribute('href', state.faviconHref);
};

window.isCanvasAppFocused = function isCanvasAppFocused() {
    try {
        return !document.hidden && (typeof document.hasFocus !== 'function' || document.hasFocus());
    } catch (e) {
        return !document.hidden;
    }
};

window.notifyGenerationResult = function notifyGenerationResult(status, detail) {
    if (!window.appSettings || !window.appSettings.generationNotifications) return;
    if (window.isCanvasAppFocused && window.isCanvasAppFocused()) return;
    const detailObj = detail || {};
    const isFailed = status === 'failed';
    const title = isFailed ? '绘图失败' : (status === 'partial' ? '绘图部分完成' : '绘图完成');
    const body = detailObj.message || (isFailed ? '有绘图任务失败，请回到画布查看原因。' : '绘图任务已结束，可以回到画布查看结果。');

    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        window.nativeBridge.request('showNotification', { title, body, flash: true }, { timeoutMs: 10000 }).catch(() => {});
        return;
    }

    if (document.hidden || !document.hasFocus()) showWebTabAttention();
    if ('Notification' in window && Notification.permission === 'granted') {
        try {
            new Notification(title, { body, tag: 'kaguya-canvas-generation', renotify: true });
        } catch (e) {}
    }
};

window.stopAppAttention = function stopAppAttention() {
    clearWebTabAttention();
    if (window.nativeBridge && window.nativeBridge.isAvailable()) {
        window.nativeBridge.request('stopFlash', {}, { timeoutMs: 3000 }).catch(() => {});
    }
};

window.addEventListener('focus', () => {
    if (!document.hidden) stopAppAttention();
    try {
        const active = document.activeElement;
        const isEditing = active && (
            active.closest?.('.node-content-text') ||
            active.closest?.('.node-ai-prompt') ||
            active.closest?.('.rich-ref-editor') ||
            active.isContentEditable ||
            active.closest?.('[contenteditable="true"]') ||
            active.tagName === 'INPUT' ||
            active.tagName === 'TEXTAREA' ||
            active.tagName === 'SELECT'
        );
        if (active && !isEditing && active !== document.body && typeof active.blur === 'function') {
            active.blur();
        }
    } catch (e) {}
});
function handleAppVisibilityChange() {
    const isHidden = !!document.hidden;
    document.documentElement.classList.toggle('is-canvas-background', isHidden);
    if (document.body) {
        document.body.classList.toggle('is-canvas-background', isHidden);
    }
    if (!isHidden) {
        stopAppAttention();
    }
    window.dispatchEvent(new CustomEvent('canvas-visibility-change', {
        detail: { hidden: isHidden }
    }));
}
document.addEventListener('visibilitychange', handleAppVisibilityChange);
window.isCanvasHidden = function isCanvasHidden() {
    return !!document.hidden;
};
if (document.hidden) {
    handleAppVisibilityChange();
}
