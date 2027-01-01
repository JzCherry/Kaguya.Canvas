// Lovart uses the authorized Codex connection. It is an image channel, never a language model.
window.lovartDrawing = (() => {
    const prefix = 'local-agent:lovart:';
    const is = id => typeof id === 'string' && id.startsWith(prefix);
    const codex = 'local-agent:codex';
    const reverse = id => is(id) ? codex : id;
    const specs = new Map();
    const prior = new WeakMap();
    const selections = new WeakMap();
    let projects = new WeakMap();
    let catalog, pending;
    const raw = id => id.slice(prefix.length);
    function title(id, node) {
        const name = catalog?.find(m => m.id === id)?.name || specs.get(id)?.name ||
            (node?.lovartSpec?.id === id && node.lovartSpec.name) || raw(id).split('/').pop();
        return 'Lovart · ' + name;
    }

    async function list(refresh = false) {
        if (pending) return pending;
        if (!refresh && catalog) return catalog;
        if (refresh) {
            catalog = null;
            specs.clear();
        }
        pending = localAgent.lovartRequest('lovartModels', { refresh }).then(({ models }) => {
            if (!models?.length) throw new Error('没有可用的 Lovart 绘图模型，请检查授权。');
            catalog = models.map(m => ({ id: prefix + m.id, name: m.name, modelId: m.id,
                source: m.membersOnly ? 'Lovart · 会员' : 'Lovart', type: 'image', group: 'Lovart' }));
            return catalog;
        }).finally(() => { pending = null; });
        return pending;
    }

    // Only keep public labels and the choices supported by the drawing controls.
    async function describe(id, signal) {
        if (specs.has(id)) return specs.get(id);
        const current = await list();
        const item = current.find(m => m.id === id);
        if (!item) throw new Error('此模型已不在 Lovart 列表中，请重新选择。');
        const { schema } = await localAgent.lovartRequest('lovartDescribe', { model: raw(id) }, signal);
        if (current !== catalog) throw new Error('模型列表已更新，请重新选择。');
        const fields = schema.properties || {};
        const visible = schema['x-ui-visible-fields'] || schema['x-capabilities']?.ui_fields;
        const supports = key => fields[key] && (!Array.isArray(visible) || visible.includes(key));
        const values = field => Array.isArray(field?.enum) ? field.enum.map(String) : [];
        const modes = schema['x-capabilities']?.modes;
        const refKey = ['image', 'image_list', 'images', 'ref_images', 'edit_image_url'].find(supports);
        const image = fields[refKey];
        const dimension = supports('size') ? 'size' : 'resolution';
        const spec = { id, name: item.name, dimension,
            ratios: values(supports('aspect_ratio') && fields.aspect_ratio),
            sizes: values(supports(dimension) && fields[dimension]),
            ratio: fields.aspect_ratio?.default, size: fields[dimension]?.default,
            qualities: values(supports('quality') && fields.quality), quality: fields.quality?.default,
            transparent: !!supports('transparent_background'),
            mode: modes?.some(m => m.required_fields?.includes('mode')) ? fields.mode?.default : undefined,
            maxRefs: image ? image.maxItems ?? schema['x-media-constraints']?.[refKey]?.max_count ?? (image.type === 'string' ? 1 : null) : 0,
            needsRef: !!modes?.length && modes.every(m => m.required_fields?.includes('image')) };
        specs.set(id, spec);
        return spec;
    }

    function cancelSelection(node) {
        const selection = selections.get(node);
        selections.delete(node);
        selection?.controller.abort();
    }

    async function loadSelection(node, id) {
        cancelSelection(node);
        const controller = new AbortController();
        selections.set(node, { id, controller });
        try {
            await describe(id, controller.signal);
            return !controller.signal.aborted;
        } catch (error) {
            if (controller.signal.aborted) return false;
            throw error;
        } finally {
            if (selections.get(node)?.controller === controller) selections.delete(node);
        }
    }

    function controls(node) {
        if (!is(node.model)) return null;
        const spec = specs.get(node.model) || (node.lovartSpec?.id === node.model && node.lovartSpec);
        function choices(values, value) {
            const options = Array.isArray(values) ? values.slice() : [];
            if (value && value !== 'Auto' && !options.includes(value)) options.unshift(value);
            if (options.length && (!value || value === 'Auto')) options.unshift('Auto');
            return options.map(v => ({ value: String(v), label: /^auto$/i.test(v) ? '自动' : String(v).replace('*', '×') }));
        }
        const ratios = choices(spec?.ratios, node.aspectRatio);
        const sizes = choices(spec?.sizes, node.imageSize);
        const qualities = spec?.qualities?.length ? choices(spec.qualities, node.imageQuality || 'auto') : [];
        const backgrounds = [{ value: 'auto', label: '自动' }, { value: 'transparent', label: '透明' }];
        const params = ['count'];
        if (ratios.length) params.push('ratio');
        if (sizes.length) params.push('size');
        if (spec?.transparent) params.push('background');
        if (qualities.length) params.push('quality');
        return { ratios, sizes, qualities, backgrounds, params };
    }

    function select(node, id) {
        cancelSelection(node);
        if (is(id)) {
            const spec = specs.get(id);
            if (!spec) return false;
            if (!is(node.model)) prior.set(node, { aspectRatio: node.aspectRatio, imageSize: node.imageSize,
                imageBackground: node.imageBackground, imageQuality: node.imageQuality });
            const pick = (choices, current, fallback) => choices.includes(current) ? current :
                choices.includes(fallback) ? fallback : 'Auto';
            node.aspectRatio = pick(spec.ratios, node.aspectRatio, spec.ratio);
            node.imageSize = pick(spec.sizes, node.imageSize, spec.size);
            node.imageQuality = pick(spec.qualities, node.imageQuality, spec.quality);
            if (node.imageQuality === 'Auto') node.imageQuality = 'auto';
            if (!spec.transparent || node.imageBackground !== 'transparent') node.imageBackground = 'auto';
            node.lovartSpec = spec;
        } else if (is(node.model)) {
            Object.assign(node, prior.get(node) || { aspectRatio: 'Auto', imageSize: 'Auto', imageBackground: 'auto', imageQuality: 'auto' });
            delete node.lovartSpec;
            prior.delete(node);
        }
        return true;
    }

    async function prepare(run) {
        const { settings, generationControl: { signal } } = run;
        const spec = await describe(settings.model, signal);
        const check = (value, choices) => {
            if (!value || value === 'Auto') return '';
            if (!choices.includes(value)) throw new Error('Lovart 模型参数有变化，请重新选择比例和分辨率。');
            return value;
        };
        const ratio = check(settings.aspectRatio, spec.ratios);
        const size = check(settings.imageSize, spec.sizes);
        const quality = settings.imageQuality === 'auto' && !spec.qualities.includes('auto') ? '' : check(settings.imageQuality, spec.qualities);
        const transparent = settings.imageBackground === 'transparent';
        if (transparent && !spec.transparent) throw new Error('此 Lovart 模型暂不支持透明背景，请重新选择模型。');
        for (const task of run.tasks) {
            const count = task.refs?.length || 0;
            if (spec.needsRef && !count) throw new Error('此 Lovart 模型需要参考图。');
            if (spec.maxRefs != null && count > spec.maxRefs)
                throw new Error(spec.maxRefs ? '此 Lovart 模型最多支持 ' + spec.maxRefs + ' 张参考图。' : '此 Lovart 模型不支持参考图。');
        }
        const model = raw(settings.model);
        const { limit } = await localAgent.lovartRequest('lovartCheck', { model }, signal);
        if (!(limit > 0)) throw new Error('Lovart 暂无可用的生成名额。');
        return { fields: { model, ratio, [spec.dimension]: size, quality, transparent, mode: spec.mode }, limit, owner: run.tab };
    }

    async function result(data, signal) {
        if (!data?.image || !['jpeg','png','webp'].includes(data.mime)) throw new Error('Lovart 未返回原图。');
        const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(data.image) : Uint8Array.from(atob(data.image), c => c.charCodeAt(0));
        if (!await window.verifiedImageBlob(new Blob([bytes], { type: 'image/' + data.mime }))) throw new Error('Lovart 原图无法解码，请重新取回。');
        throwIfSignalAborted(signal);
        return { data: [{ url: 'data:image/' + data.mime + ';base64,' + data.image }], lovartProject: data.project };
    }

    async function recover(ticket, signal) {
        const data = await localAgent.lovartRequest('lovartResult', { task: ticket.task, project: ticket.project }, signal);
        return result(data, signal);
    }

    async function generate(job) {
        const { prompt, images, controller: { signal }, lovart: { batch, accepted } } = job;
        const { fields, owner } = batch;
        // Serialize only submission until the canvas has a project. Each cell owns its own receipt.
        const submit = () => localAgent.lovartRequest('lovartSubmit',
            { ...fields, prompt, images, project: projects.get(owner) || '' }, signal);
        let data;
        if (!projects.has(owner)) {
            if (!batch.first) {
                batch.first = submit().then(reply => { projects.set(owner, reply.project); return reply; });
                data = await batch.first;
            } else {
                await batch.first;
                data = await submit();
            }
        } else data = await submit();
        if (!data.task) return result(data, signal);
        const ticket = { task: data.task, project: data.project };
        accepted(ticket);
        return recover(ticket, signal);
    }

    function disconnect() {
        catalog = null;
        specs.clear();
        projects = new WeakMap();
    }
    return { is, codex, reverse, title, list, describe, controls, select, prepare, generate, recover, disconnect,
        loadSelection, cancelSelection, loadingModel: node => selections.get(node)?.id };
})();
