// === Dock 与右键菜单自定义中心 ===
(function initDockCustomizer() {
    const STORAGE_KEY = 'kaguya_dock_customizer_v3';
    const OLD_STORAGE_KEY = 'kaguya_dock_customizer_v2';
    const EDGE_ORDER = ['top', 'right', 'bottom', 'left'];
    const ALIGN_ORDER = ['start', 'center', 'end'];

    const ICONS = {
        history: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>'
        ],
        navigator: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>'
        ],
        theme: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>'
        ],
        settings: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>'
        ],
        help: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z"/><path d="M6 6h10"/><path d="M6 10h10"/></svg>'
        ],
        save: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M12 12v9"/><path d="m8 17 4 4 4-4"/></svg>'
        ],
        open: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5c0-1.1.9-2 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><line x1="12" y1="10" x2="12" y2="16"/><polyline points="9 13 12 10 15 13"/></svg>'
        ],
        copy: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="16" height="18" x="4" y="3" rx="2"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/></svg>'
        ],
        photoshop: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="3"/><path d="M7 15V9h3a2 2 0 0 1 0 4H7"/><path d="M14 15c1 0 2-.5 2-1.5s-.7-1-1.5-1.2c-.8-.2-1.5-.4-1.5-1.1 0-.8.9-1.2 1.8-1.2.8 0 1.5.3 1.7.7"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>'
        ],
        download: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M12 3v12"/><polyline points="7 10 12 15 17 10"/><path d="M5 21h14"/></svg>'
        ],
        newTab: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="14" x="3" y="5" rx="2"/><line x1="12" y1="9" x2="12" y2="15"/><line x1="9" y1="12" x2="15" y2="12"/></svg>'
        ],
        tabs: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="14" x="3" y="5" rx="2"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="13" x2="13" y2="13"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>'
        ],
        status: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>'
        ],
        customize: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><line x1="21" y1="4" x2="14" y2="4"/><line x1="10" y1="4" x2="3" y2="4"/><line x1="21" y1="12" x2="12" y2="12"/><line x1="8" y1="12" x2="3" y2="12"/><line x1="21" y1="20" x2="16" y2="20"/><line x1="12" y1="20" x2="3" y2="20"/><line x1="14" y1="2" x2="14" y2="6"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="16" y1="18" x2="16" y2="22"/></svg>'
        ],
        divider: ['<svg class="svg-icon" viewBox="0 0 24 24"><line x1="12" y1="4" x2="12" y2="20"/></svg>'],
        expand: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>',
            '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="8 10 12 14 16 10"/></svg>'
        ],
        collapse: [
            '<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="18 15 12 9 6 15"/></svg>'
        ],
        highlight: ['<svg class="svg-icon" viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'],
        grip: ['<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="9" cy="5" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="19" r="1"/></svg>'],
        close: ['<svg class="svg-icon" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>'],
        reset: ['<svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>'],
        labels: ['<svg class="svg-icon" viewBox="0 0 24 24"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="14" y2="12"/><line x1="4" y1="18" x2="10" y2="18"/></svg>'],
        cycle: ['<svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>'],
        trash: ['<svg class="svg-icon" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>'],
        arrowUp: ['<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="18 15 12 9 6 15"/></svg>'],
        arrowDown: ['<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>']
    };

    // 1. Dock 栏可用命令
    const DOCK_COMMANDS = [
        { id: 'customize', label: '自定义', fn: 'openDockCustomizer' },
        { id: 'history', label: '历史记录', fn: 'toggleHistorySidebar' },
        { id: 'navigator', label: '导航', fn: 'toggleNavigator' },
        { id: 'theme', label: '主题', fn: 'openCanvasThemePicker' },
        { id: 'settings', label: '设置', modal: 'settings-modal' },
        { id: 'help', label: '说明', modal: 'help-modal' },
        { id: 'save', label: '保存画布', fn: 'saveWorkspaceWithDialog' },
        { id: 'open', label: '导入画布', fn: 'openKagyvFile' },
        { id: 'copy', label: '复制', fn: 'copySelectedNodesFirstImage' },
        { id: 'photoshop', label: '导入PS', fn: 'importSelectedNodesImagesToPhotoshop' },
        { id: 'download', label: '下载', fn: 'downloadSelectedNodesImages', primary: true },
        { id: 'newTab', label: '新建标签', fn: 'createCanvasTabFromDock', clickId: 'canvas-tab-new' },
        { id: 'tabs', label: '标签栏', fn: 'toggleCanvasTabsBar', clickId: 'canvas-tabs-toggle' },
        { id: 'status', label: '信息栏', fn: 'toggleCanvasStatusBar', clickId: 'status-collapse-toggle' }
    ];
    const DOCK_COMMAND_BY_ID = new Map(DOCK_COMMANDS.map(cmd => [cmd.id, cmd]));

    // 2. 画布空白处右键菜单可用命令
    const CANVAS_MENU_COMMANDS = [
        { id: 'ai', label: '绘图', type: 'ai', title: '绘图', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>' },
        { id: 'relay', label: '转接', type: 'relay', title: '转接', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>' },
        { id: 'parallel', label: '并行', type: 'parallel', title: '并行', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M6 9v12"/><path d="M18 9v6"/><path d="M9 6h6"/></svg>' },
        { id: 'folder', label: '文件夹', type: 'folder', title: '文件夹', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>' },
        { id: 'chat', label: '对话', type: 'chat', title: '对话', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' },
        { id: 'compare', label: '对比', type: 'compare', title: '对比', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/><polyline points="8 10 6 12 8 14"/><polyline points="16 10 18 12 16 14"/></svg>' },
        { id: 'crop', label: '裁剪', type: 'crop', title: '裁剪', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/></svg>' },
        { id: 'stitch', label: '拼回', type: 'stitch', title: '拼回', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="8" height="18" x="3" y="3" rx="1"/><rect width="8" height="18" x="13" y="3" rx="1"/><path d="M11 9h2"/><path d="M11 15h2"/></svg>' },
        { id: 'imageProcessor', label: '图片处理', type: 'imageProcessor', title: '图片处理', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><line x1="21" y1="4" x2="14" y2="4"/><line x1="10" y1="4" x2="3" y2="4"/><line x1="21" y1="12" x2="12" y2="12"/><line x1="8" y1="12" x2="3" y2="12"/><line x1="21" y1="20" x2="16" y2="20"/><line x1="12" y1="20" x2="3" y2="20"/><line x1="14" y1="2" x2="14" y2="6"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="16" y1="18" x2="16" y2="22"/></svg>' },
        { id: 'camera', label: '机位', type: 'camera', title: '机位', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>' },
        { id: 'sketch', label: '草图', type: 'sketch', title: '草图', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M18.375 2.625a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z"/></svg>' },
        { id: 'text', label: '文本', type: 'text', title: '文本', content: '记录你的灵感...', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><line x1="10" y1="9" x2="8" y2="9"/></svg>' },
        { id: 'image', label: '图片', type: 'image', title: '图片', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>' },
        { id: 'preview', label: '预览', type: 'preview', title: '预览', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>' }
    ];
    const CANVAS_MENU_COMMAND_BY_ID = new Map(CANVAS_MENU_COMMANDS.map(cmd => [cmd.id, cmd]));

    // 3. 图片专属右键菜单可用命令
    const IMAGE_MENU_COMMANDS = [
        { id: 'copy-img', label: '复制图片', action: 'copy-img', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>' },
        { id: 'download-img', label: '下载', action: 'download-img', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>' },
        { id: 'decompose-layers', label: '拆分图层', action: 'decompose-layers', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>' },
        { id: 'import-ps-img', label: '导入PS', action: 'import-ps-img', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="3"/><path d="M7 15V9h3a2 2 0 0 1 0 4H7"/><path d="M14 15c1 0 2-.5 2-1.5s-.7-1-1.5-1.2c-.8-.2-1.5-.4-1.5-1.1 0-.8.9-1.2 1.8-1.2.8 0 1.5.3 1.7.7"/></svg>' },
        { id: 'import-ps-to-doc', label: '智能导入', action: 'import-ps-to-doc', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="3"/><path d="M7 15V9h3a2 2 0 0 1 0 4H7"/><path d="M14 15c1 0 2-.5 2-1.5s-.7-1-1.5-1.2c-.8-.2-1.5-.4-1.5-1.1 0-.8.9-1.2 1.8-1.2.8 0 1.5.3 1.7.7"/><path d="m19 2 1 2 2 1-2 1-1 2-1-2-2-1 2-1Z"/></svg>' },
        { id: 'regenerate-img', label: '再次生成', action: 'regenerate-img', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>' }
    ];
    const IMAGE_MENU_COMMAND_BY_ID = new Map(IMAGE_MENU_COMMANDS.map(cmd => [cmd.id, cmd]));

    // 4. 右上角信息栏可用项
    const STATUS_BAR_COMMANDS = [
        { id: 'zoom', label: '缩放比例', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6"/><path d="M8 11h6"/></svg>' },
        { id: 'selected', label: '选中/总数', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/></svg>' },
        { id: 'aiGen', label: '生成进度', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>' },
        { id: 'thumb', label: '缩略图进度', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>' },
        { id: 'fps', label: 'FPS 帧率', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>' },
        { id: 'memory', label: '内存占用', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/></svg>' },
        { id: 'fileSize', label: '文件大小', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg>' },
        { id: 'storage', label: '存储空间', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg>' },
        { id: 'todayCount', label: '今日生图', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>' },
        { id: 'todayCost', label: '今日花费', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9 8h6"/><path d="M9 12h6"/><path d="M12 8v8"/><path d="m9.5 6 2.5 2 2.5-2"/></svg>' },
        { id: 'balance', label: '账户余额', icon: '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/></svg>' }
    ];
    const STATUS_BAR_COMMAND_BY_ID = new Map(STATUS_BAR_COMMANDS.map(cmd => [cmd.id, cmd]));

    const DEFAULT_DOCK_LAYOUT = [
        { type: 'command', id: 'customize', highlighted: false },
        { type: 'history', label: '历史记录', highlighted: false },
        { type: 'divider' },
        { type: 'command', id: 'settings', highlighted: false },
        { type: 'command', id: 'help', highlighted: false },
        { type: 'divider' },
        { type: 'expand' },
        { type: 'command', id: 'navigator', highlighted: false },
        { type: 'command', id: 'theme', highlighted: false },
        { type: 'divider' },
        { type: 'command', id: 'open', highlighted: false },
        { type: 'command', id: 'save', highlighted: false },
        { type: 'divider' },
        { type: 'command', id: 'copy', highlighted: false },
        { type: 'command', id: 'download', highlighted: false },
        { type: 'command', id: 'photoshop', highlighted: false }
    ];

    const DEFAULT_CANVAS_MENU_LAYOUT = [
        { type: 'command', id: 'ai' },
        { type: 'command', id: 'parallel' },
        { type: 'command', id: 'imageProcessor' },
        { type: 'command', id: 'camera' },
        { type: 'command', id: 'crop' },
        { type: 'expand' },
        { type: 'command', id: 'stitch' },
        { type: 'command', id: 'folder' },
        { type: 'command', id: 'chat' },
        { type: 'command', id: 'compare' },
        { type: 'command', id: 'sketch' },
        { type: 'divider' },
        { type: 'command', id: 'text' },
        { type: 'command', id: 'image' },
        { type: 'command', id: 'preview' }
    ];

    const DEFAULT_IMAGE_MENU_LAYOUT = [
        { type: 'command', id: 'import-ps-to-doc' },
        { type: 'command', id: 'import-ps-img' },
        { type: 'command', id: 'copy-img' },
        { type: 'command', id: 'download-img' },
        { type: 'command', id: 'decompose-layers' },
        { type: 'command', id: 'regenerate-img' }
    ];

    const DEFAULT_STATUS_BAR_LAYOUT = [
        { type: 'command', id: 'zoom' },
        { type: 'divider' },
        { type: 'command', id: 'selected' },
        { type: 'command', id: 'aiGen' },
        { type: 'command', id: 'thumb' },
        { type: 'expand' },
        { type: 'divider' },
        { type: 'command', id: 'fps' },
        { type: 'command', id: 'memory' },
        { type: 'command', id: 'fileSize' },
        { type: 'divider' },
        { type: 'command', id: 'storage' },
        { type: 'divider' },
        { type: 'command', id: 'todayCount' },
        { type: 'command', id: 'todayCost' },
        { type: 'divider' },
        { type: 'command', id: 'balance' }
    ];

    const DEFAULT_STATE = {
        activeTab: 'dock', // 'dock' | 'statusBar' | 'canvasMenu' | 'imageMenu'
        dockLayout: DEFAULT_DOCK_LAYOUT,
        statusBarLayout: DEFAULT_STATUS_BAR_LAYOUT,
        canvasMenuLayout: DEFAULT_CANVAS_MENU_LAYOUT,
        imageMenuLayout: DEFAULT_IMAGE_MENU_LAYOUT,
        showLabels: true,
        commandIcons: {
            customize: 0,
            history: 1,
            theme: 0,
            settings: 0,
            help: 0,
            copy: 0,
            photoshop: 0,
            download: 1
        },
        barIcons: { tabs: 0, status: 0 },
        migrations: { themeCommandAdded: true, morphicons_v5: true },
        positions: {
            dock: { edge: 'bottom', align: 'end' },
            tabs: { edge: 'top', align: 'start' },
            status: { edge: 'top', align: 'end' },
            navigator: { edge: 'bottom', align: 'end' }
        }
    };

    const FLOATING_TARGETS = {
        dock: { label: 'Dock 栏', selector: '#dock-bar', margin: 20 },
        tabs: { label: '标签栏', selector: '#canvas-tabs-bar', margin: 14 },
        status: { label: '信息栏', selector: '#status-bar', margin: 20 },
        navigator: { label: '导航图', selector: '#canvas-navigator', margin: 20, bottomMargin: 74 }
    };

    let dockState = loadState();
    let panelEl = null;
    let dragPayload = null;
    let applyingBarIcons = false;
    let barIconApplyRAF = 0;
    let selectedLayoutIndex = -1;
    let dockExpanded = false; // Dock 栏本地展开状态
    let canvasMenuExpanded = false; // 画布右键菜单本地展开状态
    let imageMenuExpanded = false; // 图片右键菜单本地展开状态

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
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

    function normalizePosition(position, fallback) {
        const next = position || fallback || {};
        const edge = EDGE_ORDER.includes(next.edge) ? next.edge : (fallback?.edge || 'bottom');
        const align = ALIGN_ORDER.includes(next.align) ? next.align : (fallback?.align || 'center');
        return { edge, align };
    }

    function normalizeDockLayout(layout) {
        const source = Array.isArray(layout) && layout.length ? layout : DEFAULT_DOCK_LAYOUT;
        const normalized = source
            .map(item => {
                if (!item) return null;
                if (item.type === 'divider') return { type: 'divider' };
                if (item.type === 'expand') return { type: 'expand' };
                if (item.type !== 'command' || !DOCK_COMMAND_BY_ID.has(item.id)) return null;
                return {
                    type: 'command',
                    id: item.id,
                    highlighted: !!item.highlighted
                };
            })
            .filter(Boolean);

        // 必须保留「自定义」命令项，若缺失自动保底补齐至首位
        if (!normalized.some(item => item?.type === 'command' && item.id === 'customize')) {
            normalized.unshift({
                type: 'command',
                id: 'customize',
                highlighted: false
            });
        }
        return normalized;
    }

    function normalizeCanvasMenuLayout(layout) {
        const source = Array.isArray(layout) && layout.length ? layout : DEFAULT_CANVAS_MENU_LAYOUT;
        return source
            .map(item => {
                if (!item) return null;
                if (item.type === 'divider') return { type: 'divider' };
                if (item.type === 'expand') return { type: 'expand' };
                if (item.type !== 'command' || !CANVAS_MENU_COMMAND_BY_ID.has(item.id)) return null;
                return {
                    type: 'command',
                    id: item.id
                };
            })
            .filter(Boolean);
    }

    function normalizeImageMenuLayout(layout) {
        const source = Array.isArray(layout) && layout.length ? layout : DEFAULT_IMAGE_MENU_LAYOUT;
        return source
            .map(item => {
                if (!item) return null;
                if (item.type === 'divider') return { type: 'divider' };
                if (item.type === 'expand') return { type: 'expand' };
                if (item.type !== 'command' || !IMAGE_MENU_COMMAND_BY_ID.has(item.id)) return null;
                return {
                    type: 'command',
                    id: item.id
                };
            })
            .filter(Boolean);
    }

    function normalizeStatusBarLayout(layout) {
        const source = Array.isArray(layout) ? layout : DEFAULT_STATUS_BAR_LAYOUT;
        return source
            .map(item => {
                if (!item) return null;
                if (item.type === 'divider') return { type: 'divider' };
                if (item.type === 'expand') return { type: 'expand' };
                if (item.type !== 'command' || !STATUS_BAR_COMMAND_BY_ID.has(item.id)) return null;
                return {
                    type: 'command',
                    id: item.id
                };
            })
            .filter(Boolean);
    }

    function applyLayoutMigrations(layout, migrations = {}) {
        const next = Array.isArray(layout) ? [...layout] : normalizeDockLayout(layout);
        const nextMigrations = migrations && typeof migrations === 'object' ? { ...migrations } : {};
        const hasCustomizeCommand = next.some(item => item?.type === 'command' && item.id === 'customize');
        if (!nextMigrations.customizeCommandAdded && !hasCustomizeCommand) {
            next.unshift({ type: 'command', id: 'customize', highlighted: false });
        }
        if (hasCustomizeCommand || !nextMigrations.customizeCommandAdded) {
            nextMigrations.customizeCommandAdded = true;
        }
        const hasThemeCommand = next.some(item => item?.type === 'command' && item.id === 'theme');
        if (!nextMigrations.themeCommandAdded && !hasThemeCommand) {
            const navigatorIndex = next.findIndex(item => item?.type === 'command' && item.id === 'navigator');
            next.splice(navigatorIndex >= 0 ? navigatorIndex + 1 : next.length, 0, { type: 'command', id: 'theme' });
        }
        if (hasThemeCommand || !nextMigrations.themeCommandAdded) {
            nextMigrations.themeCommandAdded = true;
        }
        if (!nextMigrations.morphicons_v5) {
            nextMigrations.morphicons_v5 = true;
        }
        return { layout: next, migrations: nextMigrations };
    }

    function loadState() {
        let stored = {};
        try {
            stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || localStorage.getItem(OLD_STORAGE_KEY) || '{}') || {};
        } catch (e) {
            stored = {};
        }

        const rawDockLayout = stored.dockLayout || stored.layout || DEFAULT_DOCK_LAYOUT;
        const migrated = applyLayoutMigrations(normalizeDockLayout(rawDockLayout), stored.migrations);

        const loadedCanvasMenu = normalizeCanvasMenuLayout(stored.canvasMenuLayout);

        const loadedImageMenu = normalizeImageMenuLayout(stored.imageMenuLayout);
        if (!migrated.migrations.decomposeLayersCommandAdded) {
            const hasDecompose = loadedImageMenu.some(item => item?.type === 'command' && item.id === 'decompose-layers');
            if (!hasDecompose) {
                const regenIdx = loadedImageMenu.findIndex(item => item?.type === 'command' && item.id === 'regenerate-img');
                const insertAt = regenIdx >= 0 ? regenIdx : loadedImageMenu.length;
                loadedImageMenu.splice(insertAt, 0, { type: 'command', id: 'decompose-layers' });
            }
            migrated.migrations.decomposeLayersCommandAdded = true;
        }

        return {
            activeTab: ['dock', 'statusBar', 'canvasMenu', 'imageMenu'].includes(stored.activeTab) ? stored.activeTab : 'dock',
            dockLayout: migrated.layout,
            statusBarLayout: normalizeStatusBarLayout(stored.statusBarLayout),
            canvasMenuLayout: loadedCanvasMenu,
            imageMenuLayout: loadedImageMenu,
            showLabels: stored.showLabels !== false,
            commandIcons: stored.commandIcons && typeof stored.commandIcons === 'object' ? stored.commandIcons : {},
            barIcons: {
                tabs: Number(stored.barIcons?.tabs || 0),
                status: Number(stored.barIcons?.status || 0)
            },
            migrations: migrated.migrations,
            positions: {
                dock: normalizePosition(stored.positions?.dock, DEFAULT_STATE.positions.dock),
                tabs: normalizePosition(stored.positions?.tabs, DEFAULT_STATE.positions.tabs),
                status: normalizePosition(stored.positions?.status, DEFAULT_STATE.positions.status),
                navigator: normalizePosition(stored.positions?.navigator, DEFAULT_STATE.positions.navigator)
            }
        };
    }

    function saveState() {
        if (Array.isArray(dockState?.dockLayout) && !dockState.dockLayout.some(item => item?.type === 'command' && item.id === 'customize')) {
            dockState.dockLayout.unshift({ type: 'command', id: 'customize', highlighted: false });
        }
        const serialized = JSON.stringify(dockState);
        const prev = localStorage.getItem(STORAGE_KEY);
        localStorage.setItem(STORAGE_KEY, serialized);
        if (prev !== serialized) window.scheduleGDriveAutoBackup?.();
    }

    function resetCurrentTabState() {
        const tab = dockState.activeTab || 'dock';
        if (tab === 'dock') {
            dockState.dockLayout = clone(DEFAULT_DOCK_LAYOUT);
            dockState.showLabels = true;
            dockState.commandIcons = {};
            dockState.barIcons = { tabs: 0, status: 0 };
            dockState.positions = clone(DEFAULT_STATE.positions);
            showToast?.('Dock 栏已恢复默认设置');
        } else if (tab === 'statusBar') {
            dockState.statusBarLayout = clone(DEFAULT_STATUS_BAR_LAYOUT);
            showToast?.('信息栏已恢复默认设置');
        } else if (tab === 'canvasMenu') {
            dockState.canvasMenuLayout = clone(DEFAULT_CANVAS_MENU_LAYOUT);
            showToast?.('画布右键菜单已恢复默认设置');
        } else if (tab === 'imageMenu') {
            dockState.imageMenuLayout = clone(DEFAULT_IMAGE_MENU_LAYOUT);
            showToast?.('图片右键菜单已恢复默认设置');
        }
        selectedLayoutIndex = -1;
        saveState();
        applyAll();
        renderCustomizer();
    }

    function getCurrentLayout() {
        const tab = dockState.activeTab || 'dock';
        if (tab === 'statusBar') return dockState.statusBarLayout;
        if (tab === 'canvasMenu') return dockState.canvasMenuLayout;
        if (tab === 'imageMenu') return dockState.imageMenuLayout;
        return dockState.dockLayout;
    }

    function getCurrentCommandRegistry() {
        const tab = dockState.activeTab || 'dock';
        if (tab === 'statusBar') return { list: STATUS_BAR_COMMANDS, map: STATUS_BAR_COMMAND_BY_ID };
        if (tab === 'canvasMenu') return { list: CANVAS_MENU_COMMANDS, map: CANVAS_MENU_COMMAND_BY_ID };
        if (tab === 'imageMenu') return { list: IMAGE_MENU_COMMANDS, map: IMAGE_MENU_COMMAND_BY_ID };
        return { list: DOCK_COMMANDS, map: DOCK_COMMAND_BY_ID };
    }

    function getCommandIcon(commandId) {
        const variants = ICONS[commandId];
        if (variants && variants.length) {
            const variantIndex = Number(dockState.commandIcons?.[commandId] || 0);
            return variants[((variantIndex % variants.length) + variants.length) % variants.length] || variants[0];
        }
        if (STATUS_BAR_COMMAND_BY_ID.has(commandId)) return STATUS_BAR_COMMAND_BY_ID.get(commandId).icon;
        if (CANVAS_MENU_COMMAND_BY_ID.has(commandId)) return CANVAS_MENU_COMMAND_BY_ID.get(commandId).icon;
        if (IMAGE_MENU_COMMAND_BY_ID.has(commandId)) return IMAGE_MENU_COMMAND_BY_ID.get(commandId).icon;
        return ICONS.customize[0];
    }

    function getBarIcon(kind) {
        const key = kind === 'tabs' ? 'tabs' : 'status';
        const variants = ICONS[key] || ICONS.status;
        const variantIndex = Number(dockState.barIcons?.[key] || 0);
        return variants[((variantIndex % variants.length) + variants.length) % variants.length] || variants[0];
    }

    function cycleCommandIcon(commandId) {
        const variants = ICONS[commandId] || [];
        if (variants.length <= 1) return;
        dockState.commandIcons[commandId] = (Number(dockState.commandIcons[commandId] || 0) + 1) % variants.length;
        saveState();
        renderDock();
        refreshLayoutList();
        refreshSelectedToolbar();
    }

    function cycleBarIcon(kind) {
        const variants = ICONS[kind] || [];
        if (variants.length <= 1) return;
        dockState.barIcons[kind] = (Number(dockState.barIcons[kind] || 0) + 1) % variants.length;
        saveState();
        scheduleApplyBarIcons();
        refreshPositionCards();
    }

    function createCanvasTabFromDock() {
        if (window.canvasTabs && typeof window.canvasTabs.createTab === 'function') {
            window.canvasTabs.createTab({ title: '未命名画布' });
            return;
        }
        document.getElementById('canvas-tab-new')?.click();
    }

    function runCommand(command, trigger, event) {
        if (!command) return;
        if (command.id === 'settings' && event && event.shiftKey) {
            if (typeof toggleDebugMode === 'function') {
                toggleDebugMode();
                return;
            }
            if (window.debugMonitor && typeof window.debugMonitor.toggle === 'function') {
                window.debugMonitor.toggle();
                return;
            }
        }
        if (command.modal && typeof openModal === 'function') {
            openModal(command.modal, null, event);
            return;
        }
        if (command.fn && typeof window[command.fn] === 'function') {
            window[command.fn](trigger, event);
            return;
        }
        if (command.clickId) {
            document.getElementById(command.clickId)?.click();
        }
    }

    // === Dock 栏真实渲染 ===
    function renderDock() {
        const dock = document.getElementById('dock-bar');
        if (!dock) return;

        const layout = dockState.dockLayout || [];
        const expandIndex = layout.findIndex(item => item && item.type === 'expand');
        const hasExpand = expandIndex >= 0;

        let visibleItems = layout;
        let isFolded = false;

        if (hasExpand) {
            if (!dockExpanded) {
                visibleItems = layout.slice(0, expandIndex);
                isFolded = true;
            } else {
                visibleItems = layout.filter((item, idx) => idx !== expandIndex);
                isFolded = false;
            }
        }

        const parts = [];
        parts.push(`<span class="dock-custom-drag-grip" data-dock-drag-kind="dock" title="拖动 Dock 吸附位置">${ICONS.grip[0]}</span>`);

        visibleItems.forEach(item => {
            if (!item) return;
            if (item.type === 'divider') {
                parts.push('<div class="dock-divider"></div>');
                return;
            }
            if (item.type === 'expand') return;
            const command = DOCK_COMMAND_BY_ID.get(item.id);
            if (!command) return;
            const classes = ['dock-btn'];
            if (command.id === 'customize') classes.push('dock-customize-entry');
            if (command.primary) classes.push('primary');
            if (item.highlighted) classes.push('dock-btn-highlighted');
            const buttonId = command.id === 'download' ? ' id="btn-download"' : '';
            const customOpenAttr = command.id === 'customize' ? ' data-dock-customizer-open="true"' : '';
            const title = command.id === 'customize' ? '自定义中心' : command.label;
            parts.push(`
                <button class="${classes.join(' ')}" type="button"${buttonId} data-dock-command="${escapeHtml(command.id)}"${customOpenAttr} title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">
                    <span class="dock-icon" aria-hidden="true">${getCommandIcon(command.id)}</span>
                    <span class="dock-label">${escapeHtml(command.label)}</span>
                </button>
            `);
        });

        // 如果配置了展开项，渲染展开/收起按钮
        if (hasExpand) {
            const toggleIcon = isFolded ? ICONS.expand[0] : ICONS.collapse[0];
            const toggleLabel = isFolded ? '展开' : '收起';
            parts.push(`
                <button class="dock-btn dock-btn-expand" type="button" data-dock-toggle-expand="true" title="${toggleLabel}更多" aria-label="${toggleLabel}更多" aria-expanded="${isFolded ? 'false' : 'true'}">
                    <span class="dock-icon" aria-hidden="true">${toggleIcon}</span>
                    <span class="dock-label">${toggleLabel}</span>
                </button>
            `);
        }

        dock.innerHTML = parts.join('');

        dock.querySelectorAll('[data-dock-command]').forEach(button => {
            button.addEventListener('click', event => {
                event.stopPropagation();
                runCommand(DOCK_COMMAND_BY_ID.get(button.dataset.dockCommand), button, event);
            });
        });

        dock.querySelector('[data-dock-customizer-open]')?.addEventListener('click', event => {
            event.stopPropagation();
            openCustomizer();
        });

        dock.querySelector('[data-dock-toggle-expand]')?.addEventListener('click', event => {
            event.stopPropagation();
            dockExpanded = !dockExpanded;
            renderDock();
        });

        bindDragGrips();
        applyPosition('dock', dockState.positions.dock);
    }

    // === 画布空白处右键菜单动态生成 ===
    function renderCanvasContextMenu(isExpanded = false) {
        const menu = document.getElementById('context-menu');
        if (!menu) return;

        canvasMenuExpanded = isExpanded;
        const layout = dockState.canvasMenuLayout || DEFAULT_CANVAS_MENU_LAYOUT;
        const expandIndex = layout.findIndex(item => item && item.type === 'expand');
        const hasExpand = expandIndex >= 0;

        let visibleItems = layout;
        let showExpandButton = false;

        if (hasExpand && !isExpanded) {
            visibleItems = layout.slice(0, expandIndex);
            showExpandButton = true;
        } else if (hasExpand && isExpanded) {
            visibleItems = layout.filter((item, idx) => idx !== expandIndex);
        }

        const html = [];
        visibleItems.forEach(item => {
            if (!item) return;
            if (item.type === 'divider') {
                html.push('<div class="menu-divider"></div>');
                return;
            }
            if (item.type === 'expand') return;
            const cmd = CANVAS_MENU_COMMAND_BY_ID.get(item.id);
            if (!cmd) return;
            const contentAttr = cmd.content ? ` data-content="${escapeHtml(cmd.content)}"` : '';
            html.push(`
                <div class="menu-item" data-action="add-node" data-type="${escapeHtml(cmd.type)}" data-title="${escapeHtml(cmd.title)}"${contentAttr}>
                    ${cmd.icon} ${escapeHtml(cmd.label)}
                </div>
            `);
        });

        if (showExpandButton) {
            html.push(`
                <div class="menu-item menu-item-expand" data-action="expand-canvas-menu">
                    ${ICONS.expand[0]} <span>展开更多</span>
                </div>
            `);
        }

        menu.innerHTML = html.join('');
    }

    // === 图片专属右键菜单动态生成 ===
    function renderImageContextMenu(isExpanded = false, rightClickedImageItems = [], url = '', target = {}) {
        const menu = document.getElementById('img-context-menu');
        if (!menu) return;

        imageMenuExpanded = isExpanded;
        const layout = dockState.imageMenuLayout || DEFAULT_IMAGE_MENU_LAYOUT;
        const expandIndex = layout.findIndex(item => item && item.type === 'expand');
        const hasExpand = expandIndex >= 0;

        let visibleItems = layout;
        let showExpandButton = false;

        if (hasExpand && !isExpanded) {
            visibleItems = layout.slice(0, expandIndex);
            showExpandButton = true;
        } else if (hasExpand && isExpanded) {
            visibleItems = layout.filter((item, idx) => idx !== expandIndex);
        }

        const html = [];
        const hasUrl = !!(url && String(url).trim());
        const canShowRegenerate = target && target.kind === 'preview' && typeof canRegeneratePreviewNode === 'function' && canRegeneratePreviewNode(target.nodeId);

        visibleItems.forEach(item => {
            if (!item) return;
            if (item.type === 'divider') {
                html.push('<div class="menu-divider"></div>');
                return;
            }
            if (item.type === 'expand') return;
            const cmd = IMAGE_MENU_COMMAND_BY_ID.get(item.id);
            if (!cmd) return;

            let isHidden = false;
            if (cmd.action === 'regenerate-img' && !canShowRegenerate) isHidden = true;
            if (['copy-img', 'download-img', 'decompose-layers', 'import-ps-img', 'import-ps-to-doc'].includes(cmd.action) && !hasUrl) isHidden = true;

            const styleAttr = isHidden ? ' style="display:none;"' : '';
            html.push(`
                <div class="menu-item" data-action="${escapeHtml(cmd.action)}"${styleAttr}>
                    ${cmd.icon}
                    ${escapeHtml(cmd.label)}
                </div>
            `);
        });

        if (showExpandButton) {
            html.push(`
                <div class="menu-item menu-item-expand" data-action="expand-img-menu">
                    ${ICONS.expand[0]} <span>展开更多</span>
                </div>
            `);
        }

        menu.innerHTML = html.join('');
    }

    // === 右上角信息栏动态渲染 ===
    function buildStatusBarCommandHtml(commandId, scopeClass) {
        switch (commandId) {
            case 'zoom':
                return `<span class="${scopeClass}">缩放: <span id="status-zoom" class="status-val">100%</span></span>`;
            case 'selected':
                return `<span class="${scopeClass} status-clickable" id="status-selected-wrap" title="右键打开复制/粘贴节点菜单">选中: <span id="status-selected" class="status-val highlight">0</span>/<span id="status-total-nodes" class="status-val">0</span></span>`;
            case 'aiGen':
                return `<span id="status-ai-gen-wrap" class="${scopeClass} status-ai-gen-wrap" style="display: none;"><span class="status-separator">|</span> <span class="status-ai-gen-label">生成:</span> <span id="status-ai-gen-badges" class="status-ai-gen-badges"></span></span>`;
            case 'thumb':
                return `<span id="status-thumb-loading-wrap" class="${scopeClass} status-thumb-wrap" style="display: none;"><span class="status-separator">|</span><span class="status-thumb-label">缩略图:</span><span id="status-thumb-loading-badge" class="status-thumb-badge stat-pending" title="后台正在生成节点缩略图"><span class="thumb-badge-icon-slot"><svg class="svg-icon badge-icon spin-subtle" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" stroke-opacity="0.25"/><path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg></span><span id="status-thumb-loading" class="thumb-badge-text">0</span></span></span>`;
            case 'fps':
                return `<span class="${scopeClass}">FPS: <span id="status-fps" class="status-val">--</span></span>`;
            case 'memory':
                return `<span class="${scopeClass}">内存: <span id="status-memory" class="status-val">--</span></span>`;
            case 'fileSize':
                return `<span class="${scopeClass}">文件: <span id="status-file-size" class="status-val">--</span></span>`;
            case 'storage':
                return `<span class="${scopeClass} status-clickable" id="status-storage-wrap" title="点击查看画布存储占用详情与清理设置">存储: <span id="status-storage-size" class="status-val">--</span></span>`;
            case 'todayCount':
                return `<span class="${scopeClass} status-clickable" id="status-today-count-wrap" title="点击查看今日与累计生图明细">今日生图: <span id="status-today-count" class="status-val status-num">0张</span></span>`;
            case 'todayCost':
                return `<span class="${scopeClass} status-clickable" id="status-today-cost-wrap" title="点击查看今日与累计花费明细">今日花费: <span id="status-today-cost" class="status-val status-num">￥0.00</span></span>`;
            case 'balance':
                return `<span class="${scopeClass} status-clickable" id="status-user-balance-wrap" title="点击刷新余额，双击设置用户ID与系统令牌">余额: <span id="status-user-balance" class="status-val">--</span></span>`;
            default:
                return '';
        }
    }

    function renderStatusBar() {
        const bar = document.getElementById('status-bar');
        if (!bar) return;

        const layout = normalizeStatusBarLayout(dockState.statusBarLayout);
        const expandIndex = layout.findIndex(item => item && item.type === 'expand');
        const hasExpand = expandIndex >= 0;
        const hasExtraAfterExpand = hasExpand && layout.slice(expandIndex + 1).some(item => item && item.type === 'command');

        const parts = [];
        parts.push(`<span class="dock-custom-drag-grip" data-dock-drag-kind="status" title="拖动信息栏吸附位置">${ICONS.grip[0]}</span>`);

        if (!layout.length) {
            parts.push('<span class="status-essential status-clickable status-empty-hint" data-open-status-customizer="true" title="点击自定义信息栏">信息栏（自定义）</span>');
        } else {
            layout.forEach((item, index) => {
                if (!item || item.type === 'expand') return;
                const isExtra = hasExpand && index > expandIndex;
                const scopeClass = isExtra ? 'status-extra' : 'status-essential';
                if (item.type === 'divider') {
                    parts.push(`<span class="${scopeClass} status-separator">|</span>`);
                    return;
                }
                if (item.type === 'command') {
                    const html = buildStatusBarCommandHtml(item.id, scopeClass);
                    if (html) parts.push(html);
                }
            });
        }

        if (hasExpand && hasExtraAfterExpand) {
            parts.push(`<button id="status-collapse-toggle" type="button" title="折叠菜单"><svg class="svg-icon" viewBox="0 0 24 24"><polyline points="18 15 12 9 6 15"/></svg></button>`);
        } else {
            bar.classList.remove('collapsed');
        }

        bar.innerHTML = parts.join('');

        bindDragGrips();
        applyPosition('status', dockState.positions.status);
        installBarIconSyncHooks();
        scheduleApplyBarIcons();
        window.refreshCanvasStatusBarDOM?.();
    }

    function applyPosition(kind, position) {
        const meta = FLOATING_TARGETS[kind];
        const el = meta ? document.querySelector(meta.selector) : null;
        if (!el) return;
        const next = normalizePosition(position, DEFAULT_STATE.positions[kind]);
        const margin = meta.margin;
        const edgeMargin = next.edge === 'bottom' ? (meta.bottomMargin || margin) : margin;
        const endAlignMargin = (next.edge === 'left' || next.edge === 'right') && next.align === 'end'
            ? (meta.bottomMargin || margin)
            : margin;
        el.style.position = 'fixed';
        el.style.top = 'auto';
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        el.style.left = 'auto';
        el.style.transform = 'none';
        el.classList.toggle('dock-attached-vertical', next.edge === 'left' || next.edge === 'right');
        el.dataset.dockEdge = next.edge;
        el.dataset.dockAlign = next.align;

        if (next.edge === 'top' || next.edge === 'bottom') {
            el.style[next.edge] = `${edgeMargin}px`;
            if (next.align === 'start') el.style.left = `${margin}px`;
            if (next.align === 'center') {
                el.style.left = '50%';
                el.style.transform = 'translateX(-50%)';
            }
            if (next.align === 'end') el.style.right = `${margin}px`;
            return;
        }

        el.style[next.edge] = `${margin}px`;
        if (next.align === 'start') el.style.top = `${margin}px`;
        if (next.align === 'center') {
            el.style.top = '50%';
            el.style.transform = 'translateY(-50%)';
        }
        if (next.align === 'end') el.style.bottom = `${endAlignMargin}px`;
    }

    function applyAllPositions() {
        Object.keys(FLOATING_TARGETS).forEach(kind => applyPosition(kind, dockState.positions[kind]));
    }

    function applyLabels() {
        document.body.classList.toggle('dock-labels-hidden', !dockState.showLabels);
    }

    function ensureFloatingGrips() {
        ['tabs', 'status', 'navigator'].forEach(kind => {
            const meta = FLOATING_TARGETS[kind];
            const el = document.querySelector(meta.selector);
            if (!el || el.querySelector(`[data-dock-drag-kind="${kind}"]`)) return;
            const grip = document.createElement('span');
            grip.className = 'dock-custom-drag-grip';
            grip.dataset.dockDragKind = kind;
            grip.title = `拖动${meta.label}吸附位置`;
            grip.innerHTML = ICONS.grip[0];
            el.insertBefore(grip, el.firstChild);
        });
        bindDragGrips();
        bindBlankDragSurfaces();
    }

    function bindDragGrips() {
        document.querySelectorAll('[data-dock-drag-kind]').forEach(grip => {
            if (grip.dataset.dockDragBound === 'true') return;
            grip.dataset.dockDragBound = 'true';
            grip.addEventListener('pointerdown', startFloatingDrag);
            grip.addEventListener('mousedown', startFloatingDrag);
        });
    }

    function bindBlankDragSurfaces() {
        Object.entries(FLOATING_TARGETS).forEach(([kind, meta]) => {
            const el = document.querySelector(meta.selector);
            if (!el || el.dataset.dockBlankDragBound === 'true') return;
            el.dataset.dockBlankDragBound = 'true';
            el.dataset.dockBlankDragKind = kind;
            el.addEventListener('pointerdown', event => {
                if (kind !== 'navigator' && event.target !== el) return;
                startFloatingDrag(event);
            });
            el.addEventListener('mousedown', event => {
                if (kind !== 'navigator' && event.target !== el) return;
                startFloatingDrag(event);
            });
        });
    }

    function resolveAttachment(clientX, clientY) {
        const w = Math.max(1, window.innerWidth);
        const h = Math.max(1, window.innerHeight);
        const distances = [
            { edge: 'top', value: clientY },
            { edge: 'right', value: w - clientX },
            { edge: 'bottom', value: h - clientY },
            { edge: 'left', value: clientX }
        ];
        distances.sort((a, b) => a.value - b.value);
        const edge = distances[0].edge;
        const ratio = edge === 'top' || edge === 'bottom' ? clientX / w : clientY / h;
        const align = ratio < 0.33 ? 'start' : (ratio > 0.67 ? 'end' : 'center');
        return { edge, align };
    }

    function startFloatingDrag(event) {
        if (!document.body.classList.contains('dock-customizing')) return;
        if (document.body.classList.contains('dock-ui-dragging')) return;
        if (event.type === 'mousedown' && event.button !== 0) return;
        const kind = event.currentTarget.dataset.dockDragKind || event.currentTarget.dataset.dockBlankDragKind;
        if (!FLOATING_TARGETS[kind]) return;
        event.preventDefault();
        event.stopPropagation();
        document.body.classList.add('dock-ui-dragging');
        const target = event.currentTarget;
        const isPointerEvent = event.type === 'pointerdown';
        try {
            if (isPointerEvent && event.pointerId !== undefined) target.setPointerCapture(event.pointerId);
        } catch (e) {}

        const move = moveEvent => {
            const next = resolveAttachment(moveEvent.clientX, moveEvent.clientY);
            dockState.positions[kind] = next;
            applyPosition(kind, next);
        };
        const up = () => {
            document.body.classList.remove('dock-ui-dragging');
            saveState();
            window.removeEventListener('pointermove', move);
            window.removeEventListener('mousemove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('mouseup', up);
            refreshPositionCards();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('mousemove', move);
        window.addEventListener('pointerup', up, { once: true });
        window.addEventListener('mouseup', up, { once: true });
    }

    function setIconIfChanged(el, icon) {
        if (!el || !icon) return;
        if (el.dataset.dockAppliedIcon === icon && el.innerHTML.trim() === icon) return;
        if (el.innerHTML.trim() === icon) {
            el.dataset.dockAppliedIcon = icon;
            return;
        }
        if (window.morphIcon && el.dataset.dockAppliedIcon) {
            window.morphIcon(el, icon, 'snappy');
        } else {
            el.innerHTML = icon;
        }
        el.dataset.dockAppliedIcon = icon;
    }

    function applyBarIconsNow() {
        if (applyingBarIcons) return;
        applyingBarIcons = true;
        try {
            const tabsIcon = getBarIcon('tabs');
            const statusIcon = getBarIcon('status');
            setIconIfChanged(document.getElementById('canvas-tabs-toggle'), tabsIcon);
            setIconIfChanged(document.getElementById('canvas-tabs-show'), tabsIcon);
            setIconIfChanged(document.getElementById('status-collapse-toggle'), statusIcon);
        } finally {
            applyingBarIcons = false;
        }
    }

    function scheduleApplyBarIcons() {
        if (barIconApplyRAF) return;
        barIconApplyRAF = requestAnimationFrame(() => {
            barIconApplyRAF = 0;
            applyBarIconsNow();
        });
    }

    function installBarIconSyncHooks() {
        ['canvas-tabs-toggle', 'canvas-tabs-show', 'status-collapse-toggle'].forEach(id => {
            const el = document.getElementById(id);
            if (!el || el.dataset.dockIconSyncBound === 'true') return;
            el.dataset.dockIconSyncBound = 'true';
            el.addEventListener('click', scheduleApplyBarIcons);
        });
    }

    function getPositionText(position) {
        const edgeText = { top: '上', right: '右', bottom: '下', left: '左' }[position.edge] || '下';
        const alignText = { start: '前段', center: '居中', end: '后段' }[position.align] || '居中';
        return `${edgeText}边 ${alignText}`;
    }

    // === 左侧候选区 Item 渲染 ===
    function makePaletteItem(item) {
        if (item.kind === 'divider') {
            return `
                <button class="dock-palette-item" type="button" draggable="true" data-palette-kind="divider" title="点击添加或拖拽插入">
                    ${ICONS.divider[0]}<b>分割线</b>
                </button>
            `;
        }
        if (item.kind === 'expand') {
            return `
                <button class="dock-palette-item is-expand-palette" type="button" draggable="true" data-palette-kind="expand" title="点击添加或拖拽：在此之后的项默认折叠，点击展开显示全部">
                    ${ICONS.expand[0]}<b>「展开」折叠线</b>
                </button>
            `;
        }
        if (item.kind === 'highlight') {
            return `
                <button class="dock-palette-item" type="button" draggable="true" data-palette-kind="highlight" title="点击或拖到右侧按钮上设为高亮">
                    ${ICONS.highlight[0]}<b>高亮套</b>
                </button>
            `;
        }
        const tab = dockState.activeTab || 'dock';
        let command = null;
        let iconHtml = '';
        if (tab === 'dock') {
            command = DOCK_COMMAND_BY_ID.get(item.id);
            iconHtml = command ? getCommandIcon(command.id) : '';
        } else if (tab === 'statusBar') {
            command = STATUS_BAR_COMMAND_BY_ID.get(item.id);
            iconHtml = command ? command.icon : '';
        } else if (tab === 'canvasMenu') {
            command = CANVAS_MENU_COMMAND_BY_ID.get(item.id);
            iconHtml = command ? command.icon : '';
        } else if (tab === 'imageMenu') {
            command = IMAGE_MENU_COMMAND_BY_ID.get(item.id);
            iconHtml = command ? command.icon : '';
        }
        if (!command) return '';
        return `
            <button class="dock-palette-item" type="button" draggable="true" data-palette-command="${escapeHtml(command.id)}" title="点击添加或拖拽插入">
                ${iconHtml}<b>${escapeHtml(command.label)}</b>
            </button>
        `;
    }

    // === 右侧排布区 Item 渲染 ===
    function makeLayoutItem(item, index) {
        const selectedClass = index === selectedLayoutIndex ? ' is-selected' : '';
        if (item.type === 'divider') {
            return `
                <div class="dock-layout-item is-divider${selectedClass}" draggable="true" data-layout-index="${index}" title="单击选中，拖动排序">
                    <span class="dock-item-grip">${ICONS.grip[0]}</span>
                    <span class="dock-layout-icon">${ICONS.divider[0]}</span>
                    <b>分割线</b>
                    <button class="dock-item-remove-btn" type="button" data-remove-index="${index}" title="删除此项">${ICONS.close[0]}</button>
                </div>
            `;
        }
        if (item.type === 'expand') {
            return `
                <div class="dock-layout-item is-expand${selectedClass}" draggable="true" data-layout-index="${index}" title="「展开」折叠分界线：上方默认展示，点击展开展示下方全部内容">
                    <span class="dock-item-grip">${ICONS.grip[0]}</span>
                    <span class="dock-layout-icon">${ICONS.expand[0]}</span>
                    <b>【展开】折叠分界线 (上方默认显示，展开显示下方)</b>
                    <button class="dock-item-remove-btn" type="button" data-remove-index="${index}" title="删除展开线">${ICONS.close[0]}</button>
                </div>
            `;
        }
        const tab = dockState.activeTab || 'dock';
        let command = null;
        let iconHtml = '';
        if (tab === 'dock') {
            command = DOCK_COMMAND_BY_ID.get(item.id);
            iconHtml = command ? getCommandIcon(command.id) : '';
        } else if (tab === 'statusBar') {
            command = STATUS_BAR_COMMAND_BY_ID.get(item.id);
            iconHtml = command ? command.icon : '';
        } else if (tab === 'canvasMenu') {
            command = CANVAS_MENU_COMMAND_BY_ID.get(item.id);
            iconHtml = command ? command.icon : '';
        } else if (tab === 'imageMenu') {
            command = IMAGE_MENU_COMMAND_BY_ID.get(item.id);
            iconHtml = command ? command.icon : '';
        }
        if (!command) return '';
        const isCustomize = tab === 'dock' && command.id === 'customize';
        return `
            <div class="dock-layout-item${item.highlighted ? ' is-highlighted' : ''}${isCustomize ? ' is-required' : ''}${selectedClass}" draggable="true" data-layout-index="${index}" data-layout-command="${escapeHtml(command.id)}" title="单击选中，拖动排序">
                <span class="dock-item-grip">${ICONS.grip[0]}</span>
                <span class="dock-layout-icon">${iconHtml}</span>
                <b>${escapeHtml(command.label)}${isCustomize ? '<span class="dock-item-badge">必需项</span>' : ''}</b>
                ${isCustomize
                    ? `<button class="dock-item-remove-btn is-disabled" type="button" disabled title="自定义为必需项，不可删除">${ICONS.close[0]}</button>`
                    : `<button class="dock-item-remove-btn" type="button" data-remove-index="${index}" title="删除此项">${ICONS.close[0]}</button>`
                }
            </div>
        `;
    }

    function getSelectedLayoutItem() {
        const layout = getCurrentLayout();
        if (selectedLayoutIndex < 0 || selectedLayoutIndex >= layout.length) return null;
        return layout[selectedLayoutIndex] || null;
    }

    function normalizeSelectedLayoutIndex() {
        const layout = getCurrentLayout();
        if (selectedLayoutIndex >= layout.length) selectedLayoutIndex = layout.length - 1;
        if (selectedLayoutIndex < 0 || !layout.length) selectedLayoutIndex = -1;
    }

    function getSelectedLayoutLabel() {
        const item = getSelectedLayoutItem();
        if (!item) return '未选中';
        if (item.type === 'divider') return '分割线';
        if (item.type === 'expand') return '「展开」折叠线';
        const { map } = getCurrentCommandRegistry();
        return map.get(item.id)?.label || '未知项';
    }

    function makeSelectedToolbar() {
        const tab = dockState.activeTab || 'dock';
        const item = getSelectedLayoutItem();
        const layout = getCurrentLayout();
        const isDockTab = tab === 'dock';
        const command = item?.type === 'command' ? (isDockTab ? DOCK_COMMAND_BY_ID.get(item.id) : null) : null;
        const isCustomize = isDockTab && command?.id === 'customize';
        const canHighlight = isDockTab && !!command;
        const canCycleIcon = isDockTab && !!(command && (ICONS[command.id] || []).length > 1);
        const canRemove = !!item && !isCustomize;
        const canMoveUp = selectedLayoutIndex > 0;
        const canMoveDown = selectedLayoutIndex >= 0 && selectedLayoutIndex < layout.length - 1;
        const highlightText = item?.highlighted ? '取消高亮' : '设为高亮';

        return `
            <div class="dock-layout-toolbar" data-dock-layout-toolbar>
                <div class="dock-layout-selection">
                    <span>选中项</span>
                    <strong>${escapeHtml(getSelectedLayoutLabel())}</strong>
                </div>
                <div class="dock-layout-toolbar-actions">
                    ${isDockTab ? `<button class="dock-layout-toolbar-btn" type="button" data-layout-selected-highlight ${canHighlight ? '' : 'disabled'}>${ICONS.highlight[0]}${highlightText}</button>` : ''}
                    ${isDockTab ? `<button class="dock-layout-toolbar-btn" type="button" data-layout-selected-cycle-icon ${canCycleIcon ? '' : 'disabled'}>${ICONS.cycle[0]}换图标</button>` : ''}
                    <button class="dock-layout-toolbar-btn" type="button" data-layout-move-up ${canMoveUp ? '' : 'disabled'}>${ICONS.arrowUp[0]}前移</button>
                    <button class="dock-layout-toolbar-btn" type="button" data-layout-move-down ${canMoveDown ? '' : 'disabled'}>${ICONS.arrowDown[0]}后移</button>
                    <button class="dock-layout-toolbar-btn danger" type="button" data-layout-selected-remove ${canRemove ? '' : 'disabled'} title="${isCustomize ? '自定义为必需项，不可删除' : '删除此项'}">${ICONS.trash[0]}删除</button>
                </div>
            </div>
        `;
    }

    function refreshLayoutList() {
        normalizeSelectedLayoutIndex();
        const list = panelEl?.querySelector('[data-dock-layout-list]');
        if (!list) return;
        const layout = getCurrentLayout();
        list.innerHTML = layout.map(makeLayoutItem).join('');
        const tab = dockState.activeTab || 'dock';
        list.classList.toggle('is-vertical-preview', tab !== 'dock');
        bindCustomizerDnD();
    }

    function refreshSelectedToolbar() {
        const toolbar = panelEl?.querySelector('[data-dock-layout-toolbar]');
        if (!toolbar) return;
        toolbar.outerHTML = makeSelectedToolbar();
    }

    function refreshPositionCards() {
        const grid = panelEl?.querySelector('[data-dock-position-grid]');
        if (!grid) return;
        grid.innerHTML = makePositionCards();
    }

    function selectLayoutIndex(index) {
        selectedLayoutIndex = Number(index);
        normalizeSelectedLayoutIndex();
        refreshLayoutList();
        refreshSelectedToolbar();
    }

    function removeLayoutItemAtIndex(index) {
        const layout = getCurrentLayout();
        if (index < 0 || index >= layout.length) return;
        const item = layout[index];
        const tab = dockState.activeTab || 'dock';
        if (tab === 'dock' && item?.type === 'command' && item.id === 'customize') {
            if (typeof showToast === 'function') {
                showToast('「自定义」为必需项，不可删除');
            }
            return;
        }
        layout.splice(index, 1);
        if (selectedLayoutIndex === index) selectedLayoutIndex = -1;
        normalizeSelectedLayoutIndex();
        saveState();
        applyAll();
        renderCustomizer();
    }

    function moveSelectedLayoutItem(offset) {
        const layout = getCurrentLayout();
        if (selectedLayoutIndex < 0 || selectedLayoutIndex >= layout.length) return;
        const targetIndex = selectedLayoutIndex + offset;
        if (targetIndex < 0 || targetIndex >= layout.length) return;
        const [item] = layout.splice(selectedLayoutIndex, 1);
        layout.splice(targetIndex, 0, item);
        selectedLayoutIndex = targetIndex;
        saveState();
        applyAll();
        renderCustomizer();
    }

    function toggleSelectedHighlight() {
        const item = getSelectedLayoutItem();
        if (!item || item.type !== 'command') return;
        item.highlighted = !item.highlighted;
        saveState();
        renderDock();
        refreshLayoutList();
        refreshSelectedToolbar();
    }

    function cycleSelectedCommandIcon() {
        const item = getSelectedLayoutItem();
        if (!item || item.type !== 'command') return;
        cycleCommandIcon(item.id);
    }

    function makePositionCards() {
        return Object.entries(FLOATING_TARGETS).map(([kind, meta]) => `
            <div class="dock-position-card">
                <strong>${escapeHtml(meta.label)}</strong>
                <button type="button" data-cycle-bar-icon="${kind === 'tabs' || kind === 'status' ? kind : ''}" ${kind === 'tabs' || kind === 'status' ? '' : 'disabled'}>${kind === 'dock' ? ICONS.customize[0] : (kind === 'navigator' ? getCommandIcon('navigator') : getBarIcon(kind))}${kind === 'tabs' || kind === 'status' ? '切换图标' : '图标固定'}</button>
                <button type="button" disabled>${escapeHtml(getPositionText(dockState.positions[kind]))}</button>
            </div>
        `).join('');
    }

    function createPanel() {
        panelEl = document.createElement('div');
        panelEl.id = 'dock-customizer-panel';
        document.body.appendChild(panelEl);

        panelEl.addEventListener('click', event => {
            // Tab 切换
            const tabBtn = event.target.closest('[data-customizer-tab]');
            if (tabBtn) {
                dockState.activeTab = tabBtn.dataset.customizerTab;
                selectedLayoutIndex = -1;
                saveState();
                renderCustomizer();
                return;
            }

            const closeBtn = event.target.closest('[data-dock-custom-close]');
            if (closeBtn) {
                closeCustomizer();
                return;
            }
            const resetBtn = event.target.closest('[data-dock-reset]');
            if (resetBtn) {
                resetCurrentTabState();
                return;
            }
            const labelBtn = event.target.closest('[data-dock-toggle-labels]');
            if (labelBtn) {
                dockState.showLabels = !dockState.showLabels;
                saveState();
                applyLabels();
                renderCustomizer();
                return;
            }
            const selectedHighlightBtn = event.target.closest('[data-layout-selected-highlight]');
            if (selectedHighlightBtn) {
                toggleSelectedHighlight();
                return;
            }
            const selectedIconBtn = event.target.closest('[data-layout-selected-cycle-icon]');
            if (selectedIconBtn) {
                cycleSelectedCommandIcon();
                return;
            }
            const selectedMoveUpBtn = event.target.closest('[data-layout-move-up]');
            if (selectedMoveUpBtn) {
                moveSelectedLayoutItem(-1);
                return;
            }
            const selectedMoveDownBtn = event.target.closest('[data-layout-move-down]');
            if (selectedMoveDownBtn) {
                moveSelectedLayoutItem(1);
                return;
            }
            const selectedRemoveBtn = event.target.closest('[data-layout-selected-remove]');
            if (selectedRemoveBtn) {
                removeLayoutItemAtIndex(selectedLayoutIndex);
                return;
            }
            const removeBtn = event.target.closest('[data-remove-index]');
            if (removeBtn) {
                event.stopPropagation();
                removeLayoutItemAtIndex(Number(removeBtn.dataset.removeIndex));
                return;
            }
            const layoutItem = event.target.closest('.dock-layout-item');
            if (layoutItem && panelEl.contains(layoutItem)) {
                selectLayoutIndex(layoutItem.dataset.layoutIndex);
                return;
            }
            // 单击左侧候选项：直接追加到右侧末尾
            const paletteItem = event.target.closest('.dock-palette-item');
            if (paletteItem && panelEl.contains(paletteItem)) {
                const layout = getCurrentLayout();
                if (paletteItem.dataset.paletteKind === 'divider') {
                    layout.push({ type: 'divider' });
                } else if (paletteItem.dataset.paletteKind === 'expand') {
                    // 如果已存在 expand，先移除旧的再追加
                    const oldIdx = layout.findIndex(i => i.type === 'expand');
                    if (oldIdx >= 0) layout.splice(oldIdx, 1);
                    layout.push({ type: 'expand' });
                } else if (paletteItem.dataset.paletteCommand) {
                    const cmdId = paletteItem.dataset.paletteCommand;
                    const oldIdx = layout.findIndex(i => i.type === 'command' && i.id === cmdId);
                    if (oldIdx >= 0) {
                        const [moved] = layout.splice(oldIdx, 1);
                        layout.push(moved);
                    } else {
                        layout.push({ type: 'command', id: cmdId });
                    }
                }
                selectedLayoutIndex = layout.length - 1;
                saveState();
                applyAll();
                renderCustomizer();
                // 滚动到末尾
                const list = panelEl.querySelector('[data-dock-layout-list]');
                if (list) {
                    list.scrollTop = list.scrollHeight;
                    list.scrollLeft = list.scrollWidth;
                }
                return;
            }
            const barIconBtn = event.target.closest('[data-cycle-bar-icon]');
            if (barIconBtn) {
                cycleBarIcon(barIconBtn.dataset.cycleBarIcon);
            }
        });
    }

    function renderCustomizer() {
        if (!panelEl) createPanel();
        normalizeSelectedLayoutIndex();

        const tab = dockState.activeTab || 'dock';
        const { list: commandList } = getCurrentCommandRegistry();
        const layout = getCurrentLayout();

        const paletteItems = [
            ...commandList.map(cmd => ({ id: cmd.id })),
            { kind: 'divider' },
            { kind: 'expand' }
        ];
        if (tab === 'dock') {
            paletteItems.push({ kind: 'highlight' });
        }

        const isDockTab = tab === 'dock';
        const targetTitle = {
            dock: 'Dock 底部工具栏',
            statusBar: '右上角信息栏',
            canvasMenu: '画布空白处右键菜单',
            imageMenu: '图片专属右键菜单'
        }[tab] || '工具栏';

        panelEl.innerHTML = `
            <div class="dock-customizer-head">
                <div class="dock-customizer-title-wrap">
                    <div class="dock-customizer-title">${ICONS.customize[0]}<span>自定义中心</span></div>
                    <div class="dock-customizer-tabs">
                        <button class="dock-tab-btn${tab === 'dock' ? ' is-active' : ''}" type="button" data-customizer-tab="dock">Dock 工具栏</button>
                        <button class="dock-tab-btn${tab === 'statusBar' ? ' is-active' : ''}" type="button" data-customizer-tab="statusBar">信息栏</button>
                        <button class="dock-tab-btn${tab === 'canvasMenu' ? ' is-active' : ''}" type="button" data-customizer-tab="canvasMenu">画布空白处右键</button>
                        <button class="dock-tab-btn${tab === 'imageMenu' ? ' is-active' : ''}" type="button" data-customizer-tab="imageMenu">图片专属右键</button>
                    </div>
                </div>
                <div class="dock-customizer-actions">
                    ${isDockTab ? `<button class="dock-customizer-action" type="button" data-dock-toggle-labels>${ICONS.labels[0]}${dockState.showLabels ? '隐藏文字' : '显示文字'}</button>` : ''}
                    <button class="dock-customizer-action" type="button" data-dock-reset>${ICONS.reset[0]}恢复默认</button>
                    <button class="dock-customizer-close" type="button" data-dock-custom-close title="关闭">${ICONS.close[0]}</button>
                </div>
            </div>
            <div class="dock-customizer-body">
                <!-- 左侧：功能候选区 -->
                <section class="dock-custom-section dock-palette-section">
                    <div class="dock-custom-section-title">
                        <span>支持的功能与组件</span>
                        <small>单击添加 / 拖拽插入</small>
                    </div>
                    <div class="dock-palette-grid">
                        ${paletteItems.map(makePaletteItem).join('')}
                    </div>

                    ${isDockTab ? `
                        <div class="dock-custom-section-title" style="margin-top: 10px;">
                            <span>浮动栏吸附</span>
                            <small>拖动握把调整屏幕边缘吸附</small>
                        </div>
                        <div class="dock-position-grid" data-dock-position-grid>
                            ${makePositionCards()}
                        </div>
                    ` : ''}
                </section>

                <!-- 右侧：实时预览与排序区 -->
                <section class="dock-custom-section dock-preview-section">
                    <div class="dock-custom-section-title">
                        <span>${targetTitle} 实时排布与预览</span>
                        <small>支持拖拽排序 / 点击管理</small>
                    </div>
                    ${makeSelectedToolbar()}
                    <div class="dock-layout-list ${tab !== 'dock' ? 'is-vertical-preview' : ''}" data-dock-layout-list>
                        ${layout.map(makeLayoutItem).join('')}
                    </div>
                </section>
            </div>
        `;

        bindCustomizerDnD();
    }

    function getInsertIndexFromDrop(event, list) {
        const item = event.target.closest('.dock-layout-item');
        const layout = getCurrentLayout();
        if (!item || !list.contains(item)) return layout.length;
        const index = Number(item.dataset.layoutIndex);
        const rect = item.getBoundingClientRect();
        const after = event.clientY > rect.top + rect.height / 2;
        return index + (after ? 1 : 0);
    }

    function insertLayoutItem(item, index) {
        const layout = getCurrentLayout();
        const nextIndex = Math.max(0, Math.min(index, layout.length));
        layout.splice(nextIndex, 0, item);
    }

    function moveLayoutItem(fromIndex, toIndex) {
        const layout = getCurrentLayout();
        if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= layout.length) return;
        const [item] = layout.splice(fromIndex, 1);
        const adjusted = fromIndex < toIndex ? toIndex - 1 : toIndex;
        insertLayoutItem(item, adjusted);
    }

    function addCommandToLayout(commandId, index) {
        const { map } = getCurrentCommandRegistry();
        if (!map.has(commandId)) return;
        const layout = getCurrentLayout();
        const existingIndex = layout.findIndex(item => item.type === 'command' && item.id === commandId);
        if (existingIndex >= 0) {
            moveLayoutItem(existingIndex, index);
            return;
        }
        insertLayoutItem({ type: 'command', id: commandId }, index);
    }

    function bindCustomizerDnD() {
        if (!panelEl) return;
        panelEl.querySelectorAll('[draggable="true"]').forEach(el => {
            if (el.dataset.dockDragItemBound === 'true') return;
            el.dataset.dockDragItemBound = 'true';
            el.addEventListener('dragstart', event => {
                if (el.dataset.paletteCommand) dragPayload = { type: 'palette-command', id: el.dataset.paletteCommand };
                else if (el.dataset.paletteKind) dragPayload = { type: 'palette-kind', kind: el.dataset.paletteKind };
                else if (el.dataset.layoutIndex !== undefined) dragPayload = { type: 'layout', index: Number(el.dataset.layoutIndex) };
                event.dataTransfer.effectAllowed = dragPayload?.type === 'palette-kind' && dragPayload.kind === 'highlight' ? 'copy' : 'move';
                event.dataTransfer.setData('text/plain', JSON.stringify(dragPayload || {}));
            });
            el.addEventListener('dragend', () => {
                dragPayload = null;
                panelEl.querySelectorAll('.drag-over, .drag-insert-before, .drag-insert-after').forEach(item => {
                    item.classList.remove('drag-over', 'drag-insert-before', 'drag-insert-after');
                });
                panelEl.querySelector('[data-dock-layout-list]')?.classList.remove('drop-target');
            });
        });

        const list = panelEl.querySelector('[data-dock-layout-list]');
        if (!list || list.dataset.dockDndBound === 'true') return;
        list.dataset.dockDndBound = 'true';
        list.addEventListener('dragover', event => {
            event.preventDefault();
            list.classList.add('drop-target');
            const targetItem = event.target.closest('.dock-layout-item');
            if (targetItem && list.contains(targetItem)) {
                const rect = targetItem.getBoundingClientRect();
                const isAfter = event.clientY > rect.top + rect.height / 2;
                panelEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(item => {
                    if (item !== targetItem) item.classList.remove('drag-insert-before', 'drag-insert-after');
                });
                if (isAfter) {
                    targetItem.classList.remove('drag-insert-before');
                    targetItem.classList.add('drag-insert-after');
                } else {
                    targetItem.classList.remove('drag-insert-after');
                    targetItem.classList.add('drag-insert-before');
                }
            } else {
                panelEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(item => {
                    item.classList.remove('drag-insert-before', 'drag-insert-after');
                });
            }
        });
        list.addEventListener('dragleave', event => {
            if (!list.contains(event.relatedTarget)) {
                list.classList.remove('drop-target');
                panelEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(item => {
                    item.classList.remove('drag-insert-before', 'drag-insert-after');
                });
            }
        });
        list.addEventListener('drop', event => {
            event.preventDefault();
            list.classList.remove('drop-target');
            panelEl.querySelectorAll('.drag-insert-before, .drag-insert-after').forEach(item => {
                item.classList.remove('drag-insert-before', 'drag-insert-after');
            });
            const payload = dragPayload || {};
            const targetItem = event.target.closest('.dock-layout-item');
            const targetIndex = targetItem ? Number(targetItem.dataset.layoutIndex) : -1;
            const layout = getCurrentLayout();

            if (payload.type === 'palette-kind' && payload.kind === 'highlight' && targetIndex >= 0) {
                const item = layout[targetIndex];
                if (item?.type === 'command') item.highlighted = !item.highlighted;
                selectedLayoutIndex = targetIndex;
            } else {
                const insertIndex = getInsertIndexFromDrop(event, list);
                if (payload.type === 'layout') {
                    moveLayoutItem(payload.index, insertIndex);
                    selectedLayoutIndex = -1;
                }
                if (payload.type === 'palette-command') {
                    addCommandToLayout(payload.id, insertIndex);
                    selectedLayoutIndex = -1;
                }
                if (payload.type === 'palette-kind' && payload.kind === 'divider') {
                    insertLayoutItem({ type: 'divider' }, insertIndex);
                    selectedLayoutIndex = -1;
                }
                if (payload.type === 'palette-kind' && payload.kind === 'expand') {
                    const oldIdx = layout.findIndex(i => i.type === 'expand');
                    if (oldIdx >= 0) layout.splice(oldIdx, 1);
                    insertLayoutItem({ type: 'expand' }, insertIndex);
                    selectedLayoutIndex = -1;
                }
            }
            normalizeSelectedLayoutIndex();
            saveState();
            applyAll();
            renderCustomizer();
        });
    }

    function openCustomizer(tab) {
        if (tab && ['dock', 'statusBar', 'canvasMenu', 'imageMenu'].includes(tab)) {
            dockState.activeTab = tab;
        }
        renderCustomizer();
        panelEl.classList.add('show');
        document.body.classList.add('dock-customizing');
        ensureFloatingGrips();
    }

    function closeCustomizer() {
        panelEl?.classList.remove('show');
        document.body.classList.remove('dock-customizing', 'dock-ui-dragging');
        saveState();
    }

    function applyAll() {
        applyLabels();
        renderDock();
        renderStatusBar();
        renderCanvasContextMenu(false);
        renderImageContextMenu(false);
        ensureFloatingGrips();
        applyAllPositions();
        scheduleApplyBarIcons();
    }

    document.addEventListener('click', event => {
        const openButton = event.target.closest?.('[data-dock-customizer-open]');
        if (!openButton) return;
        event.preventDefault();
        event.stopPropagation();
        openCustomizer();
    }, true);

    document.addEventListener('DOMContentLoaded', () => {
        applyAll();
        installBarIconSyncHooks();
    });

    function reloadDockCustomizerFromStorage() {
        dockState = loadState();
        selectedLayoutIndex = -1;
        applyAll();
        if (panelEl?.classList.contains('show')) renderCustomizer();
    }

    window.addEventListener('storage', event => {
        if (event.storageArea === localStorage && (!event.key || event.key === STORAGE_KEY)) {
            reloadDockCustomizerFromStorage();
        }
    });

    window.createCanvasTabFromDock = createCanvasTabFromDock;
    window.applyDockCustomizerBarIcons = scheduleApplyBarIcons;
    window.openDockCustomizer = openCustomizer;
    window.closeDockCustomizer = closeCustomizer;
    window.resetDockCustomizer = resetCurrentTabState;
    window.getDockCustomizerState = () => clone(dockState);
    window.reloadDockCustomizerFromStorage = reloadDockCustomizerFromStorage;
    window.renderStatusBar = renderStatusBar;
    window.renderCanvasContextMenu = renderCanvasContextMenu;
    window.renderImageContextMenu = renderImageContextMenu;
    window.isCanvasMenuExpanded = () => canvasMenuExpanded;
    window.isImageMenuExpanded = () => imageMenuExpanded;
})();
