// 本机开关不跟随工程、API 预设或配置备份。模型引用随节点保存。
window.localAgent = (() => {
    const group = '本地 Agent';
    const clients = [
        { key: 'codex', name: 'Codex', login: 'ChatGPT', draw: true, vision: true },
        { key: 'doubao', name: '豆包', login: '豆包 CLI', draw: true, vision: true },
        { key: 'workbuddy', name: 'WorkBuddy', login: 'WorkBuddy Code CLI', draw: true, vision: true }
    ].map(item => Object.freeze({
        ...item, id: 'local-agent:' + item.key, modelId: item.name,
        preference: 'canvas.localAgent.' + item.key + '.enabled',
        source: group, group,
        categories: item.draw ? ['对话', '图片'] : ['对话'], drawingParams: item.draw ? ['count'] : []
    }));
    const desktop = () => !!window.nativeBridge?.isAvailable();
    const isLocal = id => typeof id === 'string' && id.startsWith('local-agent:');
    const client = id => clients.find(item => item.id === lovartDrawing.reverse(id));
    const enabled = id => desktop() && clients.some(c => (!id || c.id === lovartDrawing.reverse(id)) && localStorage.getItem(c.preference) === '1');
    const name = id => lovartDrawing.is(id) ? lovartDrawing.title(id) : isLocal(id) ? client(id)?.name || '未知本地 Agent' : 'API';
    const label = (id, node) => lovartDrawing.is(id) ? lovartDrawing.title(id, node) + (!desktop() ? ' · 需桌面版' : enabled(id) ? '' : ' · Codex 未启用')
        : !client(id) ? '本地 Agent 不可用'
        : name(id) + (!desktop() ? ' · 需桌面版' : enabled(id) ? ' · 本地 Agent' : ' · 未启用');
    function models(list, selected, usage) {
        const api = list.filter(m => !isLocal(m.id));
        const available = clients.filter(c => enabled(c.id) && (usage !== 'reverse' || c.vision));
        if (isLocal(selected) && !available.some(c => c.id === selected)) {
            available.unshift(lovartDrawing.is(selected)
                ? { id: selected, name: label(selected), type: 'image', group: 'Lovart', categories: ['图片'] }
                : { ...client(selected), id: selected, name: label(selected) });
        }
        return [...available, ...api];
    }

    function check(id, remote, action = 'chat', owner = null) {
        if (!isLocal(id)) return true;
        if (remote) throw new Error('MCP 不支持调用本地 Agent');
        const c = client(id);
        if (c && enabled(id)) {
            if (lovartDrawing.is(id) && action !== 'image') {
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, 'Lovart 仅用于绘图，请选择语言模型。');
                return false;
            }
            if ((action === 'image' && !c.draw) || (action === 'reverse' && !c.vision)) {
                CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, c.name + ' 暂不支持此操作，请手动选择其他模型');
                return false;
            }
            return true;
        }
        CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, {
            needsAgentSettings: desktop() && !!c && (!owner || owner === CanvasDocument.active),
            message: label(id) + '，请检查本地 Agent 设置或手动选择其他模型'
        });
        return false;
    }

    const queue = [];
    const active = new Set();
    // 同时只把运行中的附件交给桌面。等待项共享分支引用，不复制整批 base64。
    const capacity = Math.max(2, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
    function pump() {
        while (queue.length && active.size < capacity) {
            const drawing = [...active].filter(item => item.lovart).length;
            const index = queue.findIndex(item => !item.lovart || drawing < item.lovart.batch.limit);
            if (index < 0) return;
            const [job] = queue.splice(index, 1);
            active.add(job);
            run(job).then(job.resolve, job.reject).finally(() => {
                active.delete(job);
                pump();
            });
        }
    }

    async function invoke(c, action, data, signal) {
        const jobId = crypto.randomUUID();
        const cancel = () => window.nativeBridge.request('localAgent', { action: 'cancel', jobId }).catch(() => {});
        throwIfSignalAborted(signal);
        signal?.addEventListener('abort', cancel, { once: true });
        try {
            const timeoutMs = action === 'status' ? 25000 : action === 'test' ? 95000 : 610000;
            const reply = await window.nativeBridge.request('localAgent',
                { agent: c.key, action, jobId, ...data }, { timeoutMs });
            throwIfSignalAborted(signal);
            if (reply?.stopQueue) {
                const reason = new Error(reply.message || c.name + ' 已停止接受请求');
                for (let i = queue.length - 1; i >= 0; i--) {
                    if (queue[i].c === c && !!queue[i].lovart === action.startsWith('lovart')) queue.splice(i, 1)[0].reject(reason);
                }
                throw reason;
            }
            return reply;
        } catch (error) {
            throwIfSignalAborted(signal);
            if (error?.message?.includes('request timeout')) {
                cancel();
                throw new Error('本地 Agent 未及时返回，请先核对运行结果，避免重复提交。');
            }
            throw error;
        } finally {
            signal?.removeEventListener('abort', cancel);
        }
    }

    const lovartCalls = new Set();
    async function lovartRequest(action, data, signal) {
        const id = lovartDrawing.codex;
        if (!enabled(id) || !action.startsWith('lovart')) throw new Error('请先启用本机 Codex。');
        const call = new AbortController();
        lovartCalls.add(call);
        try {
            return await invoke(client(id), action, data, signal ? AbortSignal.any([call.signal, signal]) : call.signal);
        } finally { lovartCalls.delete(call); }
    }

    async function run(job) {
        const { c, action, prompt, images, controller, progress } = job;
        if (!enabled(c.id)) throw new Error(c.name + ' 已停用');
        if (job.queued) progress?.({ type: 'reset' });
        if (job.lovart) return lovartDrawing.generate(job);
        const data = await invoke(c, action, { prompt, images }, controller.signal);
        if (action !== 'image') {
            if (!data?.reply?.trim()) throw new Error(c.name + ' 未返回文字');
            return { reply: data.reply.trim() };
        }
        if (!data?.png) throw new Error(c.name + ' 未返回原图');
        const bytes = Uint8Array.fromBase64
            ? Uint8Array.fromBase64(data.png)
            : Uint8Array.from(atob(data.png), ch => ch.charCodeAt(0));
        const raw = new Blob([bytes], { type: 'image/png' });
        if (!await window.verifiedImageBlob(raw)) throw new Error(c.name + ' 原图无法解码，请核对结果。');
        throwIfSignalAborted(controller.signal);
        return { data: [{ b64_json: data.png }] };
    }

    function submit(id, action, prompt, images, signal, progress, lovart = null) {
        if (lovartDrawing.is(id) !== !!lovart || (lovart && action !== 'image')) {
            return Promise.reject(new Error('Lovart 绘图参数不完整，已停止提交。'));
        }
        const c = client(id);
        if (!c || !enabled(id) || (action === 'image' && !c.draw) || ((action === 'reverse' || images.length) && !c.vision)) {
            return Promise.reject(new Error(name(id) + ' 当前无法处理这项任务，请检查设置或手动更换模型。'));
        }
        if (images.some(url => !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(url))) {
            return Promise.reject(new Error('无法读取本地参考图，请重新导入原图。'));
        }
        const controller = new AbortController();
        const stop = () => controller.abort();
        const promise = new Promise((resolve, reject) => {
            throwIfSignalAborted(signal);
            const queued = active.size >= capacity || !!lovart && [...active].filter(item => item.lovart).length >= lovart.batch.limit;
            const job = { c, action, prompt, images, controller, progress, resolve, reject, queued, lovart };
            controller.signal.addEventListener('abort', () => {
                const index = queue.indexOf(job);
                if (index >= 0) {
                    queue.splice(index, 1);
                    reject(createAbortError());
                }
            }, { once: true });
            signal?.addEventListener('abort', stop, { once: true });
            if (job.queued) progress?.({ type: 'local-wait' });
            // 对话与反推可以穿插在批量绘图之间，不打乱已经分配的预览格。
            const firstImage = action === 'image' ? -1 : queue.findIndex(item => item.action === 'image');
            if (firstImage < 0) queue.push(job);
            else queue.splice(firstImage, 0, job);
            pump();
        });
        return promise.finally(() => signal?.removeEventListener('abort', stop));
    }

    function chat({ id, node, displayText, visionUrls, upstreamTexts, attempt }) {
        const turns = parseInt(node.historyCount, 10) || 3;
        const history = node.messages.slice(0, -1).filter(m => ['user','ai'].includes(m.role)).slice(-2 * turns)
            .map(m => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: getPromptDisplayText(m.content || '') }));
        const prompt = JSON.stringify({ context: upstreamTexts, history, message: displayText });
        return submit(id, 'chat', prompt, visionUrls, attempt.controller.signal);
    }

    function stopAll(id) {
        if (!id || id === lovartDrawing.codex) {
            for (const call of lovartCalls) call.abort();
            lovartDrawing.disconnect();
        }
        for (const job of [...queue, ...active]) {
            if (!id || job.c.id === id) job.controller.abort();
        }
    }

    function probe(c, action, signal) {
        if (action !== 'test' && action !== 'status') throw new Error('无效的检测方式');
        return invoke(c, action, {}, signal);
    }
    return { isLocal, enabled, name, label, check, models, submit, chat, probe, clients, group, stopAll, lovartRequest };
})();
