// === 画布内 ComfyUI 伪装转接节点桥接 (comfy-relay.js) ===
(function () {
    'use strict';

    const nodeStatuses = new Map(); // nodeId -> { nodeId, tabId, port, status, url, error }
    const activeRelayJobs = new Map(); // promptId -> { control, settled, port, nodeId }
    let syncTimer = 0;
    let lastSyncSignature = '';
    let hasActiveHostRelay = false;
    let initialized = false;

    function getActiveRelayTab() {
        if (typeof CanvasDocument !== 'undefined' && CanvasDocument && CanvasDocument.active) {
            return CanvasDocument.active;
        }
        return window.CanvasDocument?.active || window.canvasTabs?.activeTab || null;
    }

    function isNativeRelayAvailable() {
        return !!(window.nativeBridge
            && typeof window.nativeBridge.isAvailable === 'function'
            && window.nativeBridge.isAvailable()
            && typeof window.nativeBridge.request === 'function');
    }

    function escapeRelayHtml(val) {
        return String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function getDefaultStatus(node) {
        const port = clampPort(node?.relayPort, 8188);
        if (node?.relayEnabled === false) {
            return { nodeId: node?.id || '', port, status: 'stopped', url: '', error: '已暂停监听' };
        }
        if (!isNativeRelayAvailable()) {
            return { nodeId: node?.id || '', port, status: 'offline', url: '', error: '仅桌面版支持本地端口监听' };
        }
        return nodeStatuses.get(node.id) || { nodeId: node?.id || '', port, status: 'starting', url: '', error: '正在启动监听...' };
    }

    function clampPort(raw, fallback = 8188) {
        const n = parseInt(raw, 10);
        if (Number.isFinite(n) && n >= 1024 && n <= 65535) return n;
        return fallback;
    }

    function getStatusText(st) {
        if (!st) return '未启动';
        if (st.status === 'running') return '监听中';
        if (st.status === 'conflict') return '端口冲突';
        if (st.status === 'offline') return '需桌面版';
        if (st.status === 'stopped') return '已关闭';
        return '启动中';
    }

    function buildComfyRelayPanelHtml(node) {
        const port = clampPort(node?.relayPort, 8188);
        const enabled = node?.relayEnabled !== false;
        const strategy = node?.relayInpaintStrategy || 'dual';
        const wrapPrompt = node?.relayWrapPrompt !== false;
        const followModel = !!node?.relayFollowExternalModel;
        const st = getDefaultStatus(node);
        const showError = st.error && (st.status === 'conflict' || st.status === 'offline');
        const noteText = showError ? st.error : `供 Photon Studio 等工具直接调用 · 仅当前标签页激活时在线`;

        return `
            <div class="relay-bridge-panel" data-relay-node-id="${escapeRelayHtml(node.id)}">
                <div class="relay-row relay-row-main">
                    <span class="relay-status-badge status-${escapeRelayHtml(st.status)}" data-relay-role="status">
                        <span class="relay-status-dot"></span>
                        <span class="relay-status-text">${escapeRelayHtml(getStatusText(st))}</span>
                    </span>
                    <div class="relay-addr-group">
                        <span class="relay-addr-prefix">http://127.0.0.1:</span>
                        <input type="number" class="relay-port-input" min="1024" max="65535" value="${port}" aria-label="转接端口">
                        <button type="button" class="relay-copy-btn" title="复制本地地址">复制</button>
                    </div>
                    <label class="relay-switch" title="${enabled ? '关闭转接监听' : '开启转接监听'}">
                        <input type="checkbox" class="relay-enable-toggle" ${enabled ? 'checked' : ''}>
                        <span class="relay-switch-track"></span>
                    </label>
                </div>
                <div class="relay-row relay-row-opts">
                    <label class="relay-opt-select-wrap">
                        <span>蒙版</span>
                        <select class="relay-strategy-select" aria-label="重绘蒙版策略">
                            <option value="dual"${strategy === 'dual' ? ' selected' : ''}>原图 + 蒙版</option>
                            <option value="cutout"${strategy === 'cutout' ? ' selected' : ''}>透明挖空</option>
                            <option value="highlight"${strategy === 'highlight' ? ' selected' : ''}>红区标示</option>
                            <option value="raw"${strategy === 'raw' ? ' selected' : ''}>仅原图</option>
                        </select>
                    </label>
                    <label class="relay-opt-check" title="对局部重绘或扩图附加保持未选区不变的英文指令。关闭后仍会传递负面提示词。">
                        <input type="checkbox" class="relay-wrap-toggle" ${wrapPrompt ? 'checked' : ''}>
                        <span>保持指令</span>
                    </label>
                    <label class="relay-opt-check" title="开启后允许外部软件下拉框切换画布中的任意生图模型">
                        <input type="checkbox" class="relay-follow-model-toggle" ${followModel ? 'checked' : ''}>
                        <span>跟随外部模型</span>
                    </label>
                </div>
                <div class="relay-note${showError ? ' is-error' : ''}" data-relay-role="note">${escapeRelayHtml(noteText)}</div>
            </div>
        `;
    }

    function refreshNodeRelayStatusDom(nodeId) {
        const nodeEl = document.getElementById(nodeId);
        if (!nodeEl) return;
        const panel = nodeEl.querySelector('.relay-bridge-panel');
        if (!panel) return;
        const node = getActiveRelayTab()?.findNode?.(nodeId);
        if (!node || !node.isRelay) return;
        const st = getDefaultStatus(node);
        const badge = panel.querySelector('[data-relay-role="status"]');
        if (badge) {
            badge.className = `relay-status-badge status-${st.status}`;
            const textEl = badge.querySelector('.relay-status-text');
            if (textEl) textEl.textContent = getStatusText(st);
        }
        const noteEl = panel.querySelector('[data-relay-role="note"]');
        if (noteEl) {
            const showError = st.error && (st.status === 'conflict' || st.status === 'offline');
            noteEl.className = `relay-note${showError ? ' is-error' : ''}`;
            noteEl.textContent = showError ? st.error : '供 Photon Studio 等工具直接调用 · 仅当前标签页激活时在线';
        }
    }

    function bindComfyRelayPanelEvents(el, node) {
        const panel = el.querySelector('.relay-bridge-panel');
        if (!panel) return;

        const stopDrag = e => e.stopPropagation();
        panel.addEventListener('mousedown', stopDrag);
        panel.addEventListener('pointerdown', stopDrag);
        panel.addEventListener('wheel', stopDrag);

        const portInput = panel.querySelector('.relay-port-input');
        const enableToggle = panel.querySelector('.relay-enable-toggle');
        const copyBtn = panel.querySelector('.relay-copy-btn');
        const strategySelect = panel.querySelector('.relay-strategy-select');
        const wrapToggle = panel.querySelector('.relay-wrap-toggle');
        const followToggle = panel.querySelector('.relay-follow-model-toggle');

        const markRelayDirty = () => {
            window.canvasTabs?.recordChange?.(getActiveRelayTab());
            window.markNodeDirty?.(node.id);
        };

        if (portInput) {
            const applyPort = () => {
                const nextPort = clampPort(portInput.value, clampPort(node.relayPort, 8188));
                portInput.value = String(nextPort);
                if (Number(node.relayPort) !== nextPort) {
                    node.relayPort = nextPort;
                    markRelayDirty();
                    refreshNodeRelayStatusDom(node.id);
                    syncComfyRelayWithHost(true);
                }
            };
            portInput.addEventListener('change', applyPort);
            portInput.addEventListener('blur', applyPort);
            portInput.addEventListener('keydown', e => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                    e.preventDefault();
                    portInput.blur();
                }
            });
        }

        if (enableToggle) {
            enableToggle.addEventListener('change', () => {
                node.relayEnabled = !!enableToggle.checked;
                markRelayDirty();
                refreshNodeRelayStatusDom(node.id);
                syncComfyRelayWithHost(true);
            });
        }

        if (copyBtn) {
            copyBtn.addEventListener('click', async e => {
                e.stopPropagation();
                const url = `http://127.0.0.1:${clampPort(node.relayPort, 8188)}`;
                try {
                    if (navigator.clipboard?.writeText) {
                        await navigator.clipboard.writeText(url);
                    }
                    const old = copyBtn.textContent;
                    copyBtn.textContent = '已复制';
                    setTimeout(() => { copyBtn.textContent = old; }, 1200);
                    window.showToast?.(`已复制转接地址 ${url}`);
                } catch {
                    window.showToast?.(`地址：${url}`);
                }
            });
        }

        if (strategySelect) {
            strategySelect.addEventListener('change', () => {
                node.relayInpaintStrategy = strategySelect.value || 'dual';
                markRelayDirty();
            });
        }

        if (wrapToggle) {
            wrapToggle.addEventListener('change', () => {
                node.relayWrapPrompt = !!wrapToggle.checked;
                markRelayDirty();
            });
        }

        if (followToggle) {
            followToggle.addEventListener('change', () => {
                node.relayFollowExternalModel = !!followToggle.checked;
                markRelayDirty();
                syncComfyRelayWithHost(true);
            });
        }

        if (node?.relayEnabled !== false && !nodeStatuses.has(node.id)) {
            syncComfyRelayWithHost(false);
        }
    }

    function collectExposedModelLabels() {
        const models = typeof window.getAllModels === 'function' ? window.getAllModels() : [];
        const labels = [];
        const seen = new Set();
        for (const m of models) {
            if (!m || m.type === 'chat' || !m.id) continue;
            const id = String(m.id).trim();
            if (!id || seen.has(id.toLowerCase())) continue;
            seen.add(id.toLowerCase());
            const display = typeof window.getModelDisplayName === 'function' ? String(window.getModelDisplayName(m) || '').trim() : '';
            labels.push(display && display.toLowerCase() !== id.toLowerCase() ? `${id} (${display})` : id);
        }
        return labels;
    }

    function buildRelaySyncPayload() {
        const activeTab = getActiveRelayTab();
        const nodes = Array.isArray(activeTab?.nodes) ? activeTab.nodes : [];
        const allModels = typeof window.getAllModels === 'function' ? window.getAllModels() : [];
        const endpoints = [];
        for (const n of nodes) {
            if (!n || n.type !== 'ai' || !n.isRelay || n.relayEnabled === false) continue;
            const port = clampPort(n.relayPort, 8188);
            const modelRef = String(n.model || window.aiConfig?.defaultModel || '').trim();
            const foundModel = allModels.find(m => m.id === modelRef);
            const modelName = foundModel && typeof window.getModelDisplayName === 'function'
                ? window.getModelDisplayName(foundModel)
                : modelRef;
            endpoints.push({
                nodeId: n.id,
                port,
                title: n.title || '转接',
                model: modelRef,
                modelName: modelName || modelRef
            });
        }
        const models = endpoints.length > 0 ? collectExposedModelLabels() : [];
        return {
            tabId: activeTab?.id || '',
            endpoints,
            models
        };
    }

    async function performRelaySync(force = false) {
        if (!isNativeRelayAvailable()) return;
        const payload = buildRelaySyncPayload();
        const sig = JSON.stringify(payload);
        if (!force && sig === lastSyncSignature) return;
        lastSyncSignature = sig;
        try {
            const res = await window.nativeBridge.request('comfyRelaySync', payload, { timeoutMs: 15000 });
            const statuses = Array.isArray(res?.statuses) ? res.statuses : [];
            const activeIds = new Set();
            for (const st of statuses) {
                if (st && st.nodeId) {
                    activeIds.add(st.nodeId);
                    nodeStatuses.set(st.nodeId, st);
                    refreshNodeRelayStatusDom(st.nodeId);
                }
            }
            for (const id of Array.from(nodeStatuses.keys())) {
                if (!activeIds.has(id)) {
                    nodeStatuses.delete(id);
                    refreshNodeRelayStatusDom(id);
                }
            }
            hasActiveHostRelay = payload.endpoints.length > 0 || activeIds.size > 0;
        } catch (err) {
            console.error('[ComfyRelay] sync failed:', err);
        }
    }

    function hasEnabledRelayNodeInActiveTab() {
        const nodes = getActiveRelayTab()?.nodes;
        if (!Array.isArray(nodes) || !nodes.length) return false;
        for (const n of nodes) {
            if (n && n.type === 'ai' && n.isRelay && n.relayEnabled !== false) return true;
        }
        return false;
    }

    function syncComfyRelayWithHost(force = false) {
        if (!force && !hasActiveHostRelay && !hasEnabledRelayNodeInActiveTab()) {
            return;
        }
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
            void performRelaySync(force);
        }, force ? 20 : 120);
    }

    function loadImageElement(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous';
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('图片加载失败'));
            img.src = src;
        });
    }

    async function composeCutoutDataUrl(srcBase64, maskBase64) {
        const srcImg = await loadImageElement('data:image/png;base64,' + srcBase64);
        const maskImg = await loadImageElement('data:image/png;base64,' + maskBase64);
        const w = srcImg.naturalWidth || srcImg.width;
        const h = srcImg.naturalHeight || srcImg.height;
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.drawImage(srcImg, 0, 0, w, h);
        const sData = ctx.getImageData(0, 0, w, h);
        const mc = document.createElement('canvas');
        mc.width = w; mc.height = h;
        const mctx = mc.getContext('2d');
        mctx.drawImage(maskImg, 0, 0, w, h);
        const mData = mctx.getImageData(0, 0, w, h);
        for (let i = 0; i < sData.data.length; i += 4) {
            if (mData.data[i] > 127) sData.data[i + 3] = 0;
        }
        ctx.putImageData(sData, 0, 0);
        return c.toDataURL('image/png');
    }

    async function composeHighlightDataUrl(srcBase64, maskBase64) {
        const srcImg = await loadImageElement('data:image/png;base64,' + srcBase64);
        const maskImg = await loadImageElement('data:image/png;base64,' + maskBase64);
        const w = srcImg.naturalWidth || srcImg.width;
        const h = srcImg.naturalHeight || srcImg.height;
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.drawImage(srcImg, 0, 0, w, h);
        const sData = ctx.getImageData(0, 0, w, h);
        const mc = document.createElement('canvas');
        mc.width = w; mc.height = h;
        const mctx = mc.getContext('2d');
        mctx.drawImage(maskImg, 0, 0, w, h);
        const mData = mctx.getImageData(0, 0, w, h);
        const sd = sData.data;
        const md = mData.data;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const i = (y * w + x) * 4;
                if (md[i] <= 127) continue;
                const edge = x <= 1 || y <= 1 || x >= w - 2 || y >= h - 2
                    || md[i - 4] <= 127 || md[i + 4] <= 127
                    || md[i - w * 4] <= 127 || md[i + w * 4] <= 127;
                if (edge) {
                    sd[i] = 255; sd[i + 1] = 59; sd[i + 2] = 48; sd[i + 3] = 255;
                } else {
                    sd[i] = Math.round(sd[i] * 0.58 + 255 * 0.42);
                    sd[i + 1] = Math.round(sd[i + 1] * 0.58 + 59 * 0.42);
                    sd[i + 2] = Math.round(sd[i + 2] * 0.58 + 48 * 0.42);
                    sd[i + 3] = 255;
                }
            }
        }
        ctx.putImageData(sData, 0, 0);
        return c.toDataURL('image/png');
    }

    function buildRelayPrompt(mode, positive, negative, strategy, wrap) {
        const p = String(positive || '').trim() || 'seamless natural continuation matching the surrounding scene';
        let out = p;
        if (wrap && mode === 'fill') {
            if (strategy === 'dual') {
                out = 'Based on the first image, edit ONLY the area marked in white in the second black-and-white mask image. Keep all black (unmasked) regions strictly identical in composition, lighting, color, and details. Editing instruction: ' + p;
            } else if (strategy === 'cutout') {
                out = 'Fill the transparent region of the image seamlessly so that it matches the surrounding lighting, perspective, and textures. Keep all opaque areas strictly unchanged. Instruction: ' + p;
            } else if (strategy === 'highlight') {
                out = 'Edit ONLY the region highlighted with the translucent red overlay and red outline, removing the red overlay completely in the final output. Keep all other areas strictly unchanged. Instruction: ' + p;
            } else {
                out = 'Seamlessly edit the image while preserving the surrounding lighting, style, and composition. Instruction: ' + p;
            }
        } else if (wrap && mode === 'expand') {
            out = 'Outpaint and seamlessly extend the image to fill any empty or transparent borders, matching the existing lighting, perspective, and texture. ' + p;
        }
        const neg = String(negative || '').trim();
        if (neg) out += '. Avoid: ' + neg;
        return out;
    }

    async function prepareRelayRefs(mode, imageBase64, maskBase64, strategy) {
        if (mode === 'fill' && imageBase64 && maskBase64) {
            if (strategy === 'cutout') return [await composeCutoutDataUrl(imageBase64, maskBase64)];
            if (strategy === 'highlight') return [await composeHighlightDataUrl(imageBase64, maskBase64)];
            if (strategy === 'raw') return ['data:image/png;base64,' + imageBase64];
            return ['data:image/png;base64,' + imageBase64, 'data:image/png;base64,' + maskBase64];
        }
        if (mode === 'expand' && imageBase64) {
            return ['data:image/png;base64,' + imageBase64];
        }
        return [];
    }

    async function encodeResultItemToRelayPayload(item, tab, outW, outH) {
        let src = item?.url || item?.fullImage || '';
        if (item?.imageRef && typeof window.getWorkspaceImageBlob === 'function') {
            try {
                const blob = await window.getWorkspaceImageBlob(item.imageRef, window.captureImageSource(tab));
                if (blob) {
                    const dataUrl = await new Promise((resolve, reject) => {
                        const fr = new FileReader();
                        fr.onload = () => resolve(fr.result);
                        fr.onerror = () => reject(fr.error);
                        fr.readAsDataURL(blob);
                    });
                    if (typeof dataUrl === 'string' && dataUrl.startsWith('data:')) {
                        return { pngBase64: await scaleDataUrlToExactPng(dataUrl, outW, outH), imageUrl: '' };
                    }
                }
            } catch { }
        }
        if (src && src.startsWith('data:')) {
            try {
                return { pngBase64: await scaleDataUrlToExactPng(src, outW, outH), imageUrl: '' };
            } catch {
                return { pngBase64: src, imageUrl: '' };
            }
        }
        if (src && /^https?:/i.test(src)) {
            return { pngBase64: '', imageUrl: src };
        }
        if (item?.thumb && item.thumb.startsWith('data:')) {
            return { pngBase64: await scaleDataUrlToExactPng(item.thumb, outW, outH), imageUrl: '' };
        }
        throw new Error('未能提取生成图片数据');
    }

    async function scaleDataUrlToExactPng(dataUrl, targetW, targetH) {
        const img = await loadImageElement(dataUrl);
        const tw = targetW > 0 ? targetW : (img.naturalWidth || img.width);
        const th = targetH > 0 ? targetH : (img.naturalHeight || img.height);
        const c = document.createElement('canvas');
        c.width = tw; c.height = th;
        const ctx = c.getContext('2d');
        const sw = img.naturalWidth || img.width;
        const sh = img.naturalHeight || img.height;
        const sr = sw / sh;
        const dr = tw / th;
        let sx = 0, sy = 0, cw = sw, ch = sh;
        if (Math.abs(sr - dr) > 0.015) {
            if (sr > dr) {
                cw = Math.max(1, Math.round(sh * dr));
                sx = Math.floor((sw - cw) / 2);
            } else {
                ch = Math.max(1, Math.round(sw / dr));
                sy = Math.floor((sh - ch) / 2);
            }
        }
        ctx.drawImage(img, sx, sy, cw, ch, 0, 0, tw, th);
        return c.toDataURL('image/png');
    }

    async function reportJobUpdate(payload) {
        if (!isNativeRelayAvailable()) return;
        try {
            await window.nativeBridge.request('comfyRelayJobUpdate', payload, { timeoutMs: 120000 });
        } catch (err) {
            console.error('[ComfyRelay] job update failed:', err);
        }
    }

    async function handleComfyRelayPrompt(data) {
        const promptId = String(data?.promptId || '');
        const port = Number(data?.port || 8188);
        const nodeId = String(data?.nodeId || '');
        if (!promptId || !nodeId) return;

        const tab = getActiveRelayTab();
        const node = tab?.findNode?.(nodeId);
        const jobRecord = { control: null, settled: false, port, nodeId };
        const canSubmit = () => !jobRecord.settled && !!tab && tab === getActiveRelayTab()
            && tab.id === data.tabId && node?.isRelay && node.relayEnabled !== false
            && tab.findNode(nodeId) === node && clampPort(node.relayPort, 8188) === port;
        activeRelayJobs.set(promptId, jobRecord);

        const settle = async (result) => {
            if (jobRecord.settled) return;
            jobRecord.settled = true;
            activeRelayJobs.delete(promptId);
            if (!result?.ok) {
                await reportJobUpdate({
                    promptId,
                    port,
                    status: 'error',
                    error: String(result?.error || '画布生图失败')
                });
                return;
            }
            try {
                const encoded = await encodeResultItemToRelayPayload(
                    result.item,
                    tab,
                    Number(data.outputWidth || 0),
                    Number(data.outputHeight || 0)
                );
                await reportJobUpdate({
                    promptId,
                    port,
                    status: 'success',
                    pngBase64: encoded.pngBase64,
                    imageUrl: encoded.imageUrl
                });
            } catch (err) {
                await reportJobUpdate({
                    promptId,
                    port,
                    status: 'error',
                    error: String(err?.message || err || '结果图片回传失败')
                });
            }
        };

        try {
            if (!canSubmit()) {
                await settle({ ok: false, error: '当前激活画布中已不存在该转接节点，或监听已关闭' });
                return;
            }

            const strategy = node.relayInpaintStrategy || 'dual';
            const wrapPrompt = node.relayWrapPrompt !== false;
            const mode = String(data.mode || 'create');
            const relayPrompt = buildRelayPrompt(mode, data.positive, data.negative, strategy, wrapPrompt);
            const extraRefs = await prepareRelayRefs(mode, data.imageBase64 || '', data.maskBase64 || '', strategy);

            if (!canSubmit()) {
                await settle({ ok: false, error: '转接请求已取消或画布已切换' });
                return;
            }

            let modelOverride = '';
            if (node.relayFollowExternalModel && data.checkpoint) {
                const ckpt = String(data.checkpoint).trim();
                const allModels = typeof window.getAllModels === 'function' ? window.getAllModels() : [];
                const matched = allModels.find(m => m && m.id && m.id.toLowerCase() === ckpt.toLowerCase());
                if (matched) modelOverride = matched.id;
            }

            await window.generateAIImage(node.id, {
                forceNewPreviews: true,
                externalRelay: {
                    tab,
                    prompt: relayPrompt,
                    extraRefs,
                    modelOverride,
                    skipCountdown: true,
                    promptId,
                    canSubmit,
                    onControlCreated: (control) => {
                        jobRecord.control = control;
                        if (jobRecord.settled) abortRelayControl(control);
                    },
                    onSettled: settle
                }
            });

            // 若 generateAIImage 提前返回且未调用 onSettled，及时报错避免外部无限等待
            if (!jobRecord.settled && !jobRecord.control) {
                await settle({ ok: false, error: '画布未受理本次转接请求（请检查 API Key 或节点状态）' });
            }
        } catch (err) {
            await settle({ ok: false, error: String(err?.message || err || '转接执行异常') });
        }
    }

    function handleComfyRelayCancel(data) {
        const promptId = String(data?.promptId || '');
        const entry = activeRelayJobs.get(promptId);
        if (!entry) return;
        entry.settled = true;
        activeRelayJobs.delete(promptId);
        abortRelayControl(entry.control);
    }

    function abortRelayControl(control) {
        if (control?.controller && !control.canceled) {
            control.canceled = true;
            try { control.controller.abort(); } catch { }
        }
    }

    function initComfyRelay() {
        if (initialized) return;
        initialized = true;

        if (window.nativeBridge && typeof window.nativeBridge.on === 'function') {
            window.nativeBridge.on('comfyRelayPrompt', data => { void handleComfyRelayPrompt(data); });
            window.nativeBridge.on('comfyRelayCancel', data => { handleComfyRelayCancel(data); });
        }

        if (window.CanvasBus && typeof window.CanvasBus.on === 'function' && window.CanvasEvents) {
            const events = [
                window.CanvasEvents.NODE_CREATED,
                window.CanvasEvents.NODE_UPDATED,
                window.CanvasEvents.NODE_REMOVED,
                window.CanvasEvents.CANVAS_DIRTY,
                window.CanvasEvents.CANVAS_TAB_SWITCHED,
                window.CanvasEvents.CANVAS_HISTORY_CHANGED,
                window.CanvasEvents.SETTINGS_EDITED,
                window.CanvasEvents.SETTINGS_REPLACED
            ].filter(Boolean);
            for (const ev of events) {
                window.CanvasBus.on(ev, () => syncComfyRelayWithHost(ev === window.CanvasEvents.CANVAS_TAB_SWITCHED));
            }
        }

        window.addEventListener('beforeunload', () => {
            if (isNativeRelayAvailable()) {
                try {
                    window.nativeBridge.request('comfyRelaySync', { tabId: '', endpoints: [], models: [] }, { timeoutMs: 3000 });
                } catch { }
            }
        });

        setTimeout(() => syncComfyRelayWithHost(true), 450);
    }

    window.buildComfyRelayPanelHtml = buildComfyRelayPanelHtml;
    window.bindComfyRelayPanelEvents = bindComfyRelayPanelEvents;
    window.syncComfyRelayWithHost = syncComfyRelayWithHost;
    window.refreshComfyRelayNodeStatus = refreshNodeRelayStatusDom;
    window.getComfyRelayNodeStatus = (nodeId) => nodeStatuses.get(nodeId) || null;
    window.initComfyRelay = initComfyRelay;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initComfyRelay);
    } else {
        initComfyRelay();
    }
})();
