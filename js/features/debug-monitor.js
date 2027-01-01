// === 辉夜姬.Canvas - 增强版调试与性能监控器 (Debug & Performance Monitor) ===
(function initDebugMonitor() {
    const SAMPLE_INTERVAL = 1000;
    const MAX_LOGS = 1200;
    const MAX_RECENT_TASKS = 30;
    const SLOW_COST_MS = 16;
    const HEARTBEAT_STALL_MS = 100;

    const SVG_ICONS = {
        grip: '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="9" cy="5" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="19" r="1"/></svg>',
        overview: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>',
        tasks: '<svg class="svg-icon" viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
        logs: '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
        assets: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>',
        lightbulb: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>',
        clock: '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
        image: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
        check: '<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>',
        alert: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
        animtest: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M12 2v4m0 12v4M4.93 4.93l2.83 2.83m8.48 8.48 2.83 2.83M2 12h4m12 0h4M4.93 19.07l2.83-2.83m8.48-8.48 2.83-2.83"/></svg>',
        sparkles: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>',
        trash: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>'
    };

    const stateRef = {
        enabled: false,
        minimized: false,
        currentTab: 'overview', // 'overview' | 'tasks' | 'logs' | 'assets' | 'animtest'
        logFilter: 'all',       // 'all' | 'longtask' | 'perf' | 'error' | 'native'
        panel: null,
        head: null,
        body: null,
        logList: null,
        banner: null,
        sampleTimer: null,
        nativeTimer: null,
        watchdogTimer: null,
        rafId: null,
        lastFrameTs: 0,
        frameCount: 0,
        fps: 0,
        minFps: 60,
        droppedFrames: 0,
        lastWatchdogTs: performance.now(),
        nativeStats: null,
        logs: [],
        droppedLogs: 0,
        activeTasks: new Map(),
        recentTasks: [],
        taskCounter: 0,
        metrics: Object.create(null),
        counters: {
            longTasks: 0,
            errors: 0,
            nativeRequests: 0,
            nativeFailures: 0,
            generationEvents: 0,
            stalls: 0
        },
        original: {},
        longTaskObserver: null
    };

    // === 160Hz 流畅度与输入采样自测探针 (零侵入环形缓冲) ===
    const HZ_DT_RING_LEN = 120;
    const hzProbe = {
        listenersInstalled: false,
        rawSupported: typeof window !== 'undefined' && ('onpointerrawupdate' in window),
        prevRafTs: 0,
        rafDtRing: new Float32Array(HZ_DT_RING_LEN),
        rafDtPos: 0,
        rafDtCount: 0,
        rafP95Ms: 0,
        rafMaxMs: 0,

        currX: 0,
        currY: 0,
        hasCoord: false,
        prevFrameX: 0,
        prevFrameY: 0,
        prevFrameHasCoord: false,
        lastMoveTs: 0,

        winStartTs: 0,
        winFrames: 0,
        winActiveFrames: 0,
        winZeroFrames: 0,
        winMouseEvents: 0,
        winPointerEvents: 0,
        winCoalescedEvents: 0,
        winRawEvents: 0,
        winSteps: [],
        recentDeltas: [],
        lastScene: '待测',

        lastSnapshot: null,

        sliderActive: false,
        sliderStageEl: null,
        sliderCardEl: null,
        sliderRafId: null,
        sliderStartTs: 0,
        sliderTravelPx: 540
    };

    function resetHzProbeWindow(nowTs) {
        hzProbe.winStartTs = nowTs || performance.now();
        hzProbe.winFrames = 0;
        hzProbe.winActiveFrames = 0;
        hzProbe.winZeroFrames = 0;
        hzProbe.winMouseEvents = 0;
        hzProbe.winPointerEvents = 0;
        hzProbe.winCoalescedEvents = 0;
        hzProbe.winRawEvents = 0;
        hzProbe.winSteps.length = 0;
    }

    function resetHzProbeSnapshot() {
        hzProbe.lastSnapshot = null;
        hzProbe.recentDeltas = [];
        hzProbe.prevFrameHasCoord = false;
        resetHzProbeWindow(performance.now());
    }

    function onHzProbeMouseMove(e) {
        hzProbe.currX = e.clientX;
        hzProbe.currY = e.clientY;
        hzProbe.hasCoord = true;
        hzProbe.lastMoveTs = performance.now();
        hzProbe.winMouseEvents++;
    }

    function onHzProbePointerMove(e) {
        hzProbe.winPointerEvents++;
        let coalescedCount = 1;
        if (typeof e.getCoalescedEvents === 'function') {
            try {
                const list = e.getCoalescedEvents();
                if (list && list.length > 0) coalescedCount = list.length;
            } catch (_) {}
        }
        hzProbe.winCoalescedEvents += coalescedCount;
    }

    function onHzProbePointerRawUpdate() {
        hzProbe.rawSupported = true;
        hzProbe.winRawEvents++;
    }

    function installHzProbeListeners() {
        if (hzProbe.listenersInstalled) return;
        hzProbe.listenersInstalled = true;
        resetHzProbeWindow(performance.now());
        window.addEventListener('mousemove', onHzProbeMouseMove, { passive: true, capture: true });
        window.addEventListener('pointermove', onHzProbePointerMove, { passive: true, capture: true });
        window.addEventListener('pointerrawupdate', onHzProbePointerRawUpdate, { passive: true, capture: true });
    }

    function removeHzProbeListeners() {
        if (!hzProbe.listenersInstalled) return;
        hzProbe.listenersInstalled = false;
        window.removeEventListener('mousemove', onHzProbeMouseMove, { capture: true });
        window.removeEventListener('pointermove', onHzProbePointerMove, { capture: true });
        window.removeEventListener('pointerrawupdate', onHzProbePointerRawUpdate, { capture: true });
    }

    function computeRafDtStats() {
        const n = Math.min(hzProbe.rafDtCount, HZ_DT_RING_LEN);
        if (n <= 0) {
            hzProbe.rafP95Ms = 0;
            hzProbe.rafMaxMs = 0;
            return;
        }
        const sorted = Array.from(hzProbe.rafDtRing.subarray(0, n)).sort((a, b) => a - b);
        const p95Idx = Math.min(n - 1, Math.floor(n * 0.95));
        hzProbe.rafP95Ms = sorted[p95Idx];
        hzProbe.rafMaxMs = sorted[n - 1];
    }

    function sampleHzProbeFrame(ts) {
        if (hzProbe.prevRafTs > 0) {
            const dt = ts - hzProbe.prevRafTs;
            if (dt > 0 && dt < 250) {
                hzProbe.rafDtRing[hzProbe.rafDtPos] = dt;
                hzProbe.rafDtPos = (hzProbe.rafDtPos + 1) % HZ_DT_RING_LEN;
                if (hzProbe.rafDtCount < HZ_DT_RING_LEN) hzProbe.rafDtCount++;
            }
        }
        hzProbe.prevRafTs = ts;
        if (!hzProbe.winStartTs) resetHzProbeWindow(ts);
        hzProbe.winFrames++;

        const mode = window.state?.interaction?.mode;
        const isDraggingOrPanning = mode === 'dragging_node' || mode === 'panning';
        const isMoving = isDraggingOrPanning || (hzProbe.hasCoord && (ts - hzProbe.lastMoveTs) < 80);

        if (isMoving && hzProbe.hasCoord) {
            hzProbe.lastScene = mode === 'dragging_node'
                ? '拖拽节点'
                : (mode === 'panning' ? '平移画布' : '移动鼠标');

            if (hzProbe.prevFrameHasCoord) {
                const stepPx = Math.hypot(hzProbe.currX - hzProbe.prevFrameX, hzProbe.currY - hzProbe.prevFrameY);
                hzProbe.winActiveFrames++;
                if (stepPx < 0.01) hzProbe.winZeroFrames++;
                hzProbe.winSteps.push(stepPx);
                hzProbe.recentDeltas.push(Math.round(stepPx));
                if (hzProbe.recentDeltas.length > 20) hzProbe.recentDeltas.shift();
            }
            hzProbe.prevFrameX = hzProbe.currX;
            hzProbe.prevFrameY = hzProbe.currY;
            hzProbe.prevFrameHasCoord = true;
        } else {
            hzProbe.prevFrameHasCoord = false;
        }

        const winElapsedMs = ts - hzProbe.winStartTs;
        if ((hzProbe.winActiveFrames >= 24 && winElapsedMs >= 250) || winElapsedMs >= 600) {
            const hasLockedCanvasSnapshot = !!(hzProbe.lastSnapshot && (hzProbe.lastSnapshot.scene === '拖拽节点' || hzProbe.lastSnapshot.scene === '平移画布'));
            const canOverwriteSnapshot = !hasLockedCanvasSnapshot || hzProbe.lastScene === '拖拽节点' || hzProbe.lastScene === '平移画布';
            if (hzProbe.winActiveFrames >= 12 && winElapsedMs >= 180 && canOverwriteSnapshot) {
                computeRafDtStats();
                const sec = winElapsedMs / 1000;
                const rafFps = hzProbe.winFrames / sec;
                const mouseHz = hzProbe.winMouseEvents / sec;
                const pointerHz = hzProbe.winPointerEvents / sec;
                const coalescedHz = hzProbe.winCoalescedEvents / sec;
                const rawHz = hzProbe.winRawEvents / sec;
                const zeroRatioPct = (hzProbe.winZeroFrames / Math.max(1, hzProbe.winActiveFrames)) * 100;

                const nonZeroSteps = hzProbe.winSteps.filter(v => v >= 0.01);
                let jitterCvPct = 0;
                if (nonZeroSteps.length >= 4) {
                    const mean = nonZeroSteps.reduce((sum, v) => sum + v, 0) / nonZeroSteps.length;
                    if (mean > 0.05) {
                        const variance = nonZeroSteps.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / nonZeroSteps.length;
                        jitterCvPct = (Math.sqrt(variance) / mean) * 100;
                    }
                }

                hzProbe.lastSnapshot = {
                    scene: hzProbe.lastScene,
                    rafFps: Math.round(rafFps),
                    rafP95Ms: Number(hzProbe.rafP95Ms.toFixed(1)),
                    rafMaxMs: Number(hzProbe.rafMaxMs.toFixed(1)),
                    mouseHz: Math.round(mouseHz),
                    pointerHz: Math.round(pointerHz),
                    coalescedHz: Math.round(coalescedHz),
                    rawHz: hzProbe.rawSupported ? Math.round(rawHz) : null,
                    zeroRatioPct: Number(zeroRatioPct.toFixed(1)),
                    jitterCvPct: Number(jitterCvPct.toFixed(1)),
                    activeFrames: hzProbe.winActiveFrames,
                    recentDeltas: hzProbe.recentDeltas.slice(-20)
                };
            } else if (winElapsedMs >= 600) {
                computeRafDtStats();
            }
            resetHzProbeWindow(ts);
        }
    }

    function stopHzSlider() {
        hzProbe.sliderActive = false;
        if (hzProbe.sliderRafId !== null) {
            cancelAnimationFrame(hzProbe.sliderRafId);
            hzProbe.sliderRafId = null;
        }
        if (hzProbe.sliderStageEl && hzProbe.sliderStageEl.parentNode) {
            hzProbe.sliderStageEl.parentNode.removeChild(hzProbe.sliderStageEl);
        }
        hzProbe.sliderStageEl = null;
        hzProbe.sliderCardEl = null;
    }

    function tickHzSlider(ts) {
        if (!hzProbe.sliderActive || !hzProbe.sliderCardEl) return;
        if (!hzProbe.sliderStartTs) hzProbe.sliderStartTs = ts;
        const speedPxPerSec = 720;
        const travel = Math.max(200, hzProbe.sliderTravelPx || 540);
        const dist = ((ts - hzProbe.sliderStartTs) / 1000) * speedPxPerSec;
        const cycle = travel * 2;
        const mod = dist % cycle;
        const x = mod <= travel ? mod : (cycle - mod);
        hzProbe.sliderCardEl.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`;
        hzProbe.sliderRafId = requestAnimationFrame(tickHzSlider);
    }

    function startHzSlider() {
        stopHzSlider();
        const stage = document.createElement('div');
        stage.id = 'debug-hz-slider-stage';
        stage.innerHTML = `
            <div class="debug-hz-slider-caption">160Hz 纯 GPU 匀速参照滑块（不经鼠标输入 · 720 px/s）</div>
            <div class="debug-hz-slider-track">
                <div class="debug-hz-slider-card" id="debug-hz-slider-card">
                    <span class="debug-hz-slider-bars"></span>
                    <span class="debug-hz-slider-label">160Hz</span>
                </div>
            </div>
        `;
        document.body.appendChild(stage);
        const track = stage.querySelector('.debug-hz-slider-track');
        const card = stage.querySelector('#debug-hz-slider-card');
        const trackW = track ? track.clientWidth : 640;
        const cardW = card ? card.offsetWidth : 96;
        hzProbe.sliderTravelPx = Math.max(200, trackW - cardW - 12);
        hzProbe.sliderStageEl = stage;
        hzProbe.sliderCardEl = card;
        hzProbe.sliderActive = true;
        hzProbe.sliderStartTs = 0;
        hzProbe.sliderRafId = requestAnimationFrame(tickHzSlider);
    }

    function toggleHzSlider() {
        if (hzProbe.sliderActive) stopHzSlider();
        else startHzSlider();
        renderPanel();
    }

    function getHzProbeVerdict(snap) {
        if (!snap) return '拖动节点、拖动画布或快速晃动鼠标约 1 秒后锁定采样结果';
        if (snap.zeroRatioPct >= 18 || snap.mouseHz < snap.rafFps * 0.78) {
            return `输入降频特征：rAF ${snap.rafFps}Hz，但鼠标仅 ${snap.mouseHz}Hz（空帧 ${snap.zeroRatioPct}%），渲染未卡，输入步进缺帧。`;
        }
        if (snap.rafP95Ms > 9.5 || snap.rafMaxMs > 16) {
            return `帧呈波动特征：rAF P95=${snap.rafP95Ms}ms / Max=${snap.rafMaxMs}ms，高刷渲染或显卡呈现存在跳拍。`;
        }
        if (snap.jitterCvPct >= 45) {
            return `步进不均匀：步进抖动 CV=${snap.jitterCvPct}%（相邻帧位移起伏偏大），易产生肉眼震颤感。`;
        }
        return `当前采样稳定：rAF ${snap.rafFps}Hz（P95 ${snap.rafP95Ms}ms），鼠标 ${snap.mouseHz}Hz，空帧 ${snap.zeroRatioPct}%。`;
    }

    function copyHzProbeReport() {
        const snap = hzProbe.lastSnapshot;
        const lines = [
            `[辉夜姬.Canvas ${window.CANVAS_VERSION || ''} 160Hz 采样探针]`,
            `时间: ${new Date().toLocaleString()}`,
            `参照滑块开启: ${hzProbe.sliderActive ? '是' : '否'}`,
            snap ? [
                `场景: ${snap.scene} (样本 ${snap.activeFrames} 帧)`,
                `rAF 帧率: ${snap.rafFps} Hz (P95: ${snap.rafP95Ms}ms / Max: ${snap.rafMaxMs}ms)`,
                `mousemove: ${snap.mouseHz} Hz`,
                `pointermove / coalesced: ${snap.pointerHz} Hz / ${snap.coalescedHz} Hz`,
                `pointerrawupdate: ${snap.rawHz === null ? '不支持' : `${snap.rawHz} Hz`}`,
                `拖动空帧占比 (Δpx=0): ${snap.zeroRatioPct}%`,
                `步进抖动 CV: ${snap.jitterCvPct}%`,
                `最近20帧 Δpx: [${snap.recentDeltas.join(', ')}]`,
                `结论: ${getHzProbeVerdict(snap)}`
            ].join('\n') : `尚未采集到移动快照（当前实时 rAF: ${stateRef.fps ? stateRef.fps.toFixed(0) : '--'} Hz）`
        ].join('\n');

        navigator.clipboard?.writeText(lines).then(() => {
            if (typeof window.showToast === 'function') window.showToast('已复制 160Hz 自测数据');
        }).catch(() => {
            if (typeof window.showToast === 'function') window.showToast('复制失败，请直接截图面板数据');
        });
    }

    function createCostBucket() {
        return { count: 0, last: 0, avg: 0, max: 0, total: 0 };
    }

    function nowIso() {
        return new Date().toISOString();
    }

    function formatMs(value) {
        if (!Number.isFinite(value)) return '--';
        return value < 10 ? value.toFixed(1) + 'ms' : Math.round(value) + 'ms';
    }

    function formatBytes(bytes) {
        const value = Number(bytes);
        if (!Number.isFinite(value) || value < 0) return '--';
        const units = ['B', 'KB', 'MB', 'GB'];
        let size = value;
        let index = 0;
        while (size >= 1024 && index < units.length - 1) {
            size /= 1024;
            index++;
        }
        return (index === 0 ? Math.round(size) : size.toFixed(size >= 100 ? 0 : 1)) + units[index];
    }

    function escapeHtml(str) {
        if (str == null) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function getCost(name) {
        if (!stateRef.metrics[name]) stateRef.metrics[name] = createCostBucket();
        return stateRef.metrics[name];
    }

    function recordCost(name, cost) {
        const bucket = getCost(name);
        bucket.count++;
        bucket.last = cost;
        bucket.total += cost;
        bucket.avg = bucket.total / bucket.count;
        bucket.max = Math.max(bucket.max, cost);
        if (cost >= SLOW_COST_MS) {
            addLog('perf', `${name} ${formatMs(cost)}`, { costMs: Number(cost.toFixed(2)) });
        }
    }

    // 大包只作摘要，不让日志保留图片文本或整份请求。敏感字段不进任务列表。
    function brief(value, limit = 200) {
        const text = compactImageDebugText(value);
        return text.length > limit ? text.slice(0, limit) + '…' : text;
    }

    function summarizeArg(arg) {
        if (arg == null) return arg;
        if (typeof arg === 'string') return brief(arg);
        if (typeof arg === 'number' || typeof arg === 'boolean') return arg;
        if (arg instanceof Error) return { message: brief(arg.message), stack: brief(arg.stack, 500) };
        if (Array.isArray(arg)) return { type: 'array', length: arg.length };
        if (typeof arg === 'object') {
            const out = {};
            Object.keys(arg).slice(0, 15).forEach(key => {
                const value = arg[key];
                if (/authorization|key|password|token|secret|cookie|prompt|提示词|密钥/i.test(key)) return;
                if (typeof value === 'string') out[key] = brief(value, 160);
                else if (typeof value === 'number' || typeof value === 'boolean' || value == null) out[key] = value;
                else if (Array.isArray(value)) out[key] = `[array:${value.length}]`;
                else out[key] = `[${typeof value}]`;
            });
            return out;
        }
        return String(arg);
    }

    // === 活动与任务追踪系统 (Task & Breadcrumb Tracker) ===
    function startTask(name, meta = {}, category = '通用') {
        const taskId = ++stateRef.taskCounter;
        const task = {
            id: taskId,
            name,
            category,
            startTime: performance.now(),
            meta: summarizeArg(meta) || {},
            updatedAt: performance.now(),
            isAsyncPending: false
        };
        stateRef.activeTasks.set(taskId, task);
        updateBanner();
        return {
            id: taskId,
            markAsyncPending: () => {
                if (task.isAsyncPending) return;
                task.isAsyncPending = true;
                task.updatedAt = performance.now();
                updateBanner();
            },
            update: (extraMeta) => {
                Object.assign(task.meta, summarizeArg(extraMeta) || {});
                task.updatedAt = performance.now();
                updateBanner();
            },
            end: (resultMeta) => {
                const duration = performance.now() - task.startTime;
                stateRef.activeTasks.delete(taskId);
                const finished = {
                    name: task.name,
                    category: task.category,
                    duration,
                    meta: Object.assign({}, task.meta, summarizeArg(resultMeta) || {}),
                    endedAt: nowIso()
                };
                stateRef.recentTasks.push(finished);
                if (stateRef.recentTasks.length > MAX_RECENT_TASKS) stateRef.recentTasks.shift();
                updateBanner();
                return duration;
            }
        };
    }

    function getActiveTasksSummary(options = {}) {
        let tasks = Array.from(stateRef.activeTasks.values());
        if (options && options.syncOnly) {
            tasks = tasks.filter(t => !t.isAsyncPending);
        } else if (options && options.asyncOnly) {
            tasks = tasks.filter(t => !!t.isAsyncPending);
        }
        if (tasks.length === 0) return '';
        return tasks.map(t => {
            const elapsed = Math.round(performance.now() - t.startTime);
            const metaInfo = t.meta ? Object.entries(t.meta).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}:${v}`).join(' ') : '';
            return `【${t.name}】${metaInfo ? `(${metaInfo})` : ''} 已运行 ${elapsed}ms`;
        }).join(' ； ');
    }

    let logPaintPending = false;
    function addLog(type, message, detail) {
        if (type === 'image') window.operationLog?.image(message, detail);
        if (!stateRef.enabled && type !== 'debug') return;
        const item = {
            id: Date.now() + Math.random(),
            time: nowIso(),
            type,
            message: brief(message, 480),
            detail: detail === undefined ? null : summarizeArg(detail)
        };
        stateRef.logs.push(item);
        if (stateRef.logs.length > MAX_LOGS) {
            stateRef.logs.shift();
            stateRef.droppedLogs++;
        }
        if (type === 'error') stateRef.counters.errors++;
        if (!logPaintPending) {
            logPaintPending = true;
            requestAnimationFrame(() => {
                logPaintPending = false;
                renderLogList();
            });
        }
    }

    function measure(name, fn, thisArg, args, category = '引擎', metaExtractor = null) {
        const meta = typeof metaExtractor === 'function' ? metaExtractor(args) : (metaExtractor || {});
        const taskToken = startTask(name, meta, category);
        try {
            const result = fn.apply(thisArg, args);
            if (result && typeof result.then === 'function') {
                taskToken.markAsyncPending();
                return result.then(value => {
                    const status = name === '保存工程到磁盘' && value === false ? 'incomplete' : 'ok';
                    const cost = taskToken.end({ status });
                    recordCost(name, cost);
                    return value;
                }).catch(error => {
                    const cost = taskToken.end({ status: 'error', error: error?.message });
                    recordCost(name, cost);
                    addLog('error', `${name} 执行异常`, error);
                    throw error;
                });
            }
            const cost = taskToken.end({ status: 'ok' });
            recordCost(name, cost);
            return result;
        } catch (error) {
            const cost = taskToken.end({ status: 'error', error: error?.message });
            recordCost(name, cost);
            addLog('error', `${name} 执行抛错`, error);
            throw error;
        }
    }

    function wrapFunction(name, metricName, category = '引擎', metaExtractor = null) {
        const original = window[name];
        if (typeof original !== 'function' || stateRef.original[name]) return;
        stateRef.original[name] = original;
        window[name] = function wrappedDebugFunction() {
            return measure(metricName || name, original, this, arguments, category, metaExtractor);
        };
    }

    function wrapNativeBridge() {
        if (!window.nativeBridge || typeof window.nativeBridge.request !== 'function' || stateRef.original.nativeRequest) return;
        const originalRequest = window.nativeBridge.request.bind(window.nativeBridge);
        stateRef.original.nativeRequest = originalRequest;
        window.nativeBridge.request = function debugNativeRequest(type, payload, options) {
            if (type === 'getPerformanceStats') {
                return originalRequest(type, payload, options);
            }
            stateRef.counters.nativeRequests++;
            const agent = type === 'localAgent';
            const byteHint = estimatePayloadBytes(payload);
            const taskToken = startTask(`Native:${type}`, { byteHint }, 'Native');
            taskToken.markAsyncPending();
            return originalRequest(type, payload, options).then(result => {
                const cost = taskToken.end({ status: 'ok' });
                recordCost('桌面接口', cost);
                addLog('native', `${type} 完成 ${formatMs(cost)}`, agent ? { type, action: payload.action, byteHint } : { type, byteHint, result: summarizeArg(result) });
                return result;
            }).catch(error => {
                const cost = taskToken.end({ status: 'failed', error: error?.message });
                stateRef.counters.nativeFailures++;
                recordCost('桌面接口', cost);
                addLog('error', `${type} 失败 ${formatMs(cost)}`, agent ? { type, action: payload.action } : error);
                throw error;
            });
        };
    }

    function estimatePayloadBytes(value) {
        // 用字段长度估量，不为统计耗时再复制或序列化整幅图片和工程。
        let budget = 96;
        function estimate(data, depth) {
            if (typeof data === 'string') return data.length;
            if (!data || typeof data !== 'object') return 8;
            if (data instanceof Blob) return data.size;
            if (ArrayBuffer.isView(data) || data instanceof ArrayBuffer) return data.byteLength;
            if (!depth) return 0;
            let sum = 0;
            for (const key in data) {
                if (--budget < 0) break;
                if (Object.hasOwn(data, key)) sum += key.length + estimate(data[key], depth - 1);
            }
            return sum;
        }
        try { return estimate(value, 4); } catch { return 0; }
    }

    function estimateStringBytes(value) {
        if (typeof value !== 'string' || !value) return 0;
        if (value.startsWith('data:')) {
            const comma = value.indexOf(',');
            const payloadLength = comma >= 0 ? value.length - comma - 1 : value.length;
            return Math.round(payloadLength * 0.75);
        }
        if (value.startsWith('blob:')) return 0;
        return value.length * 2;
    }

    function classifyImageSource(value) {
        if (typeof value !== 'string' || !value) return 'empty';
        if (value.startsWith('data:image/')) return 'data-url';
        if (value.startsWith('blob:')) return 'blob-url';
        if (value.startsWith('file:')) return 'file-url';
        if (/^https?:\/\//i.test(value)) return 'remote-url';
        return 'other';
    }

    function pushImageSource(list, node, source) {
        if (!source || !source.url) return;
        const bytes = source.bytes != null ? source.bytes : estimateStringBytes(source.url);
        list.push({
            nodeId: node?.id || '',
            nodeType: node?.type || '',
            nodeTitle: String(node?.title || '').slice(0, 80),
            role: source.role || 'image',
            sourceType: classifyImageSource(source.url),
            imageRef: source.imageRef || '',
            bytes,
            origW: Number(source.origW || 0) || 0,
            origH: Number(source.origH || 0) || 0,
            nodeW: Number(node?.width || 0) || 0,
            nodeH: Number(node?.height || 0) || 0,
            urlLength: typeof source.url === 'string' ? source.url.length : 0,
            hasThumb: !!source.hasThumb,
            hasFull: !!source.hasFull
        });
    }

    function getImageInventory() {
        const nodes = (window.state && Array.isArray(window.state.nodes)) ? window.state.nodes : [];
        const list = [];
        nodes.forEach(node => {
            if (!node) return;
            if (node.type === 'image') {
                const fullUrl = typeof getImageNodeBestUrl === 'function'
                    ? getImageNodeBestUrl(node)
                    : (node.fullImage || node.original || node.content || node.thumb || '');
                const refEntry = node.imageRef && typeof getWorkspaceImageResource === 'function'
                    ? getWorkspaceImageResource(node.imageRef)
                    : null;
                pushImageSource(list, node, {
                    role: 'image-node',
                    url: fullUrl,
                    imageRef: node.imageRef || '',
                    bytes: refEntry ? Number(refEntry.size || refEntry.data?.byteLength || refEntry.blob?.size || 0) : undefined,
                    origW: node.origW,
                    origH: node.origH,
                    hasThumb: !!node.thumb,
                    hasFull: !!(node.imageRef || node.fullImage || node.original)
                });
            }
            if (node.type === 'preview' && Array.isArray(node.results)) {
                node.results.forEach((res, index) => {
                    if (!res || res.type !== 'image') return;
                    const fullUrl = typeof getPreviewResultFullUrl === 'function'
                        ? getPreviewResultFullUrl(res)
                        : (res.originalUrl || res.fullImage || res.url || res.thumb || '');
                    const refEntry = res.imageRef && typeof getWorkspaceImageResource === 'function'
                        ? getWorkspaceImageResource(res.imageRef)
                        : null;
                    pushImageSource(list, node, {
                        role: `preview-result-${index}`,
                        url: fullUrl,
                        imageRef: res.imageRef || '',
                        bytes: refEntry ? Number(refEntry.size || refEntry.data?.byteLength || refEntry.blob?.size || 0) : undefined,
                        origW: res.origW,
                        origH: res.origH,
                        hasThumb: !!res.thumb,
                        hasFull: !!(res.imageRef || res.originalUrl || res.fullImage || res.url)
                    });
                });
            }
            if ((node.type === 'crop' || node.type === 'stitch' || node.type === 'compare') && (node.cropResultUrl || node.stitchResultUrl || node.fullImage || node.content)) {
                pushImageSource(list, node, {
                    role: `${node.type}-output`,
                    url: node.cropResultUrl || node.stitchResultUrl || node.fullImage || node.content || '',
                    imageRef: node.imageRef || '',
                    origW: node.cropResultOrigW || node.stitchResultOrigW || node.origW,
                    origH: node.cropResultOrigH || node.stitchResultOrigH || node.origH,
                    hasThumb: !!node.thumb,
                    hasFull: !!(node.imageRef || node.fullImage || node.cropResultUrl || node.stitchResultUrl)
                });
            }
        });
        return list;
    }

    function summarizeImageInventory() {
        const list = getImageInventory();
        const bySourceType = {};
        let totalBytes = 0;
        let totalDecodedPixels = 0;
        let thumbOnlyCount = 0;
        let missingSizeCount = 0;
        list.forEach(item => {
            bySourceType[item.sourceType] = (bySourceType[item.sourceType] || 0) + 1;
            totalBytes += Number(item.bytes || 0);
            if (item.origW && item.origH) totalDecodedPixels += item.origW * item.origH;
            else missingSizeCount++;
            if (item.hasThumb && !item.hasFull) thumbOnlyCount++;
        });
        const largest = list
            .slice()
            .sort((a, b) => (b.bytes || 0) - (a.bytes || 0))
            .slice(0, 20);
        return {
            count: list.length,
            bySourceType,
            totalBytes,
            estimatedDecodedBytes: totalDecodedPixels * 4,
            totalDecodedPixels,
            thumbOnlyCount,
            missingSizeCount,
            largest
        };
    }

    let _cachedInventory = null;
    let _cachedInventoryTs = 0;
    function summarizeImageInventoryCached() {
        const now = performance.now();
        if (!_cachedInventory || now - _cachedInventoryTs > 3000) {
            _cachedInventory = summarizeImageInventory();
            _cachedInventoryTs = now;
        }
        return _cachedInventory;
    }

    function getWorkspaceImageResourceSummary() {
        const resources = window.canvasImageResources;
        if (!resources || typeof resources.forEach !== 'function') return { count: 0, totalBytes: 0, byMime: {}, largest: [] };
        const items = [];
        const byMime = {};
        let totalBytes = 0;
        resources.forEach((entry, id) => {
            const bytes = entry ? Number(entry.size || entry.data?.byteLength || entry.blob?.size || 0) : 0;
            const mime = entry?.mime || 'unknown';
            totalBytes += bytes;
            byMime[mime] = (byMime[mime] || 0) + 1;
            items.push({ id, mime, bytes, hasObjectUrl: !!entry?.url });
        });
        return {
            count: items.length,
            totalBytes,
            byMime,
            largest: items.sort((a, b) => b.bytes - a.bytes).slice(0, 20)
        };
    }

    function readMemoryStats() {
        const memory = performance.memory || {};
        const used = memory.usedJSHeapSize || 0;
        const total = memory.totalJSHeapSize || 0;
        const limit = memory.jsHeapSizeLimit || 0;
        const percent = limit > 0 ? Math.round((used / limit) * 100) : 0;
        return { used, total, limit, percent };
    }

    function estimateCanvasPayloadBytes() {
        let bytes = 0;
        const nodes = (window.state && Array.isArray(window.state.nodes)) ? window.state.nodes : [];
        nodes.forEach(node => {
            ['content', 'thumb', 'fullImage', 'original', 'cropResultUrl', 'stitchResultUrl'].forEach(key => {
                if (typeof node[key] === 'string' && node[key].startsWith('data:')) bytes += Math.round(node[key].length * 0.75);
            });
            if (Array.isArray(node.results)) {
                node.results.forEach(res => {
                    ['url', 'thumb', 'originalUrl'].forEach(key => {
                        if (typeof res[key] === 'string' && res[key].startsWith('data:')) bytes += Math.round(res[key].length * 0.75);
                    });
                });
            }
        });
        return bytes;
    }

    let _cachedPayloadBytes = 0;
    let _cachedPayloadTs = 0;
    function estimateCanvasPayloadBytesCached() {
        const now = performance.now();
        if (!_cachedPayloadBytes || now - _cachedPayloadTs > 3000) {
            _cachedPayloadBytes = estimateCanvasPayloadBytes();
            _cachedPayloadTs = now;
        }
        return _cachedPayloadBytes;
    }

    function getMountedNodeCount() {
        return document.querySelectorAll('#canvas-viewport .node').length;
    }

    function getVisibleImageCount() {
        return document.querySelectorAll('#canvas-viewport img').length;
    }

    function getStorageUsageBytes() {
        let total = 0;
        try {
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i) || '';
                total += key.length + String(localStorage.getItem(key) || '').length;
            }
        } catch (e) {}
        return total * 2;
    }

    function getEnvironmentSnapshot() {
        const memory = readMemoryStats();
        return {
            version: window.CANVAS_VERSION || 'v6.63',
            userAgent: navigator.userAgent,
            platform: navigator.platform,
            language: navigator.language,
            hardwareConcurrency: navigator.hardwareConcurrency || null,
            deviceMemoryGB: navigator.deviceMemory || null,
            devicePixelRatio: window.devicePixelRatio || 1,
            viewport: { innerWidth: window.innerWidth, innerHeight: window.innerHeight },
            performanceMemory: memory,
            nativeAvailable: !!(window.nativeBridge && window.nativeBridge.isAvailable && window.nativeBridge.isAvailable()),
            nativeStats: stateRef.nativeStats
        };
    }

    function buildDiagnosticSnapshot() {
        const nodes = window.state?.nodes || [];
        const edges = window.state?.edges || [];
        return {
            exportedAt: nowIso(),
            environment: getEnvironmentSnapshot(),
            canvas: {
                zoom: window.state?.zoom || 1,
                panX: window.state?.panX || 0,
                panY: window.state?.panY || 0,
                nodes: nodes.length,
                edges: edges.length,
                mountedNodes: getMountedNodeCount(),
                visibleImages: getVisibleImageCount(),
                dataUrlBytes: estimateCanvasPayloadBytes(),
                localStorageBytes: getStorageUsageBytes()
            },
            activeTasks: Array.from(stateRef.activeTasks.values()),
            recentTasks: stateRef.recentTasks,
            images: summarizeImageInventory(),
            packedResources: getWorkspaceImageResourceSummary(),
            metrics: stateRef.metrics,
            counters: stateRef.counters,
            logs: stateRef.logs
        };
    }

    // === 拦截与监视包装器安装（中文全链路追踪） ===
    const WRAPPED_FUNCTION_CONFIGS = [
        { name: 'renderEdges', label: '计算与绘制连线', category: '连线渲染', meta: (args) => ({ 模式: args?.[0] ? '局部' : '全量', 连线数: (window.state?.edges || []).length }) },
        { name: 'renderNodes', label: '渲染节点 DOM', category: '节点渲染', meta: () => ({ 节点数: (window.state?.nodes || []).length }) },
        { name: 'fitPreviewNodeToContent', label: '计算预览节点自适应尺寸', category: '布局计算', meta: (args) => ({ 节点: args?.[0]?.id || 'preview' }) },
        { name: 'arrangeNodes', label: '自动排版节点布局', category: '布局计算' },
        { name: 'alignSelectedNodes', label: '对齐选中节点位置', category: '布局计算' },
        { name: 'buildCanvasPreviewImage', label: '生成图片轻量缩略图 (含外网下载)', category: '图像渲染', meta: (args) => ({ 尺寸: args?.[1] || 420 }) },
        { name: 'scheduleImageNodeCanvasThumbnail', label: '调度图片缩略图解码', category: '图像渲染', meta: (args) => ({ 节点: args?.[0]?.id }) },
        { name: 'checkImageTransparency', label: '像素级分析图片透明度', category: '图像处理' },
        { name: 'openLightbox', label: '打开全屏大图预览', category: '大图灯箱', meta: (args) => ({ 节点: args?.[0], 索引: args?.[1] }) },
        { name: 'openLightboxSingle', label: '打开单图大图预览', category: '大图灯箱', meta: (args) => ({ 名称: args?.[1]?.name || '单图' }) },
        { name: 'closeLightbox', label: '退出大图/释放显存纹理', category: '大图灯箱' },
        { name: 'updateNavigator', label: '更新鹰眼小地图', category: '视口渲染' },
        { name: 'updateViewportTransform', label: '平移缩放视口变换', category: '视口交互' },
        { name: 'scheduleWheelZoomMaintenanceFlush', label: '滚轮缩放维护刷新', category: '视口交互' },
        { name: 'recordHistory', label: '创建历史撤销快照', category: '工程状态', meta: (args) => ({ 触发源: args?.[0]?.type || 'state-change' }) },
        { name: 'saveWorkspaceWithDialog', label: '保存工程到磁盘', category: '工程存储' },
        { name: 'openKagyvFile', label: '解包读取工程文件', category: '工程读取' },
        { name: 'downloadSelectedNodesImages', label: '批量导出图片', category: '文件导出' },
        { name: 'fetchAIResult', label: '请求生图 API 接口', category: '网络生图', meta: (args) => ({ 模型: args?.[1]?.debugPayload?.model || args?.[1]?.model || args?.[0]?.model }) }
    ];

    function installWrappers() {
        WRAPPED_FUNCTION_CONFIGS.forEach(cfg => {
            wrapFunction(cfg.name, cfg.label, cfg.category, cfg.meta);
        });
        wrapNativeBridge();

        if (!stateRef.original.notifyGenerationResult && typeof window.notifyGenerationResult === 'function') {
            const originalNotify = window.notifyGenerationResult;
            stateRef.original.notifyGenerationResult = originalNotify;
            window.notifyGenerationResult = function debugNotifyGenerationResult(status, detail) {
                stateRef.counters.generationEvents++;
                addLog(status === 'failed' ? 'error' : 'generation', `绘图任务${status}`, detail || {});
                return originalNotify.apply(this, arguments);
            };
        }
    }

    function restoreWrappers() {
        WRAPPED_FUNCTION_CONFIGS.forEach(cfg => {
            const name = cfg.name;
            if (stateRef.original[name]) {
                window[name] = stateRef.original[name];
                delete stateRef.original[name];
            }
        });
        if (stateRef.original.nativeRequest && window.nativeBridge) {
            window.nativeBridge.request = stateRef.original.nativeRequest;
            delete stateRef.original.nativeRequest;
        }
        if (stateRef.original.notifyGenerationResult) {
            window.notifyGenerationResult = stateRef.original.notifyGenerationResult;
            delete stateRef.original.notifyGenerationResult;
        }
    }

    function installErrorListeners() {
        if (stateRef.original.errorListenerInstalled) return;
        stateRef.original.errorListenerInstalled = true;
        window.addEventListener('error', event => {
            addLog('error', event.message || '全局 JavaScript 异常', {
                filename: event.filename,
                lineno: event.lineno,
                colno: event.colno,
                error: event.error ? summarizeArg(event.error) : null
            });
        });
        window.addEventListener('unhandledrejection', event => {
            addLog('error', '未捕获的 Promise异常', event.reason || {});
        });
    }

    const recentDomEvents = [];
    function recordDomEvent(e) {
        if (!e) return;
        const target = e.target;
        const tag = target ? (target.tagName || '').toLowerCase() : '';
        const id = target?.id ? `#${target.id}` : '';
        const cls = target?.className && typeof target.className === 'string' ? `.${target.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '';
        recentDomEvents.push({
            type: e.type,
            target: `${tag}${id}${cls}`.slice(0, 60),
            time: performance.now()
        });
        if (recentDomEvents.length > 8) recentDomEvents.shift();
    }
    ['click', 'dblclick', 'pointerdown', 'pointerup', 'keydown'].forEach(evt => {
        window.addEventListener(evt, recordDomEvent, { capture: true, passive: true });
    });

    function installLongTaskObserver() {
        if (stateRef.longTaskObserver || !('PerformanceObserver' in window)) return;
        try {
            stateRef.longTaskObserver = new PerformanceObserver(list => {
                list.getEntries().forEach(entry => {
                    stateRef.counters.longTasks++;
                    const syncDesc = getActiveTasksSummary({ syncOnly: true });
                    const asyncDesc = getActiveTasksSummary({ asyncOnly: true });
                    const lastTask = stateRef.recentTasks[stateRef.recentTasks.length - 1];
                    const recentEvt = recentDomEvents[recentDomEvents.length - 1];
                    const evtHint = (recentEvt && Math.abs(performance.now() - recentEvt.time) < 2500)
                        ? `前序事件: [${recentEvt.type} on ${recentEvt.target}]`
                        : '';
                    const baseHint = syncDesc
                        ? `阻塞发生时正在执行: ${syncDesc}`
                        : [evtHint, lastTask && '上次完成 ' + lastTask.name].filter(Boolean).join(' · ') || '暂无关联任务';
                    const contextHint = !syncDesc && asyncDesc
                        ? `${baseHint}（后台异步等待中: ${asyncDesc}）`
                        : baseHint;

                    addLog('longtask', `主线程阻塞 ${formatMs(entry.duration)} · ${contextHint}`, {
                        duration: Number(entry.duration.toFixed(2)),
                        startTime: Number(entry.startTime.toFixed(2)),
                        activeTasks: Array.from(stateRef.activeTasks.values()),
                        recentTask: lastTask || null,
                        recentEvent: recentEvt || null,
                        memory: readMemoryStats()
                    });
                });
            });
            stateRef.longTaskObserver.observe({ entryTypes: ['longtask'] });
        } catch (e) {}
    }

    function startHeartbeatWatchdog() {
        stopHeartbeatWatchdog();
        stateRef.lastWatchdogTs = performance.now();
        stateRef.watchdogTimer = setInterval(() => {
            const now = performance.now();
            const elapsed = now - stateRef.lastWatchdogTs;
            stateRef.lastWatchdogTs = now;
            if (elapsed > 1000 + HEARTBEAT_STALL_MS) {
                const stallMs = elapsed - 1000;
                stateRef.counters.stalls++;
                const syncDesc = getActiveTasksSummary({ syncOnly: true });
                const asyncDesc = getActiveTasksSummary({ asyncOnly: true });
                const stallHint = syncDesc
                    ? `卡在: ${syncDesc}`
                    : (asyncDesc ? `事件循环滞后 (后台异步等待: ${asyncDesc})` : '检测到事件循环严重滞后');
                addLog('longtask', `主线程掉帧冻结 ${formatMs(stallMs)} · ${stallHint}`, {
                    stallMs,
                    activeTasks: Array.from(stateRef.activeTasks.values())
                });
            }
        }, 1000);
    }

    function stopHeartbeatWatchdog() {
        if (stateRef.watchdogTimer) clearInterval(stateRef.watchdogTimer);
        stateRef.watchdogTimer = null;
    }

    // === 拖拽与窗口位置控制 (Draggable & Resizable Window) ===
    function restorePanelSize() {
        if (!stateRef.panel) return;
        try {
            const saved = JSON.parse(localStorage.getItem('sys_debug_panel_size') || 'null');
            if (saved && typeof saved.width === 'number' && typeof saved.height === 'number') {
                const maxW = Math.max(380, window.innerWidth - 20);
                const maxH = Math.max(280, window.innerHeight - 20);
                const w = Math.min(Math.max(380, saved.width), maxW);
                const h = Math.min(Math.max(280, saved.height), maxH);
                stateRef.panel.style.width = `${w}px`;
                stateRef.panel.style.height = `${h}px`;
            }
        } catch (e) {}
    }

    function savePanelSize(width, height) {
        try {
            localStorage.setItem('sys_debug_panel_size', JSON.stringify({ width, height }));
        } catch (e) {}
    }

    function initPanelResizing(panel) {
        if (!panel) return;
        const handle = panel.querySelector('.debug-resize-handle');
        if (!handle) return;
        let isResizing = false;
        let startX = 0, startY = 0;
        let startW = 0, startH = 0;

        handle.addEventListener('pointerdown', event => {
            isResizing = true;
            panel.classList.add('is-resizing');
            handle.setPointerCapture(event.pointerId);
            startX = event.clientX;
            startY = event.clientY;
            const rect = panel.getBoundingClientRect();
            startW = rect.width;
            startH = rect.height;
            event.preventDefault();
            event.stopPropagation();
        });

        handle.addEventListener('pointermove', event => {
            if (!isResizing) return;
            const deltaX = event.clientX - startX;
            const deltaY = event.clientY - startY;
            const maxW = Math.max(380, window.innerWidth - 20);
            const maxH = Math.max(280, window.innerHeight - 20);
            const newW = Math.max(380, Math.min(maxW, startW + deltaX));
            const newH = Math.max(280, Math.min(maxH, startH + deltaY));
            panel.style.width = `${newW}px`;
            panel.style.height = `${newH}px`;
        });

        const stopResizing = (event) => {
            if (!isResizing) return;
            isResizing = false;
            panel.classList.remove('is-resizing');
            try { handle.releasePointerCapture(event.pointerId); } catch (e) {}
            const rect = panel.getBoundingClientRect();
            savePanelSize(Math.round(rect.width), Math.round(rect.height));
        };

        handle.addEventListener('pointerup', stopResizing);
        handle.addEventListener('pointercancel', stopResizing);

        if (window.ResizeObserver) {
            let roTimer = null;
            const ro = new ResizeObserver(() => {
                if (isResizing || !stateRef.enabled || stateRef.minimized) return;
                if (roTimer) clearTimeout(roTimer);
                roTimer = setTimeout(() => {
                    const rect = panel.getBoundingClientRect();
                    if (rect.width >= 300 && rect.height >= 200) {
                        savePanelSize(Math.round(rect.width), Math.round(rect.height));
                    }
                }, 300);
            });
            ro.observe(panel);
        }
    }

    function restorePanelPosition() {
        if (!stateRef.panel) return;
        try {
            const saved = JSON.parse(localStorage.getItem('sys_debug_panel_pos') || 'null');
            if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
                const maxLeft = Math.max(10, window.innerWidth - (stateRef.panel.offsetWidth || 380) - 10);
                const maxTop = Math.max(10, window.innerHeight - (stateRef.panel.offsetHeight || 200) - 10);
                const left = Math.min(Math.max(10, saved.left), maxLeft);
                const top = Math.min(Math.max(10, saved.top), maxTop);
                stateRef.panel.style.left = `${left}px`;
                stateRef.panel.style.top = `${top}px`;
                stateRef.panel.style.right = 'auto';
                stateRef.panel.style.bottom = 'auto';
            }
        } catch (e) {}
    }

    function savePanelPosition(left, top) {
        try {
            localStorage.setItem('sys_debug_panel_pos', JSON.stringify({ left, top }));
        } catch (e) {}
    }

    function initPanelDragging(panel, head) {
        let isDragging = false;
        let startX = 0, startY = 0;
        let initialLeft = 0, initialTop = 0;

        head.addEventListener('pointerdown', event => {
            if (event.target.closest('button') || event.target.closest('.debug-action-btn')) return;
            isDragging = true;
            panel.classList.add('is-dragging');
            head.setPointerCapture(event.pointerId);

            const rect = panel.getBoundingClientRect();
            startX = event.clientX;
            startY = event.clientY;
            initialLeft = rect.left;
            initialTop = rect.top;

            event.preventDefault();
        });

        head.addEventListener('pointermove', event => {
            if (!isDragging) return;
            const deltaX = event.clientX - startX;
            const deltaY = event.clientY - startY;

            let newLeft = initialLeft + deltaX;
            let newTop = initialTop + deltaY;

            const maxLeft = Math.max(0, window.innerWidth - panel.offsetWidth - 4);
            const maxTop = Math.max(0, window.innerHeight - panel.offsetHeight - 4);

            newLeft = Math.max(4, Math.min(newLeft, maxLeft));
            newTop = Math.max(4, Math.min(newTop, maxTop));

            panel.style.left = `${newLeft}px`;
            panel.style.top = `${newTop}px`;
            panel.style.right = 'auto';
            panel.style.bottom = 'auto';
        });

        const stopDragging = (event) => {
            if (!isDragging) return;
            isDragging = false;
            panel.classList.remove('is-dragging');
            try { head.releasePointerCapture(event.pointerId); } catch (e) {}
            const rect = panel.getBoundingClientRect();
            savePanelPosition(rect.left, rect.top);
        };

        head.addEventListener('pointerup', stopDragging);
        head.addEventListener('pointercancel', stopDragging);

        window.addEventListener('resize', () => {
            if (!stateRef.enabled || !panel) return;
            const rect = panel.getBoundingClientRect();
            if (rect.right > window.innerWidth || rect.bottom > window.innerHeight) {
                const maxLeft = Math.max(4, window.innerWidth - panel.offsetWidth - 8);
                const maxTop = Math.max(4, window.innerHeight - panel.offsetHeight - 8);
                panel.style.left = `${Math.min(rect.left, maxLeft)}px`;
                panel.style.top = `${Math.min(rect.top, maxTop)}px`;
            }
        });
    }

    // === 面板 DOM 创建与管理 ===
    function ensurePanel() {
        if (stateRef.panel) return;
        const panel = document.createElement('div');
        panel.id = 'debug-monitor-panel';
        panel.innerHTML = `
            <div class="debug-monitor-head">
                <div class="debug-monitor-title-group">
                    <span class="debug-drag-handle" title="拖动重定位">${SVG_ICONS.grip}</span>
                    <span>调试监控</span>
                    <span class="debug-version-tag">${window.CANVAS_VERSION || 'v6.63'}</span>
                    <span class="debug-status-pill" id="debug-status-pill"><span class="debug-status-dot"></span>流畅</span>
                </div>
                <div class="debug-monitor-actions">
                    <button type="button" class="debug-action-btn" data-debug-action="minimize" title="极简 HUD 模式切换">HUD</button>
                    <button type="button" class="debug-action-btn" data-debug-action="clear" title="仅清空本窗口的调试面板记录">清空</button>
                    <button type="button" class="debug-action-btn btn-close" data-debug-action="close" title="退出调试模式">✕</button>
                </div>
            </div>

            <div class="debug-monitor-tabs">
                <button type="button" class="debug-tab-btn active" data-debug-tab="overview">${SVG_ICONS.overview}<span>概览</span></button>
                <button type="button" class="debug-tab-btn" data-debug-tab="animtest">${SVG_ICONS.animtest}<span>动效压测</span></button>
                <button type="button" class="debug-tab-btn" data-debug-tab="tasks">${SVG_ICONS.tasks}<span>实时任务</span></button>
                <button type="button" class="debug-tab-btn" data-debug-tab="logs">${SVG_ICONS.logs}<span>阻塞诊断</span></button>
                <button type="button" class="debug-tab-btn" data-debug-tab="assets">${SVG_ICONS.assets}<span>资源分析</span></button>
            </div>

            <div class="debug-monitor-banner" id="debug-monitor-banner">
                <div class="debug-banner-left">
                    <span class="debug-pulse-dot"></span>
                    <span id="debug-banner-text">空闲状态 (无阻塞任务)</span>
                </div>
                <div class="debug-banner-right" id="debug-banner-fps">-- FPS</div>
            </div>

            <div class="debug-monitor-content" id="debug-monitor-content"></div>

            <div class="debug-monitor-log-section" id="debug-monitor-log-section">
                <div class="debug-log-filters">
                    <button type="button" class="debug-filter-chip active" data-log-filter="all">全部</button>
                    <button type="button" class="debug-filter-chip" data-log-filter="longtask">阻塞</button>
                    <button type="button" class="debug-filter-chip" data-log-filter="perf">耗时</button>
                    <button type="button" class="debug-filter-chip" data-log-filter="error">异常</button>
                    <button type="button" class="debug-filter-chip" data-log-filter="native">Native</button>
                </div>
                <div class="debug-log-container" id="debug-monitor-log-list"></div>
            </div>
            <div class="debug-resize-handle" title="拖动调整大小"></div>
        `;
        document.body.appendChild(panel);

        stateRef.panel = panel;
        stateRef.head = panel.querySelector('.debug-monitor-head');
        stateRef.body = panel.querySelector('#debug-monitor-content');
        stateRef.logList = panel.querySelector('#debug-monitor-log-list');
        stateRef.banner = panel.querySelector('#debug-monitor-banner');

        initPanelDragging(panel, stateRef.head);
        restorePanelPosition();
        restorePanelSize();
        initPanelResizing(panel);

        // 按钮交互
        panel.addEventListener('click', event => {
            const actionBtn = event.target.closest('[data-debug-action]');
            if (actionBtn) {
                const action = actionBtn.dataset.debugAction;
                if (action === 'clear') clearLogs();
                if (action === 'minimize') toggleMinimize();
                if (action === 'close') setEnabled(false);
                return;
            }

            const animBtn = event.target.closest('[data-anim-action]');
            if (animBtn) {
                handleAnimAction(animBtn.dataset.animAction, animBtn);
                return;
            }

            const tabBtn = event.target.closest('[data-debug-tab]');
            if (tabBtn) {
                switchTab(tabBtn.dataset.debugTab);
                return;
            }

            const filterBtn = event.target.closest('[data-log-filter]');
            if (filterBtn) {
                switchLogFilter(filterBtn.dataset.logFilter);
                return;
            }

            const logItem = event.target.closest('.debug-log-item');
            if (logItem) {
                logItem.classList.toggle('expanded');
            }
        });
    }

    function switchTab(tabName) {
        stateRef.currentTab = tabName || 'overview';
        if (stateRef.panel) {
            stateRef.panel.querySelectorAll('[data-debug-tab]').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.debugTab === stateRef.currentTab);
            });
            renderPanel();
        }
    }

    function switchLogFilter(filterName) {
        stateRef.logFilter = filterName || 'all';
        if (stateRef.panel) {
            stateRef.panel.querySelectorAll('[data-log-filter]').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.logFilter === stateRef.logFilter);
            });
            renderLogList();
        }
    }

    function toggleMinimize() {
        stateRef.minimized = !stateRef.minimized;
        if (stateRef.panel) {
            stateRef.panel.classList.toggle('is-minimized', stateRef.minimized);
        }
    }

    function updateBanner() {
        if (!stateRef.enabled || !stateRef.banner) return;
        const bannerText = stateRef.panel?.querySelector('#debug-banner-text');
        const bannerFps = stateRef.panel?.querySelector('#debug-banner-fps');
        const statusPill = stateRef.panel?.querySelector('#debug-status-pill');

        const activeTasks = Array.from(stateRef.activeTasks.values());
        const activeCount = activeTasks.length;
        if (bannerFps) bannerFps.textContent = `${stateRef.fps ? stateRef.fps.toFixed(0) : '--'} FPS`;

        // 区分主线程同步任务与后台异步等待任务（如生图网络请求等待返回，不占用主线程）
        const syncTasks = activeTasks.filter(t => !t.isAsyncPending);
        let longestSyncTask = null;
        let maxSyncElapsed = 0;
        syncTasks.forEach(t => {
            const elapsed = performance.now() - t.startTime;
            if (elapsed > maxSyncElapsed) {
                maxSyncElapsed = elapsed;
                longestSyncTask = t;
            }
        });

        const lowFps = stateRef.fps > 0 && stateRef.fps < 30;
        const isStalled = maxSyncElapsed > 16 || lowFps;

        if (activeCount > 0) {
            if (isStalled) {
                const focusTask = longestSyncTask || activeTasks[0];
                const focusElapsed = performance.now() - focusTask.startTime;
                stateRef.banner.className = 'debug-monitor-banner banner-stalled';
                const taskName = focusTask.name;
                const taskCat = focusTask.category;
                const metaStr = focusTask.meta ? Object.entries(focusTask.meta).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}:${v}`).join(' ') : '';
                if (bannerText) bannerText.innerHTML = `⚠️ <strong>卡顿排查：</strong>${longestSyncTask ? '正在' : '低帧期间后台存在'}${escapeHtml(taskName)}${metaStr ? ` (${escapeHtml(metaStr)})` : ''} · 已耗时 <strong>${Math.round(focusElapsed)}ms</strong>`;
                if (statusPill) {
                    statusPill.className = 'debug-status-pill status-stalled';
                    statusPill.innerHTML = `<span class="debug-status-dot"></span>卡顿 [${escapeHtml(taskCat)}]`;
                }
            } else {
                const syncSummary = getActiveTasksSummary({ syncOnly: true });
                const asyncSummary = getActiveTasksSummary({ asyncOnly: true });
                stateRef.banner.className = 'debug-monitor-banner banner-active';
                if (bannerText) {
                    bannerText.textContent = syncSummary
                        ? `执行中 (${activeCount}): ${syncSummary}`
                        : `异步等待中 (${activeCount}): ${asyncSummary}`;
                }
                if (statusPill) {
                    statusPill.className = 'debug-status-pill status-busy';
                    statusPill.innerHTML = `<span class="debug-status-dot"></span>${syncSummary ? `处理中 (${activeCount})` : `等待中 (${activeCount})`}`;
                }
            }
        } else {
            stateRef.banner.className = 'debug-monitor-banner';
            const lastTask = stateRef.recentTasks[stateRef.recentTasks.length - 1];
            const recentStall = lastTask && lastTask.duration > 16 && (Date.now() - new Date(lastTask.endedAt).getTime()) < 3500;
            if (recentStall) {
                if (bannerText) bannerText.innerHTML = `空闲 · 刚才在<strong>【${escapeHtml(lastTask.name)}】</strong>处卡顿 <strong>${formatMs(lastTask.duration)}</strong>`;
            } else {
                if (bannerText) bannerText.textContent = '空闲状态 (主线程流畅，无阻塞任务)';
            }
            if (statusPill) {
                if (stateRef.fps > 0 && stateRef.fps < 30) {
                    statusPill.className = 'debug-status-pill status-stalled';
                    statusPill.innerHTML = '<span class="debug-status-dot"></span>掉帧';
                } else {
                    statusPill.className = 'debug-status-pill';
                    statusPill.innerHTML = '<span class="debug-status-dot"></span>流畅';
                }
            }
        }
    }

    // === 面板各标签页视图渲染 ===
    function renderOverviewTab() {
        const memory = readMemoryStats();
        const animStats = getDebugTestNodeStats();
        const nodes = window.state?.nodes || [];
        const edges = window.state?.edges || [];
        const native = stateRef.nativeStats || {};
        const imageInv = summarizeImageInventoryCached();
        const mountedImages = getVisibleImageCount();
        const payloadBytes = estimateCanvasPayloadBytesCached();

        // 智能诊断建议分析
        const advice = [];
        const heavyMetrics = Object.keys(stateRef.metrics)
            .filter(name => stateRef.metrics[name].max > 16)
            .sort((a, b) => stateRef.metrics[b].max - stateRef.metrics[a].max);
        if (heavyMetrics.length > 0) {
            const topHeavy = heavyMetrics.slice(0, 3).map(name => {
                const item = stateRef.metrics[name];
                return `【${name}】(最高 ${formatMs(item.max)} / 平均 ${formatMs(item.avg)})`;
            }).join('、');
            advice.push({ type: 'warn', text: `高频卡顿热点分析：${topHeavy}，建议关注具体操作` });
        }
        if (imageInv.estimatedDecodedBytes > 300 * 1024 * 1024) {
            advice.push({ type: 'warn', text: `图片显存/解码占用偏高 (${formatBytes(imageInv.estimatedDecodedBytes)})，建议开启图片降采样或缩略图模式` });
        }
        if (payloadBytes > 6 * 1024 * 1024) {
            advice.push({ type: 'warn', text: `内联 Base64 体积较大 (${formatBytes(payloadBytes)})，建议转存为本地文件/Blob 缓存` });
        }
        if (nodes.length > 200) {
            advice.push({ type: 'warn', text: `节点总数达 ${nodes.length} 个，建议对非视口节点实施成组整理` });
        }
        if (stateRef.counters.longTasks > 6) {
            advice.push({ type: 'danger', text: `检测到 ${stateRef.counters.longTasks} 次主线程长时间阻塞，请在「阻塞诊断」中查看具体瓶颈步骤` });
        }
        if (advice.length === 0) {
            advice.push({ type: 'ok', text: '画布性能状态优良，未检测到显著资源瓶颈' });
        }

        const memFillClass = memory.percent > 85 ? 'fill-danger' : (memory.percent > 65 ? 'fill-warn' : '');

        return `
            <div class="debug-metrics-grid">
                <div class="debug-metric-card">
                    <div class="debug-metric-label"><span>帧率 FPS</span><span>${stateRef.fps >= 50 ? '流畅' : '波动'}</span></div>
                    <div class="debug-metric-value">${stateRef.fps ? stateRef.fps.toFixed(0) : '--'} <span class="debug-metric-sub">/ 最低 ${stateRef.minFps} FPS</span></div>
                </div>
                <div class="debug-metric-card">
                    <div class="debug-metric-label"><span>JS 堆内存</span><span>${memory.percent}%</span></div>
                    <div class="debug-metric-value">${formatBytes(memory.used)} <span class="debug-metric-sub">/ ${formatBytes(memory.limit)}</span></div>
                    <div class="debug-meter-bar"><div class="debug-meter-fill ${memFillClass}" style="width:${Math.min(100, memory.percent)}%"></div></div>
                </div>
                <div class="debug-metric-card">
                    <div class="debug-metric-label"><span>宿主内存 / CPU</span></div>
                    <div class="debug-metric-value">${native.workingSetBytes ? formatBytes(native.workingSetBytes) : '宿主未开放'} <span class="debug-metric-sub">${native.cpuPercent != null ? `(${native.cpuPercent.toFixed(1)}% CPU)` : ''}</span></div>
                </div>
                <div class="debug-metric-card">
                    <div class="debug-metric-label"><span>画布图元</span></div>
                    <div class="debug-metric-value">${nodes.length} 节点 <span class="debug-metric-sub">(${getMountedNodeCount()} 挂载 / ${edges.length} 连线)</span></div>
                </div>
                <div class="debug-metric-card">
                    <div class="debug-metric-label"><span>图片原像素理论值</span><span>按需显存</span></div>
                    <div class="debug-metric-value">${formatBytes(imageInv.estimatedDecodedBytes)} <span class="debug-metric-sub">(${imageInv.count} 张图理论未压缩 / 实际物理显存按需加载)</span></div>
                </div>
                <div class="debug-metric-card">
                    <div class="debug-metric-label"><span>内联 Base64 / 存储</span></div>
                    <div class="debug-metric-value">${formatBytes(payloadBytes)} <span class="debug-metric-sub">/ Local ${formatBytes(getStorageUsageBytes())}</span></div>
                </div>
            </div>

            <div class="debug-advice-box">
                <div class="debug-advice-title">${SVG_ICONS.lightbulb}<span>性能诊断与优化建议</span></div>
                <ul class="debug-advice-list">
                    ${advice.map(item => `<li class="${item.type === 'warn' ? 'advice-warn' : (item.type === 'danger' ? 'advice-danger' : 'advice-ok')}">${escapeHtml(item.text)}</li>`).join('')}
                </ul>
            </div>

            <!-- 动效节点快捷调试栏 -->
            <div class="debug-overview-anim-quickbar">
                <div class="debug-quickbar-title">
                    <span class="debug-quickbar-label">${SVG_ICONS.sparkles} 动效节点仿真测试:</span>
                    <span class="debug-quickbar-stats">(测试节点: <strong>${animStats.nodeCount}</strong> 个 / 渲染单元: <strong>${animStats.unitCount}</strong>)</span>
                </div>
                <div class="debug-quickbar-buttons">
                    <button type="button" class="debug-quick-chip" data-anim-action="add-generating-single" title="添加单图生成中动画节点">+ 单图生成</button>
                    <button type="button" class="debug-quick-chip" data-anim-action="add-generating-quad" title="添加4图生成中动画节点">+ 四图生成</button>
                    <button type="button" class="debug-quick-chip" data-anim-action="add-downloading-indeterminate" title="添加下载中往返穿梭条节点">+ 下载穿梭</button>
                    <button type="button" class="debug-quick-chip" data-anim-action="add-downloading-progress" title="添加下载进度条节点">+ 进度条</button>
                    <button type="button" class="debug-quick-chip chip-stress" data-anim-action="batch-stress-5" title="批量添加5个并发生成节点做压力测试">⚡ +5并发</button>
                    ${animStats.nodeCount > 0 ? `<button type="button" class="debug-quick-chip chip-clear" data-anim-action="clear-all" title="清空画布上所有测试节点">🧹 清空(${animStats.nodeCount})</button>` : ''}
                </div>
            </div>
        `;
    }

    function renderTasksTab() {
        const activeTasks = Array.from(stateRef.activeTasks.values());
        const activeHtml = activeTasks.length > 0
            ? activeTasks.map(t => {
                const elapsed = Math.round(performance.now() - t.startTime);
                const metaText = Object.entries(t.meta || {}).map(([k, v]) => `${k}: ${v}`).join(' | ');
                return `
                    <div class="debug-active-task-item">
                        <div class="debug-active-task-info">
                            <span class="debug-active-task-name">${SVG_ICONS.clock} [${escapeHtml(t.category)}] ${escapeHtml(t.name)}</span>
                            <span class="debug-active-task-meta">${escapeHtml(metaText || '运行中...')}</span>
                        </div>
                        <span class="debug-active-task-time">${elapsed}ms</span>
                    </div>
                `;
            }).join('')
            : '<div style="color:var(--text-muted); padding:6px 0; font-size:11px;">当前暂无进行中的异步或渲染任务</div>';

        const costRows = Object.keys(stateRef.metrics)
            .sort((a, b) => (stateRef.metrics[b].max || 0) - (stateRef.metrics[a].max || 0))
            .map(name => {
                const item = stateRef.metrics[name];
                const isHeavy = item.max > 16;
                return `
                    <tr style="${isHeavy ? 'background:rgba(245,158,11,0.06);' : ''}">
                        <td><strong>${escapeHtml(name)}</strong></td>
                        <td>${formatMs(item.last)}</td>
                        <td>${formatMs(item.avg)}</td>
                        <td style="${isHeavy ? 'color:#d97706;font-weight:700;' : ''}">${formatMs(item.max)}</td>
                        <td>${item.count}</td>
                    </tr>
                `;
            }).join('');

        return `
            <div>
                <div class="debug-section-title">${SVG_ICONS.tasks}<span>进行中任务 (${activeTasks.length})</span></div>
                ${activeHtml}
            </div>

            <div style="margin-top:10px;">
                <div class="debug-section-title">${SVG_ICONS.clock}<span>关键函数耗时统计</span></div>
                <table class="debug-table">
                    <thead>
                        <tr>
                            <th>函数名称</th>
                            <th>最近</th>
                            <th>平均</th>
                            <th>最大</th>
                            <th>次数</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${costRows}
                    </tbody>
                </table>
            </div>
        `;
    }

    function renderLogsTab() {
        return `
            <div style="font-size:11px; color:var(--text-soft); line-height:1.5;">
                <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
                    <span>阻塞事件: <strong style="color:#d97706;">${stateRef.counters.longTasks} 次</strong></span>
                    <span>掉帧冻结: <strong style="color:var(--danger);">${stateRef.counters.stalls} 次</strong></span>
                    <span>异常报错: <strong style="color:var(--danger);">${stateRef.counters.errors} 次</strong></span>
                </div>
                <div style="color:var(--text-muted); font-size:10.5px;">
                    下方列表已收录线程卡顿、函数超时与异常。点击日志条目可展开查看发生阻塞时正在执行的具体参数与堆栈。
                </div>
            </div>
        `;
    }

    function renderAssetsTab() {
        const inv = summarizeImageInventory();
        const packed = getWorkspaceImageResourceSummary();

        const topLargest = inv.largest.slice(0, 10).map((img, i) => `
            <tr>
                <td>#${i + 1} ${escapeHtml(img.nodeTitle || img.nodeId || '未知')}</td>
                <td>${escapeHtml(img.sourceType)}</td>
                <td>${img.origW}×${img.origH}</td>
                <td>${formatBytes(img.bytes)}</td>
            </tr>
        `).join('');

        return `
            <div class="debug-metrics-grid" style="margin-bottom:8px;">
                <div class="debug-metric-card">
                    <div class="debug-metric-label"><span>图片总数</span></div>
                    <div class="debug-metric-value">${inv.count} <span class="debug-metric-sub">(Blob: ${inv.bySourceType['blob-url'] || 0} / Base64: ${inv.bySourceType['data-url'] || 0})</span></div>
                </div>
                <div class="debug-metric-card">
                    <div class="debug-metric-label"><span>资源包缓存</span></div>
                    <div class="debug-metric-value">${packed.count} 个 <span class="debug-metric-sub">/ ${formatBytes(packed.totalBytes)}</span></div>
                </div>
            </div>

            <div>
                <div class="debug-section-title">${SVG_ICONS.image}<span>画布最大图片资源 Top 10</span></div>
                <table class="debug-table">
                    <thead>
                        <tr>
                            <th>节点/图元</th>
                            <th>类型</th>
                            <th>原始尺寸</th>
                            <th>估算体积</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${topLargest || '<tr><td colspan="4" style="text-align:center; color:var(--text-muted);">暂无图片数据</td></tr>'}
                    </tbody>
                </table>
            </div>
        `;
    }

    // === 调试模式：动画节点生成与压力测试引擎 ===
    let animProgressSimTimer = null;

    function getDebugTestNodes() {
        const nodes = window.state?.nodes || [];
        return nodes.filter(n => n && n.__isDebugTestNode);
    }

    function getDebugTestNodeStats() {
        const testNodes = getDebugTestNodes();
        let activeUnits = 0;
        testNodes.forEach(node => {
            if (Array.isArray(node.results)) {
                activeUnits += node.results.length || 1;
            } else {
                activeUnits += 1;
            }
        });
        return {
            nodeCount: testNodes.length,
            unitCount: activeUnits
        };
    }

    function addDebugAnimationNode(mode = 'generating-quad', customPos = null) {
        if (!window.state || !Array.isArray(window.state.nodes)) return null;

        // 计算当前视口中心世界坐标
        let worldPos = customPos ? { ...customPos } : null;
        if (!worldPos) {
            const cx = window.innerWidth / 2;
            const cy = window.innerHeight / 2;
            worldPos = typeof window.screenToWorld === 'function'
                ? window.screenToWorld(cx, cy)
                : { x: (window.state.panX || 0) + 300, y: (window.state.panY || 0) + 200 };
            // 轻微随机偏移，避免多个连续点击添加的节点完全重叠
            const jitterX = (Math.random() - 0.5) * 60;
            const jitterY = (Math.random() - 0.5) * 60;
            worldPos.x += jitterX;
            worldPos.y += jitterY;
        }

        const newId = 'test_anim_' + Math.random().toString(36).substr(2, 9);
        const startedAt = Date.now();

        let count = 4;
        let title = '[测试] 生成中 (4图)';
        let phase = 'generating';
        let downloadStatuses = {};
        let width = 380;
        let height = 300;

        if (mode === 'generating-single') {
            count = 1;
            title = '[测试] 生成中 (单图)';
            phase = 'generating';
            width = 280;
            height = 240;
        } else if (mode === 'generating-quad') {
            count = 4;
            title = '[测试] 生成中 (4图)';
            phase = 'generating';
            width = 380;
            height = 300;
        } else if (mode === 'downloading-indeterminate') {
            count = 4;
            title = '[测试] 下载中 (穿梭条)';
            phase = 'downloading';
            downloadStatuses = { 0: '加载中', 1: '加载中', 2: '加载中', 3: '加载中' };
            width = 380;
            height = 300;
        } else if (mode === 'downloading-progress') {
            count = 4;
            title = '[测试] 下载中 (百分比进度)';
            phase = 'downloading';
            downloadStatuses = { 0: '24%', 1: '48%', 2: '72%', 3: '96%' };
            width = 380;
            height = 300;
        } else if (mode === 'mixed') {
            count = 4;
            title = '[测试] 动效混合状态 (4阶展现)';
            phase = 'generating';
            downloadStatuses = { 2: '加载中', 3: '65%' };
            width = 380;
            height = 300;
        }

        const newNode = {
            id: newId,
            x: Math.round(worldPos.x - width / 2),
            y: Math.round(worldPos.y - height / 2),
            width: width,
            height: height,
            title: title,
            type: 'preview',
            results: Array.from({ length: count }, (_, index) => ({
                type: 'pending',
                index,
                startTime: startedAt
            })),
            isGenerating: true,
            generationPhase: phase,
            downloadStatuses: downloadStatuses,
            previewMode: 'grid',
            activePreviewIndex: null,
            startTime: startedAt,
            pendingStartTime: startedAt,
            __isDebugTestNode: true
        };

        if (typeof window.fitPreviewNodeToGrid === 'function') {
            window.fitPreviewNodeToGrid(newNode);
        }

        insertCanvasGraph([newNode], [], { selection: [newId] });
        if (typeof window.renderNodes === 'function') {
            window.renderNodes();
        }
        if (typeof window.ensureGenerationTicker === 'function') {
            window.ensureGenerationTicker();
        }

        addLog('debug', `已添加测试动画节点: ${title} [ID: ${newId.slice(-6)}]`);
        renderPanel();
        return newNode;
    }

    function batchAddDebugAnimationNodes(count = 5, mode = 'generating-quad') {
        if (!window.state || !Array.isArray(window.state.nodes)) return [];
        const cx = window.innerWidth / 2;
        const cy = window.innerHeight / 2;
        const center = typeof window.screenToWorld === 'function'
            ? window.screenToWorld(cx, cy)
            : { x: (window.state.panX || 0) + 400, y: (window.state.panY || 0) + 300 };

        const cols = Math.min(3, count);
        const nodeW = 380;
        const nodeH = 300;
        const gap = 30;
        const totalW = cols * nodeW + (cols - 1) * gap;
        const rows = Math.ceil(count / cols);
        const totalH = rows * nodeH + (rows - 1) * gap;
        const startX = center.x - totalW / 2;
        const startY = center.y - totalH / 2;

        const created = [];
        for (let i = 0; i < count; i++) {
            const col = i % cols;
            const row = Math.floor(i / cols);
            const x = startX + col * (nodeW + gap);
            const y = startY + row * (nodeH + gap);
            const node = addDebugAnimationNode(mode, { x: x + nodeW / 2, y: y + nodeH / 2 });
            if (node) created.push(node);
        }

        if (typeof window.showToast === 'function') {
            window.showToast(`已批量添加 ${created.length} 个并发测试动画节点`);
        }
        addLog('perf', `批量创建了 ${created.length} 个高压测试动画节点，开始并发性能观测`);
        renderPanel();
        return created;
    }

    function clearAllDebugAnimationNodes() {
        if (!window.state || !Array.isArray(window.state.nodes)) return 0;
        const testNodes = window.state.nodes.filter(n => n && n.__isDebugTestNode);
        if (testNodes.length === 0) {
            if (typeof window.showToast === 'function') window.showToast('画布上暂无测试节点');
            return 0;
        }

        const testIds = new Set(testNodes.map(n => n.id));
        removeCanvasGraphNodes(window.state, testIds);

        if (animProgressSimTimer) {
            clearInterval(animProgressSimTimer);
            animProgressSimTimer = null;
        }

        if (typeof window.renderNodes === 'function') window.renderNodes();
        if (typeof window.renderEdges === 'function') window.renderEdges();
        if (typeof window.showToast === 'function') {
            window.showToast(`已成功清除 ${testNodes.length} 个测试动画节点`);
        }
        addLog('debug', `已清空全部测试动画节点 (${testNodes.length} 个)`);
        renderPanel();
        return testNodes.length;
    }

    function switchAllTestNodesPhase(targetPhase) {
        const testNodes = getDebugTestNodes();
        if (testNodes.length === 0) {
            if (typeof window.showToast === 'function') window.showToast('画布上暂无测试节点');
            return;
        }

        testNodes.forEach(node => {
            node.generationPhase = targetPhase;
            if (targetPhase === 'generating') {
                node.downloadStatuses = {};
            } else if (targetPhase === 'downloading') {
                node.downloadStatuses = { 0: '加载中', 1: '加载中', 2: '加载中', 3: '加载中' };
            } else if (targetPhase === 'waiting') {
                node.downloadStatuses = {};
                node.waitingRemainingSec = 3;
            }
            if (typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function') {
                window.updatePreviewNodeGenerationPhaseInPlace(node, targetPhase);
            } else if (typeof window.markNodeDirty === 'function') {
                window.markNodeDirty(node.id);
            }
        });

        if (typeof window.updatePreviewNodeGenerationPhaseInPlace !== 'function' && typeof window.renderNodes === 'function') {
            window.renderNodes();
        }
        if (typeof window.showToast === 'function') {
            window.showToast(`已将 ${testNodes.length} 个测试节点切换为【${targetPhase}】阶段`);
        }
        addLog('debug', `已批量切换 ${testNodes.length} 个测试节点至 ${targetPhase} 阶段`);
        renderPanel();
    }

    function simulateDownloadProgress() {
        const testNodes = getDebugTestNodes();
        if (testNodes.length === 0) {
            if (typeof window.showToast === 'function') window.showToast('请先添加测试节点');
            return;
        }

        if (animProgressSimTimer) {
            clearInterval(animProgressSimTimer);
            animProgressSimTimer = null;
            if (typeof window.showToast === 'function') window.showToast('已暂停进度爬升模拟');
            renderPanel();
            return;
        }

        let currentPct = 5;
        testNodes.forEach(node => {
            node.generationPhase = 'downloading';
            node.downloadStatuses = { 0: '5%', 1: '10%', 2: '15%', 3: '20%' };
            if (typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function') {
                window.updatePreviewNodeGenerationPhaseInPlace(node, 'downloading');
            } else if (typeof window.markNodeDirty === 'function') {
                window.markNodeDirty(node.id);
            }
        });
        if (typeof window.updatePreviewNodeGenerationPhaseInPlace !== 'function' && typeof window.renderNodes === 'function') {
            window.renderNodes();
        }

        animProgressSimTimer = setInterval(() => {
            currentPct += 4;
            if (currentPct > 100) {
                currentPct = 0;
            }
            const activeTestNodes = getDebugTestNodes();
            if (activeTestNodes.length === 0) {
                clearInterval(animProgressSimTimer);
                animProgressSimTimer = null;
                return;
            }

            activeTestNodes.forEach(node => {
                const count = Array.isArray(node.results) ? node.results.length : 1;
                const nextStatuses = {};
                for (let i = 0; i < count; i++) {
                    const slotPct = Math.min(100, Math.max(0, currentPct + i * 5));
                    nextStatuses[i] = `${slotPct}%`;
                }
                node.downloadStatuses = nextStatuses;
                if (typeof window.updatePreviewNodeGenerationPhaseInPlace === 'function') {
                    window.updatePreviewNodeGenerationPhaseInPlace(node, 'downloading');
                } else if (typeof window.markNodeDirty === 'function') {
                    window.markNodeDirty(node.id);
                }
            });
        }, 120);

        if (typeof window.showToast === 'function') {
            window.showToast('已启动动态下载进度爬升模拟 (0% → 100%)');
        }
        addLog('perf', '启动动态下载进度模拟，通过局部 DOM 更新观测百分比胶囊过渡流畅度');
        renderPanel();
    }

    function handleAnimAction(action, btn) {
        if (action === 'add-generating-single') {
            addDebugAnimationNode('generating-single');
        } else if (action === 'add-generating-quad') {
            addDebugAnimationNode('generating-quad');
        } else if (action === 'add-downloading-indeterminate') {
            addDebugAnimationNode('downloading-indeterminate');
        } else if (action === 'add-downloading-progress') {
            addDebugAnimationNode('downloading-progress');
        } else if (action === 'add-mixed') {
            addDebugAnimationNode('mixed');
        } else if (action === 'batch-stress-5') {
            batchAddDebugAnimationNodes(5, 'generating-quad');
        } else if (action === 'batch-stress-10') {
            batchAddDebugAnimationNodes(10, 'generating-quad');
        } else if (action === 'clear-all') {
            clearAllDebugAnimationNodes();
        } else if (action === 'switch-generating') {
            switchAllTestNodesPhase('generating');
        } else if (action === 'switch-downloading') {
            switchAllTestNodesPhase('downloading');
        } else if (action === 'switch-waiting') {
            switchAllTestNodesPhase('waiting');
        } else if (action === 'sim-progress') {
            simulateDownloadProgress();
        } else if (action === 'toggle-hz-slider') {
            toggleHzSlider();
        } else if (action === 'copy-hz-probe') {
            copyHzProbeReport();
        } else if (action === 'reset-hz-probe') {
            resetHzProbeSnapshot();
            renderPanel();
        }
    }

    window.debugAnimationTest = {
        add: addDebugAnimationNode,
        batch: batchAddDebugAnimationNodes,
        clear: clearAllDebugAnimationNodes,
        switchPhase: switchAllTestNodesPhase,
        simulateProgress: simulateDownloadProgress,
        getStats: getDebugTestNodeStats
    };

    function renderAnimTestTab() {
        const stats = getDebugTestNodeStats();
        const fpsVal = stateRef.fps ? stateRef.fps.toFixed(0) : '--';
        const fpsClass = stateRef.fps >= 50 ? 'status-good' : (stateRef.fps >= 30 ? 'status-warn' : 'status-bad');
        const isSimulating = !!animProgressSimTimer;
        const snap = hzProbe.lastSnapshot;
        const zeroClass = snap ? (snap.zeroRatioPct >= 18 ? 'status-bad' : (snap.zeroRatioPct >= 6 ? 'status-warn' : 'status-good')) : '';
        const mouseClass = snap ? (snap.mouseHz < snap.rafFps * 0.78 ? 'status-bad' : 'status-good') : '';
        const deltasHtml = snap && snap.recentDeltas.length > 0
            ? snap.recentDeltas.map(v => `<span class="${v === 0 ? 'delta-zero' : 'delta-num'}">${v}</span>`).join(' ')
            : '<span class="delta-empty">等待拖动采样...</span>';

        return `
            <div class="debug-animtest-dashboard">
                <!-- 实时指标横幅 -->
                <div class="debug-anim-metrics-banner">
                    <div class="debug-anim-metric-item">
                        <span class="debug-anim-metric-num">${stats.nodeCount}</span>
                        <span class="debug-anim-metric-desc">测试节点</span>
                    </div>
                    <div class="debug-anim-metric-item">
                        <span class="debug-anim-metric-num">${stats.unitCount}</span>
                        <span class="debug-anim-metric-desc">动效渲染单元</span>
                    </div>
                    <div class="debug-anim-metric-item">
                        <span class="debug-anim-metric-num ${fpsClass}">${fpsVal}</span>
                        <span class="debug-anim-metric-desc">实时帧率 FPS</span>
                    </div>
                    <div class="debug-anim-metric-item">
                        <span class="debug-anim-metric-num status-good">GPU</span>
                        <span class="debug-anim-metric-desc">硬件合成 (Zero Layout)</span>
                    </div>
                </div>

                <!-- 160Hz 抖动定位自测（滑块对比 + 鼠标采样率） -->
                <div class="debug-anim-section debug-hz-probe-section">
                    <div class="debug-section-title">${SVG_ICONS.tasks}<span>160Hz 抖动定位自测（滑块对比 + 鼠标采样率${snap ? ` · ${escapeHtml(snap.scene)}` : ''}）</span></div>
                    <div class="debug-anim-ctrl-group">
                        <button type="button" class="debug-ctrl-btn ${hzProbe.sliderActive ? 'active-pulse' : ''}" data-anim-action="toggle-hz-slider">
                            ${hzProbe.sliderActive ? '⏹ 关闭 160Hz 匀速参照滑块' : '▶ 开启 160Hz 匀速参照滑块'}
                        </button>
                        <button type="button" class="debug-ctrl-btn" data-anim-action="copy-hz-probe">📋 复制测速数据</button>
                        <button type="button" class="debug-ctrl-btn" data-anim-action="reset-hz-probe">↺ 清空快照</button>
                    </div>
                    <div class="debug-hz-probe-grid">
                        <div class="debug-hz-metric-card">
                            <span class="debug-hz-metric-label">rAF 帧率 / P95 / Max</span>
                            <strong class="debug-hz-metric-val">${snap ? `${snap.rafFps}Hz · ${snap.rafP95Ms}/${snap.rafMaxMs}ms` : `${fpsVal}Hz · ${hzProbe.rafP95Ms.toFixed(1)}/${hzProbe.rafMaxMs.toFixed(1)}ms`}</strong>
                        </div>
                        <div class="debug-hz-metric-card">
                            <span class="debug-hz-metric-label">mousemove 有效率</span>
                            <strong class="debug-hz-metric-val ${mouseClass}">${snap ? `${snap.mouseHz} Hz` : '-- Hz'}</strong>
                        </div>
                        <div class="debug-hz-metric-card">
                            <span class="debug-hz-metric-label">pointer / 合并总数</span>
                            <strong class="debug-hz-metric-val">${snap ? `${snap.pointerHz} / ${snap.coalescedHz} Hz` : '--'}</strong>
                        </div>
                        <div class="debug-hz-metric-card">
                            <span class="debug-hz-metric-label">pointerrawupdate</span>
                            <strong class="debug-hz-metric-val">${snap ? (snap.rawHz === null ? '不支持' : `${snap.rawHz} Hz`) : (hzProbe.rawSupported ? '-- Hz' : '不支持')}</strong>
                        </div>
                        <div class="debug-hz-metric-card">
                            <span class="debug-hz-metric-label">拖动空帧占比 (Δpx=0)</span>
                            <strong class="debug-hz-metric-val ${zeroClass}">${snap ? `${snap.zeroRatioPct}%` : '--%'}</strong>
                        </div>
                        <div class="debug-hz-metric-card">
                            <span class="debug-hz-metric-label">步进抖动 CV</span>
                            <strong class="debug-hz-metric-val">${snap ? `${snap.jitterCvPct}%` : '--%'}</strong>
                        </div>
                    </div>
                    <div class="debug-hz-deltas"><span class="debug-hz-deltas-label">最近20帧 Δpx:</span> ${deltasHtml}</div>
                    <div class="debug-hz-verdict">${escapeHtml(getHzProbeVerdict(snap))}</div>
                </div>

                <!-- 预设动效节点快捷生成 -->
                <div class="debug-anim-section">
                    <div class="debug-section-title">${SVG_ICONS.sparkles}<span>自由添加动效节点 (以当前视野居中生成)</span></div>
                    <div class="debug-anim-button-grid">
                        <button type="button" class="debug-anim-btn" data-anim-action="add-generating-single">
                            <span class="debug-anim-btn-icon">⚡</span>
                            <div class="debug-anim-btn-info">
                                <strong>+ 单图生成中</strong>
                                <small>单格子折叠方块动效</small>
                            </div>
                        </button>
                        <button type="button" class="debug-anim-btn" data-anim-action="add-generating-quad">
                            <span class="debug-anim-btn-icon">📦</span>
                            <div class="debug-anim-btn-info">
                                <strong>+ 四图生成中</strong>
                                <small>2×2 并发几何穿梭</small>
                            </div>
                        </button>
                        <button type="button" class="debug-anim-btn" data-anim-action="add-downloading-indeterminate">
                            <span class="debug-anim-btn-icon">↔</span>
                            <div class="debug-anim-btn-info">
                                <strong>+ 下载中 (穿梭条)</strong>
                                <small>纯 GPU 合成往返穿梭</small>
                            </div>
                        </button>
                        <button type="button" class="debug-anim-btn" data-anim-action="add-downloading-progress">
                            <span class="debug-anim-btn-icon">📊</span>
                            <div class="debug-anim-btn-info">
                                <strong>+ 下载中 (进度条)</strong>
                                <small>平滑百分比填充胶囊</small>
                            </div>
                        </button>
                        <button type="button" class="debug-anim-btn debug-anim-btn-highlight" data-anim-action="add-mixed">
                            <span class="debug-anim-btn-icon">✨</span>
                            <div class="debug-anim-btn-info">
                                <strong>+ 动效混合状态节点</strong>
                                <small>等待 / 生成 / 穿梭 / 进度全集成</small>
                            </div>
                        </button>
                    </div>
                </div>

                <!-- 高并发压力测试区 -->
                <div class="debug-anim-section">
                    <div class="debug-section-title">${SVG_ICONS.tasks}<span>高压负载与多节点并发测试</span></div>
                    <div class="debug-anim-stress-bar">
                        <button type="button" class="debug-stress-btn" data-anim-action="batch-stress-5">
                            ⚡ 一键添加 5 个并发节点 (20个动画单元)
                        </button>
                        <button type="button" class="debug-stress-btn debug-stress-btn-heavy" data-anim-action="batch-stress-10">
                            🔥 一键添加 10 个极限高压节点 (40个动画单元)
                        </button>
                    </div>
                </div>

                <!-- 仿真动态驱动与阶段切换 -->
                <div class="debug-anim-section">
                    <div class="debug-section-title">${SVG_ICONS.clock}<span>动态仿真与全节点阶段切换</span></div>
                    <div class="debug-anim-ctrl-group">
                        <button type="button" class="debug-ctrl-btn ${isSimulating ? 'active-pulse' : ''}" data-anim-action="sim-progress">
                            ${isSimulating ? '⏸ 停止进度爬升模拟' : '▶ 模拟下载进度爬升 (0% → 100%)'}
                        </button>
                        <button type="button" class="debug-ctrl-btn" data-anim-action="switch-generating">全部切为【生成中】</button>
                        <button type="button" class="debug-ctrl-btn" data-anim-action="switch-downloading">全部切为【下载中】</button>
                        <button type="button" class="debug-ctrl-btn" data-anim-action="switch-waiting">全部切为【等待中】</button>
                    </div>
                </div>

                <!-- 清理与复位 -->
                <div class="debug-anim-section debug-anim-clean-section">
                    <button type="button" class="debug-clean-btn" data-anim-action="clear-all" ${stats.nodeCount === 0 ? 'disabled' : ''}>
                        ${SVG_ICONS.trash}<span>清空当前全部测试节点 (${stats.nodeCount})</span>
                    </button>
                    <span class="debug-clean-tip">仅移除调试模式生成的测试节点，绝不影响画布原有的正常节点与连线</span>
                </div>
            </div>
        `;
    }

    function renderPanel() {
        if (!stateRef.enabled || !stateRef.body) return;
        const mode = window.state?.interaction?.mode;
        if (mode === 'panning' || mode === 'dragging_node' || window.viewport?.classList.contains('is-zooming')) {
            return;
        }
        updateBanner();
        if (stateRef.currentTab === 'overview') {
            stateRef.body.innerHTML = renderOverviewTab();
        } else if (stateRef.currentTab === 'animtest') {
            stateRef.body.innerHTML = renderAnimTestTab();
        } else if (stateRef.currentTab === 'tasks') {
            stateRef.body.innerHTML = renderTasksTab();
        } else if (stateRef.currentTab === 'logs') {
            stateRef.body.innerHTML = renderLogsTab();
        } else if (stateRef.currentTab === 'assets') {
            stateRef.body.innerHTML = renderAssetsTab();
        }
    }

    function renderLogList() {
        if (!stateRef.enabled || !stateRef.logList) return;
        let filtered = stateRef.logs;
        if (stateRef.logFilter !== 'all') {
            filtered = stateRef.logs.filter(item => {
                if (stateRef.logFilter === 'longtask') return item.type === 'longtask';
                if (stateRef.logFilter === 'perf') return item.type === 'perf';
                if (stateRef.logFilter === 'error') return item.type === 'error' || item.type === 'generation-failed';
                if (stateRef.logFilter === 'native') return item.type === 'native';
                return true;
            });
        }
        const latest = filtered.slice(-100).reverse();
        stateRef.logList.innerHTML = latest.map(item => {
            const detailStr = item.detail ? escapeHtml(JSON.stringify(item.detail, null, 2)) : '';
            return `
                <div class="debug-log-item debug-log-${escapeHtml(item.type)}">
                    <div class="debug-log-item-header">
                        <span class="debug-log-time">${escapeHtml(item.time.slice(11, 19))}</span>
                        <span class="debug-log-badge">${escapeHtml(item.type)}</span>
                        <span class="debug-log-msg">${escapeHtml(item.message)}</span>
                    </div>
                    ${detailStr ? `<div class="debug-log-detail">${detailStr}</div>` : ''}
                </div>
            `;
        }).join('');
    }

    function tickFps(ts) {
        if (!stateRef.enabled) return;
        sampleHzProbeFrame(ts);
        if (!stateRef.lastFrameTs) stateRef.lastFrameTs = ts;
        stateRef.frameCount++;
        const elapsed = ts - stateRef.lastFrameTs;
        if (elapsed >= SAMPLE_INTERVAL) {
            stateRef.fps = (stateRef.frameCount * 1000) / elapsed;
            if (stateRef.fps < stateRef.minFps && stateRef.fps > 5) {
                stateRef.minFps = Math.round(stateRef.fps);
            }
            stateRef.frameCount = 0;
            stateRef.lastFrameTs = ts;
        }
        stateRef.rafId = requestAnimationFrame(tickFps);
    }

    function startSampling() {
        stopSampling();
        installHzProbeListeners();
        stateRef.sampleTimer = setInterval(renderPanel, SAMPLE_INTERVAL);
        stateRef.rafId = requestAnimationFrame(tickFps);
        fetchNativeStats();
        stateRef.nativeTimer = setInterval(fetchNativeStats, SAMPLE_INTERVAL);
        startHeartbeatWatchdog();
    }

    function stopSampling() {
        removeHzProbeListeners();
        stopHzSlider();
        hzProbe.prevRafTs = 0;
        if (stateRef.sampleTimer) clearInterval(stateRef.sampleTimer);
        if (stateRef.nativeTimer) clearInterval(stateRef.nativeTimer);
        if (stateRef.rafId) cancelAnimationFrame(stateRef.rafId);
        stopHeartbeatWatchdog();
        stateRef.sampleTimer = null;
        stateRef.nativeTimer = null;
        stateRef.rafId = null;
        stateRef.lastFrameTs = 0;
        stateRef.frameCount = 0;
    }

    function fetchNativeStats() {
        if (!stateRef.enabled || !window.nativeBridge || !window.nativeBridge.isAvailable || !window.nativeBridge.isAvailable()) return;
        window.nativeBridge.request('getPerformanceStats', {}, { timeoutMs: 800 })
            .then(stats => { stateRef.nativeStats = stats || null; renderPanel(); })
            .catch(() => { stateRef.nativeStats = null; });
    }

    function setEnabled(enabled, { persist = true } = {}) {
        const next = !!enabled;
        if (persist && !commitAppPreference('debugMode', next)) return false;
        if (typeof syncDebugModeClass === 'function') syncDebugModeClass();
        const debugModeEl = document.getElementById('cfg-debug-mode');
        if (debugModeEl) debugModeEl.checked = next;

        if (stateRef.enabled === next) return true;
        stateRef.enabled = next;

        if (next) {
            ensurePanel();
            installWrappers();
            installErrorListeners();
            installLongTaskObserver();
            stateRef.panel.classList.add('show');
            restorePanelPosition();
            addLog('debug', '调试与性能监控已激活', {
                version: window.CANVAS_VERSION || 'v6.63',
                userAgent: navigator.userAgent
            });
            startSampling();
            renderPanel();
        } else {
            stopSampling();
            if (stateRef.panel) stateRef.panel.classList.remove('show');
            restoreWrappers();
        }
        return true;
    }

    function toggle() {
        setEnabled(!stateRef.enabled);
        return stateRef.enabled;
    }

    function clearLogs() {
        stateRef.logs = [];
        stateRef.droppedLogs = 0;
        renderLogList();
        addLog('debug', '诊断日志已清空');
    }

    function getLogText() {
        return JSON.stringify(buildDiagnosticSnapshot(), null, 2);
    }

    function submitLogDownload(blob, name) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        try {
            a.href = url;
            a.download = name;
            document.body.appendChild(a);
            a.click();
        } finally {
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
        }
    }

    async function exportLogPackage(button) {
        if (button.disabled) return;
        button.disabled = true;
        try {
            const labels = WRAPPED_FUNCTION_CONFIGS.map(config => config.label).concat('桌面接口');
            const log = await window.operationLog.snapshot();
            const images = summarizeImageInventory();
            const packed = getWorkspaceImageResourceSummary();
            const archive = await buildDebugLogPackage(stateRef, labels, log, {
                imageCount: images.count, imageBytes: images.totalBytes, thumbOnly: images.thumbOnlyCount,
                resourceCount: packed.count, resourceBytes: packed.totalBytes,
                mountedNodes: getMountedNodeCount(), visibleImages: getVisibleImageCount(),
                heapBytes: readMemoryStats()?.used, viewportWidth: innerWidth, viewportHeight: innerHeight
            });
            const suffix = crypto.getRandomValues(new Uint32Array(1))[0].toString(16);
            submitLogDownload(archive, `Kaguya_Logs_${Date.now()}_${suffix}.zip`);
            window.showToast?.(log.persistent ? '已发起日志包下载，请在下载目录查看' : '本机日志存储不可用，仅导出本窗口临时记录', log.persistent ? 'success' : 'warning');
        } catch {
            window.showToast?.('日志包导出失败，请重试', 'warning');
        } finally {
            button.disabled = false;
        }
    }

    const exportButton = document.getElementById('export-operation-log');
    exportButton?.addEventListener('click', () => exportLogPackage(exportButton));

    // 全局导出与挂载
    window.debugMonitor = {
        enable: () => setEnabled(true),
        disable: () => setEnabled(false),
        toggle,
        setEnabled,
        startTask,
        addLog,
        getLogText,
        getDiagnosticSnapshot: buildDiagnosticSnapshot,
        getState: () => stateRef
    };


    window.addEventListener('DOMContentLoaded', () => {
        if (window.appSettings && window.appSettings.debugMode) setEnabled(true, { persist: false });
    });
})();
