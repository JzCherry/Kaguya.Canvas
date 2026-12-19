(() => {
    if (!window.nativeBridge?.isAvailable()) return;
    const byId = id => document.getElementById('update-' + id);
    const tab = document.querySelector('[data-settings-tab="update"]');
    const statusCard = document.querySelector('[data-update-card="status"]');
    const actions = [...document.querySelectorAll('[data-update]')];
    const mb = bytes => (bytes / 1048576).toFixed(1) + ' MB';
    const compare = (a, b) => {
        const [major, minor] = a.split('.').map(Number);
        const [other, patch] = b.split('.').map(Number);
        return major - other || minor - patch;
    };

    function list(items) {
        const ol = document.createElement('ol');
        for (const item of items) {
            const li = document.createElement('li');
            li.dataset.kind = item.kind;
            const kind = document.createElement('span');
            kind.className = 'update-kind';
            kind.textContent = item.kind;
            const area = document.createElement('span');
            area.className = 'update-area';
            area.textContent = '【' + item.area + '】';
            const text = document.createElement('span');
            text.className = 'update-text';
            text.textContent = item.text;
            if (item.kind === '新增') {
                const title = document.createElement('strong');
                title.append(kind, area);
                li.append(title, text);
            } else li.append(kind, area, text);
            ol.append(li);
        }
        return ol;
    }

    function changes({ history, version, popupFrom, seen }) {
        const rows = history.filter(row => compare(row.version, popupFrom) > 0 && compare(row.version, version) <= 0);
        const used = new Set(seen);
        const candidates = [];
        for (const row of rows) {
            for (const id of row.retired || []) used.add(id);
            for (const note of row.items) {
                if (used.has(note.id)) continue;
                used.add(note.id);
                if (note.level === 'silent' || (note.through && compare(version, note.through) > 0)) continue;
                const current = row.version === version;
                if (current ? row.showAfterInstall !== false : ['required', 'featured'].includes(note.level)) {
                    const featured = note.level === 'featured';
                    const rank = Number(note.level === 'required') * 8 + Number(featured && note.kind === '新增') * 4
                        + Number(current) * 2 + Number(featured);
                    candidates.push({ note, rank });
                }
            }
        }
        let added = 0, count = 0;
        const selected = candidates.sort((a, b) => b.rank - a.rank).filter(({ note }) => {
            if (note.level !== 'required' && (count >= 12 || (note.kind === '新增' && added >= 5))) return false;
            if (note.kind === '新增') added++;
            count++;
            return true;
        });
        const single = rows.length === 1 && selected.length === rows[0].items.length;
        if (!single) selected.sort((a, b) => Number(b.note.kind === '新增') - Number(a.note.kind === '新增'));
        return {
            title: '更新日志 v' + (rows.length > 1 ? popupFrom + ' → v' : '') + version,
            items: single ? rows[0].items : selected.map(x => x.note)
        };
    }

    let showing = false;
    function afterStartup(state) {
        if (showing || !state.popupFrom) return;
        showing = true;
        const show = () => {
            if (document.hidden || document.querySelector('.modal-overlay.show, dialog[open]') || window.isWorkspaceFileBusy?.()) {
                setTimeout(show, 1000);
                return;
            }
            const { title, items } = changes(state);
            if (items.length) {
                byId('title').textContent = title;
                byId('changes').replaceChildren(list(items));
                byId('summary').showModal();
            }
            void send('read', items.map(item => item.id));
        };
        setTimeout(show, 1200);
    }

    const visible = {
        available: ['download', 'later'], downloading: ['pause', 'cancel'],
        paused: ['resume', 'cancel'], ready: ['open', 'folder', 'cancel']
    };
    let lastNotes, lastMessage;
    function render(state) {
        if (state.error) { showToast(state.error); return; }
        const { phase, version, edition, target, bytes, speed, size, issued, message, hint } = state;
        const status = {
            idle: '当前版本更新日志', checking: '正在检查更新…', current: '已是最新版本',
            blocked: '已暂停更新', unavailable: '暂时无法检查更新',
            available: '发现新版本 v' + target, ready: '已下载并校验 v' + target,
            downloading: '正在下载 v' + target, paused: '已暂停下载 v' + target
        };
        const downloading = phase === 'downloading';
        tab.hidden = false;
        if (statusCard) statusCard.dataset.phase = phase;
        document.body.classList.toggle('canvas-update-available', !!target);
        byId('version').textContent = '当前版本 v' + version + ' · ' + (edition === 'Lite' ? '轻量版' : '完整版');
        const autoInput = byId('auto');
        autoInput.checked = state.auto;
        autoInput.disabled = phase === 'unavailable';
        autoInput.closest('.toggle-switch')?.classList.toggle('is-disabled', phase === 'unavailable');
        byId('shortcut').disabled = phase === 'unavailable';
        byId('status').textContent = status[phase];
        const progress = byId('progress');
        progress.hidden = !downloading;
        progress.max = size || 1;
        progress.value = bytes || 0;
        const description = downloading ? mb(bytes) + ' / ' + mb(size) + ' · ' + mb(speed) + '/s'
            : phase === 'ready' ? '点“打开新版”将关闭当前画布并尝试新版。普通退出不会切换。'
            : size ? new Date(issued * 1000).toLocaleDateString('zh-CN') + ' · ' + mb(size) : '';
        byId('message').textContent = message || description;
        for (const button of actions) {
            const action = button.dataset.update;
            button.hidden = action === 'check' ? downloading : !visible[phase]?.includes(action);
            button.disabled = phase === 'checking' || phase === 'unavailable';
        }
        const notesKey = (target || version) + (state.notes ? '-online' : '');
        if (lastNotes !== notesKey) {
            lastNotes = notesKey;
            const notes = state.notes || (!target && state.history.find(row => row.version === version)?.items);
            byId('notes').replaceChildren(...(notes ? [list(notes)] : []));
        }
        if (!byId('history').childElementCount) {
            for (const row of state.history) {
                const heading = document.createElement('h4');
                heading.textContent = 'v' + row.version;
                byId('history').append(heading, list(row.items));
            }
        }
        if (hint || (message && message !== lastMessage)) showToast(hint || message);
        lastMessage = message;
        afterStartup(state);
    }

    async function send(action, seen = []) {
        try { render(await window.nativeBridge.request('desktopUpdate', { action, seen })); }
        catch (error) { showToast(error?.message || '未完成操作，请稍后重试'); }
    }
    byId('shortcut').onclick = () => send('shortcut');
    byId('auto').onchange = event => send(event.target.checked ? 'enable' : 'disable');
    actions.forEach(button => button.onclick = () => {
        const action = button.dataset.update;
        if (action === 'later') closeModal('settings-modal');
        else void send(action);
    });
    window.nativeBridge.on('desktopUpdate', render);
    window.canvasUpdateReady = true;
})();
