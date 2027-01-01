// === Canvas runtime status bar ===
(function initCanvasStatus() {
    const collapsedKey = 'canvas_status_collapsed';
    const MAX_RECENT_TASK_KEYS = 1024;
    const els = {};
    let fpsFrames = 0;
    let fpsLast = performance.now();
    let fpsRafId = null;
    let isFpsRunning = false;
    let statusTimer = null;
    const THUMB_ICON_SPINNER = '<svg class="svg-icon badge-icon spin-subtle" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" stroke-opacity="0.25"/><path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>';
    const THUMB_ICON_READY = '<svg class="svg-icon badge-icon" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    let lastThumbCount = 0;
    let thumbPeakCount = 0;
    let thumbReadyTimer = null;
    let thumbFadeCleanupTimer = null;
    let lastBalanceText = '--';
    let lastBalanceTitle = '';
    let genStats = null;
    let statsWarning = '';
    function showStatsWarning(message) {
        if (!statsWarning) console.warn('[stats]', message);
        statsWarning = message;
        for (const el of [els.todayCountWrap, els.todayCostWrap]) {
            if (el) el.title = message;
        }
        return false;
    }
    let activeStatsAnchor = null;
    let statsPopoverHideTimer = null;

    function byId(id) {
        return document.getElementById(id);
    }

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, char => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[char]));
    }

    function getLocalDateKey(date = new Date()) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    function roundCost(value) {
        return Math.round((Number(value) || 0) * 1e6) / 1e6;
    }

    function parseCostNumber(raw) {
        if (raw === null || raw === undefined || raw === '') return null;
        if (typeof raw === 'number') {
            return Number.isFinite(raw) && raw >= 0 ? raw : null;
        }
        const cleaned = String(raw).replace(/[^\d.-]/g, '').trim();
        if (!cleaned) return null;
        const num = Number(cleaned);
        return Number.isFinite(num) && num >= 0 ? num : null;
    }

    function formatCostYuan(amount) {
        const val = Math.max(0, roundCost(amount));
        if (val === 0) return '￥0.00';
        const fixed4 = val.toFixed(4);
        const trimmed = fixed4
            .replace(/(\.\d{2})0+$/, '$1')
            .replace(/(\.\d{2}\d*[1-9])0+$/, '$1');
        return `￥${trimmed}`;
    }

    function createEmptyGenStats(todayKey = getLocalDateKey()) {
        return {
            todayKey,
            todayCount: 0,
            todayCost: 0,
            todayPricedCount: 0,
            totalCount: 0,
            totalCost: 0,
            totalPricedCount: 0,
            recentTaskKeys: []
        };
    }

    function normalizeGenStats(raw) {
        const fallbackKey = getLocalDateKey();
        const stats = createEmptyGenStats(typeof raw?.todayKey === 'string' && raw.todayKey ? raw.todayKey : fallbackKey);
        stats.todayCount = Math.max(0, Math.floor(Number(raw?.todayCount) || 0));
        stats.todayCost = Math.max(0, roundCost(raw?.todayCost));
        stats.todayPricedCount = Math.max(0, Math.floor(Number(raw?.todayPricedCount) || 0));
        stats.totalCount = Math.max(stats.todayCount, Math.floor(Number(raw?.totalCount) || 0));
        stats.totalCost = Math.max(stats.todayCost, roundCost(raw?.totalCost));
        stats.totalPricedCount = Math.max(stats.todayPricedCount, Math.floor(Number(raw?.totalPricedCount) || 0));
        if (Array.isArray(raw?.recentTaskKeys)) {
            stats.recentTaskKeys = raw.recentTaskKeys.filter(key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key)).slice(-MAX_RECENT_TASK_KEYS);
        }
        return stats;
    }

    function saveGenStats(stats = genStats) {
        if (!stats) return;
        if (!safeLocalStorageSet(GEN_STATS_KEY, JSON.stringify(stats))) {
            return showStatsWarning('本次统计未保存，累计数字可能不完整');
        }
        statsWarning = '';
        return true;
    }

    function ensureTodayBucket(stats) {
        if (!stats) return false;
        const todayKey = getLocalDateKey();
        if (stats.todayKey !== todayKey) {
            stats.todayKey = todayKey;
            stats.todayCount = 0;
            stats.todayCost = 0;
            stats.todayPricedCount = 0;
            return true;
        }
        return false;
    }

    function isHistoryEntryToday(item, todayDate = new Date()) {
        const todayKey = getLocalDateKey(todayDate);
        const idSources = [item?.id, item?.batchId];
        for (const src of idSources) {
            const match = String(src || '').match(/(?:hist_pending_|hist_batch_|hist_)(\d{13})/);
            if (match) {
                const ts = Number(match[1]);
                if (Number.isFinite(ts) && ts > 0) {
                    return getLocalDateKey(new Date(ts)) === todayKey;
                }
            }
        }
        const dateStr = String(item?.date || '').trim();
        const mdMatch = dateStr.match(/^(\d{2})\/(\d{2})\b/);
        if (mdMatch) {
            const mm = String(todayDate.getMonth() + 1).padStart(2, '0');
            const dd = String(todayDate.getDate()).padStart(2, '0');
            return mdMatch[1] === mm && mdMatch[2] === dd;
        }
        return false;
    }

    function migrateGenStatsFromHistory() {
        const todayDate = new Date();
        const stats = createEmptyGenStats(getLocalDateKey(todayDate));
        const historyList = Array.isArray(window.globalHistory) ? window.globalHistory : [];
        historyList.forEach(item => {
            if (!item) return;
            if (item.status === 'failed' || item.status === 'generating' || item.status === 'pending') return;
            if (!(item.url || item.thumb)) return;

            const costVal = parseCostNumber(item.cost);
            stats.totalCount += 1;
            if (costVal !== null) {
                stats.totalCost = roundCost(stats.totalCost + costVal);
                stats.totalPricedCount += 1;
            }
            if (isHistoryEntryToday(item, todayDate)) {
                stats.todayCount += 1;
                if (costVal !== null) {
                    stats.todayCost = roundCost(stats.todayCost + costVal);
                    stats.todayPricedCount += 1;
                }
            }
        });
        return stats;
    }

    function readStoredGenStats() {
        const raw = localStorage.getItem(GEN_STATS_KEY);
        if (raw === null) return null;
        const value = JSON.parse(raw);
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('生图统计格式无效');
        const stats = normalizeGenStats(value);
        ensureTodayBucket(stats);
        return stats;
    }

    function loadGenStats() {
        if (genStats && genStats.todayKey === getLocalDateKey()) return genStats;
        try {
            const saved = readStoredGenStats();
            if (saved) return genStats = saved;
        } catch {
            // 暂按历史展示，读取失败不能把已有累计数或去重记录覆盖掉。
            return genStats = migrateGenStatsFromHistory();
        }

        if (historyMode === 'loading') {
            const provisional = genStats = migrateGenStatsFromHistory();
            historyReady.then(() => {
                if (genStats === provisional) { genStats = null; updateGenStatsUI(); }
            });
            return provisional;
        }
        if (historyMode === 'unavailable') return genStats = migrateGenStatsFromHistory();
        // 旧版首次从历史生成统计。锁内再次读取，避免用另一页尚未同步的空值初始化。
        const initial = genStats = migrateGenStatsFromHistory();
        withCanvasStorageLock(GEN_STATS_KEY, () => {
            if (genStats !== initial) return false;
            const saved = readStoredGenStats();
            if (saved) {
                genStats = saved;
                updateGenStatsUI();
                return false;
            }
            if (localStorage.getItem('canvas_write_' + GEN_STATS_KEY)) return false;
            return saveGenStats(initial);
        }).catch(error => console.warn('[stats] 无法初始化生图统计', error));
        return initial;
    }

    // 统计更新已持有写入权，不要在其中再次排队初始化。
    function readGenStatsForUpdate() {
        try {
            const saved = readStoredGenStats();
            if (saved) return genStats = saved;
            if (!localStorage.getItem('canvas_write_' + GEN_STATS_KEY)) {
                return genStats = genStats || migrateGenStatsFromHistory();
            }
        } catch {}
        showStatsWarning('暂时无法读取累计统计，已保留原记录');
        return null;
    }

    function updateGenStatsUI() {
        const stats = loadGenStats();
        const countText = `${stats.todayCount}张`;
        const costText = stats.todayCount && !stats.todayPricedCount ? '—' : formatCostYuan(stats.todayCost);
        const totalCostText = stats.totalCount && !stats.totalPricedCount ? '—' : formatCostYuan(stats.totalCost);
        const unpricedToday = Math.max(0, stats.todayCount - stats.todayPricedCount);
        const unpricedTip = unpricedToday > 0 ? `（含 ${unpricedToday} 张未返价）` : '';

        if (els.todayCount) els.todayCount.textContent = countText;
        if (els.todayCost) els.todayCost.textContent = costText;

        const summaryTip = (statsWarning ? statsWarning + '\n' : '') + `今日成功生图 ${stats.todayCount} 张 · 花费 ${costText}${unpricedTip}\n历史累计 ${stats.totalCount} 张 · 花费 ${totalCostText}\n点击查看明细与清零选项`;
        if (els.todayCountWrap) els.todayCountWrap.title = summaryTip;
        if (els.todayCostWrap) els.todayCostWrap.title = summaryTip;
    }

    window.reloadGenerationStats = function reloadGenerationStats() {
        genStats = null;
        if (localStorage.getItem(GEN_STATS_KEY) !== null) updateGenStatsUI();
    };
    window.addEventListener('storage', event => {
        if (event.key === GEN_STATS_KEY) window.reloadGenerationStats();
    });

    function recordSuccessfulImageGeneration(entries, taskKey = '') {
        let addCount = 0;
        let addCost = 0;
        let addPricedCount = 0;

        if (Array.isArray(entries)) {
            entries.forEach(item => {
                if (!item || (item.type && item.type !== 'image')) return;
                if (!item.url && !item.thumb) return;
                addCount += 1;
                const costVal = parseCostNumber(item.cost);
                if (costVal !== null) {
                    addCost = roundCost(addCost + costVal);
                    addPricedCount += 1;
                }
            });
        } else if (entries && typeof entries === 'object') {
            addCount = Math.max(0, Math.floor(Number(entries.count) || 0));
            const costVal = parseCostNumber(entries.cost);
            if (costVal !== null) {
                addCost = roundCost(costVal);
            }
            addPricedCount = Math.max(0, Math.min(addCount, Math.floor(Number(entries.pricedCount) || 0)));
        }

        if (addCount <= 0) return loadGenStats();

        return withCanvasStorageLock(GEN_STATS_KEY, () => {
            const stats = readGenStatsForUpdate();
            if (!stats) return false;
            ensureTodayBucket(stats);
            if (taskKey) {
                if (stats.recentTaskKeys.includes(taskKey)) return stats;
                stats.recentTaskKeys.push(taskKey);
                if (stats.recentTaskKeys.length > MAX_RECENT_TASK_KEYS) stats.recentTaskKeys.shift();
            }
            stats.todayCount += addCount;
            stats.todayCost = roundCost(stats.todayCost + addCost);
            stats.todayPricedCount += addPricedCount;
            stats.totalCount += addCount;
            stats.totalCost = roundCost(stats.totalCost + addCost);
            stats.totalPricedCount += addPricedCount;
            if (!saveGenStats(stats)) { genStats = null; return false; }

            updateGenStatsUI();
            const popover = els.genStatsPopover || byId('status-gen-stats-popover');
            if (popover && popover.classList.contains('show')) {
                renderGenStatsPopover();
            }
            return stats;
        });
    }

    function resetGenStats(scope = 'today') {
        return withCanvasStorageLock(GEN_STATS_KEY, () => {
            const todayKey = getLocalDateKey();
            if (scope === 'all' || scope === 'factory') {
                genStats = createEmptyGenStats(todayKey);
                if (!saveGenStats(genStats)) { genStats = null; return false; }
                updateGenStatsUI();
                renderGenStatsPopover();
                if (scope === 'all') window.showToast?.('已重置今日与历史累计生图统计');
                return;
            }
            const stats = readGenStatsForUpdate();
            if (!stats) return false;
            stats.todayKey = todayKey;
            stats.todayCount = 0;
            stats.todayCost = 0;
            stats.todayPricedCount = 0;
            if (!saveGenStats(stats)) { genStats = null; return false; }
            updateGenStatsUI();
            renderGenStatsPopover();
            window.showToast?.('已清零今日生图与花费统计');
        });
    }

    function renderGenStatsPopover() {
        const popover = els.genStatsPopover || byId('status-gen-stats-popover');
        if (!popover) return;
        const stats = loadGenStats();
        const unpricedToday = Math.max(0, stats.todayCount - stats.todayPricedCount);
        const unpricedTotal = Math.max(0, stats.totalCount - stats.totalPricedCount);
        let noteText = '仅统计生图成功的图片，今日数据在本地 0 点自动归零';
        if (unpricedToday > 0 || unpricedTotal > 0) {
            noteText = `仅统计生图成功的图片（历史累计含 ${unpricedTotal} 张接口未返价，仅计张数）`;
        }

        popover.innerHTML = `
            <div class="status-stats-head">
                <strong>生图统计明细</strong>
                <span class="status-stats-date">${escapeHtml(stats.todayKey)}</span>
            </div>
            <div class="status-stats-grid">
                <div class="status-stats-card">
                    <span class="status-stats-card-title">今日统计</span>
                    <div class="status-stats-row"><span>成功生图</span><strong class="status-num">${stats.todayCount} 张</strong></div>
                    <div class="status-stats-row"><span>今日花费</span><strong class="status-num accent">${escapeHtml(stats.todayCount && !stats.todayPricedCount ? '—' : formatCostYuan(stats.todayCost))}</strong></div>
                </div>
                <div class="status-stats-card">
                    <span class="status-stats-card-title">历史累计</span>
                    <div class="status-stats-row"><span>累计生图</span><strong class="status-num">${stats.totalCount} 张</strong></div>
                    <div class="status-stats-row"><span>累计花费</span><strong class="status-num accent">${escapeHtml(stats.totalCount && !stats.totalPricedCount ? '—' : formatCostYuan(stats.totalCost))}</strong></div>
                </div>
            </div>
            <div class="status-stats-note">${escapeHtml(noteText)}</div>
            <div class="status-stats-actions">
                <button class="status-stats-btn" type="button" data-stats-action="reset-today">清零今日</button>
                <button class="status-stats-btn danger" type="button" data-stats-action="reset-all">重置全部</button>
            </div>
        `;
    }

    function closeGenStatsPopover() {
        const popover = els.genStatsPopover || byId('status-gen-stats-popover');
        activeStatsAnchor = null;
        if (!popover) return;
        popover.classList.remove('show');
        popover.setAttribute('aria-hidden', 'true');
        if (statsPopoverHideTimer) clearTimeout(statsPopoverHideTimer);
        statsPopoverHideTimer = setTimeout(() => {
            statsPopoverHideTimer = null;
            if (!popover.classList.contains('show')) {
                popover.style.display = 'none';
            }
        }, 170);
    }

    function openGenStatsPopover(anchorEl) {
        const popover = els.genStatsPopover || byId('status-gen-stats-popover');
        if (!popover) return;
        if (popover.classList.contains('show') && activeStatsAnchor === anchorEl) {
            closeGenStatsPopover();
            return;
        }
        if (statsPopoverHideTimer) {
            clearTimeout(statsPopoverHideTimer);
            statsPopoverHideTimer = null;
        }
        hideSelectionMenu();
        activeStatsAnchor = anchorEl || els.bar;

        renderGenStatsPopover();
        popover.classList.remove('show');
        popover.style.visibility = 'hidden';
        popover.style.display = 'block';

        const popW = popover.offsetWidth || 276;
        const popH = popover.offsetHeight || 190;
        const rect = activeStatsAnchor ? activeStatsAnchor.getBoundingClientRect() : { left: window.innerWidth - popW - 20, right: window.innerWidth - 20, top: 20, bottom: 56 };
        const barRect = (els.bar || byId('status-bar'))?.getBoundingClientRect() || rect;

        let left = rect.left + (rect.width ? rect.width / 2 : 0) - popW / 2;
        left = Math.max(10, Math.min(left, window.innerWidth - popW - 10));

        const spaceBelow = window.innerHeight - barRect.bottom - 10;
        const showAbove = spaceBelow < popH && barRect.top - 10 >= popH;
        const top = showAbove
            ? Math.max(10, barRect.top - popH - 8)
            : Math.min(window.innerHeight - popH - 10, barRect.bottom + 8);

        const anchorCenterX = rect.left + (rect.width ? rect.width / 2 : popW / 2);
        const originX = Math.max(16, Math.min(popW - 16, anchorCenterX - left));
        const originY = showAbove ? popH : 0;

        popover.style.left = `${Math.round(left)}px`;
        popover.style.top = `${Math.round(top)}px`;
        popover.style.transformOrigin = `${Math.round(originX)}px ${Math.round(originY)}px`;
        popover.style.visibility = '';
        void popover.offsetWidth;
        popover.classList.add('show');
        popover.setAttribute('aria-hidden', 'false');
    }

    function formatBytes(bytes) {
        const value = Number(bytes || 0);
        if (!value) return '--';
        if (value >= 1024 * 1024 * 1024) return (value / 1024 / 1024 / 1024).toFixed(2) + ' GB';
        if (value >= 1024 * 1024) return (value / 1024 / 1024).toFixed(1) + ' MB';
        if (value >= 1024) return (value / 1024).toFixed(1) + ' KB';
        return value + ' B';
    }

    function getMemoryText() {
        const memory = performance && performance.memory;
        if (!memory || !memory.usedJSHeapSize) return '--';
        return formatBytes(memory.usedJSHeapSize);
    }

    function getActiveFileSize() {
        if (window.canvasTabs && typeof window.canvasTabs.getActiveTab === 'function') {
            return window.canvasTabs.getActiveTab()?.lastFileSize || 0;
        }
        return window.currentCanvasFileSize || 0;
    }

    function getStorageText() {
        if (window.__latestCanvasStorageMetrics?.formattedTotal) {
            return window.__latestCanvasStorageMetrics.formattedTotal;
        }
        return '--';
    }

    function getCanvasGlobalGenerationStats() {
        const nodes = Array.isArray(window.state?.nodes) ? window.state.nodes : [];
        let total = 0;
        let success = 0;
        let failed = 0;
        let pending = 0;

        const aiNodes = nodes.filter(n => n && n.type === 'ai');
        const processedPreviewIds = new Set();

        // 1. 遍历正在生成或有活跃任务的 AI 节点
        aiNodes.forEach(aiNode => {
            if (aiNode.isGenerating || (Array.isArray(aiNode.activeGenerationStarts) && aiNode.activeGenerationStarts.length > 0)) {
                const stats = typeof window.getAINodeGenerationStats === 'function'
                    ? window.getAINodeGenerationStats(aiNode)
                    : { total: 0, success: 0, failed: 0, pending: 0 };
                
                total += stats.total;
                success += stats.success;
                failed += stats.failed;
                pending += stats.pending;

                // 标记已统计过的预览节点
                if (Array.isArray(aiNode.activeGenerationTargets)) {
                    aiNode.activeGenerationTargets.forEach(tn => {
                        const id = typeof tn === 'object' ? tn?.id : tn;
                        if (id) processedPreviewIds.add(id);
                    });
                }
                if (Array.isArray(window.state?.edges)) {
                    window.state.edges
                        .filter(e => e.source === aiNode.id)
                        .forEach(e => processedPreviewIds.add(e.target));
                }
            }
        });

        // 2. 检查是否有独立的在生成的 preview 节点（未被上述 AI 节点包含）
        const previewNodes = nodes.filter(n => n && n.type === 'preview');
        previewNodes.forEach(pn => {
            if (pn.isGenerating && !processedPreviewIds.has(pn.id)) {
                if (Array.isArray(pn.results) && pn.results.length > 0) {
                    pn.results.forEach((r, idx) => {
                        if (!r) return;
                        total++;
                        const isRegen = pn.regeneratingSlots && pn.regeneratingSlots[idx] != null;
                        if (isRegen || r.type === 'pending') pending++;
                        else if (r.type === 'image') success++;
                        else if (r.type === 'error') failed++;
                    });
                } else {
                    total++;
                    pending++;
                }
            }
        });

        return { total, success, failed, pending };
    }

    function updateCanvasGlobalGenerationStatus() {
        const wrap = els.aiGenWrap || byId('status-ai-gen-wrap');
        const badgesContainer = els.aiGenBadges || byId('status-ai-gen-badges');
        if (!wrap || !badgesContainer) return;

        const globalStats = getCanvasGlobalGenerationStats();
        
        // 只要有正在生成的 pending 或活跃统计时展示
        if (globalStats.pending > 0 || (globalStats.total > 0 && (globalStats.success > 0 || globalStats.failed > 0))) {
            const sig = `${globalStats.success}_${globalStats.failed}_${globalStats.pending}_${globalStats.total}`;
            if (window._lastGlobalBadgeSig !== sig || !badgesContainer.firstElementChild) {
                window._lastGlobalBadgeSig = sig;
                badgesContainer.innerHTML = typeof window.renderAIGenerationBadgesHtml === 'function'
                    ? window.renderAIGenerationBadgesHtml(globalStats, { alwaysShow: true, showZero: false })
                    : '';
            }
            if (wrap.style.display !== '') {
                wrap.style.display = '';
            }
            return;
        }
        
        window._lastGlobalBadgeSig = '';
        if (wrap.style.display !== 'none') {
            wrap.style.display = 'none';
        }
    }

    function updateCanvasThumbnailStatus() {
        const wrap = els.thumbLoadingWrap || byId('status-thumb-loading-wrap');
        const textEl = els.thumbLoading || byId('status-thumb-loading');
        const badge = els.thumbBadge || byId('status-thumb-loading-badge');
        const iconSlot = els.thumbIconSlot || badge?.querySelector('.thumb-badge-icon-slot');
        const floatingToast = els.floatingThumbToast || byId('canvas-floating-thumb-toast');
        const floatingText = els.floatingThumbText || byId('floating-thumb-text');
        const floatingIconSlot = els.floatingThumbIconSlot || floatingToast?.querySelector('.floating-thumb-icon-slot');

        if (!wrap || !textEl) return;

        const count = typeof getCanvasThumbnailLoadingCount === 'function' ? getCanvasThumbnailLoadingCount() : 0;

        // 正在生成中
        if (count > 0) {
            if (thumbReadyTimer) {
                clearTimeout(thumbReadyTimer);
                thumbReadyTimer = null;
            }
            if (thumbFadeCleanupTimer) {
                clearTimeout(thumbFadeCleanupTimer);
                thumbFadeCleanupTimer = null;
            }

            if (lastThumbCount === 0 || count > thumbPeakCount) {
                thumbPeakCount = Math.max(thumbPeakCount, count);
            }

            // 信息栏胶囊徽章（文案去重，徽标内部清晰展示状态与剩余数）
            wrap.style.display = '';
            if (badge) {
                badge.className = 'status-thumb-badge stat-pending';
                badge.title = `后台正在生成节点缩略图（剩余 ${count} 项）`;
            }
            if (iconSlot && !iconSlot.querySelector('.spin-subtle')) {
                iconSlot.innerHTML = THUMB_ICON_SPINNER;
            }
            textEl.textContent = `生成中 (${count})`;

            // 顶部全局浮动药丸（当缩略图批次较多或从打开文件触发时，呈现醒目且不遮挡操作的感知）
            if (floatingToast && thumbPeakCount >= 2) {
                floatingToast.style.display = 'inline-flex';
                floatingToast.className = 'canvas-floating-thumb-pill show';
                if (floatingIconSlot && !floatingIconSlot.querySelector('.spin-subtle')) {
                    floatingIconSlot.innerHTML = THUMB_ICON_SPINNER;
                }
                if (floatingText) {
                    floatingText.textContent = `正在生成缩略图 (${count}/${thumbPeakCount})`;
                }
            }

            lastThumbCount = count;
            return;
        }

        // 刚从活跃生成变为 0：触发完成态安心反馈
        if (lastThumbCount > 0) {
            lastThumbCount = 0;
            if (thumbReadyTimer) clearTimeout(thumbReadyTimer);
            if (thumbFadeCleanupTimer) clearTimeout(thumbFadeCleanupTimer);

            // 信息栏徽章转为翠绿「已就绪」
            if (badge) {
                badge.className = 'status-thumb-badge stat-ready';
                badge.title = '节点缩略图已全部就绪';
            }
            if (iconSlot) {
                iconSlot.innerHTML = THUMB_ICON_READY;
            }
            textEl.textContent = '已就绪';

            // 浮动药丸转为就绪反馈
            if (floatingToast && floatingToast.classList.contains('show')) {
                floatingToast.classList.add('stat-ready');
                if (floatingIconSlot) {
                    floatingIconSlot.innerHTML = THUMB_ICON_READY;
                }
                if (floatingText) {
                    floatingText.textContent = '缩略图全部就绪';
                }
            }

            // 持续展示 1.2 秒后平滑淡出退场
            thumbReadyTimer = setTimeout(() => {
                if (badge) badge.classList.add('fading-out');
                if (floatingToast) floatingToast.classList.add('fading-out');

                thumbFadeCleanupTimer = setTimeout(() => {
                    wrap.style.display = 'none';
                    if (badge) badge.className = 'status-thumb-badge stat-pending';
                    if (floatingToast) {
                        floatingToast.style.display = 'none';
                        floatingToast.className = 'canvas-floating-thumb-pill';
                    }
                    thumbPeakCount = 0;
                    thumbReadyTimer = null;
                    thumbFadeCleanupTimer = null;
                }, 260);
            }, 1200);

            return;
        }

        // 如果未处于就绪过渡且 count 为 0，确保彻底隐藏
        if (!thumbReadyTimer && wrap.style.display !== 'none') {
            wrap.style.display = 'none';
            if (floatingToast && floatingToast.style.display !== 'none') {
                floatingToast.style.display = 'none';
            }
        }
    }

    function updateCanvasStatus() {
        if (!els.bar) return;
        const nodeCount = Array.isArray(state.nodes) ? state.nodes.length : 0;
        const selectedCount = state.selectedNodes ? state.selectedNodes.size : 0;
        if (els.totalNodes) els.totalNodes.textContent = String(nodeCount);
        if (els.selected) els.selected.textContent = String(selectedCount);
        if (els.memory) els.memory.textContent = getMemoryText();
        if (els.fileSize) els.fileSize.textContent = formatBytes(getActiveFileSize());
        if (els.storageSize) els.storageSize.textContent = getStorageText();

        updateGenStatsUI();
        updateCanvasThumbnailStatus();
        updateCanvasGlobalGenerationStatus();
    }

    function isStatusCollapsed() {
        const bar = els.bar || byId('status-bar');
        return !bar || bar.classList.contains('collapsed');
    }

    function shouldRunFpsMeter() {
        if (document.hidden || !els.fps || !els.fps.isConnected) return false;
        if (isStatusCollapsed() && els.fps.closest('.status-extra')) return false;
        return true;
    }

    function startFpsMeter() {
        if (isFpsRunning) return;
        if (!shouldRunFpsMeter()) return;
        isFpsRunning = true;
        fpsFrames = 0;
        fpsLast = performance.now();
        fpsRafId = requestAnimationFrame(tickFps);
    }

    function stopFpsMeter() {
        isFpsRunning = false;
        if (fpsRafId) {
            cancelAnimationFrame(fpsRafId);
            fpsRafId = null;
        }
    }

    function isCanvasInteractingForStatus() {
        const mode = window.state?.interaction?.mode;
        if (mode === 'panning' || mode === 'dragging_node' || mode === 'resizing' || mode === 'pinching') {
            return true;
        }
        const vp = window.viewport || byId('canvas-viewport');
        if (!vp) return false;
        return vp.classList.contains('is-panning')
            || vp.classList.contains('is-zooming')
            || vp.classList.contains('is-dragging-node');
    }

    function startStatusTimer() {
        if (statusTimer) return;
        statusTimer = setInterval(() => {
            if (document.hidden || isCanvasInteractingForStatus()) return;
            updateCanvasStatus();
        }, 1000);
    }

    function stopStatusTimer() {
        if (statusTimer) {
            clearInterval(statusTimer);
            statusTimer = null;
        }
    }

    function setStatusCollapsed(collapsed, options = {}) {
        const bar = els.bar || byId('status-bar');
        if (!bar) return;
        const nextCollapsed = !!collapsed;
        const wasCollapsed = bar.classList.contains('collapsed');
        bar.classList.toggle('collapsed', nextCollapsed);
        if (options.persist !== false) {
            const prev = localStorage.getItem(collapsedKey);
            const nextStr = String(nextCollapsed);
            if (wasCollapsed !== nextCollapsed || prev !== nextStr) {
                localStorage.setItem(collapsedKey, nextStr);
                if (prev !== nextStr) window.scheduleGDriveAutoBackup?.();
            }
        }
        window.applyDockCustomizerBarIcons?.();

        if (nextCollapsed) {
            if (!shouldRunFpsMeter()) stopFpsMeter();
        } else {
            startFpsMeter();
            updateCanvasStatus();
        }
    }

    function toggleCanvasStatusBar() {
        const bar = els.bar || byId('status-bar');
        if (!bar) return;
        setStatusCollapsed(!bar.classList.contains('collapsed'));
    }

    function tickFps(now) {
        if (!isFpsRunning || !shouldRunFpsMeter()) {
            stopFpsMeter();
            return;
        }
        fpsFrames++;
        if (now - fpsLast >= 500) {
            const fps = Math.round((fpsFrames * 1000) / Math.max(1, now - fpsLast));
            if (els.fps) els.fps.textContent = String(fps);
            fpsFrames = 0;
            fpsLast = now;
        }
        fpsRafId = requestAnimationFrame(tickFps);
    }

    const BALANCE_NORMAL_INTERVAL = 3600000; // 正常轮询周期：1 小时 (60 分钟)
    const BALANCE_RETRY_INTERVAL = 60000;   // 失败重试间隔：1 分钟 (10 分钟内重试 10 次)
    const BALANCE_MAX_RETRIES = 10;         // 连续失败最大重试次数：10 次

    let userBalanceFetching = false;
    let balanceRetryCount = 0;
    let balanceScheduleTimer = null;

    function clearBalanceScheduleTimer() {
        if (balanceScheduleTimer) {
            clearTimeout(balanceScheduleTimer);
            balanceScheduleTimer = null;
        }
    }

    function scheduleNextBalanceFetch(delayMs) {
        clearBalanceScheduleTimer();
        balanceScheduleTimer = setTimeout(() => {
            balanceScheduleTimer = null;
            fetchUserBalance(false);
        }, delayMs);
    }

    function getNewApiUserId() {
        return window.aiConfig?.newApiUserId || '';
    }

    function getNewApiSystemToken() {
        return window.aiConfig?.newApiSystemToken || '';
    }

    async function promptSetNewApiConfig() {
        if (!syncConfiguration()) return;
        const revision = configRevision;
        const service = serviceTarget(aiConfig.baseUrl, aiConfig.apiType);
        const currentId = getNewApiUserId();
        const currentToken = getNewApiSystemToken();

        const inputId = window.prompt('【步骤 1/2】请输入平台用户ID（在个人中心查看，对应 New-API-User）：', currentId);
        if (inputId === null || !await configurationUnchangedAfterDialog(revision)) return;
        const nextId = inputId.trim();

        const inputToken = window.prompt('【步骤 2/2】请输入系统令牌（在个人中心「系统令牌」页面生成，对应 Authorization Bearer Token）：', currentToken);
        if (inputToken === null || !await configurationUnchangedAfterDialog(revision)) return;
        if (service !== serviceTarget(aiConfig.baseUrl, aiConfig.apiType) ||
            currentId !== getNewApiUserId() || currentToken !== getNewApiSystemToken()) return;
        const nextToken = inputToken.trim();
        try {
            writeConfigurationKeys(new Map([
                ['sys_new_api_user_id', nextId],
                ['sys_new_api_system_token', nextToken]
            ]));
        } catch (error) {
            window.showToast?.(error.message);
            return;
        }

        if (window.aiConfig) {
            window.aiConfig.newApiUserId = nextId;
            window.aiConfig.newApiSystemToken = nextToken;
        }

        const idInput = byId('cfg-new-api-user-id');
        if (idInput) idInput.value = nextId;
        const tokenInput = byId('cfg-new-api-system-token');
        if (tokenInput) tokenInput.value = nextToken;

        if (nextId && nextToken) {
            if (typeof window.showToast === 'function') window.showToast(`已更新用户ID与系统令牌`);
            fetchUserBalance(true);
        } else if (nextId || nextToken) {
            if (typeof window.showToast === 'function') window.showToast('提醒：仍有未填项（需同时填写用户ID与系统令牌）');
            updateBalanceUI('未配置', '未配置完整的用户ID和系统令牌，双击或点击配置');
        } else {
            if (typeof window.showToast === 'function') window.showToast('已清空用户ID与系统令牌');
            updateBalanceUI('未配置', '未配置用户ID和系统令牌，双击或点击配置');
        }
    }

    function updateBalanceUI(valueText, titleText = '') {
        lastBalanceText = valueText;
        const hasConfig = getNewApiUserId() && getNewApiSystemToken();
        const nextTitle = titleText || (hasConfig ? `用户ID: ${getNewApiUserId()} (点击刷新，双击修改配置)` : '未配置用户ID或系统令牌，双击或点击配置');
        lastBalanceTitle = nextTitle;
        if (els.userBalance) els.userBalance.textContent = valueText;
        if (els.userBalanceWrap) {
            els.userBalanceWrap.title = nextTitle;
        }
    }

    async function fetchUserBalance(showToastNotice = false) {
        if (!syncConfiguration()) return;
        if (showToastNotice) {
            balanceRetryCount = 0;
            clearBalanceScheduleTimer();
        }

        const userId = getNewApiUserId();
        const systemToken = getNewApiSystemToken();
        if (!userId || !systemToken) {
            updateBalanceUI('未配置', '未配置完整用户ID或系统令牌，双击或点击配置');
            balanceRetryCount = 0;
            clearBalanceScheduleTimer();
            return null;
        }

        if (userBalanceFetching) return null;
        userBalanceFetching = true;
        updateBalanceUI('查询中...', `正在向平台查询用户ID (${userId}) 的余额...`);

        try {
            const rawBaseUrl = (window.aiConfig && window.aiConfig.baseUrl) || '';
            if (!rawBaseUrl.trim()) {
                updateBalanceUI('未配置', '未配置 API 地址，无法查询余额');
                balanceRetryCount = 0;
                clearBalanceScheduleTimer();
                userBalanceFetching = false;
                return null;
            }

            const base = typeof stripComflyApiPath === 'function'
                ? stripComflyApiPath(rawBaseUrl)
                : (() => {
                    let u = rawBaseUrl.trim();
                    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
                    return u.replace(/\/v1\/?$/, '').replace(/\/$/, '');
                })();

            const endpoint = `${base}/api/user/self`;

            const headers = {
                'Accept': 'application/json',
                'New-API-User': userId,
                'Authorization': `Bearer ${systemToken.trim()}`
            };

            let json;
            if (window.nativeBridge && window.nativeBridge.isAvailable && window.nativeBridge.isAvailable()) {
                const nativeRes = await window.nativeBridge.request('httpRequest', {
                    url: endpoint,
                    method: 'GET',
                    headers: headers,
                    body: '',
                    timeoutMs: 15000
                }, { timeoutMs: 20000 });
                const status = Number(nativeRes?.status || 0);
                const ok = nativeRes?.ok !== undefined ? !!nativeRes.ok : (status >= 200 && status < 300);
                if (!ok) {
                    throw new Error(`HTTP ${status} ${nativeRes?.bodyText || ''}`);
                }
                json = JSON.parse(nativeRes?.bodyText || '{}');
            } else {
                let response;
                try {
                    response = await fetch(endpoint, {
                        method: 'GET',
                        headers: headers
                    });
                } catch (fetchErr) {
                    if (fetchErr.name === 'TypeError' || (fetchErr.message && fetchErr.message.includes('Failed to fetch'))) {
                        throw new Error('网页预览模式不支持余额查询(CORS限制)，请在打包后的 exe 中使用');
                    }
                    throw fetchErr;
                }
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status} ${response.statusText}`);
                }
                json = await response.json();
            }
            const data = (json && typeof json.data === 'object' && json.data !== null) ? json.data : json;

            let balanceStr = '--';
            if (data) {
                if (typeof data.quota === 'number') {
                    const usd = (data.quota / 500000).toFixed(2);
                    balanceStr = `$${usd}`;
                } else if (typeof data.balance === 'number') {
                    balanceStr = `￥${data.balance.toFixed(2)}`;
                } else if (typeof data.quota_usd === 'number') {
                    balanceStr = `$${data.quota_usd.toFixed(2)}`;
                } else if (typeof data.money === 'number') {
                    balanceStr = `￥${data.money.toFixed(2)}`;
                } else if (data.quota !== undefined && data.quota !== null) {
                    balanceStr = String(data.quota);
                }
            }

            const nowTime = new Date().toLocaleTimeString();
            const tooltip = `用户ID: ${userId} | 余额: ${balanceStr} | 刷新时间: ${nowTime} (点击刷新，双击修改配置)`;
            updateBalanceUI(balanceStr, tooltip);

            // 查询成功，清空重试计数并安排常规 1 小时轮询
            balanceRetryCount = 0;
            scheduleNextBalanceFetch(BALANCE_NORMAL_INTERVAL);

            if (showToastNotice && typeof window.showToast === 'function') {
                window.showToast(`用户余额刷新成功：${balanceStr}`);
            }
            return balanceStr;
        } catch (err) {
            console.error('获取用户余额失败:', err);
            let userMsg = err.message || String(err);
            if (userMsg.includes('Failed to fetch')) {
                userMsg = '网络或跨域(CORS)请求被阻断';
            }

            // 失败重试策略：10分钟内重试10次（每60秒1次），全部失败后按常规1小时轮询重试
            if (balanceRetryCount < BALANCE_MAX_RETRIES) {
                balanceRetryCount++;
                const retryTip = `查询用户余额出错: ${userMsg} (将在 1 分钟后自动重试 [第 ${balanceRetryCount}/${BALANCE_MAX_RETRIES} 次]，点击可立即重试)`;
                updateBalanceUI('查询失败', retryTip);
                scheduleNextBalanceFetch(BALANCE_RETRY_INTERVAL);
            } else {
                balanceRetryCount = 0;
                const fallbackTip = `查询用户余额出错: ${userMsg} (已连续重试 ${BALANCE_MAX_RETRIES} 次均失败，将在 1 小时后按常规周期重试，点击可立即重试)`;
                updateBalanceUI('查询失败', fallbackTip);
                scheduleNextBalanceFetch(BALANCE_NORMAL_INTERVAL);
            }

            if (showToastNotice && typeof window.showToast === 'function') {
                window.showToast(`查询余额失败: ${userMsg}`);
            }
            return null;
        } finally {
            userBalanceFetching = false;
        }
    }

    function showSelectionMenu(screenX, screenY) {
        const menu = els.selectionMenu || byId('selection-context-menu');
        if (!menu) return;

        if (typeof hideMenu === 'function') hideMenu();
        if (typeof hideImgMenu === 'function') hideImgMenu();

        const selectedCount = state.selectedNodes ? state.selectedNodes.size : 0;
        const hasClipboardData = typeof hasCanvasNodesClipboardData === 'function' ? hasCanvasNodesClipboardData() : false;

        const copyTextEl = document.getElementById('selection-menu-copy-text');
        const pasteTextEl = document.getElementById('selection-menu-paste-text');
        const copyItem = menu.querySelector('[data-action="copy-nodes"]');
        const pasteItem = menu.querySelector('[data-action="paste-nodes"]');

        if (copyTextEl) {
            copyTextEl.textContent = selectedCount > 0 ? `复制选中节点 (${selectedCount})` : '复制选中节点';
        }
        if (copyItem) {
            copyItem.classList.toggle('disabled', selectedCount === 0);
            copyItem.title = selectedCount === 0 ? '画布中未选中任何节点' : '';
        }
        if (pasteItem) {
            pasteItem.classList.toggle('disabled', !hasClipboardData);
            pasteItem.title = !hasClipboardData ? '剪贴板暂无节点数据' : '';
        }

        menu.style.display = 'block';
        const menuW = menu.offsetWidth || 160;
        const menuH = menu.offsetHeight || 90;
        const x = Math.max(8, Math.min(screenX, window.innerWidth - menuW - 8));
        const y = Math.max(8, Math.min(screenY, window.innerHeight - menuH - 8));
        menu.style.left = x + 'px';
        menu.style.top = y + 'px';
    }

    function hideSelectionMenu() {
        const menu = els.selectionMenu || byId('selection-context-menu');
        if (menu) menu.style.display = 'none';
    }

    function cacheStatusDomRefs() {
        els.bar = byId('status-bar');
        els.toggle = byId('status-collapse-toggle');
        els.zoom = byId('status-zoom');
        els.selectedWrap = byId('status-selected-wrap');
        els.selected = byId('status-selected');
        els.selectionMenu = byId('selection-context-menu');
        els.genStatsPopover = byId('status-gen-stats-popover');
        els.totalNodes = byId('status-total-nodes');
        els.aiGenWrap = byId('status-ai-gen-wrap');
        els.aiGenBadges = byId('status-ai-gen-badges');
        els.fps = byId('status-fps');
        els.thumbLoadingWrap = byId('status-thumb-loading-wrap');
        els.thumbLoading = byId('status-thumb-loading');
        els.thumbBadge = byId('status-thumb-loading-badge');
        els.thumbIconSlot = els.thumbBadge?.querySelector('.thumb-badge-icon-slot');
        els.floatingThumbToast = byId('canvas-floating-thumb-toast');
        els.floatingThumbText = byId('floating-thumb-text');
        els.floatingThumbIconSlot = els.floatingThumbToast?.querySelector('.floating-thumb-icon-slot');
        els.memory = byId('status-memory');
        els.fileSize = byId('status-file-size');
        els.storageWrap = byId('status-storage-wrap');
        els.storageSize = byId('status-storage-size');
        els.todayCountWrap = byId('status-today-count-wrap');
        els.todayCount = byId('status-today-count');
        els.todayCostWrap = byId('status-today-cost-wrap');
        els.todayCost = byId('status-today-cost');
        els.userBalanceWrap = byId('status-user-balance-wrap');
        els.userBalance = byId('status-user-balance');
    }

    function refreshCanvasStatusBarDOM() {
        cacheStatusDomRefs();
        window._lastGlobalBadgeSig = '';
        if (els.zoom && window.state) {
            els.zoom.textContent = `${Math.round((Number(window.state.zoom) || 1) * 100)}%`;
        }
        updateBalanceUI(lastBalanceText, lastBalanceTitle);
        updateCanvasStatus();
        if (shouldRunFpsMeter()) {
            startFpsMeter();
        } else {
            stopFpsMeter();
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        cacheStatusDomRefs();

        if (els.floatingThumbToast) {
            els.floatingThumbToast.addEventListener('click', () => {
                els.floatingThumbToast.classList.add('fading-out');
                setTimeout(() => {
                    els.floatingThumbToast.style.display = 'none';
                    els.floatingThumbToast.className = 'canvas-floating-thumb-pill';
                }, 200);
            });
        }

        if (els.bar) {
            setStatusCollapsed(localStorage.getItem(collapsedKey) === 'true');

            els.bar.addEventListener('click', (e) => {
                if (e.target.closest('[data-dock-drag-kind]')) return;

                if (e.target.closest('#status-collapse-toggle')) {
                    e.stopPropagation();
                    toggleCanvasStatusBar();
                    return;
                }

                if (e.target.closest('[data-open-status-customizer]')) {
                    e.stopPropagation();
                    window.openDockCustomizer?.('statusBar');
                    return;
                }

                const selectedWrap = e.target.closest('#status-selected-wrap');
                if (selectedWrap) {
                    e.stopPropagation();
                    closeGenStatsPopover();
                    const rect = selectedWrap.getBoundingClientRect();
                    showSelectionMenu(rect.left, rect.bottom + 6);
                    return;
                }

                const statsTrigger = e.target.closest('#status-today-count-wrap, #status-today-cost-wrap');
                if (statsTrigger) {
                    e.stopPropagation();
                    openGenStatsPopover(statsTrigger);
                    return;
                }

                if (e.target.closest('#status-storage-wrap')) {
                    e.stopPropagation();
                    closeGenStatsPopover();
                    if (typeof window.openModal === 'function') {
                        window.openModal('settings-modal');
                    }
                    if (typeof window.switchSettingsTab === 'function') {
                        window.switchSettingsTab('storage');
                    }
                    setTimeout(() => {
                        const card = byId('storage-overview-card');
                        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }, 100);
                    return;
                }

                if (e.target.closest('#status-user-balance-wrap')) {
                    e.stopPropagation();
                    closeGenStatsPopover();
                    if (balanceClickTimer) clearTimeout(balanceClickTimer);
                    balanceClickTimer = setTimeout(() => {
                        balanceClickTimer = null;
                        const hasConfig = getNewApiUserId() && getNewApiSystemToken();
                        if (!hasConfig) {
                            promptSetNewApiConfig();
                        } else {
                            fetchUserBalance(true);
                        }
                    }, 250);
                }
            });

            els.bar.addEventListener('dblclick', (e) => {
                if (!e.target.closest('#status-user-balance-wrap')) return;
                e.stopPropagation();
                if (balanceClickTimer) {
                    clearTimeout(balanceClickTimer);
                    balanceClickTimer = null;
                }
                promptSetNewApiConfig();
            });

            els.bar.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.target.closest('#status-selected-wrap')) {
                    closeGenStatsPopover();
                    showSelectionMenu(e.clientX, e.clientY);
                    return;
                }
                hideSelectionMenu();
                closeGenStatsPopover();
                window.openDockCustomizer?.('statusBar');
            });
        }

        if (els.selectionMenu) {
            els.selectionMenu.addEventListener('click', (e) => {
                const item = e.target.closest('.menu-item');
                if (!item || item.classList.contains('disabled')) return;
                hideSelectionMenu();
                const action = item.dataset.action;
                if (action === 'copy-nodes') {
                    if (typeof window.copySelectedNodesPackage === 'function') {
                        window.copySelectedNodesPackage();
                    }
                } else if (action === 'paste-nodes') {
                    if (typeof window.pasteNodesPackage === 'function') {
                        window.pasteNodesPackage();
                    }
                }
            });
        }

        if (els.genStatsPopover) {
            els.genStatsPopover.addEventListener('click', async (e) => {
                const actionBtn = e.target.closest('[data-stats-action]');
                if (!actionBtn) return;
                e.stopPropagation();
                const action = actionBtn.dataset.statsAction;
                if (action === 'reset-today') {
                    const ok = typeof window.showCustomConfirm === 'function'
                        ? await window.showCustomConfirm('确定要清零今日生图数量与今日花费吗？（历史累计将保留）', '清零今日统计')
                        : window.confirm('确定要清零今日生图数量与今日花费吗？');
                    if (ok && await resetGenStats('today') === false) window.showToast?.('统计清零失败，已保留原记录', 'warning');
                } else if (action === 'reset-all') {
                    const ok = typeof window.showCustomConfirm === 'function'
                        ? await window.showCustomConfirm('确定要重置今日与历史累计的全部生图统计吗？此操作不可撤销。', '重置全部统计')
                        : window.confirm('确定要重置今日与历史累计的全部生图统计吗？');
                    if (ok && await resetGenStats('all') === false) window.showToast?.('统计重置失败，已保留原记录', 'warning');
                }
            });
        }

        document.addEventListener('pointerdown', (e) => {
            if (els.selectionMenu && els.selectionMenu.style.display !== 'none' && !e.target.closest('#selection-context-menu') && !e.target.closest('#status-selected-wrap')) {
                hideSelectionMenu();
            }
            if (els.genStatsPopover && els.genStatsPopover.classList.contains('show') && !e.target.closest('#status-gen-stats-popover') && !e.target.closest('#status-today-count-wrap') && !e.target.closest('#status-today-cost-wrap')) {
                closeGenStatsPopover();
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && els.genStatsPopover && els.genStatsPopover.classList.contains('show')) {
                closeGenStatsPopover();
            }
        });

        refreshCanvasStatusBarDOM();
        startStatusTimer();

        function handleVisibility() {
            if (document.hidden) {
                stopFpsMeter();
                stopStatusTimer();
            } else {
                updateCanvasStatus();
                startStatusTimer();
                if (shouldRunFpsMeter()) {
                    startFpsMeter();
                }
            }
        }
        document.addEventListener('visibilitychange', handleVisibility);
        window.addEventListener('canvas-visibility-change', handleVisibility);

        // 首次加载查询余额（内部自动按成功/失败调度下一次常规轮询或错误重试）
        fetchUserBalance(false);

        window.addEventListener('canvas-storage-updated', (e) => {
            if (els.storageSize && e.detail?.formattedTotal) {
                els.storageSize.textContent = e.detail.formattedTotal;
            }
        });

        // 首次加载异步查询存储大小
        setTimeout(() => {
            if (typeof window.calculateCanvasStorageMetrics === 'function') {
                window.calculateCanvasStorageMetrics().then(m => {
                    if (els.storageSize && m?.formattedTotal) {
                        els.storageSize.textContent = m.formattedTotal;
                    }
                }).catch(() => {});
            }
        }, 1500);
    });

    window.updateCanvasStatus = updateCanvasStatus;
    window.refreshCanvasStatusBarDOM = refreshCanvasStatusBarDOM;
    window.recordSuccessfulImageGeneration = recordSuccessfulImageGeneration;
    window.getCanvasGenStats = () => ({ ...loadGenStats() });
    window.resetCanvasGenStats = resetGenStats;
    window.getCanvasGlobalGenerationStats = getCanvasGlobalGenerationStats;
    window.updateCanvasGlobalGenerationStatus = updateCanvasGlobalGenerationStatus;
    window.formatCanvasStatusBytes = formatBytes;
    window.setCanvasStatusCollapsed = setStatusCollapsed;
    window.toggleCanvasStatusBar = toggleCanvasStatusBar;
    window.showSelectionMenu = showSelectionMenu;
    window.hideSelectionMenu = hideSelectionMenu;
    window.fetchUserBalance = fetchUserBalance;
    window.promptSetNewApiConfig = promptSetNewApiConfig;
    window.promptSetNewApiUserId = promptSetNewApiConfig;
})();
