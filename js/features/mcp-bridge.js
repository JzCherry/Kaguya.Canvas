// === MCP 本地服务与画布远程控制桥接 (Kaguya.Canvas MCP Bridge) ===
(function () {
    const MCP_CONFIG_KEY = 'kaguya_mcp_config_v1';
    const MCP_LOGS_KEY = 'kaguya_mcp_operation_logs_v1';
    const MAX_MCP_LOGS = 200;
    const MAX_DEBUG_ERRORS = 60;

    const recentConsoleErrors = [];
    let mcpLogs = [];
    let mcpConfig = { enabled: false, port: 38439, allowEvalJs: false, authToken: '' };
    let mcpTokenRevealed = false;
    let lastMcpStatus = {
        enabled: false,
        running: false,
        requestedPort: 38439,
        actualPort: 38439,
        status: 'stopped',
        message: '',
        endpointUrl: ''
    };
    let mcpInitialized = false;

    function generateMcpAuthToken() {
        try {
            if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
                const bytes = new Uint8Array(16);
                window.crypto.getRandomValues(bytes);
                return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
            }
        } catch { }
        return (
            Date.now().toString(16) +
            Math.random().toString(16).slice(2) +
            Math.random().toString(16).slice(2)
        ).slice(0, 32).padEnd(32, '0');
    }

    function maskMcpAuthToken(token) {
        const raw = String(token || '');
        if (!raw) return '未生成';
        if (raw.length <= 10) return '••••••••';
        return `${raw.slice(0, 6)}••••••••••••${raw.slice(-4)}`;
    }

    // 轻量异常捕获环缓冲（仅记录，不改变原有行为）
    function installErrorRingBuffer() {
        if (window.__kaguyaMcpErrorHooked) return;
        window.__kaguyaMcpErrorHooked = true;

        const pushError = (kind, message, stack = '') => {
            recentConsoleErrors.unshift({
                time: new Date().toISOString(),
                kind,
                message: String(message || '').slice(0, 800),
                stack: String(stack || '').slice(0, 1200)
            });
            if (recentConsoleErrors.length > MAX_DEBUG_ERRORS) {
                recentConsoleErrors.length = MAX_DEBUG_ERRORS;
            }
        };

        const origConsoleError = console.error;
        console.error = function (...args) {
            try {
                const msg = args.map(a => {
                    if (a instanceof Error) return `${a.message}\n${a.stack || ''}`;
                    if (typeof a === 'object') {
                        try { return JSON.stringify(a); } catch { return String(a); }
                    }
                    return String(a);
                }).join(' ');
                pushError('console.error', msg);
            } catch { }
            return origConsoleError.apply(this, args);
        };

        window.addEventListener('error', (event) => {
            pushError('window.error', event.message || 'Script error', event.error?.stack || `${event.filename}:${event.lineno}`);
        });

        window.addEventListener('unhandledrejection', (event) => {
            const reason = event.reason;
            pushError('unhandledrejection', reason?.message || String(reason || 'Promise rejected'), reason?.stack || '');
        });
    }

    function loadMcpConfig() {
        let shouldSave = false;
        try {
            const raw = localStorage.getItem(MCP_CONFIG_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                mcpConfig.enabled = parsed.enabled === true;
                const p = parseInt(parsed.port, 10);
                mcpConfig.port = (Number.isFinite(p) && p >= 1024 && p <= 65535) ? p : 38439;
                mcpConfig.allowEvalJs = parsed.allowEvalJs === true;
                mcpConfig.authToken = typeof parsed.authToken === 'string' ? parsed.authToken.trim() : '';
            } else {
                mcpConfig.enabled = false;
                shouldSave = true;
            }
        } catch {
            mcpConfig.enabled = false;
        }
        if (!mcpConfig.authToken) {
            mcpConfig.authToken = generateMcpAuthToken();
            shouldSave = true;
        }
        if (shouldSave) saveMcpConfig();
    }

    function saveMcpConfig() {
        try {
            localStorage.setItem(MCP_CONFIG_KEY, JSON.stringify(mcpConfig));
        } catch { }
    }

    function loadMcpLogs() {
        try {
            const raw = localStorage.getItem(MCP_LOGS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) mcpLogs = parsed.slice(0, MAX_MCP_LOGS);
            }
        } catch {
            mcpLogs = [];
        }
    }

    function saveMcpLogs() {
        try {
            localStorage.setItem(MCP_LOGS_KEY, JSON.stringify(mcpLogs.slice(0, MAX_MCP_LOGS)));
        } catch { }
    }

    function formatTimeLabel(date = new Date()) {
        const pad = n => String(n).padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    }

    function recordMcpOperationLog(entry) {
        const record = {
            id: 'mcplog_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            time: formatTimeLabel(),
            toolName: entry.toolName || 'unknown',
            summary: entry.summary || entry.toolName || '',
            status: entry.status === 'error' ? 'error' : 'success',
            durationMs: Number(entry.durationMs) || 0,
            errorMessage: entry.errorMessage || ''
        };
        mcpLogs.unshift(record);
        if (mcpLogs.length > MAX_MCP_LOGS) {
            mcpLogs.length = MAX_MCP_LOGS;
        }
        saveMcpLogs();
        renderMcpLogsUI();
    }

    // 过滤超大 base64 字段，避免把上下文撑爆
    function sanitizeNodeForMcp(node, full = false) {
        if (!node || typeof node !== 'object') return null;
        const base = {
            id: node.id,
            type: node.type,
            title: node.title || '',
            x: Math.round(Number(node.x) || 0),
            y: Math.round(Number(node.y) || 0),
            width: Math.round(Number(node.width) || 0),
            height: Math.round(Number(node.height) || 0)
        };
        if (node.content !== undefined) {
            const text = String(node.content || '');
            base.content = full ? text : (text.length > 300 ? text.slice(0, 300) + `... [len=${text.length}]` : text);
        }
        if (node.prompt) {
            const p = String(node.prompt);
            base.prompt = full ? p : (p.length > 300 ? p.slice(0, 300) + `... [len=${p.length}]` : p);
        }
        if (node.model) base.model = node.model;
        if (node.aspectRatio) base.aspectRatio = node.aspectRatio;
        if (node.imageSize) base.imageSize = node.imageSize;
        if (node.imageCount) base.imageCount = node.imageCount;
        if (node.isGenerating) base.isGenerating = true;
        if (node.origW && node.origH) {
            base.origW = node.origW;
            base.origH = node.origH;
        }
        if (node.filename) base.filename = node.filename;
        if (Array.isArray(node.results) && node.results.length > 0) {
            base.resultsCount = node.results.length;
            if (full) {
                base.results = node.results.map((r, idx) => ({
                    index: idx,
                    status: r?.status || '',
                    error: r?.error || '',
                    width: r?.origW || r?.width || null,
                    height: r?.origH || r?.height || null,
                    hasImage: Boolean(r?.url || r?.fullImage || r?.thumb || r?.imageRef)
                }));
            }
        }
        if (Array.isArray(node.messages) && node.messages.length > 0) {
            base.messagesCount = node.messages.length;
            if (full) {
                base.messages = node.messages.slice(-12).map(m => ({
                    role: m?.role || '',
                    content: String(m?.content || '').slice(0, 1200)
                }));
            }
        }
        if (node.type === 'camera') {
            base.camera = {
                yaw: node.yaw,
                pitch: node.pitch,
                roll: node.roll,
                distance: node.distance,
                focalLength: node.focalLength,
                generatedPrompt: node.generatedPrompt
            };
        }
        if (full) {
            base.hasThumb = Boolean(node.thumb);
            base.hasFullImage = Boolean(node.fullImage);
            base.imageRef = node.imageRef || '';
        }
        return base;
    }

    function refreshCanvasAfterMutation(changedNodeIds = [], recordHist = true) {
        if (Array.isArray(changedNodeIds) && typeof window.markNodeDirty === 'function') {
            changedNodeIds.forEach(id => window.markNodeDirty(id));
        }
        if (typeof window.renderNodes === 'function') window.renderNodes();
        if (typeof window.renderEdges === 'function') window.renderEdges();
        if (recordHist && typeof window.recordHistory === 'function') {
            window.recordHistory({ changedNodeIds });
        }
        window.canvasDirty = true;
    }

    const MCP_TOOLS = [
        {
            name: 'get_canvas_state',
            description: '获取当前画布工作区、标签页、视口位置缩放、选中节点以及所有节点摘要和连线关系。',
            inputSchema: { type: 'object', properties: {} }
        },
        {
            name: 'get_node_detail',
            description: '获取指定节点的完整详情（提示词、参数、对话消息、生成结果状态等，自动省略超长 base64）。',
            inputSchema: {
                type: 'object',
                properties: {
                    nodeId: { type: 'string', description: '目标节点 ID' }
                },
                required: ['nodeId']
            }
        },
        {
            name: 'create_node',
            description: '在画布指定坐标创建一个新节点（支持 text/ai/chat/preview/image/compare/crop/stitch/imageProcessor/sketch/camera/parallel/folder/group），可选自动连线与选中。',
            inputSchema: {
                type: 'object',
                properties: {
                    type: { type: 'string', description: '节点类型，如 text, ai, chat, preview, camera, compare, crop, stitch, imageProcessor, sketch, group' },
                    x: { type: 'number', description: '画布世界坐标 X' },
                    y: { type: 'number', description: '画布世界坐标 Y' },
                    width: { type: 'number' },
                    height: { type: 'number' },
                    title: { type: 'string' },
                    content: { type: 'string', description: '文本节点内容' },
                    prompt: { type: 'string', description: 'AI 绘图节点提示词' },
                    model: { type: 'string', description: '模型 ID' },
                    aspectRatio: { type: 'string' },
                    imageSize: { type: 'string' },
                    imageCount: { type: 'string' },
                    connectFromNodeId: { type: 'string', description: '可选：从该节点输出连线到新节点' },
                    connectToNodeId: { type: 'string', description: '可选：从新节点输出连线到该节点' },
                    select: { type: 'boolean', description: '是否选中新创建的节点' }
                },
                required: ['type', 'x', 'y']
            }
        },
        {
            name: 'update_node',
            description: '修改指定节点的属性（坐标、尺寸、标题、文本、提示词、模型、参数等）。',
            inputSchema: {
                type: 'object',
                properties: {
                    nodeId: { type: 'string' },
                    patch: { type: 'object', description: '要更新的键值对，如 { x, y, width, height, title, content, prompt, model, aspectRatio, imageSize, imageCount }' }
                },
                required: ['nodeId', 'patch']
            }
        },
        {
            name: 'delete_nodes',
            description: '删除指定 ID 列表的节点及其关联连线。',
            inputSchema: {
                type: 'object',
                properties: {
                    nodeIds: { type: 'array', items: { type: 'string' } }
                },
                required: ['nodeIds']
            }
        },
        {
            name: 'connect_nodes',
            description: '在两个节点之间建立连线。',
            inputSchema: {
                type: 'object',
                properties: {
                    sourceId: { type: 'string' },
                    targetId: { type: 'string' },
                    sourcePort: { type: 'string', description: '默认 output' },
                    targetPort: { type: 'string', description: '默认 input' }
                },
                required: ['sourceId', 'targetId']
            }
        },
        {
            name: 'disconnect_nodes',
            description: '断开两个节点之间的连线，或断开指定节点的全部/部分连线。',
            inputSchema: {
                type: 'object',
                properties: {
                    sourceId: { type: 'string' },
                    targetId: { type: 'string' }
                }
            }
        },
        {
            name: 'select_nodes',
            description: '设置画布当前选中的节点列表，可选自动移动视口聚焦。',
            inputSchema: {
                type: 'object',
                properties: {
                    nodeIds: { type: 'array', items: { type: 'string' } },
                    focusViewport: { type: 'boolean' }
                },
                required: ['nodeIds']
            }
        },
        {
            name: 'set_viewport',
            description: '控制画布视口平移与缩放，或聚焦到指定节点/全部节点。',
            inputSchema: {
                type: 'object',
                properties: {
                    zoom: { type: 'number' },
                    panX: { type: 'number' },
                    panY: { type: 'number' },
                    focusNodeId: { type: 'string' },
                    fitAll: { type: 'boolean' }
                }
            }
        },
        {
            name: 'run_node',
            description: '触发执行指定 AI 绘图节点生图或对话节点发送消息（拥有完整权限）。',
            inputSchema: {
                type: 'object',
                properties: {
                    nodeId: { type: 'string' },
                    message: { type: 'string', description: '若为 chat 节点，可传入要发送的消息内容' },
                    wait: { type: 'boolean', description: '是否等待执行完成再返回，默认 false 立即返回已启动' }
                },
                required: ['nodeId']
            }
        },
        {
            name: 'undo_redo',
            description: '执行画布撤销或重做操作。',
            inputSchema: {
                type: 'object',
                properties: {
                    action: { type: 'string', enum: ['undo', 'redo'] }
                },
                required: ['action']
            }
        },
        {
            name: 'capture_canvas_screenshot',
            description: '截取当前画布客户端的实时界面截图，返回 PNG 图片用于视觉排错。',
            inputSchema: { type: 'object', properties: {} }
        },
        {
            name: 'get_debug_info',
            description: '获取画布前端近期报错日志、性能监控状态及系统运行诊断信息。',
            inputSchema: { type: 'object', properties: {} }
        },
        {
            name: 'eval_js',
            description: '在画布页面上下文中执行任意 JavaScript 代码并返回序列化结果，用于深度排查 Bug 或执行自定义画布操作。',
            inputSchema: {
                type: 'object',
                properties: {
                    code: { type: 'string', description: '要执行的 JS 代码（支持 async/await 与 return）' }
                },
                required: ['code']
            }
        }
    ];

    async function executeMcpTool(toolName, args = {}) {
        const st = window.state;
        if (!st) throw new Error('Canvas state is not initialized');

        switch (toolName) {
            case 'get_canvas_state': {
                const tabs = typeof window.getWorkspaceTabsSnapshot === 'function' ? window.getWorkspaceTabsSnapshot() : null;
                const payload = {
                    viewport: {
                        zoom: Number(st.zoom) || 1,
                        panX: Math.round(Number(st.panX) || 0),
                        panY: Math.round(Number(st.panY) || 0),
                        windowWidth: window.innerWidth,
                        windowHeight: window.innerHeight
                    },
                    selectedNodeIds: Array.from(st.selectedNodes || []),
                    nodeCount: st.nodes.length,
                    edgeCount: st.edges.length,
                    nodes: st.nodes.map(n => sanitizeNodeForMcp(n, false)),
                    edges: st.edges.map(e => ({
                        source: e.source,
                        target: e.target,
                        sourcePort: e.sourcePort || 'output',
                        targetPort: e.targetPort || 'input'
                    })),
                    workspaceTabs: tabs
                };
                return { summary: `读取画布状态 (${st.nodes.length} 节点, ${st.edges.length} 连线)`, data: payload };
            }

            case 'get_node_detail': {
                const node = st.nodes.find(n => n.id === args.nodeId);
                if (!node) throw new Error(`Node not found: ${args.nodeId}`);
                return { summary: `查看节点详情 (${node.id})`, data: sanitizeNodeForMcp(node, true) };
            }

            case 'create_node': {
                if (typeof window.createNode !== 'function') throw new Error('createNode is not available');
                const parsedX = Number(args.x);
                const parsedY = Number(args.y);
                const opts = {
                    type: args.type || 'text',
                    x: Number.isFinite(parsedX) ? parsedX : 0,
                    y: Number.isFinite(parsedY) ? parsedY : 0,
                    title: args.title,
                    content: args.content,
                    prompt: args.prompt,
                    model: args.model,
                    aspectRatio: args.aspectRatio,
                    imageSize: args.imageSize,
                    imageCount: args.imageCount,
                    width: Number.isFinite(Number(args.width)) ? Number(args.width) : undefined,
                    height: Number.isFinite(Number(args.height)) ? Number(args.height) : undefined,
                    fromAutoChain: true,
                    deferRender: true,
                    _keepContent: true
                };
                const newId = window.createNode(opts);
                if (args.connectFromNodeId) {
                    const src = st.nodes.find(n => n.id === args.connectFromNodeId);
                    if (src) {
                        st.edges.push({ source: src.id, target: newId, sourcePort: 'output', targetPort: 'input' });
                    }
                }
                if (args.connectToNodeId) {
                    const tgt = st.nodes.find(n => n.id === args.connectToNodeId);
                    if (tgt) {
                        st.edges.push({ source: newId, target: tgt.id, sourcePort: 'output', targetPort: 'input' });
                    }
                }
                if (args.select) {
                    st.selectedNodes.clear();
                    st.selectedNodes.add(newId);
                }
                refreshCanvasAfterMutation([newId, args.connectFromNodeId, args.connectToNodeId].filter(Boolean), true);
                const created = st.nodes.find(n => n.id === newId);
                return { summary: `创建 ${opts.type} 节点 (${newId})`, data: { nodeId: newId, node: sanitizeNodeForMcp(created, false) } };
            }

            case 'update_node': {
                const node = st.nodes.find(n => n.id === args.nodeId);
                if (!node) throw new Error(`Node not found: ${args.nodeId}`);
                const patch = args.patch && typeof args.patch === 'object' ? args.patch : {};
                const forbiddenKeys = new Set(['id', '__proto__', 'constructor', 'prototype']);
                const numericKeys = new Set(['x', 'y', 'width', 'height', 'imageCount']);
                const appliedKeys = [];
                Object.keys(patch).forEach(k => {
                    if (forbiddenKeys.has(k)) return;
                    if (numericKeys.has(k)) {
                        const numVal = Number(patch[k]);
                        if (!Number.isFinite(numVal)) return;
                        node[k] = numVal;
                    } else {
                        node[k] = patch[k];
                    }
                    appliedKeys.push(k);
                });
                refreshCanvasAfterMutation([node.id], true);
                return { summary: `更新节点 ${node.id} (${appliedKeys.join(', ')})`, data: sanitizeNodeForMcp(node, false) };
            }

            case 'delete_nodes': {
                const ids = new Set(Array.isArray(args.nodeIds) ? args.nodeIds : []);
                if (ids.size === 0) throw new Error('nodeIds is empty');
                const toRemoveNodes = st.nodes.filter(n => ids.has(n.id));
                toRemoveNodes.forEach(n => {
                    if (n.type === 'ai' && (n.isGenerating || Number(n.activeGenerationCount || 0) > 0) && typeof window.cancelAIImageGeneration === 'function') {
                        try { window.cancelAIImageGeneration(n.id); } catch (_) { }
                    }
                    if (window.NodeRegistry && typeof window.NodeRegistry.safeDestroy === 'function') {
                        window.NodeRegistry.safeDestroy(n);
                    }
                });
                const removedEdges = st.edges.filter(e => ids.has(e.source) || ids.has(e.target));
                const before = st.nodes.length;
                st.nodes = st.nodes.filter(n => !ids.has(n.id));
                st.edges = st.edges.filter(e => !ids.has(e.source) && !ids.has(e.target));
                ids.forEach(id => st.selectedNodes.delete(id));
                if (removedEdges.length > 0 && typeof window.refreshReferenceNodesAfterEdgesChanged === 'function') {
                    window.refreshReferenceNodesAfterEdgesChanged(removedEdges);
                }
                const affectedTargets = removedEdges.map(e => e.target).filter(id => !ids.has(id));
                const deletedCount = before - st.nodes.length;
                refreshCanvasAfterMutation(affectedTargets, true);
                return { summary: `删除 ${deletedCount} 个节点`, data: { deletedCount, requestedIds: Array.from(ids) } };
            }

            case 'connect_nodes': {
                const src = st.nodes.find(n => n.id === args.sourceId);
                const tgt = st.nodes.find(n => n.id === args.targetId);
                if (!src) throw new Error(`Source node not found: ${args.sourceId}`);
                if (!tgt) throw new Error(`Target node not found: ${args.targetId}`);
                const sourcePort = args.sourcePort || 'output';
                const targetPort = args.targetPort || 'input';
                const exists = st.edges.some(e => e.source === src.id && e.target === tgt.id && (e.sourcePort || 'output') === sourcePort && (e.targetPort || 'input') === targetPort);
                if (!exists) {
                    st.edges.push({ source: src.id, target: tgt.id, sourcePort, targetPort });
                    refreshCanvasAfterMutation([src.id, tgt.id], true);
                }
                return { summary: `连接节点 ${src.id} -> ${tgt.id}`, data: { connected: true, alreadyExisted: exists } };
            }

            case 'disconnect_nodes': {
                const before = st.edges.length;
                st.edges = st.edges.filter(e => {
                    if (args.sourceId && args.targetId) {
                        return !(e.source === args.sourceId && e.target === args.targetId);
                    }
                    if (args.sourceId) return e.source !== args.sourceId;
                    if (args.targetId) return e.target !== args.targetId;
                    return true;
                });
                const removed = before - st.edges.length;
                refreshCanvasAfterMutation([], true);
                return { summary: `断开 ${removed} 条连线`, data: { removedCount: removed } };
            }

            case 'select_nodes': {
                const ids = Array.isArray(args.nodeIds) ? args.nodeIds : [];
                st.selectedNodes.clear();
                ids.forEach(id => {
                    if (st.nodes.some(n => n.id === id)) st.selectedNodes.add(id);
                });
                if (typeof window.renderNodes === 'function') window.renderNodes();
                if (args.focusViewport && st.selectedNodes.size > 0) {
                    const first = st.nodes.find(n => st.selectedNodes.has(n.id));
                    if (first) {
                        const cx = first.x + (first.width || 300) / 2;
                        const cy = first.y + (first.height || 200) / 2;
                        st.panX = window.innerWidth / 2 - cx * st.zoom;
                        st.panY = window.innerHeight / 2 - cy * st.zoom;
                        if (typeof window.renderViewport === 'function') window.renderViewport();
                        else if (typeof window.applyViewportTransform === 'function') window.applyViewportTransform();
                        if (typeof window.renderEdges === 'function') window.renderEdges();
                    }
                }
                return { summary: `选中 ${st.selectedNodes.size} 个节点`, data: { selectedNodeIds: Array.from(st.selectedNodes) } };
            }

            case 'set_viewport': {
                if (args.focusNodeId) {
                    const node = st.nodes.find(n => n.id === args.focusNodeId);
                    if (!node) throw new Error(`Node not found: ${args.focusNodeId}`);
                    const targetZoom = Number(args.zoom) || st.zoom || 1;
                    st.zoom = Math.max(0.1, Math.min(4, targetZoom));
                    const cx = node.x + (node.width || 300) / 2;
                    const cy = node.y + (node.height || 200) / 2;
                    st.panX = window.innerWidth / 2 - cx * st.zoom;
                    st.panY = window.innerHeight / 2 - cy * st.zoom;
                } else if (args.fitAll && st.nodes.length > 0) {
                    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                    st.nodes.forEach(n => {
                        minX = Math.min(minX, n.x);
                        minY = Math.min(minY, n.y);
                        maxX = Math.max(maxX, n.x + (n.width || 300));
                        maxY = Math.max(maxY, n.y + (n.height || 200));
                    });
                    const w = Math.max(100, maxX - minX);
                    const h = Math.max(100, maxY - minY);
                    const fitZoom = Math.max(0.15, Math.min(1.5, Math.min((window.innerWidth - 160) / w, (window.innerHeight - 160) / h)));
                    st.zoom = fitZoom;
                    st.panX = window.innerWidth / 2 - ((minX + maxX) / 2) * fitZoom;
                    st.panY = window.innerHeight / 2 - ((minY + maxY) / 2) * fitZoom;
                } else {
                    if (args.zoom != null) {
                        const z = Number(args.zoom);
                        if (!Number.isFinite(z) || z <= 0) throw new Error('Invalid zoom value');
                        st.zoom = Math.max(0.1, Math.min(4, z));
                    }
                    if (args.panX != null) {
                        const px = Number(args.panX);
                        if (!Number.isFinite(px)) throw new Error('Invalid panX value');
                        st.panX = px;
                    }
                    if (args.panY != null) {
                        const py = Number(args.panY);
                        if (!Number.isFinite(py)) throw new Error('Invalid panY value');
                        st.panY = py;
                    }
                }
                if (typeof window.renderViewport === 'function') window.renderViewport();
                else if (typeof window.applyViewportTransform === 'function') window.applyViewportTransform();
                if (typeof window.renderEdges === 'function') window.renderEdges();
                return {
                    summary: `调整视口 (zoom=${st.zoom.toFixed(2)})`,
                    data: { zoom: st.zoom, panX: Math.round(st.panX), panY: Math.round(st.panY) }
                };
            }

            case 'run_node': {
                const node = st.nodes.find(n => n.id === args.nodeId);
                if (!node) throw new Error(`Node not found: ${args.nodeId}`);
                if (node.type === 'ai') {
                    if (typeof window.generateAIImage !== 'function') throw new Error('generateAIImage is not available');
                    const p = window.generateAIImage(node.id);
                    if (args.wait) await p;
                    return { summary: `触发 AI 绘图节点生成 (${node.id})`, data: { started: true, waited: !!args.wait, nodeId: node.id } };
                }
                if (node.type === 'chat') {
                    if (typeof window.sendChatMessage !== 'function') throw new Error('sendChatMessage is not available');
                    if (args.message !== undefined) node.chatDraft = String(args.message);
                    const p = window.sendChatMessage(node.id);
                    if (args.wait) await p;
                    return { summary: `触发对话节点发送 (${node.id})`, data: { started: true, waited: !!args.wait, nodeId: node.id } };
                }
                throw new Error(`Unsupported node type for run_node: ${node.type}`);
            }

            case 'undo_redo': {
                if (args.action === 'undo') {
                    if (typeof window.undo !== 'function') throw new Error('undo is not available');
                    window.undo();
                    return { summary: '执行画布撤销', data: { ok: true, action: 'undo' } };
                }
                if (args.action === 'redo') {
                    if (typeof window.redo !== 'function') throw new Error('redo is not available');
                    window.redo();
                    return { summary: '执行画布重做', data: { ok: true, action: 'redo' } };
                }
                throw new Error(`Invalid action: ${args.action}`);
            }

            case 'get_debug_info': {
                const perf = window.debugMonitor && typeof window.debugMonitor.getState === 'function'
                    ? window.debugMonitor.getState()
                    : null;
                const payload = {
                    version: document.title,
                    mcpStatus: lastMcpStatus,
                    recentErrors: recentConsoleErrors.slice(0, 30),
                    debugMonitor: perf,
                    canvasStats: {
                        nodes: st.nodes.length,
                        edges: st.edges.length,
                        dirtyNodes: st.dirtyNodes ? st.dirtyNodes.size : 0,
                        historyIndex: window.historyIndex,
                        historyLength: Array.isArray(window.historyStates) ? window.historyStates.length : 0,
                        canvasDirty: !!window.canvasDirty
                    }
                };
                return { summary: `读取调试信息 (${recentConsoleErrors.length} 条近期错误)`, data: payload };
            }

            case 'eval_js': {
                if (!mcpConfig.allowEvalJs) {
                    throw new Error('eval_js is disabled by default for security. Enable "允许调试脚本执行 (eval_js)" in Settings -> MCP 服务 first.');
                }
                const code = String(args.code || '');
                if (!code.trim()) throw new Error('code is empty');
                const fn = new Function(`return (async () => {\n${code}\n})();`);
                const res = await fn();
                let serialized;
                try {
                    serialized = res === undefined ? null : JSON.parse(JSON.stringify(res));
                } catch {
                    serialized = String(res);
                }
                return { summary: `执行调试脚本 (${code.split('\n')[0].slice(0, 48)})`, data: { result: serialized } };
            }

            default:
                throw new Error(`Unknown MCP tool: ${toolName}`);
        }
    }

    function sendBridgeResult(callId, resultObj) {
        if (!window.chrome || !window.chrome.webview) return;
        let resultJson;
        try {
            resultJson = JSON.stringify(resultObj);
        } catch (err) {
            resultJson = JSON.stringify({
                isError: true,
                content: [{ type: 'text', text: `Failed to serialize MCP result: ${err?.message || String(err)}` }]
            });
        }
        window.chrome.webview.postMessage({
            type: 'mcpBridgeResult',
            callId,
            resultJson
        });
    }

    async function handleMcpBridgeRequest(payload) {
        const callId = payload?.callId;
        const kind = payload?.kind;
        const data = payload?.payload || {};
        if (!callId) return;

        if (kind === 'tools_list') {
            sendBridgeResult(callId, { tools: MCP_TOOLS });
            return;
        }

        if (kind === 'record_external_log') {
            recordMcpOperationLog({
                toolName: data.toolName || 'capture_canvas_screenshot',
                summary: data.summary || '截取画布实时画面',
                status: data.status || 'success',
                durationMs: 0
            });
            sendBridgeResult(callId, { ok: true });
            return;
        }

        if (kind === 'tools_call') {
            const toolName = data.name;
            const args = data.arguments || {};
            const t0 = performance.now();
            try {
                const outcome = await executeMcpTool(toolName, args);
                const durationMs = Math.round(performance.now() - t0);
                recordMcpOperationLog({
                    toolName,
                    summary: outcome.summary,
                    status: 'success',
                    durationMs
                });
                sendBridgeResult(callId, {
                    content: [{
                        type: 'text',
                        text: JSON.stringify(outcome.data, null, 2)
                    }]
                });
            } catch (err) {
                const durationMs = Math.round(performance.now() - t0);
                const msg = err?.message || String(err);
                recordMcpOperationLog({
                    toolName,
                    summary: `${toolName} 失败: ${msg}`,
                    status: 'error',
                    durationMs,
                    errorMessage: msg
                });
                sendBridgeResult(callId, {
                    isError: true,
                    content: [{
                        type: 'text',
                        text: `Error: ${msg}`
                    }]
                });
            }
            return;
        }

        sendBridgeResult(callId, {
            isError: true,
            content: [{ type: 'text', text: `Unsupported MCP bridge request kind: ${String(kind || '')}` }]
        });
    }

    async function syncMcpServerWithHost(showNoticeOnFallback = false) {
        if (!window.nativeBridge || typeof window.nativeBridge.isAvailable !== 'function' || !window.nativeBridge.isAvailable()) {
            lastMcpStatus = {
                enabled: mcpConfig.enabled,
                running: false,
                requestedPort: mcpConfig.port,
                actualPort: mcpConfig.port,
                status: 'unavailable',
                message: '当前为浏览器预览模式，MCP 服务仅在桌面客户端 (.exe) 中运行',
                endpointUrl: ''
            };
            renderMcpSettingsUI();
            return lastMcpStatus;
        }

        try {
            const status = await window.nativeBridge.request('mcpConfigure', {
                enabled: mcpConfig.enabled,
                port: mcpConfig.port,
                authToken: mcpConfig.authToken
            });
            lastMcpStatus = status || lastMcpStatus;
            if (showNoticeOnFallback && lastMcpStatus.status === 'fallback') {
                if (typeof window.showToast === 'function') {
                    window.showToast(`MCP 端口 ${lastMcpStatus.requestedPort} 已被占用，已自动顺延至 ${lastMcpStatus.actualPort}`, 'warning');
                }
            } else if (showNoticeOnFallback && lastMcpStatus.status === 'error') {
                if (typeof window.showToast === 'function') {
                    window.showToast(`MCP 服务启动失败：${lastMcpStatus.message}`, 'error');
                }
            }
        } catch (err) {
            lastMcpStatus = {
                enabled: mcpConfig.enabled,
                running: false,
                requestedPort: mcpConfig.port,
                actualPort: mcpConfig.port,
                status: 'error',
                message: err?.message || 'MCP 服务配置失败',
                endpointUrl: ''
            };
        }
        renderMcpSettingsUI();
        return lastMcpStatus;
    }

    function renderMcpSettingsUI() {
        const toggle = document.getElementById('cfg-mcp-enabled');
        const allowEvalToggle = document.getElementById('cfg-mcp-allow-eval');
        const portInput = document.getElementById('cfg-mcp-port');
        const badge = document.getElementById('mcp-status-badge');
        const endpointText = document.getElementById('mcp-endpoint-url');
        const tokenText = document.getElementById('mcp-auth-token-value');
        const tokenToggleBtn = document.getElementById('mcp-token-toggle-btn');
        const conflictBanner = document.getElementById('mcp-port-conflict-banner');
        const conflictText = document.getElementById('mcp-port-conflict-text');

        if (toggle && toggle.checked !== !!mcpConfig.enabled) {
            toggle.checked = !!mcpConfig.enabled;
        }
        if (allowEvalToggle && allowEvalToggle.checked !== !!mcpConfig.allowEvalJs) {
            allowEvalToggle.checked = !!mcpConfig.allowEvalJs;
        }
        if (portInput && document.activeElement !== portInput) {
            portInput.value = String(mcpConfig.port);
        }

        if (badge) {
            badge.className = 'mcp-status-pill';
            if (lastMcpStatus.status === 'running') {
                badge.classList.add('is-running');
                badge.textContent = `运行中 · ${lastMcpStatus.actualPort}`;
            } else if (lastMcpStatus.status === 'fallback') {
                badge.classList.add('is-fallback');
                badge.textContent = `已顺延至 · ${lastMcpStatus.actualPort}`;
            } else if (lastMcpStatus.status === 'error') {
                badge.classList.add('is-error');
                badge.textContent = '启动失败';
            } else if (lastMcpStatus.status === 'unavailable') {
                badge.classList.add('is-stopped');
                badge.textContent = '仅客户端可用';
            } else {
                badge.classList.add('is-stopped');
                badge.textContent = '已关闭';
            }
        }

        if (endpointText) {
            endpointText.textContent = lastMcpStatus.running && lastMcpStatus.endpointUrl
                ? lastMcpStatus.endpointUrl
                : `http://127.0.0.1:${mcpConfig.port}/mcp (未启动)`;
        }
        if (tokenText) {
            tokenText.textContent = mcpTokenRevealed
                ? (mcpConfig.authToken || '未生成')
                : maskMcpAuthToken(mcpConfig.authToken);
        }
        if (tokenToggleBtn) {
            tokenToggleBtn.textContent = mcpTokenRevealed ? '隐藏' : '显示';
        }

        if (conflictBanner && conflictText) {
            if (lastMcpStatus.status === 'fallback') {
                conflictBanner.style.display = 'flex';
                conflictBanner.className = 'mcp-notice-banner is-warning';
                conflictText.textContent = `原定端口 ${lastMcpStatus.requestedPort} 已被占用，已自动顺延至可用端口 ${lastMcpStatus.actualPort}。`;
            } else if (lastMcpStatus.status === 'error' || lastMcpStatus.status === 'unavailable') {
                conflictBanner.style.display = 'flex';
                conflictBanner.className = 'mcp-notice-banner is-error';
                conflictText.textContent = lastMcpStatus.message || 'MCP 服务当前不可用';
            } else {
                conflictBanner.style.display = 'none';
            }
        }

        renderMcpLogsUI();
    }

    function renderMcpLogsUI() {
        const listEl = document.getElementById('mcp-operation-log-list');
        const countEl = document.getElementById('mcp-operation-log-count');
        if (countEl) {
            countEl.textContent = `${mcpLogs.length} 条记录`;
        }
        if (!listEl) return;

        if (mcpLogs.length === 0) {
            listEl.innerHTML = '<div class="mcp-log-empty">暂无 MCP 操作记录。当 AI 通过 MCP 控制画布时，所有操作将独立记录于此。</div>';
            return;
        }

        const escapeHtml = (s) => String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');

        listEl.innerHTML = mcpLogs.map(log => {
            const isErr = log.status === 'error';
            return `
                <div class="mcp-log-item ${isErr ? 'is-error' : ''}">
                    <span class="mcp-log-dot" aria-hidden="true"></span>
                    <div class="mcp-log-main">
                        <div class="mcp-log-top">
                            <span class="mcp-log-tool">${escapeHtml(log.toolName)}</span>
                            <span class="mcp-log-meta">${escapeHtml(log.durationMs)}ms · ${escapeHtml(log.time)}</span>
                        </div>
                        <div class="mcp-log-summary">${escapeHtml(log.summary)}</div>
                    </div>
                </div>
            `;
        }).join('');
    }

    async function applyMcpSettings() {
        const toggle = document.getElementById('cfg-mcp-enabled');
        const allowEvalToggle = document.getElementById('cfg-mcp-allow-eval');
        const portInput = document.getElementById('cfg-mcp-port');
        if (toggle) mcpConfig.enabled = !!toggle.checked;
        if (allowEvalToggle) mcpConfig.allowEvalJs = !!allowEvalToggle.checked;
        if (portInput) {
            const parsed = parseInt(portInput.value, 10);
            if (!Number.isFinite(parsed) || parsed < 1024 || parsed > 65535) {
                if (typeof window.showToast === 'function') window.showToast('请输入 1024 ~ 65535 之间的端口号', 'warning');
                portInput.value = String(mcpConfig.port);
                return;
            }
            mcpConfig.port = parsed;
        }
        saveMcpConfig();
        const status = await syncMcpServerWithHost(true);
        if (status.status === 'running' && typeof window.showToast === 'function') {
            window.showToast(`MCP 服务已就绪 (${status.endpointUrl})`);
        } else if (status.status === 'stopped' && typeof window.showToast === 'function') {
            window.showToast('MCP 服务已关闭');
        }
    }

    function copyTextToClipboard(text, successMsg) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => {
                if (typeof window.showToast === 'function') window.showToast(successMsg);
            }).catch(() => { });
        }
    }

    function copyMcpEndpointUrl() {
        const url = lastMcpStatus.running && lastMcpStatus.endpointUrl
            ? lastMcpStatus.endpointUrl
            : `http://127.0.0.1:${lastMcpStatus.actualPort || mcpConfig.port}/mcp`;
        copyTextToClipboard(url, '已复制 MCP 服务地址');
    }

    function copyMcpClientConfig() {
        const url = lastMcpStatus.running && lastMcpStatus.endpointUrl
            ? lastMcpStatus.endpointUrl
            : `http://127.0.0.1:${lastMcpStatus.actualPort || mcpConfig.port}/mcp`;
        const snippet = JSON.stringify({
            mcpServers: {
                'kaguya-canvas': {
                    serverUrl: url,
                    headers: {
                        Authorization: `Bearer ${mcpConfig.authToken}`
                    }
                }
            }
        }, null, 2);
        copyTextToClipboard(snippet, '已复制 MCP 客户端配置 JSON');
    }

    function toggleMcpTokenVisibility() {
        mcpTokenRevealed = !mcpTokenRevealed;
        renderMcpSettingsUI();
    }

    function copyMcpAuthToken() {
        if (!mcpConfig.authToken) {
            mcpConfig.authToken = generateMcpAuthToken();
            saveMcpConfig();
            renderMcpSettingsUI();
        }
        copyTextToClipboard(mcpConfig.authToken, '已复制 MCP 访问密钥');
    }

    async function regenerateMcpAuthToken() {
        const msg = '重置访问密钥后，已配置的外部 AI 客户端需要同步更新 Authorization 请求头。确定重置吗？';
        const confirmed = typeof window.showCustomConfirm === 'function'
            ? await window.showCustomConfirm(msg, '重置 MCP 访问密钥')
            : window.confirm(msg);
        if (!confirmed) return;

        mcpConfig.authToken = generateMcpAuthToken();
        mcpTokenRevealed = true;
        saveMcpConfig();
        renderMcpSettingsUI();
        if (mcpConfig.enabled) {
            await syncMcpServerWithHost(false);
        }
        if (typeof window.showToast === 'function') {
            window.showToast('已生成新的 MCP 访问密钥，请重新复制配置 JSON');
        }
    }

    function clearMcpOperationLogs() {
        mcpLogs = [];
        saveMcpLogs();
        renderMcpLogsUI();
        if (typeof window.showToast === 'function') window.showToast('已清空 MCP 操作记录');
    }

    function initMcpBridge() {
        if (mcpInitialized) return;
        mcpInitialized = true;
        installErrorRingBuffer();
        loadMcpConfig();
        loadMcpLogs();

        if (window.nativeBridge && typeof window.nativeBridge.on === 'function') {
            window.nativeBridge.on('mcpBridgeRequest', handleMcpBridgeRequest);
        }

        // 根据配置同步本地 MCP 服务状态（默认关闭时不弹错误提示）
        setTimeout(() => {
            syncMcpServerWithHost(!!mcpConfig.enabled);
        }, 300);
    }

    window.initMcpBridge = initMcpBridge;
    window.refreshMcpSettingsUI = renderMcpSettingsUI;
    window.applyMcpSettings = applyMcpSettings;
    window.copyMcpEndpointUrl = copyMcpEndpointUrl;
    window.copyMcpClientConfig = copyMcpClientConfig;
    window.toggleMcpTokenVisibility = toggleMcpTokenVisibility;
    window.copyMcpAuthToken = copyMcpAuthToken;
    window.regenerateMcpAuthToken = regenerateMcpAuthToken;
    window.clearMcpOperationLogs = clearMcpOperationLogs;
    window.getMcpOperationLogs = () => mcpLogs.slice();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initMcpBridge);
    } else {
        initMcpBridge();
    }
})();
