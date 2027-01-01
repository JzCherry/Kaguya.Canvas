// 生成历史的事务存储。顺序与内容在同一笔事务提交，每条记录单独更新。
// 多窗口以 IndexedDB 为准，通知只负责唤醒，不能用通知内容覆盖本地编辑。
const generationHistoryStore = (() => {
    const database = 'kaguya_generation_history';
    const headKey = '@order';
    let cached, opening, sequence = Promise.resolve();
    let channel;
    function open() {
        if (opening) return opening;
        opening = new Promise((resolve, reject) => {
            const request = indexedDB.open(database, 1);
            let blocked = false;
            request.onblocked = () => { blocked = true; reject(new Error('历史数据库被其他窗口占用')); };
            request.onupgradeneeded = () => request.result.createObjectStore('records');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                if (blocked) { db.close(); return; }
                db.onversionchange = () => { db.close(); opening = null; };
                db.onclose = () => { opening = null; };
                resolve(db);
            };
        }).catch(error => { opening = null; throw error; });
        return opening;
    }

    function enqueue(action) {
        const next = sequence.then(action, action);
        sequence = next.catch(() => {});
        return next;
    }

    // prepare 必须同步读当前页的编辑。只在 oncomplete 后发布新基线。
    async function transaction(prepare, readOnly = false, reset = false) {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('records', readOnly ? 'readonly' : 'readwrite');
            const store = tx.objectStore('records');
            let failure, plan, snapshot, changed = false;
            function guard(action) {
                return event => {
                    try { action(event.target.result); }
                    catch (error) { failure = error; tx.abort(); }
                };
            }
            tx.onabort = () => reject(failure || tx.error || new Error('历史写入中断'));
            tx.oncomplete = () => {
                cached = snapshot;
                if (changed) {
                    try { channel?.postMessage(snapshot.token); } catch {}
                }
                resolve(plan);
            };
            function update(head, records) {
                snapshot = { token: head?.token, records };
                plan = prepare(new Map(records), !!head);
                if (!plan || readOnly) return;
                const next = new Map(plan.rows.map(([id, row]) => [id, row.value]));
                const order = [...next.keys()];
                for (const id of records.keys()) {
                    if (!next.has(id)) { store.delete(id); changed = true; }
                }
                for (const [id, value] of next) {
                    if (records.get(id) === value) continue;
                    changed = true;
                    store.put(value, id);
                    store.get(id).onsuccess = guard(saved => {
                        if (saved !== value) throw new Error('历史内容校验失败');
                    });
                }
                if (!changed && head && order.every((id, i) => head.order[i] === id)) return;
                changed = true;
                const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
                snapshot = { token, records: next };
                store.put({ order, token }, headKey);
                store.get(headKey).onsuccess = guard(saved => {
                    if (saved?.token !== token || JSON.stringify(saved.order) !== JSON.stringify(order)) {
                        throw new Error('历史顺序校验失败');
                    }
                });
            }
            // 只有用户明确清空无法读取的历史时，才跳过损坏的索引和正文。
            // 清表、重建空索引和读回校验在同一事务，任何一步失败均回滚。
            if (reset) {
                store.clear().onsuccess = guard(() => update(null, new Map()));
                return;
            }
            store.get(headKey).onsuccess = guard(head => {
                if (head === undefined) {
                    store.count().onsuccess = guard(count => {
                        if (count || cached?.token) throw new Error('历史索引缺失');
                        update(null, new Map());
                    });
                    return;
                }
                if (!head?.token || !Array.isArray(head.order) || new Set(head.order).size !== head.order.length) {
                    throw new Error('历史索引损坏');
                }
                if (cached?.token === head.token) return update(head, cached.records);
                const records = new Map();
                if (!head.order.length) return update(head, records);
                for (const id of head.order) {
                    store.get(id).onsuccess = guard(value => {
                        if (typeof value !== 'string') throw new Error('历史正文缺失');
                        records.set(id, value);
                        if (records.size === head.order.length) update(head, records);
                    });
                }
            });
        });
    }

    function listen(refresh) {
        try {
            channel?.close();
            channel = new BroadcastChannel(database);
            channel.onmessage = event => {
                if (cached?.token !== event.data) refresh();
            };
        } catch { /* 不支持广播时，在重新显示时重新核对。 */ }
    }

    function estimateBytes() {
        let bytes = 0;
        cached?.records.forEach((value, id) => { bytes += (id.length + value.length) * 2; });
        return bytes;
    }
    const reset = () => transaction(() => ({ rows: [] }), false, true);
    return { enqueue, transaction, listen, open, estimateBytes, reset };
})();
