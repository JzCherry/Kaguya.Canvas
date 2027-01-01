// === Toast 与通用工具 ===
window.toastTimeout = undefined;
window.currentMouseX = window.innerWidth / 2;
window.currentMouseY = window.innerHeight / 2;

let toastProtectedUntil = 0;
window.showToast = function showToast(msg, levelOrDuration) {
    const t = document.getElementById('toast');
    if (!t || !msg) return;
    const important = ['warning', 'danger', 'error'].includes(levelOrDuration) ||
        (typeof levelOrDuration === 'number' && levelOrDuration >= 5000);
    const now = performance.now();
    if (now < toastProtectedUntil && ['success', 'info'].includes(levelOrDuration)) return;
    if (t.classList.contains('show') && t.textContent === msg && !important) return;
    const duration = typeof levelOrDuration === 'number' && Number.isFinite(levelOrDuration)
        ? Math.max(1000, Math.min(15000, levelOrDuration)) : important ? 5000 : 2500;
    toastProtectedUntil = important ? now + duration : 0;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(window.toastTimeout);
    window.toastTimeout = setTimeout(() => t.classList.remove('show'), duration);
};

window.formatFileSize = function formatFileSize(bytes) {
    const size = Number(bytes) || 0;
    if (size <= 0) return '';
    if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(2)} MB`;
    if (size >= 1024) return `${Math.round(size / 1024)} KB`;
    return `${size} B`;
};

window.formatResolution = function formatResolution(w, h, bytes) {
    let res = w && h ? `${w} × ${h}` : '获取中...';
    if (bytes) {
        const sizeText = window.formatFileSize(bytes);
        if (sizeText) {
            res += ` (${sizeText})`;
        }
    }
    return res;
};

window.escapeHtml = function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
};

window.screenToWorld = function screenToWorld(x, y) {
    return { x: (x - window.state.panX) / window.state.zoom, y: (y - window.state.panY) / window.state.zoom };
};

window.copyFeedbackQQ = function copyFeedbackQQ(qqNumber = '1157759406') {
    if (navigator.clipboard) {
        navigator.clipboard.writeText(qqNumber).then(() => {
            window.showToast('QQ号已复制到剪贴板！');
        }).catch(() => {
            window.showToast('复制失败，请手动复制：' + qqNumber);
        });
    } else {
        const textarea = document.createElement('textarea');
        textarea.value = qqNumber;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        try {
            document.execCommand('copy');
            window.showToast('QQ号已复制到剪贴板！');
        } catch (err) {
            window.showToast('复制失败，请手动复制：' + qqNumber);
        }
        document.body.removeChild(textarea);
    }
};

// 轻量兜底形变实现：仅在完整的 Morphicons 弹簧引擎（js/core/morph-engine.js）缺席时接管，
// 避免两处同名定义因脚本加载顺序变化而互相覆盖，导致物理形变被静默降级
window.morphIconFallback = function morphIconFallback(el, newHtmlOrIcon, preset = 'snappy') {
    if (!el || !newHtmlOrIcon) return;
    const target = el.tagName && el.tagName.toLowerCase() === 'svg' ? el : el.querySelector('svg');
    if (!target) {
        if (typeof el.innerHTML === 'string') el.innerHTML = newHtmlOrIcon;
        return;
    }
    target.classList.remove('morph-animating');
    // 强制触发重绘以确保多次快速调用时弹簧动画均能正常播放
    void target.offsetWidth;
    target.classList.add('morph-animating');

    let innerContent = '';
    const trimmed = newHtmlOrIcon.trim();
    if (trimmed.startsWith('<svg')) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(trimmed, 'image/svg+xml');
        const newSvg = doc.querySelector('svg');
        if (newSvg) {
            innerContent = newSvg.innerHTML;
        } else {
            innerContent = trimmed;
        }
    } else {
        innerContent = trimmed;
    }

    if (innerContent) {
        target.innerHTML = innerContent;
    }

    if (target._morphFallbackTimer) clearTimeout(target._morphFallbackTimer);
    target._morphFallbackTimer = setTimeout(() => {
        target._morphFallbackTimer = null;
        if (target) target.classList.remove('morph-animating');
    }, 350);
};

if (typeof window.morphIcon !== 'function') {
    window.morphIcon = window.morphIconFallback;
}

