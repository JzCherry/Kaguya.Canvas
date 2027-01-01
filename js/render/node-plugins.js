// 辉夜姬.Canvas - 独立节点插件渲染与事件注册中心 (node-plugins.js)
// 收录 text / parallel / folder / image / sketch / compare / crop / imageProcessor / stitch / group 节点插件

function buildTextNodeContent(node) {
    const ph = node.placeholder || '';
    const toolbar = node.debugNode ? `
        <div class="debug-node-toolbar">
            <button class="debug-node-action" type="button" data-action="copy-debug" title="复制调试信息">
                <svg class="svg-icon" viewBox="0 0 24 24"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                <span>复制</span>
            </button>
            <button class="debug-node-action" type="button" data-action="export-debug" title="导出调试信息">
                <svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                <span>导出</span>
            </button>
        </div>
    ` : '';
    return `${toolbar}<div class="node-content-text${node.debugNode ? ' debug-node-content' : ''}" contenteditable="true"${ph ? ` data-placeholder="${escapeHtml(ph)}"` : ''}>${escapeHtml(node.content || '')}</div>`;
}

function getDebugNodeExportFilename(node) {
    const fallback = `Kaguya_Debug_${Date.now()}.txt`;
    const raw = (node?.debugFilename || fallback).trim();
    const safe = raw.replace(/[\\/:*?"<>|]+/g, '_');
    return /\.txt$/i.test(safe) ? safe : `${safe}.txt`;
}

async function copyDebugNodeContent(nodeId, targetBtn) {
    const node = state.nodes.find(n => n.id === nodeId);
    if (!node) return;
    try {
        await navigator.clipboard.writeText(node.content || '');
        if (targetBtn && window.morphIcon) {
            window.morphIcon(targetBtn, '<polyline points="20 6 9 17 4 12"/>', 'snappy');
            setTimeout(() => {
                window.morphIcon(targetBtn, '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', 'snappy');
            }, 1500);
        }
        showToast('已复制调试信息');
    } catch (e) {
        showToast('复制失败');
    }
}

async function exportDebugNodeContent(nodeId) {
    const node = state.nodes.find(n => n.id === nodeId);
    if (!node) return;
    const blob = new Blob([node.content || ''], { type: 'text/plain;charset=utf-8' });
    try {
        if (typeof saveBlobWithConfiguredPath === 'function') {
            await saveBlobWithConfiguredPath(blob, getDebugNodeExportFilename(node), typeof window.getEffectiveManualDownloadPath === 'function' ? window.getEffectiveManualDownloadPath() : (storageConfig.manualDownloadPath || ''));
        } else {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = getDebugNodeExportFilename(node);
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        showToast('调试信息已导出');
    } catch (e) {
        showToast('导出失败');
    }
}

function buildParallelNodeContent(node) {
    const linkedCount = node ? new Set(state.edges.filter(e => e.target === node.id).map(e => e.source)).size : 0;
    return `
                        <div class="parallel-node-card">
                            <span class="parallel-count-chip">前方链接：${linkedCount} 个节点</span>
                            <span class="parallel-hint">在此汇聚多个上游图文<br>合并后统一向右侧输出<br><br><b>(启动并发任务分配)</b></span>
                        </div>
                    `;
}

let folderNodeThumbObserver = null;

function ensureFolderNodeThumbObserver() {
    if (folderNodeThumbObserver || typeof IntersectionObserver !== 'function') return folderNodeThumbObserver;
    folderNodeThumbObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                folderNodeThumbObserver.unobserve(entry.target);
                loadFolderNodeThumbForItem(entry.target);
            }
        });
    });
    return folderNodeThumbObserver;
}

function observeFolderNodeThumbnails(el) {
    const pendingItems = Array.from(el.querySelectorAll('.folder-preview-item-pending'))
        .map(placeholder => placeholder.closest('.folder-preview-item'))
        .filter(Boolean);
    pendingItems.forEach(item => {
        if (item.classList.contains('folder-preview-collapsed')) {
            loadFolderNodeThumbForItem(item);
        } else {
            const observer = ensureFolderNodeThumbObserver();
            if (observer) observer.observe(item);
            else loadFolderNodeThumbForItem(item);
        }
    });
}

async function loadFolderNodeThumbForItem(item) {
    if (!item || item.dataset.thumbLoading === 'true') return;
    const nodeId = item.dataset.nodeid || '';
    const index = Number(item.dataset.index);
    const owner = CanvasDocument.active;
    const node = owner?.findNode(nodeId);
    if (!node || node.type !== 'folder') return;
    
    const ref = getFolderImageRef(node, index);
    if (!ref || typeof loadFolderReferenceThumbnail !== 'function') return;

    item.dataset.thumbLoading = 'true';
    item.classList.add('ref-img-loading');
    window.updateCanvasStatus?.();

    try {
        const thumb = await loadFolderReferenceThumbnail(ref, 180);
        if (!thumb || !item.isConnected || !owner.isCurrent(node) || node.folderImages?.[index] !== ref[folderPreviewEntry]) return;
        const placeholder = item.querySelector('.folder-preview-item-pending');
        if (placeholder) {
            placeholder.outerHTML = `<img src="${escapeHtml(thumb)}" draggable="false" />`;
        }
    } catch (e) {
        item.classList.add('ref-img-load-failed');
    } finally {
        item.dataset.thumbLoading = 'false';
        item.classList.remove('ref-img-loading');
        window.updateCanvasStatus?.();
    }
}

