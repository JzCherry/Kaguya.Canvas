// 辉夜姬.Canvas - API 调试拦截弹窗与诊断报告生成模块 (api-debug.js)

// === 调试模式二次确认相关状态与函数 ===
let activeDebugModalResolver = null;
let debugConfirmAborted = false;
let currentFullPayload = '';

// 兼容旧的批次文本、Markdown 内嵌图及包装在 JSON 中的图片编码，保留其余信息。
function compactImageDebugText(value) {
    const text = String(value ?? '');
    if (text.length < 600 && !/data:image\//i.test(text)) return text;
    const summary = data => '[图片数据已省略，' + data.length + ' 字符]';
    return text.replace(/data:image\/[\w.+-]+(?:;[\w=.-]+)*;base64,[A-Za-z0-9+/_=-]+/gi, summary)
        .replace(/[A-Za-z0-9+/_-]{600,}={0,2}/g, summary);
}

function formatPayloadForDebug(payload) {
    if (payload === null || payload === undefined) return '';
    
    // 如果是 FormData，提取键值对展示
    if (payload instanceof FormData) {
        const obj = {};
        for (let [key, value] of payload.entries()) {
            if (value instanceof File) {
                obj[key] = `[File: ${value.name}, size: ${value.size} bytes]`;
            } else if (typeof value === 'string' && value.startsWith('data:image/')) {
                obj[key] = `[BASE64 IMAGE DATA: ${value.length} characters]`;
            } else {
                obj[key] = value;
            }
        }
        return JSON.stringify(obj, null, 2);
    }
    
    let obj = payload;
    if (typeof payload === 'string') {
        try {
            obj = JSON.parse(payload);
        } catch (e) {
            if (payload.startsWith('data:image/')) {
                return `[BASE64 IMAGE DATA: ${payload.length} characters]`;
            }
            return compactImageDebugText(payload);
        }
    }
    
    // 递归替换可能存在的超长 Base64
    function shrinkObject(item) {
        if (item === null || item === undefined) return item;
        if (typeof item === 'string') {
            if (item.startsWith('data:image/')) {
                return `[BASE64 IMAGE DATA: ${item.length} characters]`;
            }
            if (item.length > 2000 && /^[A-Za-z0-9+/=]+$/.test(item.slice(0, 100))) {
                return `[疑似 BASE64 数据: ${item.length} 字符]`;
            }
            return compactImageDebugText(item);
        }
        if (Array.isArray(item)) {
            return item.map(shrinkObject);
        }
        if (typeof item === 'object') {
            const copy = {};
            for (const key in item) {
                if (Object.prototype.hasOwnProperty.call(item, key)) {
                    copy[key] = shrinkObject(item[key]);
                }
            }
            return copy;
        }
        return item;
    }
    
    return JSON.stringify(shrinkObject(obj), null, 2);
}

function showDebugConfirmModal({ stepName, endpoint, payload }) {
    if (debugConfirmAborted) {
        return Promise.resolve(false);
    }
    return new Promise((resolve) => {
        const modal = document.getElementById('debug-request-confirm-modal');
        if (!modal) {
            resolve(true);
            return;
        }
        activeDebugModalResolver = resolve;
        currentFullPayload = payload;
        
        document.getElementById('debug-confirm-step-name').textContent = stepName || '未命名步骤';
        document.getElementById('debug-confirm-endpoint').textContent = endpoint || '未知端点';
        
        const payloadTextarea = document.getElementById('debug-confirm-payload');
        payloadTextarea.value = formatPayloadForDebug(payload);
        
        modal.style.display = 'flex';
        setTimeout(() => modal.classList.add('show'), 10);
    });
}

function openDebugConfirmModal() {
    const modal = document.getElementById('debug-request-confirm-modal');
    if (!modal) return;
    modal.style.display = 'flex';
    setTimeout(() => modal.classList.add('show'), 10);
}

function closeDebugConfirmModal() {
    const modal = document.getElementById('debug-request-confirm-modal');
    if (!modal) return;
    modal.classList.remove('show');
    setTimeout(() => { modal.style.display = 'none'; }, 200);
}

// 绑定 DOM 监听事件
document.addEventListener('DOMContentLoaded', () => {
    const modal = document.getElementById('debug-request-confirm-modal');
    if (!modal) return;
    
    // 确认继续
    document.getElementById('debug-confirm-continue-btn').addEventListener('click', () => {
        closeDebugConfirmModal();
        if (activeDebugModalResolver) {
            const resolve = activeDebugModalResolver;
            activeDebugModalResolver = null;
            resolve(true);
        }
    });
    
    // 中止取消
    const handleCancel = () => {
        closeDebugConfirmModal();
        debugConfirmAborted = true;
        if (activeDebugModalResolver) {
            const resolve = activeDebugModalResolver;
            activeDebugModalResolver = null;
            resolve(false);
        }
    };
    
    document.getElementById('debug-confirm-cancel-btn').addEventListener('click', handleCancel);
    document.getElementById('debug-confirm-close-btn').addEventListener('click', handleCancel);
    
    // 键盘快捷键支持 (Y/N/Escape)
    document.addEventListener('keydown', (event) => {
        if (!modal.classList.contains('show')) return;
        
        // 防御可编辑输入框，只读的 textarea 除外
        const active = document.activeElement;
        const isEditing = active && (
            active.tagName === 'INPUT' || 
            (active.tagName === 'TEXTAREA' && !active.readOnly) ||
            active.isContentEditable
        );
        if (isEditing) return;
        
        if (event.key === 'Escape') {
            event.preventDefault();
            handleCancel();
        }
        if (event.key.toLowerCase() === 'y') {
            event.preventDefault();
            document.getElementById('debug-confirm-continue-btn').click();
        }
        if (event.key.toLowerCase() === 'n') {
            event.preventDefault();
            handleCancel();
        }
    });
    
    // 复制原文
    document.getElementById('debug-confirm-copy-btn').addEventListener('click', () => {
        let textToCopy = currentFullPayload;
        if (textToCopy && typeof textToCopy !== 'string') {
            textToCopy = JSON.stringify(textToCopy, null, 2);
        }
        navigator.clipboard.writeText(textToCopy || '').then(() => {
            showToast('完整请求原文已复制到剪贴板');
        }).catch(err => {
            showToast('复制失败: ' + err.message);
        });
    });
});

        function isSensitiveDebugKey(key = '') {
            return /authorization|api[-_ ]?key|apikey|token|password|secret|pass/i.test(String(key));
        }

        function isBase64LikeString(text) {
            const len = text.length;
            if (len < 600) return false;
            
            // 快速粗筛：Base64 仅由 A-Z, a-z, 0-9, +, /, = 构成，不允许出现任何空格、标点（除+=/）或中文等。
            // 为了兼顾性能，不采用全字正则，而采用分段高频抽样检测。
            const checkChunk = (start, end) => {
                for (let i = start; i < end; i++) {
                    const code = text.charCodeAt(i);
                    if (
                        (code >= 65 && code <= 90) ||    // A-Z
                        (code >= 97 && code <= 122) ||   // a-z
                        (code >= 48 && code <= 57) ||    // 0-9
                        code === 43 ||                   // +
                        code === 47 ||                   // /
                        code === 61                      // =
                    ) {
                        continue;
                    }
                    return false;
                }
                return true;
            };

            // 如果字符串较短，全量检查。
            if (len <= 1000) {
                return checkChunk(0, len);
            }
            // 如果是长字符串，抽样检查头部、中部和尾部各 200 个字符
            const chunkLen = 200;
            const mid = Math.floor(len / 2);
            return checkChunk(0, chunkLen) && 
                   checkChunk(mid - 100, mid + 100) && 
                   checkChunk(len - chunkLen, len);
        }

        function summarizeDebugString(value, keepFull = false) {
            const text = String(value || '');
            if (text.startsWith('data:image/')) {
                const mime = text.slice(5, text.indexOf(';') > 0 ? text.indexOf(';') : 32);
                return `[${mime} base64, ${text.length} chars]`;
            }
            if (isBase64LikeString(text)) {
                return `[base64-like string, ${text.length} chars]`;
            }
            if (keepFull) {
                return compactImageDebugText(text);
            }
            return text.length > 720 ? text.slice(0, 720) + `... [truncated ${text.length} chars]` : text;
        }

        function summarizeDebugValue(value, key = '', depth = 0, keepFull = false) {
            if (isSensitiveDebugKey(key)) return '[REDACTED]';
            if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
            if (typeof value === 'string') return summarizeDebugString(value, keepFull);
            if (!keepFull && depth > 5) return '[Max depth reached]';
            if (Array.isArray(value)) {
                if (keepFull) {
                    return value.map(item => summarizeDebugValue(item, key, depth + 1, keepFull));
                }
                const items = value.slice(0, 8).map(item => summarizeDebugValue(item, key, depth + 1, keepFull));
                if (value.length > 8) items.push(`[${value.length - 8} more items]`);
                return items;
            }
            if (typeof value === 'object') {
                const output = {};
                const keys = Object.keys(value);
                if (keepFull) {
                    keys.forEach(childKey => {
                        output[childKey] = summarizeDebugValue(value[childKey], childKey, depth + 1, keepFull);
                    });
                } else {
                    keys.slice(0, 24).forEach(childKey => {
                        output[childKey] = summarizeDebugValue(value[childKey], childKey, depth + 1, keepFull);
                    });
                    const totalKeys = keys.length;
                    if (totalKeys > 24) output._truncatedKeys = totalKeys - 24;
                }
                return output;
            }
            return String(value);
        }

        function summarizeDebugImageRefs(refs = []) {
            return refs.map((ref, index) => ({
                index: index + 1,
                kind: typeof ref === 'object' ? (ref.type || 'image-ref') : (typeof ref === 'string' && ref.startsWith('data:image/') ? 'data-url' : 'url'),
                filename: typeof getReferenceImageFilename === 'function' ? getReferenceImageFilename(ref, '') : '',
                summary: summarizeDebugString(typeof ref === 'object' && typeof getReferenceImageUrl === 'function' ? getReferenceImageUrl(ref) : ref)
            }));
        }

        function summarizeDebugResult(item) {
            if (!item) return item;
            if (item.type === 'image') {
                return {
                    type: 'image',
                    url: summarizeDebugString(item.url || ''),
                    thumb: item.thumb ? summarizeDebugString(item.thumb) : undefined,
                    filename: item.filename || undefined,
                    referenceFilename: item.referenceFilename || undefined,
                    width: item.origW || item.width || undefined,
                    height: item.origH || item.height || undefined
                };
            }
            if (item.type === 'text') {
                return { type: 'text', content: summarizeDebugString(item.content || '') };
            }
            return summarizeDebugValue(item);
        }

        function summarizeDebugError(error) {
            return {
                name: error?.name || 'Error',
                message: summarizeDebugString(error?.message || String(error || '未知错误')),
                stack: error?.stack ? summarizeDebugString(error.stack) : ''
            };
        }

        function createGenerationDebugSession(options) {
            if (options.apiType === 'local-agent') {
                options = { ...options, node: { type: 'ai' }, baseUrl: 'local-agent', directSources: [], basePrompt: '',
                    tasks: options.tasks.map(() => ({})) };
            }
            return {
                version: CANVAS_VERSION,
                generatedAt: new Date().toISOString(),
                pageUrl: location.href,
                apiType: options.apiType || aiConfig.apiType,
                baseUrl: stripComflyApiPath(options.baseUrl || aiConfig.baseUrl || ''),
                currentModel: options.currentModel,
                node: {
                    id: options.node?.id,
                    title: options.node?.title,
                    type: options.node?.type,
                    aspectRatio: options.node?.aspectRatio,
                    imageSize: options.node?.imageSize,
                    imageCount: options.node?.imageCount,
                    imageFormat: options.node?.imageFormat || 'png',
                    transparentBg: !!options.node?.transparentBg,
                    imageModeration: options.node?.imageModeration || 'auto',
                    reverseRefEnabled: !!options.node?.reverseRefEnabled,
                    reverseModel: options.node?.reverseModel || ''
                },
                directInputs: (options.directSources || []).map(src => ({
                    id: src.id,
                    title: src.title,
                    type: src.type,
                    hasImage: !!getNodeOutputImageUrl(src),
                    textLength: (getNodeOutputText(src) || '').length
                })),
                basePrompt: summarizeDebugString(options.basePrompt || ''),
                tasks: (options.tasks || []).map((task, index) => ({
                    taskIndex: index,
                    prompt: summarizeDebugString(task.prompt || ''),
                    refs: summarizeDebugImageRefs(task.refs || []),
                    requests: [],
                    settled: [],
                    results: [],
                    errors: [],
                    warnings: []
                }))
            };
        }

        function trackDebugRequest(taskDebug, label, endpoint, payload, promise) {
            const requestDebug = {
                label,
                endpoint,
                method: 'POST',
                startedAt: new Date().toISOString(),
                upload: summarizeDebugValue(payload, '', 0, true)
            };
            const startedAt = Date.now();
            taskDebug.requests.push(requestDebug);
            return promise.then(data => {
                requestDebug.durationMs = Date.now() - startedAt;
                requestDebug.response = summarizeDebugValue(data, '', 0, true);
                return data;
            }).catch(error => {
                requestDebug.durationMs = Date.now() - startedAt;
                requestDebug.error = summarizeDebugError(error);
                throw error;
            });
        }

        function buildDebugChineseComments(status, taskDebug, extra = {}) {
            return [
                `状态说明：${status} 表示本次历史记录的最终生成状态，partial 代表有结果但同时存在错误。`,
                `请求说明：upload 是提交给接口的摘要，response 只保留精简后的返回摘要，完整图片 base64 不会写入调试记录。`,
                `排查建议：优先看 errors 和 warnings；如果接口返回了图片但画布无结果，再看 results 与 selectedResultIndex。`,
                `当前图片：${extra.selectedResultIndex != null ? `第 ${Number(extra.selectedResultIndex) + 1} 张` : '批次整体'}；参考图数量 ${(taskDebug.refs || []).length}。`
            ];
        }

        function compactDebugRequestForReport(request = {}) {
            const output = {
                label: request.label,
                endpoint: request.endpoint,
                method: request.method,
                durationMs: request.durationMs
            };
            if (request.upload !== undefined) output.upload = request.upload;
            if (request.error) output.error = request.error;
            else if (request.response !== undefined) output.response = request.response;
            return output;
        }

        function compactDebugSettledForReport(settled = []) {
            return (settled || []).map(item => {
                if (item.status === 'rejected') {
                    return { index: item.index, status: item.status, error: item.error };
                }
                return { index: item.index, status: item.status };
            });
        }

        function stringifyDebugSection(title, value) {
            return `\n## ${title}\n${JSON.stringify(value, null, 2)}`;
        }

        function buildGenerationDebugReport(session, taskDebug, status, extra = {}) {
            if (session?.apiType === 'local-agent') return (session.currentModel || '本地 Agent') + ' · ' + status;
            const report = [
                '# 辉夜姬.Canvas 调试记录',
                `状态: ${status}`,
                `记录时间: ${new Date().toLocaleString('zh-CN')}`,
                `Canvas 版本: ${session.version}`,
                `API 平台: ${extra.apiPlatform || session.apiPlatform || '未知平台'}`,
                `API 类型: ${session.apiType}`,
                `Base URL: ${session.baseUrl}`,
                `模型: ${extra.model || session.actualModel || session.currentModel}`,
                `任务耗时: ${extra.timeTaken || '0'}s`,
                `提示词长度: ${(taskDebug.prompt || '').length}`,
                `参考图数量: ${(taskDebug.refs || []).length}`,
                '',
                '提示：API Key、Authorization、Token、密码和大段 base64 图片数据已脱敏或摘要化。'
            ];
            report.push(stringifyDebugSection('中文注释', buildDebugChineseComments(status, taskDebug, extra)));
            report.push(stringifyDebugSection('节点与输入', {
                node: session.node,
                directInputs: session.directInputs,
                prompt: taskDebug.prompt,
                refs: taskDebug.refs
            }));
            report.push(stringifyDebugSection('请求与返回', {
                taskIndex: taskDebug.taskIndex,
                requests: (taskDebug.requests || []).map(compactDebugRequestForReport),
                settled: compactDebugSettledForReport(taskDebug.settled),
                results: taskDebug.results,
                errors: taskDebug.errors,
                warnings: taskDebug.warnings || [],
                extra
            }));
            let text = compactImageDebugText(report.join('\n'));
            if (text.length > 300000) text = text.slice(0, 300000) + '\n\n[调试记录过长，已截断]';
            return text;
        }


window.formatPayloadForDebug = formatPayloadForDebug;
window.showDebugConfirmModal = showDebugConfirmModal;
window.openDebugConfirmModal = openDebugConfirmModal;
window.closeDebugConfirmModal = closeDebugConfirmModal;
window.createGenerationDebugSession = createGenerationDebugSession;
window.trackDebugRequest = trackDebugRequest;
window.buildGenerationDebugReport = buildGenerationDebugReport;
