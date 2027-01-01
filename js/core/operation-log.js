// 运行记录独立于调试面板和工程。只允许固定词表和数值进入数据库，读取时再次筛选。
window.operationLog = (() => {
    const retention = 3 * 24 * 60 * 60 * 1000;
    const limit = 10_000_000;
    const encoder = new TextEncoder();
    const session = crypto.getRandomValues(new Uint32Array(1))[0];
    const imageNumbers = new WeakMap();
    let nextImage = 0;
    const actions = new Set(['导入图片', '批量导入', '暂存原图', '读取原图', '准备保存', '保存画布', '打开画布',
        '复制图片', '保存图片', '提交浏览器下载', '文件夹输出', '原图补读', '导入 Photoshop', '绘图', '运行异常']);
    const results = new Set(['开始', '完成', '失败', '部分完成', '已中止', '已取消', '已提交', '已恢复', '未完成',
        '未覆盖原文件', '已另存不完整副本', '已写入待核对', '写入时有新修改', '工程或缓存副本', '内存副本', '原图不可用']);
    const reasons = new Set(['找不到原图', '原图读取失败', '原图无法识别', '临时文件写入失败', '临时文件不可用',
        '没有写入权限', '空间不足', '暂存目录不可用', '写入超时', '写入长度不符', '画布已变化', '文件已变化',
        '原图未全部入库', '写入失败', '结果未确认', '脚本异常', '异步异常', '导入失败']);
    const methods = new Set(['系统剪贴板', '浏览器剪贴板', '回执异常', '不可用', '读取失败', '权限受限', '写入失败',
        '拖入', '选择文件', '粘贴', '外部导入', '生成图片', '独立副本', '工程切片', '临时文件', '图片地址', '仅有预览', '无原图记录', '直接写入', '新建文件', '覆盖保存', '另存副本']);
    const nodes = new Set(['image', 'sketch', 'preview', 'crop', 'stitch', 'compare', 'imageProcessor']);
    const numeric = ['session', 'image', 'position', 'slot', 'count', 'total', 'durationMs', 'ambiguousCount', 'save'];
    function clean(item) {
        if (!item || !actions.has(item.action) || !results.has(item.result) ||
            typeof item.time !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(item.time)) return null;
        const row = { time: item.time, type: 'operation', action: item.action, result: item.result };
        for (const key of numeric) {
            if (Number.isFinite(item[key]) && item[key] >= 0) row[key] = Math.round(item[key]);
        }
        if (nodes.has(item.node)) row.node = item.node;
        if (reasons.has(item.reason)) row.reason = item.reason;
        if (methods.has(item.method)) row.method = item.method;
        return row;
    }

    let database;
    function open() {
        if (!database) database = new Promise((resolve, reject) => {
            const request = indexedDB.open('kaguya_operation_log', 1);
            request.onupgradeneeded = () => {
                const store = request.result.createObjectStore('events', { autoIncrement: true });
                store.createIndex('time', 'time');
            };
            request.onerror = request.onblocked = () => reject(new Error('运行日志数据库不可用'));
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = db.onclose = () => { db.close(); database = null; };
                resolve(db);
            };
        }).catch(error => { database = null; throw error; });
        return database;
    }

    // 0 号键保存正文总字节数。追加和淘汰在同一写事务内，多个窗口不会覆盖彼此的计数。
    async function update(rows, read) {
        const db = await open();
        const cutoff = new Date(Date.now() - retention).toISOString();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('events', 'readwrite');
            const store = tx.objectStore('events');
            const index = store.index('time');
            let snapshot;
            tx.onabort = () => reject(tx.error);
            tx.oncomplete = () => resolve(snapshot?.result || []);
            const head = store.get(0);
            head.onsuccess = () => {
                let bytes = Number(head.result) || 0;
                for (const row of rows) {
                    if (row.time < cutoff) continue;
                    const text = JSON.stringify(row);
                    const size = encoder.encode(text).length;
                    store.add({ time: row.time, size, text });
                    bytes += size;
                }
                const oldest = index.openCursor();
                oldest.onsuccess = () => {
                    const cursor = oldest.result;
                    if (cursor && (cursor.key < cutoff || bytes > limit)) {
                        bytes -= cursor.value.size;
                        cursor.delete();
                        cursor.continue();
                        return;
                    }
                    if (bytes !== head.result) store.put(bytes, 0);
                    if (read) snapshot = index.getAll();
                };
            };
        });
    }

    let timer, pending = [], sequence = Promise.resolve(), dropped = 0;
    function flush(read = false, prune = false) {
        if (!read && !prune && !pending.length) return sequence;
        clearTimeout(timer);
        timer = null;
        const job = sequence.then(async () => {
            const rows = pending;
            pending = [];
            try {
                const stored = await update(rows, read);
                if (!read) return;
                const events = stored.map(item => {
                    try { return clean(JSON.parse(item.text)); } catch { return null; }
                }).filter(Boolean);
                return { events, persistent: true, dropped };
            } catch {
                // 日志故障不影响画布操作，受限环境只保留有界的本窗口记录。
                pending = rows.concat(pending).filter(row => Date.parse(row.time) >= Date.now() - retention);
                if (pending.length > 2048) dropped += pending.splice(0, pending.length - 2048).length;
                if (read) return { events: pending.slice(), persistent: false, dropped };
            }
        });
        sequence = job.then(() => {}, () => {});
        return job;
    }

    function clear() {
        clearTimeout(timer);
        timer = null;
        const job = sequence.then(async () => {
            pending = [];
            dropped = 0;
            const db = await open();
            await new Promise((resolve, reject) => {
                const tx = db.transaction('events', 'readwrite');
                tx.oncomplete = resolve;
                tx.onabort = () => reject(tx.error);
                tx.objectStore('events').clear();
            });
        });
        sequence = job.catch(() => {});
        return job;
    }

    // 仅桌面正常退出时等待最后一批，数据库忙或不可用不能阻止退出。
    async function flushBeforeExit() {
        let timeout;
        try {
            await Promise.race([flush(), new Promise(resolve => { timeout = setTimeout(resolve, 1500); })]);
        } finally {
            clearTimeout(timeout);
        }
    }

    function record(action, result, fields = {}, entry) {
        if (window.appSettings?.operationLogging === false) return;
        const row = clean({ ...fields, action, result, time: new Date().toISOString(), session });
        if (!row) return;
        if (entry && typeof entry === 'object') {
            if (!imageNumbers.has(entry)) imageNumbers.set(entry, ++nextImage);
            row.image = imageNumbers.get(entry);
        }
        if (pending.length >= 2048) { pending.shift(); dropped++; }
        pending.push(row);
        if (!timer) timer = setTimeout(flush, 100);
    }

    function image(action, detail = {}) {
        if (action === '原图补读') return record(action, detail.result);
        const { count, total, method, costMs, ambiguousCount, cancelled } = detail;
        const result = cancelled ? '已中止' : !total ? '未完成' : count !== total ? (count ? '部分完成' : '失败')
            : action === '提交浏览器下载' ? '已提交' : '完成';
        record(action, result, { count, total, method, durationMs: costMs, ambiguousCount });
    }

    window.addEventListener('error', () => record('运行异常', '失败', { reason: '脚本异常' }));
    window.addEventListener('unhandledrejection', () => record('运行异常', '失败', { reason: '异步异常' }));
    window.addEventListener('pagehide', () => { if (pending.length) flush(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && pending.length) flush(); });
    const prune = () => flush(false, true);
    prune();
    setInterval(prune, 60 * 60 * 1000);
    return { record, image, flush, clear, flushBeforeExit, snapshot: () => flush(true) };
})();