function buildFolderNodeContent(node) {
    const images = typeof getFolderNodeImageRefs === 'function' ? getFolderNodeImageRefs(node) : [];
    const folderPath = node.folderPath || '';
    const statusText = node.folderStatus || (images.length > 0 ? `${images.length} 张图片` : '等待选择');
    const errorHtml = node.folderError ? `<div class="folder-error">${escapeHtml(node.folderError)}</div>` : '';
    
    let previewHtml = '';
    if (images.length > 0) {
        const isCollapsed = node.folderCollapsed !== false; // default to true
        previewHtml = `<div class="folder-preview-panel">`;
        if (isCollapsed) {
            const firstRef = images[0];
            const imgSrc = getReferenceCanvasDisplayUrl(firstRef);
            const imageContent = imgSrc
                ? `<img src="${escapeHtml(imgSrc)}" draggable="false" />`
                : `<div class="folder-preview-placeholder folder-preview-item-pending"></div>`;
            previewHtml += `
                <div class="folder-preview-item folder-preview-collapsed" data-nodeid="${escapeHtml(node.id)}" data-index="0" title="文件夹含有 ${images.length} 张图片。点击展开全部">
                    ${imageContent}
                    <div class="ref-img-badge ref-folder-badge">${images.length}</div>
                </div>
            `;
        } else {
            images.forEach((refItem, idx) => {
                const imgSrc = getReferenceCanvasDisplayUrl(refItem);
                const imageContent = imgSrc
                    ? `<img src="${escapeHtml(imgSrc)}" draggable="false" />`
                    : `<div class="folder-preview-placeholder folder-preview-item-pending"></div>`;
                previewHtml += `
                    <div class="folder-preview-item" data-nodeid="${escapeHtml(node.id)}" data-index="${idx}" title="双击在大图查看">
                        ${imageContent}
                    </div>
                `;
            });
            // Append collapse trigger
            previewHtml += `
                <div class="folder-preview-item folder-preview-collapse-trigger" data-nodeid="${escapeHtml(node.id)}" title="收起文件夹预览">
                    <div class="ref-collapse-placeholder" style="width:100%; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center;">
                        <svg class="svg-icon" viewBox="0 0 24 24" style="width: 14px; height: 14px; display: block; fill: currentColor;"><path d="M12 8l-6 6 1.41 1.41L12 10.83l4.59 4.58L18 14z"/></svg>
                        <span style="font-size: 8px; margin-top: 1px; display: block; font-family: sans-serif; font-weight: 500; transform: scale(0.9);">收起</span>
                    </div>
                </div>
            `;
        }
        previewHtml += `</div>`;
    }
    
    return `
        <div class="folder-node-card">
            <input type="text" class="folder-path-input" value="${escapeHtml(folderPath)}" placeholder="请选择或输入/粘贴文件夹路径" title="${escapeHtml(folderPath)}" />
            <div class="folder-status-row">
                <span class="folder-count">${escapeHtml(statusText)}</span>
                ${node.folderRefreshedAt ? `<span class="folder-time">${escapeHtml(node.folderRefreshedAt)}</span>` : ''}
            </div>
            ${errorHtml}
            ${previewHtml}
            <label class="folder-option">
                <input type="checkbox" class="folder-include-subfolders" ${node.includeSubfolders ? 'checked' : ''}>
                <span>读取子文件夹</span>
            </label>
            <div class="folder-actions">
                <button class="folder-btn folder-choose-btn" type="button">选择文件夹</button>
                <button class="folder-btn folder-refresh-btn" type="button">刷新</button>
            </div>
            <div class="folder-hint">接到绘图输入端作参考图；接到绘图输出端保存生成原图。</div>
        </div>
    `;
}


function buildImageNodeContent(node) {
    let innerContent = '';
    if (node.content || node.thumb || node.fullImage || node.original || node.imageRef) {
        var resTextInfo = formatResolution(node.origW, node.origH, node.sourceBytes);
        if (node.cost != null) {
            resTextInfo += ` · ￥${node.cost}`;
        }
        var displayUrl = getImageNodeDisplayUrl(node);
        var fullUrl = getImageNodeFullUrl(node);
        var editedBadge = buildImageEditedBadge(node);
        if (!displayUrl && fullUrl) scheduleImageNodeCanvasThumbnail(node);
        innerContent += '<div class="full-img-area">';
        if (displayUrl) {
            innerContent += '<img class="node-content-image" src="' + escapeHtml(displayUrl) + '" data-display-src="' + escapeHtml(displayUrl) + '" data-full-src="' + escapeHtml(fullUrl || displayUrl) + '" draggable="false" decoding="async" data-nodeid="' + escapeHtml(node.id) + '" onload="onNodeImageLoad(this)" />';
        } else {
            innerContent += '<div class="img-empty-state">' + NODE_ICON_MAP.image + '<span>正在准备缩略图</span><span>原图已保留在功能通道</span></div>';
        }
        innerContent += '<div class="img-overlay-top">';
        const imageName = typeof getImageTargetFilename === 'function'
            ? getImageTargetFilename({ nodeId: node.id, kind: 'image' })
            : (node.title || '图片');
        innerContent += '<span class="img-name-tag image-renamable-name" title="双击名称重命名"><svg class="svg-icon" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg><span class="img-name-text">' + escapeHtml(imageName) + '</span>' + editedBadge + '</span>';
        innerContent += '<span class="img-res-tag">' + resTextInfo + '</span>';
        innerContent += '</div></div>';
    } else {
        innerContent += '<div class="full-img-area"><div class="img-empty-state"><span style="font-size:24px;">🖼</span><span>暂无图片</span>';
        innerContent += '<button class="btn btn-primary" style="padding:4px 10px;font-size:12px;border-radius:4px;" onclick="document.getElementById(\'file-' + node.id + '\').click()">选择图片</button>';
        innerContent += '<input type="file" id="file-' + node.id + '" style="display:none;" accept="image/*" /></div></div>';
    }
    return innerContent;
}

function buildSketchNodeContent(node) {
    const displayUrl = getImageNodeDisplayUrl(node);
    const fullUrl = getImageNodeFullUrl(node);
    if (!displayUrl && fullUrl) scheduleImageNodeCanvasThumbnail(node);

    if (displayUrl) {
        return `
            <div class="full-img-area sketch-node-body">
                <div class="sketch-thumb-frame">
                    <img class="node-content-image sketch-thumb-image" src="${escapeHtml(displayUrl)}" data-display-src="${escapeHtml(displayUrl)}" data-full-src="${escapeHtml(fullUrl || displayUrl)}" draggable="false" data-nodeid="${escapeHtml(node.id)}" alt="草图缩略" />
                    <div class="sketch-hover-hint">${NODE_ICON_MAP.sketch} 双击进入画板</div>
                </div>
            </div>
        `;
    }

    if (fullUrl) {
        return `
            <div class="full-img-area sketch-node-body">
                <div class="sketch-empty-state">
                    <div class="node-empty-title">正在准备缩略图</div>
                    <div class="node-empty-desc">原图已保留，画布不会直接渲染原图。</div>
                    <button type="button" class="btn btn-primary sketch-open-btn" data-action="open-sketch-pad" data-nodeid="${escapeHtml(node.id)}">打开画板</button>
                </div>
            </div>
        `;
    }

    return `
        <div class="full-img-area sketch-node-body">
            <div class="sketch-empty-state">
                <div class="node-empty-title">空白草图</div>
                <div class="node-empty-desc">双击进入画板，使用数位板压感笔自由绘制。</div>
                <button type="button" class="btn btn-primary sketch-open-btn" data-action="open-sketch-pad" data-nodeid="${escapeHtml(node.id)}">打开画板</button>
            </div>
        </div>
    `;
}

