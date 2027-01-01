// 设置页唯一的导出入口。仅合并脱敏运行记录、本窗口调试分类和数值概况。
const buildDebugLogPackage = (() => {
    const encoder = new TextEncoder();
    const number = value => Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
    const choose = (value, allowed, fallback) => allowed.find(key => key === value) ?? fallback;
    const nativeTopics = ['copyFilesToClipboard', 'getClipboardImageFiles', 'importToPhotoshop', 'importToPhotoshopDocument'];

    function eventSummary(item, labels) {
        const time = typeof item.time === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(item.time) ? item.time : null;
        const msg = typeof item.message === 'string' ? item.message : '';
        const detail = item.detail || {};
        const type = choose(item.type, ['image', 'native', 'error', 'longtask', 'perf', 'generation', 'debug'], 'other');
        const row = { time, type };
        if (type === 'longtask') {
            row.action = Number.isFinite(detail.stallMs) ? '界面停顿' : '主线程阻塞';
            row.durationMs = number(detail.stallMs ?? detail.duration);
        } else if (type === 'generation' || msg === '绘图任务failed') {
            row.action = '绘图';
            row.result = type === 'error' ? '失败' : msg === '绘图任务partial' ? '部分完成' : '完成';
        } else if (type === 'native' || type === 'error' || type === 'perf') {
            const native = nativeTopics.find(key => msg.startsWith(key + ' '));
            const label = labels.find(key => msg.startsWith(key + ' '));
            row.action = native || label || (type === 'native' ? '桌面接口' : type === 'perf' ? '性能采样' : '运行异常');
            row.durationMs = number(detail.costMs);
            if (type === 'error') {
                row.result = '失败';
                row.line = number(detail.lineno);
                row.column = number(detail.colno);
            } else if (type === 'native') row.result = '完成';
        } else {
            row.action = choose(msg, ['调试与性能监控已激活', '诊断日志已清空'], '调试事件');
        }
        return row;
    }

    // 浏览器原生压缩，旧内核可生成未压缩的标准 ZIP。只有下方三个固定、小型的 UTF-8 文件。
    function crc32(bytes) {
        let crc = 0xffffffff;
        for (const byte of bytes) {
            crc ^= byte;
            for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
        }
        return (crc ^ 0xffffffff) >>> 0;
    }

    async function compress(bytes) {
        try {
            const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
            const packed = new Uint8Array(await new Response(stream).arrayBuffer());
            if (packed.length < bytes.length) return packed;
        } catch { /* 不依赖外部库或云端压缩服务。 */ }
        return bytes;
    }

    async function zip(files, now) {
        const parts = [], directory = [];
        const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        let offset = 0, directorySize = 0;
        for (const [filename, bytes] of files) {
            const name = encoder.encode(filename);
            const data = await compress(bytes);
            const header = new DataView(new ArrayBuffer(30));
            header.setUint32(0, 0x04034b50, true);
            header.setUint16(4, 20, true);
            header.setUint16(6, 0x800, true);
            header.setUint16(8, data === bytes ? 0 : 8, true);
            header.setUint16(10, time, true);
            header.setUint16(12, date, true);
            header.setUint32(14, crc32(bytes), true);
            header.setUint32(18, data.byteLength, true);
            header.setUint32(22, bytes.byteLength, true);
            header.setUint16(26, name.length, true);
            parts.push(header, name, data);

            const entry = new DataView(new ArrayBuffer(46));
            entry.setUint32(0, 0x02014b50, true);
            entry.setUint16(4, 20, true);
            new Uint8Array(entry.buffer).set(new Uint8Array(header.buffer, 4), 6);
            entry.setUint32(42, offset, true);
            directory.push(entry, name);
            directorySize += entry.byteLength + name.length;
            offset += header.byteLength + name.length + data.byteLength;
        }
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, files.length, true);
        end.setUint16(10, files.length, true);
        end.setUint32(12, directorySize, true);
        end.setUint32(16, offset, true);
        return new Blob([...parts, ...directory, end], { type: 'application/zip' });
    }

    return async function buildDebugLogPackage(state, labels, log, overview) {
        const now = new Date();
        const version = /^v?\d+(?:\.\d+){1,3}$/i.test(window.CANVAS_VERSION) ? window.CANVAS_VERSION : '未知';
        const host = window.nativeBridge?.isAvailable?.() ? '桌面' : '网页';
        const debugEvents = state.logs.filter(item => item.type !== 'image').map(item => eventSummary(item, labels));
        const events = [...log.events, ...debugEvents].sort((a, b) => a.time < b.time ? -1 : a.time > b.time ? 1 : 0);
        const recording = window.appSettings?.operationLogging !== false;
        const metrics = labels.filter(label => state.metrics[label]?.count).map(action => {
            const bucket = state.metrics[action];
            return { action, count: number(bucket.count), avgMs: number(bucket.avg), maxMs: number(bucket.max) };
        });
        const stats = {
            nodes: number(window.state?.nodes?.length), edges: number(window.state?.edges?.length),
            ...Object.fromEntries(Object.entries(overview).map(([key, value]) => [key, number(value)])),
            fps: state.enabled ? number(state.fps) : null, activeTasks: state.activeTasks.size, errors: number(state.counters.errors),
            longTasks: number(state.counters.longTasks), stalls: number(state.counters.stalls),
            nativeRequests: number(state.counters.nativeRequests), nativeFailures: number(state.counters.nativeFailures)
        };
        const removed = number(state.droppedLogs);
        const nodeNames = { image: '图片', preview: '预览', sketch: '画板', crop: '裁剪', stitch: '拼接', compare: '对比', imageProcessor: '图片处理' };
        const summary = [
            '辉夜姬.Canvas 运行日志', '',
            `版本 ${version}　${host}　导出时间 ${now.toISOString()}`,
            `运行日志${recording ? '开启' : '关闭'}，保留最近 3 天、最多 10 MB。本机记录 ${log.events.length} 条。`,
            ...(log.persistent ? [] : ['本地存储不可用，仅含本窗口尚未写入的临时记录。']),
            ...(!events.length ? [recording ? '暂无可导出的操作。请在此版本中重现问题后再次导出。' : '运行日志已关闭。请先开启运行日志并重现问题。'] : []),
            ...(log.dropped ? ['因缓冲区已满省略 ' + log.dropped + ' 条记录。'] : []),
            `当前画布 ${stats.nodes} 个节点，${stats.edges} 条连线。图片清单 ${stats.imageCount} 项，资源表 ${stats.resourceCount} 项。数量不代表可读性。`,
            `本窗口调试模式${state.enabled ? '开启' : '关闭'}，调试事件 ${debugEvents.length} 条，已省略 ${removed} 条较早事件。`,
            '时间使用 UTC，窗口和图片编号只用于关联本次运行中的记录。保存结果请看“保存画布”。',
            '', '操作明细',
            ...events.map(e => [e.time, e.session != null && '窗口' + e.session, e.save && '保存' + e.save,
                e.image && '图片' + e.image, e.position && '清单第' + e.position + '项', nodeNames[e.node], e.slot && '第' + e.slot + '张',
                e.action, e.result, e.reason, e.method,
                e.total != null && e.count != null ? e.count + '/' + e.total : '',
                e.durationMs != null ? e.durationMs + ' ms' : ''].filter(Boolean).join('  '))
        ];
        const files = [
            ['summary.txt', encoder.encode('\uFEFF' + summary.join('\r\n'))],
            ['events.json', encoder.encode(JSON.stringify(events))]
        ];
        const manifest = {
            version, host, exportedAt: now.toISOString(), eventCount: events.length, omittedOlderEvents: removed,
            recording, persistent: log.persistent, operationCount: log.events.length, debugEnabled: state.enabled, dropped: log.dropped,
            stats, metrics, files: files.map(([name, bytes]) => ({ name, bytes: bytes.length }))
        };
        files.push(['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2))]);
        return zip(files, now);
    };
})();
