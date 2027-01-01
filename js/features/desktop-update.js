(() => {
    if (!window.nativeBridge?.isAvailable()) return;
    const byId = id => document.getElementById('update-' + id);
    const tab = document.querySelector('[data-settings-tab="update"]');
    const statusCard = document.querySelector('[data-update-card="status"]');
    const actions = [...document.querySelectorAll('[data-update]')];
    const mb = bytes => (bytes / 1048576).toFixed(1) + ' MB';
    const compare = (a, b) => {
        const pa = String(a || '').split('.').map(Number);
        const pb = String(b || '').split('.').map(Number);
        const len = Math.max(pa.length, pb.length);
        for (let i = 0; i < len; i++) {
            const diff = (pa[i] || 0) - (pb[i] || 0);
            if (diff) return diff;
        }
        return 0;
    };

    const SVG_NS = 'http://www.w3.org/2000/svg';
    function createSvgIcon(paths) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', 'svg-icon');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        for (const d of paths) {
            const p = document.createElementNS(SVG_NS, 'path');
            p.setAttribute('d', d);
            svg.appendChild(p);
        }
        return svg;
    }
    const ICON_SWITCH_BACK = ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'];
    const ICON_CLOUD_DOWNLOAD = ['M12 13v8l-4-4', 'm12 21 4-4', 'M4.393 15.269A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.436 8.284'];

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

    function renderHistory(state) {
        const container = byId('history');
        if (!container) return;
        const cachedList = Array.isArray(state.cachedVersions) ? state.cachedVersions : [];
        const cachedSet = new Set(cachedList);
        const historyRows = Array.isArray(state.history) ? state.history : [];
        const knownVersions = new Set(historyRows.map(r => r.version));
        const extraRows = cachedList
            .filter(v => !knownVersions.has(v))
            .map(v => ({ version: v, items: [], cachedOnly: true }));
        const allRows = [...extraRows, ...historyRows].sort((a, b) => compare(b.version, a.version));
        const busy = state.phase === 'downloading' || state.phase === 'checking';
        const unavailable = state.phase === 'unavailable';
        const frag = document.createDocumentFragment();

        for (const row of allRows) {
            const isCurrent = compare(row.version, state.version) === 0;
            const isCached = cachedSet.has(row.version);
            const isTargetBusy = busy && state.target === row.version;
            const isTargetReady = state.phase === 'ready' && state.target === row.version;

            const heading = document.createElement('div');
            heading.className = 'update-history-version-head';

            const labelGroup = document.createElement('span');
            labelGroup.className = 'update-history-version-label';
            const verText = document.createElement('span');
            verText.className = 'update-history-ver';
            verText.textContent = 'v' + row.version;
            labelGroup.appendChild(verText);

            if (isCurrent) {
                const badge = document.createElement('span');
                badge.className = 'update-history-badge is-current';
                badge.textContent = '当前版本';
                labelGroup.appendChild(badge);
            } else if (isCached) {
                const badge = document.createElement('span');
                badge.className = 'update-history-badge is-cached';
                badge.textContent = '本地缓存';
                labelGroup.appendChild(badge);
            }

            const divider = document.createElement('span');
            divider.className = 'update-history-divider';
            divider.setAttribute('aria-hidden', 'true');

            heading.append(labelGroup, divider);

            if (!isCurrent && !state.readOnly) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'update-history-switch-btn';
                if (isCached || isTargetReady) btn.classList.add('is-cached');
                btn.disabled = unavailable || busy;
                if (isTargetBusy) {
                    btn.append(document.createTextNode(state.phase === 'checking' ? '校验中…' : '下载中…'));
                } else if (isCached || isTargetReady) {
                    btn.append(createSvgIcon(ICON_SWITCH_BACK), document.createTextNode('切换到此版本'));
                    btn.onclick = async () => {
                        if (isTargetReady) {
                            void send('open');
                            return;
                        }
                        const ok = typeof window.showCustomConfirm === 'function'
                            ? await window.showCustomConfirm(
                                `将原地替换当前程序文件为 v${row.version} 并重启。当前版本会保留在程序缓存目录中，随时可再切回。`,
                                `切换到 v${row.version}`,
                                '立即切换'
                            )
                            : window.confirm(`确认切换到 v${row.version}？当前版本将保留在程序缓存目录中。`);
                        if (ok) void send('switchVersion', [], row.version);
                    };
                } else {
                    btn.append(createSvgIcon(ICON_CLOUD_DOWNLOAD), document.createTextNode('从云端获取'));
                    btn.onclick = () => void send('fetchVersion', [], row.version);
                }
                heading.appendChild(btn);
            }

            frag.appendChild(heading);
            if (row.cachedOnly) {
                const note = document.createElement('p');
                note.className = 'update-history-cached-note';
                note.textContent = '本地缓存的历史版本，可直接切回。';
                frag.appendChild(note);
            } else if (row.items && row.items.length) {
                frag.appendChild(list(row.items));
            }
        }
        container.replaceChildren(frag);
    }

    const visible = {
        available: ['download', 'later'], downloading: ['pause', 'cancel'],
        paused: ['resume', 'cancel'], ready: ['open', 'folder', 'cancel']
    };
    let lastNotes, lastMessage, lastHistoryKey;
    function render(state) {
        if (state.error) { showToast(state.error); return; }
        const { phase, version, edition, target, bytes, speed, size, issued, message, hint, isHistoryTarget } = state;
        const status = {
            idle: '当前版本更新日志', checking: '正在检查更新…', current: '已是最新版本',
            blocked: '已暂停更新', unavailable: '暂时无法检查更新',
            available: '发现新版本 v' + target,
            ready: (isHistoryTarget ? '已准备就绪 v' : '已下载并校验 v') + target,
            downloading: '正在下载 v' + target,
            paused: '已暂停下载 v' + target
        };
        const readOnly = !!state.readOnly;
        const downloading = phase === 'downloading';
        const showProgress = downloading || (phase === 'paused' && size > 0 && bytes > 0);
        tab.hidden = false;
        if (statusCard) statusCard.dataset.phase = phase;
        document.body.classList.toggle('canvas-update-available', !!target && !isHistoryTarget && !state.retry && !readOnly);
        const editionLabel = edition === 'Lite' ? '轻量版' : '完整版';
        const buildLabel = state.development ? '开发版' : readOnly ? '本地编译版 · ' + editionLabel : editionLabel;
        byId('version').textContent = '当前版本 v' + version + ' · ' + buildLabel;
        const autoInput = byId('auto');
        autoInput.closest('.settings-group-list').hidden = readOnly;
        byId('shortcut').closest('.settings-group-card').hidden = readOnly;
        autoInput.checked = !!state.auto;
        autoInput.disabled = readOnly || phase === 'unavailable';
        autoInput.closest('.toggle-switch')?.classList.toggle('is-disabled', phase === 'unavailable');
        byId('shortcut').disabled = readOnly || phase === 'unavailable';
        if (readOnly) {
            status.idle = '查看正式版更新';
            status.current = '最新正式版 v' + state.latestVersion;
        }
        if (state.retry) status.available = '上次启动 v' + target + ' 失败';
        byId('status').textContent = status[phase] || '当前版本更新日志';
        const openLabel = byId('open-label');
        if (openLabel) openLabel.textContent = isHistoryTarget && target ? '切换到 v' + target : '更新并重启';
        const progress = byId('progress');
        progress.hidden = !showProgress;
        progress.max = size || 1;
        progress.value = bytes || 0;
        const description = downloading ? mb(bytes) + ' / ' + mb(size) + ' · ' + mb(speed) + '/s'
            : (phase === 'paused' && size > 0 && bytes > 0) ? '已下载 ' + mb(bytes) + ' / ' + mb(size) + ' · 已暂停'
            : phase === 'ready' ? '将替换原程序文件并重启，原版本会移入程序缓存目录；普通退出不会切换。'
            : (size && issued) ? new Date(issued * 1000).toLocaleDateString('zh-CN') + ' · ' + mb(size)
            : size ? mb(size) : '';
        const guidance = readOnly ? '仅供查看，不会下载或安装正式版。'
            : state.retry ? '已保留当前版本。可以重新下载，校验通过后再手动切换。' : description;
        byId('message').textContent = message || guidance;
        for (const button of actions) {
            const action = button.dataset.update;
            button.hidden = action === 'check' ? downloading : readOnly || !visible[phase]?.includes(action);
            button.disabled = phase === 'checking' || phase === 'unavailable';
            if (action === 'download') button.querySelector('span').textContent = state.retry ? '重新下载' : '下载新版';
        }
        const notesKey = readOnly ? 'dev-' + (state.latestVersion || '') : (target || version) + (state.notes ? '-online' : '');
        if (lastNotes !== notesKey) {
            lastNotes = notesKey;
            const notes = state.notes || (!target && state.history.find(row => row.version === (state.latestVersion || version))?.items);
            const container = byId('notes');
            container.replaceChildren(...(notes ? [list(notes)] : []));
            if (readOnly && !notes && state.latestVersion) {
                const text = document.createElement('p');
                text.style.whiteSpace = 'pre-line';
                text.textContent = state.releaseNotes || '暂时没有这版的更新说明。';
                container.appendChild(text);
            }
        }
        const historyKey = JSON.stringify([
            state.version,
            readOnly,
            state.phase,
            state.target,
            state.cachedVersions || [],
            (state.history || []).map(r => r.version)
        ]);
        if (lastHistoryKey !== historyKey) {
            lastHistoryKey = historyKey;
            renderHistory(state);
        }
        if (hint || (message && message !== lastMessage)) showToast(hint || message);
        lastMessage = message;
        afterStartup(state);
    }

    async function send(action, seen = [], version = '') {
        const payload = { action, seen };
        if (version) payload.version = version;
        try { render(await window.nativeBridge.request('desktopUpdate', payload)); }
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