function buildCompareNodeContent(node) {
    let innerContent = '';
    var directInEdgesCmp = state.edges.filter(function(e) { return e.target === node.id; });
    var cmpSources = directInEdgesCmp.map(function(e) { return state.nodes.find(function(n) { return n.id === e.source; }); }).filter(Boolean);
    var cmpImageSources = cmpSources.map(function(src) {
        scheduleNodeCanvasThumbnailIfNeeded(src);
        return {
            src: src,
            url: getNodeCanvasDisplayImageUrl(src),
            fullUrl: typeof getNodeOutputImageUrl === 'function' ? getNodeOutputImageUrl(src) : ''
        };
    }).filter(function(item) { return !!item.url; });
    var fullA = cmpImageSources[0]?.fullUrl || cmpImageSources[0]?.url || '';
    var fullB = cmpImageSources[1]?.fullUrl || cmpImageSources[1]?.url || '';
    var imgA = cmpImageSources[0]?.url || '';
    var imgB = cmpImageSources[1]?.url || '';
    var nameA = cmpImageSources[0]?.src ? (getNodeImageDisplayName(cmpImageSources[0].src) || '图片 A') : '图片 A';
    var nameB = cmpImageSources[1]?.src ? (getNodeImageDisplayName(cmpImageSources[1].src) || '图片 B') : '图片 B';
    innerContent += '<div class="compare-name-labels">';
    innerContent += '<span class="compare-name-label compare-name-left">' + escapeHtml(nameA) + '</span>';
    innerContent += '<span class="compare-name-label compare-name-right">' + escapeHtml(nameB) + '</span>';
    innerContent += '</div>';
    if (!imgA) {
        innerContent += '<div class="compare-wrapper" id="cmp-' + node.id + '"><div class="preview-pending-thumb"><span>正在准备缩略图</span><span>原图已保留在功能通道</span></div></div>';
        return innerContent;
    }
    innerContent += '<div class="compare-wrapper" id="cmp-' + node.id + '">';
    innerContent += '<div class="compare-layer compare-bottom"><img src="' + escapeHtml(imgB || imgA) + '" data-display-src="' + escapeHtml(imgB || imgA) + '" data-full-src="' + escapeHtml(fullB || fullA) + '" draggable="false" onload="syncCompareImages(this.parentElement.parentElement)" /></div>';
    innerContent += '<div class="compare-layer compare-top" style="clip-path: inset(0 50% 0 0);"><img src="' + escapeHtml(imgA) + '" data-display-src="' + escapeHtml(imgA) + '" data-full-src="' + escapeHtml(fullA) + '" draggable="false" onload="syncCompareImages(this.parentElement.parentElement)" /></div>';
    innerContent += '<div class="compare-divider" style="left:50%;"></div>';
    innerContent += '</div>';
    return innerContent;
}
function buildCropNodeContent(node) {
    const sourceInfo = typeof getCropSourceImageInfo === 'function' ? getCropSourceImageInfo(node) : null;
    if (typeof syncCropSourceSignature === 'function') syncCropSourceSignature(node, sourceInfo);
    const mode = node.cropMode || 'rect';
    const brushTool = node.cropBrushTool || 'brush';
    const brushSize = Math.max(1, Math.min(360, Number(node.cropBrushSize) || 42));
    const eraserSize = Math.max(1, Math.min(360, Number(node.cropEraserSize) || brushSize));
    const status = sourceInfo ? (node.cropStatus || '选中节点后开始裁剪') : '';
    const ratioValue = node.cropAspectRatio || 'free';
    const rawOptions = window.CROP_ASPECT_RATIO_OPTIONS || [{ value: 'free', label: '自由比例' }];
    const activeOption = rawOptions.find(item => item.value === ratioValue) || rawOptions[0];
    const ratioOptionButtons = rawOptions.map(item => `
        <button class="ai-param-option ${ratioValue === item.value ? 'active' : ''}" type="button" data-value="${escapeHtml(item.value)}">
            ${escapeHtml(item.label)}
        </button>
    `).join('');
    return `
        <div class="crop-node-body">
            <div class="crop-toolbar">
                <div class="crop-mode-group">
                    <button class="crop-mode-btn ${mode === 'rect' ? 'active' : ''}" type="button" data-crop-mode="rect">矩形</button>
                    <button class="crop-mode-btn ${mode === 'brush' ? 'active' : ''}" type="button" data-crop-mode="brush">画笔</button>
                </div>
                <div class="crop-brush-tools ${mode === 'brush' ? '' : 'is-hidden'}">
                    <button class="crop-tool-btn ${brushTool === 'brush' ? 'active' : ''}" type="button" data-crop-tool="brush" title="画笔">笔</button>
                    <button class="crop-tool-btn ${brushTool === 'eraser' ? 'active' : ''}" type="button" data-crop-tool="eraser" title="橡皮擦">擦</button>
                    <label class="crop-size-control" title="${brushTool === 'eraser' ? '橡皮擦大小' : '画笔大小'}">
                        <span>${brushTool === 'eraser' ? '擦' : '笔'}</span>
                        <input class="crop-brush-size-input" type="range" min="4" max="360" step="1" value="${brushTool === 'eraser' ? eraserSize : brushSize}">
                    </label>
                    <label class="crop-square-toggle" title="画笔输出强制裁成 1:1">
                        <input type="checkbox" class="crop-brush-square-input" ${node.cropBrushForceSquare ? 'checked' : ''}>
                        <span>1:1</span>
                    </label>
                </div>
                <div class="ai-param-menu crop-ratio-select-wrap" data-value="${escapeHtml(ratioValue)}">
                    <button class="ai-param-trigger" type="button" title="${escapeHtml(activeOption.label)}" ${mode === 'brush' ? 'disabled' : ''}>
                        <span>${escapeHtml(activeOption.label)}</span>
                    </button>
                    <div class="ai-param-options crop-ratio-options">
                        ${ratioOptionButtons}
                    </div>
                </div>
                <button class="crop-output-btn" type="button" ${sourceInfo ? '' : 'disabled'}>输出</button>
                <button class="crop-clear-btn" type="button">清空</button>
            </div>
            <div class="crop-canvas-wrap">
                <canvas class="crop-canvas"></canvas>
            </div>
            ${status ? `<div class="crop-footer">
                <span title="${escapeHtml(sourceInfo?.title || '')}">${escapeHtml(status)}</span>
            </div>` : ''}
        </div>
    `;
}

function buildImageProcessorNodeContent(node) {
    const sourceInfos = typeof getImageProcessorSourceInfos === 'function' ? getImageProcessorSourceInfos(node) : [];
    const sourceInfo = sourceInfos[0] || (typeof getImageProcessorSourceInfo === 'function' ? getImageProcessorSourceInfo(node) : null);
    const status = node.processorBusy ? '处理中...' : (node.processorStatus || (sourceInfos.length > 0 ? `共 ${sourceInfos.length} 个文件` : '请从左侧连接图片'));
    
    const formats = window.IMAGE_PROCESSOR_FORMATS || {
        keep: { label: '保持原格式' },
        png: { label: 'PNG' },
        jpeg: { label: 'JPEG' },
        webp: { label: 'WebP' }
    };

    const normalizeFormatValue = typeof normalizeImageProcessorFormat === 'function'
        ? normalizeImageProcessorFormat
        : (value => {
            const v = String(value || '').toLowerCase();
            if (v === 'jpg' || v === 'jpeg') return 'jpeg';
            if (v === 'webp') return 'webp';
            if (v === 'png') return 'png';
            return 'keep';
        });
    const formatValue = formats[normalizeFormatValue(node.processorFormat)] ? normalizeFormatValue(node.processorFormat) : 'keep';

    const mode = node.processorMode || 'normal';
    const targetVal = String(node.processorTargetValue || '300');
    const targetUnit = node.processorTargetUnit || 'KB';
    const lockRatio = node.processorLockRatio !== false;
    const formatBytes = bytes => typeof formatImageProcessorBytes === 'function' ? formatImageProcessorBytes(bytes) : `${bytes} B`;

    // 选中的图片 ID 集合
    const allIds = sourceInfos.map(s => s.id || s.node?.id).filter(Boolean);
    const selectedIds = Array.isArray(node.processorSelectedIds) ? node.processorSelectedIds : allIds;
    const isSelected = sid => selectedIds.includes(sid);
    const allChecked = allIds.length > 0 && allIds.every(id => isSelected(id));
    const selectedCount = allIds.filter(id => isSelected(id)).length;
    const selectedBytes = sourceInfos
        .filter(s => isSelected(s.id || s.node?.id))
        .reduce((sum, s) => sum + (Number(s.sourceBytes) || 0), 0);

    // 格式切换按钮
    const formatButtons = Object.keys(formats).map(key => `
        <button class="processor-format-btn ${formatValue === key ? 'active' : ''}" type="button" data-processor-format="${escapeHtml(key)}">${escapeHtml(formats[key].label || key)}</button>
    `).join('');

    // 构建表格行
    let rowsHtml = '';
    if (sourceInfos.length === 0) {
        rowsHtml = `
            <div class="processor-table-empty">
                <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>
                </svg>
                <span>从左侧连接图片节点，支持批量压缩</span>
            </div>
        `;
    } else {
        const isBusy = !!node.processorBusy;
        const progress = isBusy && node.processorProgress ? node.processorProgress : null;
        const progressPercent = progress ? Math.max(0, Math.min(100, Number(progress.percent) || 0)) : 0;

        rowsHtml = sourceInfos.map(info => {
            const estimateFn = typeof estimateImageProcessorRow === 'function'
                ? estimateImageProcessorRow
                : (typeof window.estimateImageProcessorRow === 'function' ? window.estimateImageProcessorRow : null);
            const rowData = estimateFn
                ? estimateFn(info, node)
                : { origDim: `${info.width}*${info.height}`, outDim: `${info.width}*${info.height}`, afterText: '—', ratioText: '—' };
            const rowId = info.id || info.node?.id || '';
            const checked = isSelected(rowId);
            const filename = info.filename || info.title || 'image.png';
            const isRowProcessing = isBusy && progress && progress.currentId === rowId;

            let afterCellHtml = escapeHtml(rowData.afterText || '—');
            if (isRowProcessing && !rowData.real) {
                afterCellHtml = '<span class="processor-chip-processing"><span class="processor-dot-pulse"></span>处理中</span>';
            }

            return `
                <div class="processor-table-row ${checked ? 'selected' : ''} ${isRowProcessing ? 'is-processing' : ''}" data-source-id="${escapeHtml(rowId)}">
                    <div class="processor-td processor-col-check">
                        <input type="checkbox" class="processor-item-checkbox" data-source-id="${escapeHtml(rowId)}" ${checked ? 'checked' : ''} ${isBusy ? 'disabled' : ''}>
                    </div>
                    <div class="processor-td processor-col-name" title="${escapeHtml(filename)}">
                        <span class="processor-cell-chip processor-chip-name">${escapeHtml(filename)}</span>
                    </div>
                    <div class="processor-td processor-col-dim">
                        <span class="processor-cell-chip">${escapeHtml(rowData.origDim || '—')}</span>
                    </div>
                    <div class="processor-td processor-col-dim">
                        <span class="processor-cell-chip">${escapeHtml(rowData.outDim || '—')}</span>
                    </div>
                    <div class="processor-td processor-col-size">
                        <span class="processor-cell-chip">${escapeHtml(formatBytes(info.sourceBytes))}</span>
                    </div>
                    <div class="processor-td processor-col-size">
                        <span class="processor-cell-chip">${afterCellHtml}</span>
                    </div>
                    <div class="processor-td processor-col-ratio">
                        <span class="processor-cell-chip processor-chip-ratio ${rowData.ratioText !== '—' && !isRowProcessing ? 'has-ratio' : ''}">${isRowProcessing && !rowData.real ? '—' : escapeHtml(rowData.ratioText || '—')}</span>
                    </div>
                </div>
            `;
        }).join('');
    }

    const isBusy = !!node.processorBusy;
    const progress = isBusy && node.processorProgress ? node.processorProgress : null;
    const progressPercent = progress ? Math.max(0, Math.min(100, Number(progress.percent) || 0)) : 0;
    const stepStatusText = progress?.stageText || status || '就绪';

    return `
        <div class="image-processor-card image-compressor-card">
            <!-- 顶部标题栏 -->
            <div class="processor-top-bar">
                <div class="processor-top-left">
                    <span class="processor-title-text">图片压缩</span>
                    <span class="processor-count-badge">共 ${sourceInfos.length} 个文件</span>
                </div>
                <div class="processor-top-right">
                    ${isBusy ? `
                        <div class="processor-top-status is-busy" title="${escapeHtml(stepStatusText)}">
                            <span class="processor-status-spinner"></span>
                            <span class="processor-status-text">${escapeHtml(stepStatusText)}</span>
                            <span class="processor-status-badge">${progressPercent}%</span>
                        </div>
                    ` : `
                        <span class="processor-top-status" title="${escapeHtml(status)}">${escapeHtml(status)}</span>
                    `}
                </div>
            </div>

            <!-- 顶部微光流体进度条 -->
            <div class="processor-progress-track ${isBusy ? 'active' : ''}">
                <div class="processor-progress-bar" style="width: ${progressPercent}%;"></div>
            </div>

            <!-- 主区域左右分栏 -->
            <div class="processor-main-split">
                <!-- 左侧：表格和底部操作栏（约 68%） -->
                <div class="processor-left-col">
                    <div class="processor-table-container">
                        <!-- 表头 -->
                        <div class="processor-table-head">
                            <div class="processor-th processor-col-check">
                                <input type="checkbox" class="processor-select-all-checkbox" ${allChecked ? 'checked' : ''} ${isBusy ? 'disabled' : ''} title="全选 / 取消全选">
                            </div>
                            <div class="processor-th processor-col-name"><span class="processor-th-chip">文件名</span></div>
                            <div class="processor-th processor-col-dim"><span class="processor-th-chip">原图尺寸</span></div>
                            <div class="processor-th processor-col-dim"><span class="processor-th-chip">压缩尺寸</span></div>
                            <div class="processor-th processor-col-size"><span class="processor-th-chip">原图体积</span></div>
                            <div class="processor-th processor-col-size"><span class="processor-th-chip">压缩体积</span></div>
                            <div class="processor-th processor-col-ratio"><span class="processor-th-chip">下降比</span></div>
                        </div>

                        <!-- 表格内容 -->
                        <div class="processor-table-body custom-scrollbar">
                            ${rowsHtml}
                        </div>
                    </div>

                    <!-- 左侧底部操作栏 -->
                    <div class="processor-bottom-bar">
                        <div class="processor-bottom-left">
                            <button type="button" class="processor-toggle-all-btn qk-btn-secondary" ${isBusy ? 'disabled' : ''}>${allChecked ? '取消全选' : '全选'}</button>
                            <button type="button" class="processor-clear-selection-btn qk-btn-secondary" ${isBusy ? 'disabled' : ''}>清空</button>
                            <span class="processor-selected-summary">选中 ${selectedCount} 张 · ${formatBytes(selectedBytes)}</span>
                        </div>
                        <div class="processor-bottom-right">
                            <button type="button" class="processor-export-btn qk-btn-primary ${isBusy ? 'is-busy' : ''}" ${selectedCount === 0 || isBusy ? 'disabled' : ''}>
                                ${isBusy ? `<span class="btn-spinner"></span>${escapeHtml(progress?.buttonText || '处理中...')}` : '开始'}
                            </button>
                        </div>
                    </div>
                </div>

                <!-- 右侧：设置控制面板（约 32%） -->
                <div class="processor-right-col">
                    <div class="processor-panel-inner">
                        <!-- 压缩方式 -->
                        <div class="processor-setting-group">
                            <div class="processor-group-label"><span class="processor-label-chip">压缩方式</span></div>
                            <div class="processor-radios">
                                <label class="processor-radio-label ${mode === 'normal' ? 'active' : ''}">
                                    <input type="radio" name="processor-mode-${node.id}" value="normal" ${mode === 'normal' ? 'checked' : ''}>
                                    <div class="processor-radio-texts">
                                        <span class="processor-radio-title">普通压缩</span>
                                        <span class="processor-radio-hint">压缩比例小，体积大</span>
                                    </div>
                                </label>
                                <label class="processor-radio-label ${mode === 'high' ? 'active' : ''}">
                                    <input type="radio" name="processor-mode-${node.id}" value="high" ${mode === 'high' ? 'checked' : ''}>
                                    <div class="processor-radio-texts">
                                        <span class="processor-radio-title">高品质压缩</span>
                                        <span class="processor-radio-hint">在保证清晰度的前提下，压缩到最小</span>
                                    </div>
                                </label>
                                <label class="processor-radio-label ${mode === 'target' ? 'active' : ''}">
                                    <input type="radio" name="processor-mode-${node.id}" value="target" ${mode === 'target' ? 'checked' : ''}>
                                    <div class="processor-radio-texts">
                                        <span class="processor-radio-title">每张图片体积小于</span>
                                    </div>
                                </label>
                            </div>

                            <!-- 目标体积数值与单位输入 -->
                            <div class="processor-target-row ${mode === 'target' ? '' : 'disabled'}">
                                <div class="processor-target-val-box">
                                    <span class="processor-sub-label">目标体积</span>
                                    <input type="number" class="processor-target-input" min="1" step="1" value="${escapeHtml(targetVal)}" ${mode === 'target' ? '' : 'disabled'}>
                                </div>
                                <div class="processor-target-unit-box">
                                    <span class="processor-sub-label">单位</span>
                                    <select class="processor-target-unit-select" ${mode === 'target' ? '' : 'disabled'}>
                                        <option value="KB" ${targetUnit === 'KB' ? 'selected' : ''}>KB</option>
                                        <option value="MB" ${targetUnit === 'MB' ? 'selected' : ''}>MB</option>
                                    </select>
                                </div>
                            </div>
                        </div>

                        <!-- 分辨率控制 -->
                        <div class="processor-setting-group">
                            <div class="processor-group-label">
                                <span class="processor-label-text">当前图片分辨率（单位：像素）</span>
                            </div>
                            <div class="processor-dim-row">
                                <input type="number" class="processor-width-input" placeholder="0" min="0" value="${escapeHtml(node.processorWidth || '0')}">
                                <span class="processor-dim-sep">宽 *</span>
                                <input type="number" class="processor-height-input" placeholder="0" min="0" value="${escapeHtml(node.processorHeight || '0')}">
                                <span class="processor-dim-sep">高</span>
                            </div>
                            <label class="processor-checkbox-row">
                                <input type="checkbox" class="processor-lock-ratio-checkbox" ${lockRatio ? 'checked' : ''}>
                                <span>锁定宽高比 (0 = 原尺寸)</span>
                            </label>
                        </div>

                        <!-- 格式转换（融合画布现有功能） -->
                        <div class="processor-setting-group">
                            <div class="processor-group-label"><span class="processor-label-text">格式转换</span></div>
                            <div class="processor-format-grid">
                                ${formatButtons}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
}

function buildStitchNodeContent(node) {
    const inputs = typeof getStitchInputs === 'function' ? getStitchInputs(node) : { cropNode: null, patchNode: null, patchUrl: '' };
    const hasInputs = !!(inputs.cropNode && inputs.patchUrl);
    const status = node.stitchStatus || (inputs.patchWaiting ? '等待预览完成' : (hasInputs ? '等待拼回' : '连接裁剪节点和预览节点'));
    const resultInfo = formatResolution(node.stitchResultOrigW, node.stitchResultOrigH, node.stitchResultBytes);
    const featherRadius = Math.max(0, Math.min(128, Math.round(Number(node.stitchFeatherRadius) || 0)));
    const stitchDisplayUrl = isSafeCanvasThumbnailUrl(node.stitchResultThumb, [node.stitchResultUrl]);
    if (node.stitchResultUrl && !stitchDisplayUrl) {
        scheduleNodeResultCanvasThumbnail(node, node.stitchResultUrl, 'stitchResultThumb', stitchCanvasThumbLoading);
    }
    const imageHtml = node.stitchResultUrl ? `
        <div class="preview-img-container stitch-preview-container" data-url="${escapeHtml(node.stitchResultUrl)}">
            <div class="img-overlay-top">
                <span class="img-name-tag">${NODE_ICON_MAP.stitch} ${escapeHtml(node.title || '拼回')}</span>
                <span class="img-res-tag">${resultInfo}</span>
            </div>
            <div class="preview-img-frame stitch-preview-frame">
                ${stitchDisplayUrl
                    ? `<img class="preview-img" src="${escapeHtml(stitchDisplayUrl)}" data-display-src="${escapeHtml(stitchDisplayUrl)}" data-full-src="${escapeHtml(node.stitchResultUrl)}" draggable="false" />`
                    : `<div class="preview-pending-thumb"><span>正在准备缩略图</span><span>原图已保留在功能通道</span></div>`}
            </div>
        </div>
    ` : `
        <div class="stitch-empty">连接裁剪结果和新图后自动拼回</div>
    `;
    return `
        <div class="stitch-node-body">
            <div class="stitch-toolbar">
                <span>${escapeHtml(status)}</span>
                <label class="stitch-feather-control" title="柔化拼回图片边缘，0 为关闭">
                    <span>羽化</span>
                    <input class="stitch-feather-input" type="range" min="0" max="128" step="1" value="${featherRadius}">
                    <em class="stitch-feather-value">${featherRadius}px</em>
                </label>
                <button class="stitch-run-btn" type="button" ${hasInputs && !node.isStitching ? '' : 'disabled'}>${node.isStitching ? '拼回中' : '拼回'}</button>
            </div>
            ${imageHtml}
        </div>
    `;
}

function buildGroupNodeContent(node) {
    const title = node.title || '新建分组';
    return `
        <div class="group-header" onmousedown="event.stopPropagation()">
            <span class="group-title-text" onclick="startEditingGroupTitle(event, '${node.id}')">${escapeHtml(title)}</span>
        </div>
        <div class="group-body" style="flex:1;"></div>
    `;
}

const pendingImageChoices = new WeakMap();

async function loadChosenImage(node, file) {
    const owner = CanvasDocument.active;
    if (!owner.owns(node)) return;
    const request = {};
    const current = () => pendingImageChoices.get(node) === request && canvasTabs.isOpen(owner) &&
        owner.owns(node) && !node.content && !node.fullImage && !node.imageRef;
    pendingImageChoices.set(node, request);
    try {
        const source = await prepareImageFileForCanvas(file, null, { resources: owner.imageResources, title: file.name, sourceKind: 'manual', assertActive() {
            if (!current()) throw new DOMException('图片目标已变更', 'AbortError');
        } });
        const prepared = {};
        await setupImageNodeFromSource(prepared, source.src, source.displaySrc, source);
        if (!current()) return;
        Object.assign(node, prepared, { title: file.name || '图片' });
        canvasTabs.recordChange(owner, { changedNodeIds: [node.id], label: '选择图片' });
    } catch (error) {
        if (current() && error.name !== 'AbortError') showToast('图片读取失败');
        return;
    } finally {
        if (pendingImageChoices.get(node) === request) pendingImageChoices.delete(node);
    }
    if (owner === CanvasDocument.active) {
        markNodeDirty(node.id);
        renderNodes();
        renderEdges();
    }
}

function bindPluginNodeSpecificEvents(el, node) {
    if (!el || !node) return;
    if (node.type === 'folder') {
        const chooseBtn = el.querySelector('.folder-choose-btn');
        const refreshBtn = el.querySelector('.folder-refresh-btn');
        const subfoldersInput = el.querySelector('.folder-include-subfolders');
        const folderCard = el.querySelector('.folder-node-card');
        const pathInput = el.querySelector('.folder-path-input');

        if (folderCard) folderCard.addEventListener('mousedown', e => {
            if (e.target.closest('button') || e.target.closest('input') || e.target.closest('label') || e.target.closest('.folder-preview-item')) e.stopPropagation();
        });
        if (chooseBtn) {
            chooseBtn.addEventListener('mousedown', e => e.stopPropagation());
            chooseBtn.addEventListener('click', e => {
                e.stopPropagation();
                selectFolderForNode(node.id);
            });
        }
        if (refreshBtn) {
            refreshBtn.addEventListener('mousedown', e => e.stopPropagation());
            refreshBtn.addEventListener('click', async e => {
                e.stopPropagation();
                await refreshFolderNodeImages(node, { recordHistory: true });
            });
        }
        if (subfoldersInput) {
            subfoldersInput.addEventListener('mousedown', e => e.stopPropagation());
            subfoldersInput.addEventListener('change', async e => {
                const owner = CanvasDocument.active;
                if (!owner.owns(node) || node.includeSubfolders === !!e.target.checked) return;
                changeFolderScope(node, !!e.target.checked);
                const historyGroup = {};
                canvasTabs.recordChange(owner, { historyGroup, changedNodeIds: [node.id] });
                if (node.folderPath) await refreshFolderNodeImages(node, { recordHistory: true, historyGroup });
                else renderFolderListing(node);
            });
        }
        if (pathInput) {
            pathInput.addEventListener('mousedown', e => e.stopPropagation());
            pathInput.addEventListener('mouseup', e => e.stopPropagation());
            pathInput.addEventListener('click', e => e.stopPropagation());
            pathInput.addEventListener('keydown', e => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                    pathInput.blur();
                }
            });
            pathInput.addEventListener('change', async e => {
                const newPath = e.target.value.trim();
                if (newPath !== node.folderPath) {
                    await selectFolderForNode(node.id, newPath);
                    pathInput.value = node.folderPath || '';
                }
            });
        }

        observeFolderNodeThumbnails(el);
        const previewItems = el.querySelectorAll('.folder-preview-item');
        previewItems.forEach(item => {
            if (item.classList.contains('folder-preview-collapse-trigger')) {
                item.addEventListener('mousedown', e => {
                    e.preventDefault(); e.stopPropagation();
                });
                item.addEventListener('click', e => {
                    e.preventDefault(); e.stopPropagation();
                    node.folderCollapsed = true;
                    delete node.folderManualSize;
                    delete node.userManualSize;
                    markNodeDirty(node.id);
                    commitCanvasEdit();
                });
                return;
            }

            const currentPreview = (owner, view, index, ref) => owner.viewToken === view &&
                owner.isCurrent(node) && node.folderImages?.[index] === ref[folderPreviewEntry];
            let previewTimer = null;
            item.addEventListener('mouseenter', (e) => {
                const idx = parseInt(item.dataset.index);
                const owner = CanvasDocument.active;
                const view = owner.viewToken;
                const refItem = getFolderImageRef(node, idx);
                if (!refItem) return;
                
                const imgSrc = getReferenceCanvasDisplayUrl(refItem);
                const largeUrl = refItem.originalUrl || refItem.fullImage || refItem.url || imgSrc;
                if (!largeUrl) return;

                previewTimer = setTimeout(() => {
                    if (!item.isConnected || !currentPreview(owner, view, idx, refItem)) return;
                    if (typeof showThumbnailLargePreview === 'function') {
                        showThumbnailLargePreview(largeUrl, e.clientX, e.clientY);
                    }
                }, 500);
            });

            item.addEventListener('mousemove', (e) => {
                if (typeof moveThumbnailLargePreview === 'function') {
                    moveThumbnailLargePreview(e.clientX, e.clientY);
                }
            });

            const clearPreview = () => {
                if (previewTimer) {
                    clearTimeout(previewTimer);
                    previewTimer = null;
                }
                if (typeof hideThumbnailLargePreview === 'function') {
                    hideThumbnailLargePreview();
                }
            };
            item.addEventListener('mouseleave', clearPreview);

            item.addEventListener('mousedown', e => {
                clearPreview();
                e.stopPropagation();
            });

            item.addEventListener('click', e => {
                e.stopPropagation();
                if (item.classList.contains('folder-preview-collapsed')) {
                    node.folderCollapsed = false; // toggle expand
                    delete node.folderManualSize;
                    delete node.userManualSize;
                    markNodeDirty(node.id);
                    commitCanvasEdit();
                }
            });

            item.addEventListener('dblclick', async e => {
                e.stopPropagation();
                const idx = parseInt(item.dataset.index);
                const owner = CanvasDocument.active;
                const view = owner.viewToken;
                const refItem = getFolderImageRef(node, idx);
                if (refItem) {
                    try {
                        let originalUrl = refItem.url || '';
                        if (!originalUrl || !originalUrl.startsWith('data:image/')) {
                            if (typeof readFolderImageAsDataUrl === 'function') {
                                originalUrl = await readFolderImageAsDataUrl(refItem);
                            }
                        }
                        if (!currentPreview(owner, view, idx, refItem)) return;
                        const finalUrl = originalUrl || refItem.url || getReferenceCanvasDisplayUrl(refItem);
                        if (finalUrl && typeof openLightboxSingle === 'function') {
                            openLightboxSingle(finalUrl, {
                                name: refItem.name || '文件夹图片',
                                thumbUrl: refItem.thumb || (typeof getReferenceCanvasDisplayUrl === 'function' ? getReferenceCanvasDisplayUrl(refItem) : '') || '',
                                nodeId: node.id,
                                kind: 'folder'
                            });
                        }
                    } catch (err) {
                        if (currentPreview(owner, view, idx, refItem) && typeof showToast === 'function') {
                            showToast('无法加载原图：' + (err.message || err));
                        }
                    }
                }
            });
        });
    }


    if (node.type === 'image') {
        const imageNameTag = el.querySelector('.full-img-area .image-renamable-name');
        if (imageNameTag) {
            bindImageFilenameRename(imageNameTag, { nodeId: node.id, kind: 'image' });
        }
        const imgContent = el.querySelector('.node-content-image');
        if (imgContent && (node.content || node.thumb || node.fullImage || node.original || node.imageRef)) {
            if (typeof window.applyImageTransparencyBackground === 'function') {
                window.applyImageTransparencyBackground(imgContent);
            }
            imgContent.addEventListener('mousedown', (e) => {
                if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                if (e.detail > 1) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            });
            const handleImageDblClick = (e) => {
                if (e.target.closest('button, input, textarea, .image-renamable-name, .port, .node-resize-handle')) return;
                if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                    state.interaction.mode = 'idle';
                }
                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                const now = Date.now();
                if (now - (window.lastImageNodeLightboxOpenAt || 0) < 280) return;
                window.lastImageNodeLightboxOpenAt = now;
                const bestUrl = getImageNodeBestUrl(node);
                openLightboxSingle(bestUrl, {
                    name: typeof getImageTargetFilename === 'function'
                        ? getImageTargetFilename({ nodeId: node.id, kind: 'image' })
                        : (node.title || '图片'),
                    thumbUrl: node.thumb || node.content || imgContent.currentSrc || imgContent.src || '',
                    width: node.origW,
                    height: node.origH,
                    bytes: node.sourceBytes || 0,
                    nodeId: node.id,
                    imageRef: node.imageRef || '',
                    kind: 'image',
                    sourceType: 'image-node',
                    baseImageUrl: bestUrl || node.fullImage || node.original || node.content || node.thumb || '',
                    baseImageDataUrl: node.fullImage && node.fullImage.startsWith('data:') ? node.fullImage : ''
                });
            };
            imgContent.addEventListener('dblclick', handleImageDblClick);
            const imgArea = el.querySelector('.full-img-area');
            if (imgArea && imgArea !== imgContent) {
                imgArea.addEventListener('dblclick', handleImageDblClick);
            }
            imgContent.addEventListener('contextmenu', (e) => {
                e.preventDefault(); e.stopPropagation();
                showImgMenu(e.clientX, e.clientY, getImageNodeBestUrl(node), { nodeId: node.id, kind: 'image' });
            });
        }

        if(!node.content) {
            const fileInput = el.querySelector(`#file-${node.id}`);
            if (fileInput) {
                fileInput.addEventListener('change', (e) => {
                    const file = e.target.files[0];
                    if (file) loadChosenImage(node, file);
                });
            }
        }
    }

    if (node.type === 'sketch') {
        const openSketchPad = (e) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            }
            if (window.SketchPad && typeof window.SketchPad.open === 'function') {
                window.SketchPad.open(node.id);
            } else if (typeof showToast === 'function') {
                showToast('草图画板尚未加载');
            }
        };
        el.addEventListener('dblclick', (e) => {
            if (e.target.closest('.node-resize-handle') || e.target.closest('.port')) return;
            openSketchPad(e);
        });
        const openBtn = el.querySelector('.sketch-open-btn');
        if (openBtn) {
            openBtn.addEventListener('mousedown', e => e.stopPropagation());
            openBtn.addEventListener('click', openSketchPad);
        }
        const sketchImg = el.querySelector('.sketch-thumb-image');
        if (sketchImg) {
            sketchImg.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (typeof showImgMenu === 'function') {
                    const url = (typeof getImageNodeBestUrl === 'function' ? getImageNodeBestUrl(node) : '') || node.fullImage || node.thumb || node.content || sketchImg.src;
                    showImgMenu(e.clientX, e.clientY, url, {
                        nodeId: node.id,
                        kind: 'sketch',
                        title: node.title || '草图',
                        sourceType: 'sketch-node',
                        width: node.canvasW,
                        height: node.canvasH
                    });
                }
            });
        }
    }
}

window.buildTextNodeContent = buildTextNodeContent;
window.buildParallelNodeContent = buildParallelNodeContent;
window.buildFolderNodeContent = buildFolderNodeContent;
window.buildImageNodeContent = buildImageNodeContent;
window.buildCompareNodeContent = buildCompareNodeContent;
window.buildCropNodeContent = buildCropNodeContent;
window.buildImageProcessorNodeContent = buildImageProcessorNodeContent;
window.buildStitchNodeContent = buildStitchNodeContent;

// === 节点插件化注册表统一注册 ===
if (window.NodeRegistry && typeof window.NodeRegistry.register === 'function') {
    window.NodeRegistry.register('group', { title: '分组', renderContent: node => buildGroupNodeContent(node) });
    window.NodeRegistry.register('ai', { title: '绘图', renderContent: (node, view) => buildAINodeContent(node, view.refPanelHtml) });
    window.NodeRegistry.register('chat', { title: '聊天', renderContent: (node, view) => buildChatNodeContent(node, view.refPanelHtml) });
    window.NodeRegistry.register('preview', { title: '预览', renderContent: node => buildPreviewNodeContent(node) });
    window.NodeRegistry.register('text', {
        type: 'text',
        title: '文本便签',
        renderContent: buildTextNodeContent
    });
    window.NodeRegistry.register('parallel', {
        type: 'parallel',
        title: '并行节点',
        renderContent: buildParallelNodeContent
    });
    window.NodeRegistry.register('folder', {
        type: 'folder',
        title: '文件夹',
        renderContent: buildFolderNodeContent,
        bindEvents: bindPluginNodeSpecificEvents
    });
    window.NodeRegistry.register('image', {
        type: 'image',
        title: '图片',
        renderContent: buildImageNodeContent,
        bindEvents: bindPluginNodeSpecificEvents
    });
    window.NodeRegistry.register('sketch', {
        type: 'sketch',
        title: '草图',
        renderContent: buildSketchNodeContent,
        bindEvents: bindPluginNodeSpecificEvents
    });
    window.NodeRegistry.register('crop', {
        type: 'crop',
        title: '裁剪',
        renderContent: buildCropNodeContent,
        bindEvents: function(el, node) {
            if (typeof bindCropNode === 'function') bindCropNode(el, node);
        }
    });
    window.NodeRegistry.register('imageProcessor', {
        type: 'imageProcessor',
        title: '图片处理',
        renderContent: buildImageProcessorNodeContent,
        bindEvents: function(el, node) {
            if (typeof bindImageProcessorNode === 'function') bindImageProcessorNode(el, node);
        }
    });
    // 1. 对比节点插件
    window.NodeRegistry.register('compare', {
        type: 'compare',
        title: '对比',
        renderContent: buildCompareNodeContent,
        bindEvents: function(el, node) {
            var cmpWrap = el.querySelector('.compare-wrapper');
            if (!cmpWrap) return;
            syncCompareImages(cmpWrap);
            cmpWrap.addEventListener('mousemove', function(e) {
                syncCompareImages(cmpWrap);
                var rect = cmpWrap.getBoundingClientRect();
                var pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
                var top = cmpWrap.querySelector('.compare-top');
                var divider = cmpWrap.querySelector('.compare-divider');
                if (top) top.style.clipPath = 'inset(0 ' + (100 - pct) + '% 0 0)';
                if (divider) divider.style.left = pct + '%';
            });
            cmpWrap.addEventListener('mousedown', function(e) {
                if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                if (e.detail > 1) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            });
            cmpWrap.addEventListener('dblclick', function(e) {
                if (e.target.closest('button')) return;
                if (Date.now() - (window.lastLightboxCloseAt || 0) < 400) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                    state.interaction.mode = 'idle';
                }
                if (typeof openLightboxCompare === 'function') {
                    openLightboxCompare(node.id);
                }
            });
        }
    });

    // 2. 拼回节点插件
    window.NodeRegistry.register('stitch', {
        type: 'stitch',
        title: '拼回',
        renderContent: buildStitchNodeContent,
        bindEvents: function(el, node) {
            if (typeof bindStitchNode === 'function') bindStitchNode(el, node);
            const stitchPreview = el.querySelector('.stitch-preview-container');
            if (stitchPreview && node.stitchResultUrl) {
                stitchPreview.addEventListener('click', e => e.stopPropagation());
                stitchPreview.addEventListener('dblclick', e => {
                    e.stopPropagation();
                    if (typeof openLightboxSingle === 'function') {
                        openLightboxSingle(typeof getNodeOutputImageUrl === 'function' ? getNodeOutputImageUrl(node) : (node.stitchResultUrl || ''), {
                            name: node.title || '拼回',
                            thumbUrl: node.stitchResultThumb || '',
                            nodeId: node.id,
                            kind: 'stitch',
                            width: node.stitchResultOrigW,
                            height: node.stitchResultOrigH,
                            bytes: node.stitchResultBytes || 0
                        });
                    }
                });
                stitchPreview.addEventListener('contextmenu', e => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof showImgMenu === 'function') {
                        showImgMenu(e.clientX, e.clientY, typeof getNodeOutputImageUrl === 'function' ? getNodeOutputImageUrl(node) : (node.stitchResultUrl || ''), { nodeId: node.id, kind: 'stitch' });
                    }
                });
            }
        }
    });
}

