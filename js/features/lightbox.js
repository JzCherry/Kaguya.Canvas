// === Lightbox 大图预览系统 ===
        window.lbState = { images: [], currentIndex: 0, zoom: 1, panX: 0, panY: 0, isDragging: false, startX: 0, startY: 0, compareActive: false, compareIndex: 0, activeBgLoader: null, bgLoaderToken: 0 };
        window.elLightbox = document.getElementById('lightbox');
        window.elLbImg = document.getElementById('lb-img');
        window.elLbCounter = document.getElementById('lb-counter');
        window.elLbMetaName = document.getElementById('lb-meta-name');
        window.elLbMetaRes = document.getElementById('lb-meta-res');
        window.elLbEditBtn = document.getElementById('lb-edit-btn');

        function cancelActiveBgLoader() {
            lbState.bgLoaderToken++;
            if (lbState.activeBgLoader) {
                lbState.activeBgLoader.onload = null;
                lbState.activeBgLoader.onerror = null;
                lbState.activeBgLoader.src = '';
                lbState.activeBgLoader = null;
            }
        }

        function cancelCleanupTimer() {
            if (lbState.cleanupTimer) {
                if (typeof window.cancelIdleCallback === 'function' && lbState.cleanupIsIdle) {
                    window.cancelIdleCallback(lbState.cleanupTimer);
                } else {
                    clearTimeout(lbState.cleanupTimer);
                }
                lbState.cleanupTimer = null;
                lbState.cleanupIsIdle = false;
            }
        }

        function buildLightboxEntry(url, meta = {}) {
            const width = meta.width || null;
            const height = meta.height || null;
            const bytes = meta.bytes || null;
            let thumbUrl = meta.thumbUrl || meta.thumb || '';
            let imageRef = meta.imageRef || '';

            // 智能自动提取关联节点数据与缩略图
            if (meta.nodeId && typeof state !== 'undefined' && Array.isArray(state.nodes)) {
                const node = state.nodes.find(n => n.id === meta.nodeId);
                if (node) {
                    if (!imageRef) {
                        if (node.type === 'preview') {
                            const items = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
                            const item = (meta.resultIndex != null) ? items.find(i => i.index === meta.resultIndex) : items[0];
                            const res = item?.res || (node.results && node.results[0]);
                            imageRef = res?.imageRef || '';
                        } else {
                            imageRef = node.imageRef || '';
                        }
                    }
                    if (!thumbUrl) {
                        if (node.type === 'preview') {
                            const items = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
                            const item = (meta.resultIndex != null) ? items.find(i => i.index === meta.resultIndex) : items[0];
                            const res = item?.res || (node.results && node.results[0]);
                            if (res) {
                                thumbUrl = res.thumb || (typeof getPreviewResultDisplayUrl === 'function' ? getPreviewResultDisplayUrl(res, node) : '') || '';
                            }
                        } else if (node.type === 'image') {
                            thumbUrl = node.thumb || node.content || '';
                        } else if (node.type === 'crop') {
                            thumbUrl = node.cropResultThumb || '';
                        } else if (node.type === 'stitch') {
                            thumbUrl = node.stitchResultThumb || '';
                        }
                    }
                }
                // 若数据模型中未取到缩略图，从挂载的 DOM 中提取
                if (!thumbUrl) {
                    const nodeEl = document.getElementById(meta.nodeId);
                    const mountedImg = nodeEl?.querySelector?.('.preview-img, .node-content-image, .stitch-preview-img, .crop-preview-img');
                    if (mountedImg && mountedImg.src && mountedImg.src !== url) {
                        thumbUrl = mountedImg.currentSrc || mountedImg.src;
                    }
                }
            }

            const effectiveBaseUrl = (meta.baseImageUrl && meta.baseImageUrl !== thumbUrl) ? meta.baseImageUrl : (url || thumbUrl);

            return {
                url,
                thumbUrl,
                name: meta.name || '图片',
                width,
                height,
                bytes,
                resolution: meta.resolution || formatResolution(width, height, bytes) || '-- × --',
                sourceType: meta.sourceType || meta.kind || '',
                nodeId: meta.nodeId || '',
                kind: meta.kind || '',
                resultIndex: meta.resultIndex,
                imageRef: imageRef || '',
                baseImageUrl: effectiveBaseUrl,
                baseImageDataUrl: meta.baseImageDataUrl || ''
            };
        }

        function getCurrentLightboxEntry() {
            return lbState.images[lbState.currentIndex] || null;
        }

        function getLightboxEntryKey(entry) {
            if (!entry) return '';
            return [
                entry.url || '',
                entry.nodeId || '',
                entry.kind || '',
                entry.sourceType || '',
                entry.resultIndex == null ? '' : String(entry.resultIndex)
            ].join('|');
        }

        function isLightboxShowingSameEntry(entry) {
            return !!(
                entry
                && elLightbox.classList.contains('show')
                && getLightboxEntryKey(getCurrentLightboxEntry()) === getLightboxEntryKey(entry)
            );
        }

        function getCurrentLightboxUrl() {
            return getCurrentLightboxEntry()?.url || '';
        }

        function getLightboxEntryFilename(entry) {
            const rawName = (entry?.name || `AI_Gen_${Date.now()}`).trim();
            const safeName = rawName.replace(/[\\/:*?"<>|]/g, '_');
            return /\.[a-z0-9]{2,5}$/i.test(safeName) ? safeName : `${safeName}.png`;
        }

        function getCurrentLightboxFilename() {
            return getLightboxEntryFilename(getCurrentLightboxEntry());
        }

        function isImgContextMenuOpen() {
            const menu = document.getElementById('img-context-menu');
            return !!(menu && menu.style.display !== 'none' && getComputedStyle(menu).display !== 'none');
        }

        function hideLightboxImgMenu() {
            if (typeof hideImgMenu === 'function') {
                hideImgMenu();
            }
        }

        function updateLightboxMeta() {
            const entry = getCurrentLightboxEntry();
            if (!entry) {
                if (elLbMetaName) elLbMetaName.textContent = '图片';
                if (elLbMetaRes) elLbMetaRes.textContent = '-- × --';
                if (elLbEditBtn) elLbEditBtn.disabled = true;
                return;
            }
            if (elLbMetaName) elLbMetaName.textContent = entry.name || '图片';
            if (elLbMetaRes) elLbMetaRes.textContent = entry.resolution || formatResolution(entry.width, entry.height) || '-- × --';
            if (elLbEditBtn) elLbEditBtn.disabled = !(entry.url && entry.nodeId && entry.sourceType);
        }

        function getNodeLightboxEntries(node) {
            if (!node) return [];

            // 1. preview 节点（包含 1 个或多个生图结果）
            if (node.type === 'preview') {
                const items = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
                if (!items || items.length === 0) return [];
                const isSingleImage = items.length === 1;
                return items.map(item => {
                    const res = item.res;
                    const thumbUrl = res.thumb || (typeof getPreviewResultDisplayUrl === 'function' ? getPreviewResultDisplayUrl(res, node) : '') || '';
                    let bestUrl = (typeof getPreviewResultFullUrl === 'function' ? getPreviewResultFullUrl(res) : '') ||
                                  (typeof getPreviewResultBestUrl === 'function' ? getPreviewResultBestUrl(res) : '') ||
                                  res.originalUrl || res.fullImage || res.url || '';
                    if ((!bestUrl || bestUrl === thumbUrl) && res.imageRef && typeof getWorkspaceImageUrl === 'function') {
                        const freshUrl = getWorkspaceImageUrl(res.imageRef);
                        if (freshUrl) bestUrl = freshUrl;
                    }
                    if (!bestUrl) bestUrl = thumbUrl;
                    const storedSketch = res && res.imageSketch;
                    let bytes = res.sourceBytes || res.bytes || 0;
                    if (!bytes && res.imageRef && typeof window.getWorkspaceImageResource === 'function') {
                        const resource = window.getWorkspaceImageResource(res.imageRef);
                        if (resource && resource.size) {
                            bytes = resource.size;
                        }
                    }
                    return buildLightboxEntry(bestUrl, {
                        thumbUrl,
                        name: typeof getPreviewResultFilename === 'function'
                            ? getPreviewResultFilename(res, item.index, node.title || '预览')
                            : (isSingleImage ? (node.title || '预览') : `${node.title || '预览'} ${item.index + 1}`),
                        width: res.origW,
                        height: res.origH,
                        bytes: bytes,
                        nodeId: node.id,
                        kind: 'preview',
                        sourceType: 'preview-node',
                        resultIndex: item.index,
                        imageRef: res.imageRef || '',
                        baseImageUrl: (storedSketch && storedSketch.baseImageUrl) || bestUrl || thumbUrl,
                        baseImageDataUrl: (storedSketch && storedSketch.baseImageDataUrl) || ''
                    });
                }).filter(entry => !!(entry.url || entry.thumbUrl || entry.imageRef));
            }

            // 2. image 节点（单图节点）
            if (node.type === 'image') {
                const nodeEl = document.getElementById(node.id);
                const mountedImg = nodeEl?.querySelector?.('.node-content-image');
                const thumbUrl = node.thumb || node.content || (mountedImg ? (mountedImg.currentSrc || mountedImg.src) : '') || '';
                let bestUrl = (typeof getImageNodeBestUrl === 'function' ? getImageNodeBestUrl(node) : '') || node.fullImage || node.original || '';
                if ((!bestUrl || bestUrl === thumbUrl) && node.imageRef && typeof getWorkspaceImageUrl === 'function') {
                    const freshUrl = getWorkspaceImageUrl(node.imageRef);
                    if (freshUrl) bestUrl = freshUrl;
                }
                if (!bestUrl && !thumbUrl && !node.imageRef) return [];
                let bytes = node.sourceBytes || 0;
                if (!bytes && node.imageRef && typeof window.getWorkspaceImageResource === 'function') {
                    const resource = window.getWorkspaceImageResource(node.imageRef);
                    if (resource && resource.size) bytes = resource.size;
                }
                const effectiveBase = (bestUrl && bestUrl !== thumbUrl) ? bestUrl : (node.fullImage || node.original || bestUrl || thumbUrl);
                return [buildLightboxEntry(bestUrl || thumbUrl, {
                    name: typeof getImageTargetFilename === 'function'
                        ? getImageTargetFilename({ nodeId: node.id, kind: 'image' })
                        : (node.title || '图片'),
                    thumbUrl: thumbUrl,
                    width: node.origW,
                    height: node.origH,
                    bytes: bytes,
                    nodeId: node.id,
                    imageRef: node.imageRef || '',
                    kind: 'image',
                    sourceType: 'image-node',
                    baseImageUrl: effectiveBase,
                    baseImageDataUrl: node.fullImage && node.fullImage.startsWith('data:') ? node.fullImage : ''
                })];
            }

            // 3. stitch 节点（拼回节点）
            if (node.type === 'stitch') {
                const bestUrl = (typeof getNodeOutputImageUrl === 'function' ? getNodeOutputImageUrl(node) : '') || node.stitchResultUrl || '';
                if (!bestUrl && !node.imageRef && !node.stitchResultThumb) return [];
                return [buildLightboxEntry(bestUrl || node.stitchResultThumb || '', {
                    name: node.title || '拼回',
                    thumbUrl: node.stitchResultThumb || '',
                    nodeId: node.id,
                    kind: 'stitch',
                    sourceType: 'stitch-node',
                    width: node.stitchResultOrigW,
                    height: node.stitchResultOrigH,
                    bytes: node.stitchResultBytes || 0,
                    imageRef: node.imageRef || ''
                })];
            }

            // 4. crop 节点（裁剪节点）
            if (node.type === 'crop') {
                const bestUrl = (typeof getNodeOutputImageUrl === 'function' ? getNodeOutputImageUrl(node) : '') || node.cropResultUrl || '';
                if (!bestUrl && !node.imageRef && !node.cropResultThumb) return [];
                return [buildLightboxEntry(bestUrl || node.cropResultThumb || '', {
                    name: node.title || '裁剪',
                    thumbUrl: node.cropResultThumb || '',
                    nodeId: node.id,
                    kind: 'crop',
                    sourceType: 'crop-node',
                    width: node.cropResultOrigW,
                    height: node.cropResultOrigH,
                    bytes: node.cropResultBytes || 0,
                    imageRef: node.imageRef || ''
                })];
            }

            // 5. imageProcessor 节点
            if (node.type === 'imageProcessor' && node.processorResultUrl) {
                return [buildLightboxEntry(node.processorResultUrl, {
                    name: node.title || '处理结果',
                    thumbUrl: node.processorResultThumb || '',
                    nodeId: node.id,
                    kind: 'imageProcessor',
                    sourceType: 'imageProcessor-node',
                    width: node.processorResultOrigW,
                    height: node.processorResultOrigH,
                    bytes: node.processorResultBytes || 0,
                    imageRef: node.imageRef || ''
                })];
            }

            return [];
        }

        function sortImageNodesSpatially(nodes) {
            if (!Array.isArray(nodes) || nodes.length <= 1) return nodes ? [...nodes] : [];

            // 1. 获取每个节点的准确几何边界与尺寸
            const items = nodes.map((node, originalIndex) => {
                let bounds = null;
                if (typeof getNodeBounds === 'function') {
                    try {
                        bounds = getNodeBounds(node.id);
                    } catch (_) {}
                }
                const x = Number(bounds?.x ?? node.x) || 0;
                const y = Number(bounds?.y ?? node.y) || 0;
                const w = Number(bounds?.w ?? node.width) || 200;
                const h = Number(bounds?.h ?? node.height) || 150;
                return {
                    node,
                    originalIndex,
                    x,
                    y,
                    w,
                    h,
                    cx: x + w / 2,
                    cy: y + h / 2,
                    top: y,
                    bottom: y + h
                };
            });

            // 2. 先按顶部 y 升序，再按中心 cy 升序，再按 x 升序预排序
            items.sort((a, b) => a.top - b.top || a.cy - b.cy || a.x - b.x || a.originalIndex - b.originalIndex);

            // 3. 基于行带（Row Banding）的空间聚类算法：将视觉上属于同一水平行的节点归入同一行
            const rows = [];
            items.forEach(item => {
                let bestRow = null;
                let minDiff = Infinity;

                for (let i = 0; i < rows.length; i++) {
                    const row = rows[i];
                    const avgH = row.totalH / row.items.length;
                    const rowCy = row.totalCy / row.items.length;
                    const threshold = Math.max(50, avgH * 0.55);

                    const overlapY = Math.max(0, Math.min(row.maxY, item.bottom) - Math.max(row.minY, item.top));
                    const isOverlap = overlapY > 0 && (overlapY / Math.min(avgH, item.h)) >= 0.2;
                    const diff = Math.abs(item.cy - rowCy);
                    const isNearCy = diff <= threshold;

                    if ((isNearCy || isOverlap) && diff < minDiff) {
                        minDiff = diff;
                        bestRow = row;
                    }
                }

                if (bestRow) {
                    bestRow.items.push(item);
                    bestRow.minY = Math.min(bestRow.minY, item.top);
                    bestRow.maxY = Math.max(bestRow.maxY, item.bottom);
                    bestRow.totalCy += item.cy;
                    bestRow.totalH += item.h;
                } else {
                    rows.push({
                        items: [item],
                        minY: item.top,
                        maxY: item.bottom,
                        totalCy: item.cy,
                        totalH: item.h
                    });
                }
            });

            // 4. 行与行之间按其平均中心 Y 升序（从上到下）
            rows.sort((a, b) => (a.totalCy / a.items.length) - (b.totalCy / b.items.length));

            // 5. 每一行内部按从左到右排序（按 x 坐标升序，Tie-breaker 为 cx 与 originalIndex）
            rows.forEach(row => {
                row.items.sort((a, b) => a.x - b.x || a.cx - b.cx || a.originalIndex - b.originalIndex);
            });

            // 6. 打平输出排序后的节点列表
            return rows.flatMap(row => row.items.map(item => item.node));
        }

        function tryBuildMultiSelectionLightboxEntries(targetNodeId, targetResultIndex, targetUrl, targetImageRef) {
            if (typeof state === 'undefined' || !state.selectedNodes || state.selectedNodes.size <= 1) {
                return null;
            }
            if (!targetNodeId || !state.selectedNodes.has(targetNodeId)) {
                return null;
            }

            const selectedNodeList = Array.from(state.selectedNodes)
                .map(id => state.nodes.find(n => n.id === id))
                .filter(Boolean);

            // 提取各节点包含的图片条目
            const nodeEntriesMap = new Map();
            const validImageNodes = [];

            selectedNodeList.forEach(node => {
                const entries = getNodeLightboxEntries(node);
                if (entries && entries.length > 0) {
                    nodeEntriesMap.set(node.id, entries);
                    validImageNodes.push(node);
                }
            });

            // 选中的有效图片节点数 >= 2 时，启动多节点合并翻页
            if (validImageNodes.length < 2) {
                return null;
            }

            // 按从左到右，从上到下的空间顺序排序选中的图片节点
            const sortedNodes = sortImageNodesSpatially(validImageNodes);

            // 聚合所有节点的图片条目
            const allEntries = [];
            sortedNodes.forEach(node => {
                const entries = nodeEntriesMap.get(node.id);
                if (entries) {
                    allEntries.push(...entries);
                }
            });

            if (allEntries.length === 0) return null;

            // 定位当前双击的那张图片
            let matchIndex = -1;
            if (targetResultIndex != null && targetResultIndex !== -1 && !isNaN(targetResultIndex)) {
                matchIndex = allEntries.findIndex(entry => entry.nodeId === targetNodeId && entry.resultIndex === targetResultIndex);
            }
            if (matchIndex === -1 && (targetUrl || targetImageRef)) {
                matchIndex = allEntries.findIndex(entry => {
                    if (entry.nodeId !== targetNodeId) return false;
                    if (targetImageRef && entry.imageRef === targetImageRef) return true;
                    if (targetUrl && (entry.url === targetUrl || entry.baseImageUrl === targetUrl || entry.thumbUrl === targetUrl)) return true;
                    return false;
                });
            }
            if (matchIndex === -1) {
                matchIndex = allEntries.findIndex(entry => entry.nodeId === targetNodeId);
            }
            if (matchIndex === -1) {
                matchIndex = 0;
            }

            return {
                images: allEntries,
                currentIndex: matchIndex
            };
        }

        window.getNodeLightboxEntries = getNodeLightboxEntries;
        window.sortImageNodesSpatially = sortImageNodesSpatially;
        window.tryBuildMultiSelectionLightboxEntries = tryBuildMultiSelectionLightboxEntries;

        function openLightbox(nodeId, startIndex) {
            const multiData = tryBuildMultiSelectionLightboxEntries(nodeId, startIndex);
            if (multiData && multiData.images.length > 0) {
                const nextImages = multiData.images;
                const nextIndex = multiData.currentIndex;
                if (isLightboxShowingSameEntry(nextImages[nextIndex])) return;
                cancelCleanupTimer();
                if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                    state.interaction.mode = 'idle';
                }
                lbState.compareActive = false;
                if (elLightbox) elLightbox.classList.remove('lb-compare-active');
                if (elLbImg) elLbImg.style.clipPath = 'none';
                const t0 = performance.now();
                lbState.images = nextImages;
                lbState.currentIndex = nextIndex;
                window.lastLightboxOpenAt = Date.now();
                elLightbox.classList.add('show');
                updateLightboxView();
                window.debugMonitor?.addLog('perf', `大图秒开就绪(多选合并 ${nextImages.length}张) 耗时: ${(performance.now() - t0).toFixed(1)}ms`, { count: nextImages.length, index: nextIndex });
                return;
            }

            const node = state.nodes.find(n => n.id === nodeId);
            if(!node || !node.results) return;
            const items = getPreviewImageItems(node);
            const isSingleImage = items.length === 1;
            const nextImages = items.map(item => {
                const res = item.res;
                const thumbUrl = res?.thumb || (typeof getPreviewResultDisplayUrl === 'function' ? getPreviewResultDisplayUrl(res, node) : '') || '';
                let bestUrl = (typeof getPreviewResultFullUrl === 'function' ? getPreviewResultFullUrl(res) : '') ||
                              (typeof getPreviewResultBestUrl === 'function' ? getPreviewResultBestUrl(res) : '') ||
                              res?.originalUrl || res?.fullImage || res?.url || '';
                if ((!bestUrl || bestUrl === thumbUrl) && res?.imageRef && typeof getWorkspaceImageUrl === 'function') {
                    const freshUrl = getWorkspaceImageUrl(res.imageRef);
                    if (freshUrl) bestUrl = freshUrl;
                }
                if (!bestUrl) bestUrl = thumbUrl;
                const storedSketch = res && res.imageSketch;
                let bytes = res?.sourceBytes || res?.bytes || 0;
                if (!bytes && res?.imageRef && typeof window.getWorkspaceImageResource === 'function') {
                    const resource = window.getWorkspaceImageResource(res.imageRef);
                    if (resource && resource.size) {
                        bytes = resource.size;
                    }
                }
                return buildLightboxEntry(bestUrl, {
                    thumbUrl,
                    name: typeof getPreviewResultFilename === 'function'
                        ? getPreviewResultFilename(res, item.index, node.title || '预览')
                        : (isSingleImage ? (node.title || '预览') : `${node.title || '预览'} ${item.index + 1}`),
                    width: res?.origW,
                    height: res?.origH,
                    bytes: bytes,
                    nodeId: node.id,
                    kind: 'preview',
                    sourceType: 'preview-node',
                    resultIndex: item.index,
                    imageRef: res?.imageRef || '',
                    baseImageUrl: (storedSketch && storedSketch.baseImageUrl) || bestUrl || thumbUrl,
                    baseImageDataUrl: (storedSketch && storedSketch.baseImageDataUrl) || ''
                });
            });
            if(nextImages.length === 0) return;
            const nextIndex = Math.max(0, items.findIndex(item => item.index === startIndex));
            if (isLightboxShowingSameEntry(nextImages[nextIndex])) return;
            cancelCleanupTimer();
            if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                state.interaction.mode = 'idle';
            }
            lbState.compareActive = false;
            if (elLightbox) elLightbox.classList.remove('lb-compare-active');
            if (elLbImg) elLbImg.style.clipPath = 'none';
            const t0 = performance.now();
            lbState.images = nextImages;
            lbState.currentIndex = nextIndex;
            window.lastLightboxOpenAt = Date.now();
            elLightbox.classList.add('show');
            updateLightboxView();
            window.debugMonitor?.addLog('perf', `大图秒开就绪 耗时: ${(performance.now() - t0).toFixed(1)}ms`, { count: nextImages.length, index: nextIndex });
        }
        
        function openLightboxSingle(src, meta = {}) {
            const multiData = tryBuildMultiSelectionLightboxEntries(meta.nodeId, meta.resultIndex, src, meta.imageRef);
            if (multiData && multiData.images.length > 0) {
                const nextImages = multiData.images;
                const nextIndex = multiData.currentIndex;
                if (isLightboxShowingSameEntry(nextImages[nextIndex])) return;
                cancelCleanupTimer();
                if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                    state.interaction.mode = 'idle';
                }
                lbState.compareActive = false;
                if (elLightbox) elLightbox.classList.remove('lb-compare-active');
                if (elLbImg) elLbImg.style.clipPath = 'none';
                const t0 = performance.now();
                lbState.images = nextImages;
                lbState.currentIndex = nextIndex;
                window.lastLightboxOpenAt = Date.now();
                elLightbox.classList.add('show');
                updateLightboxView();
                window.debugMonitor?.addLog('perf', `大图秒开就绪(多选单图合并 ${nextImages.length}张) 耗时: ${(performance.now() - t0).toFixed(1)}ms`, { count: nextImages.length, index: nextIndex });
                return;
            }

            const nextEntry = buildLightboxEntry(src, meta);
            if (isLightboxShowingSameEntry(nextEntry)) return;
            cancelCleanupTimer();
            if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                state.interaction.mode = 'idle';
            }
            lbState.compareActive = false;
            if (elLightbox) elLightbox.classList.remove('lb-compare-active');
            if (elLbImg) elLbImg.style.clipPath = 'none';
            const t0 = performance.now();
            lbState.images = [nextEntry];
            lbState.currentIndex = 0;
            window.lastLightboxOpenAt = Date.now();
            elLightbox.classList.add('show');
            updateLightboxView();
            window.debugMonitor?.addLog('perf', `大图秒开就绪(单图) 耗时: ${(performance.now() - t0).toFixed(1)}ms`, { name: nextEntry.name });
        }

        function updateLightboxView() {
            const entry = getCurrentLightboxEntry();
            if (!entry) return;

            // 1. 自动补齐缺失的 imageRef
            if (!entry.imageRef && entry.nodeId && typeof state !== 'undefined' && Array.isArray(state.nodes)) {
                const node = state.nodes.find(n => n.id === entry.nodeId);
                if (node) {
                    if (node.type === 'preview') {
                        const items = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
                        const item = (entry.resultIndex != null) ? items.find(i => i.index === entry.resultIndex) : items[0];
                        const res = item?.res || (node.results && node.results[0]);
                        if (res?.imageRef) entry.imageRef = res.imageRef;
                    } else if (node.imageRef) {
                        entry.imageRef = node.imageRef;
                    }
                }
            }

            // 2. 检查当前 entry.url 是否是缩略图，若是且关联节点具有更高清的原图属性，立即直通升级
            if (entry.nodeId && typeof state !== 'undefined' && Array.isArray(state.nodes)) {
                const node = state.nodes.find(n => n.id === entry.nodeId);
                if (node) {
                    if (node.type === 'image') {
                        const checkFull = (u) => (typeof isLikelyFullResolutionImageUrl === 'function' ? isLikelyFullResolutionImageUrl(u, entry.thumbUrl, { origW: node.origW, origH: node.origH }) : (u && u !== entry.thumbUrl));
                        if (node.fullImage && checkFull(node.fullImage)) {
                            entry.url = node.fullImage;
                        } else if (node.imageRef && typeof getWorkspaceImageUrl === 'function') {
                            const wsUrl = getWorkspaceImageUrl(node.imageRef);
                            if (wsUrl && wsUrl !== entry.thumbUrl) {
                                entry.url = wsUrl;
                            }
                        }
                    } else if (node.type === 'preview') {
                        const items = typeof getPreviewImageItems === 'function' ? getPreviewImageItems(node) : [];
                        const item = (entry.resultIndex != null) ? items.find(i => i.index === entry.resultIndex) : items[0];
                        const res = item?.res || (node.results && node.results[0]);
                        if (res) {
                            const full = (res.imageRef && typeof getWorkspaceImageUrl === 'function' ? getWorkspaceImageUrl(res.imageRef) : '') ||
                                         (typeof getPreviewResultFullUrl === 'function' ? getPreviewResultFullUrl(res) : '') ||
                                         (typeof getPreviewResultBestUrl === 'function' ? getPreviewResultBestUrl(res) : '') ||
                                         res.originalUrl || res.fullImage || (res.url && res.url !== res.thumb ? res.url : '');
                            if (full && full !== entry.thumbUrl) {
                                entry.url = full;
                            }
                        }
                    } else if (node.type === 'crop' && node.cropResultUrl && node.cropResultUrl !== entry.thumbUrl) {
                        entry.url = node.cropResultUrl;
                    } else if (node.type === 'stitch' && node.stitchResultUrl && node.stitchResultUrl !== entry.thumbUrl) {
                        entry.url = node.stitchResultUrl;
                    }
                }
            }

            let nextSrc = entry.url || '';
            if (entry.imageRef && typeof getWorkspaceImageUrl === 'function') {
                const wsUrl = getWorkspaceImageUrl(entry.imageRef);
                if (wsUrl) {
                    const isBetter = (!nextSrc || nextSrc === entry.thumbUrl || (typeof isLikelyFullResolutionImageUrl === 'function' && isLikelyFullResolutionImageUrl(wsUrl, entry.thumbUrl)));
                    if (isBetter) {
                        nextSrc = wsUrl;
                        entry.url = wsUrl;
                    }
                }
            }
            if (!nextSrc && (entry.baseImageUrl || entry.thumbUrl)) {
                nextSrc = entry.baseImageUrl || entry.thumbUrl;
            }

            // 3. 异步原图自愈加载机制：若当前展示的是缩略图或占位图，而原图切片/Blob资源在后台，立即异步拉取并平滑升级为超清原图
            if (entry.imageRef && typeof getWorkspaceImageBlob === 'function') {
                const refKey = entry.imageRef;
                const existingWsRes = typeof getWorkspaceImageResource === 'function' ? getWorkspaceImageResource(refKey) : null;
                if (existingWsRes && typeof existingWsRes.url === 'string' && existingWsRes.url.startsWith('blob:')) {
                    entry.url = existingWsRes.url;
                    nextSrc = existingWsRes.url;
                } else {
                    getWorkspaceImageBlob(refKey).then(blob => {
                        if (!elLightbox || !elLightbox.classList.contains('show')) return;
                        if (!blob || !(blob instanceof Blob) || blob.size <= 32) return;
                        const wsRes = typeof getWorkspaceImageResource === 'function' ? getWorkspaceImageResource(refKey) : null;
                        if (wsRes && typeof wsRes.url === 'string' && wsRes.url.startsWith('blob:')) {
                            entry.url = wsRes.url;
                            const currentEntryNow = getCurrentLightboxEntry();
                            if (currentEntryNow && currentEntryNow.imageRef === refKey && elLbImg && elLbImg.src !== wsRes.url) {
                                elLbImg.src = wsRes.url;
                                updateLightboxMeta();
                            }
                            return;
                        }
                        const fullBlobUrl = URL.createObjectURL(blob);
                        window.canvasBlobUrls = window.canvasBlobUrls || [];
                        window.canvasBlobUrls.push(fullBlobUrl);
                        entry.url = fullBlobUrl;
                        if (wsRes) wsRes.url = fullBlobUrl;

                        // 用后台 Image 实例先行测试解码，确保该超清 Blob 100% 能够成功渲染，绝不盲目覆盖引发破损
                        const preTester = new Image();
                        preTester.onload = () => {
                            if (!elLightbox || !elLightbox.classList.contains('show')) return;
                            const currentEntryNow = getCurrentLightboxEntry();
                            if (currentEntryNow && currentEntryNow.imageRef === refKey && elLbImg) {
                                if (elLbImg.src !== fullBlobUrl) {
                                    elLbImg.src = fullBlobUrl;
                                }
                                updateLightboxMeta();
                            }
                        };
                        preTester.onerror = () => {
                            console.warn('[Lightbox] 异步拉取的原图切片 Blob 解码失败，安全保持清晰缩略图:', refKey);
                        };
                        preTester.src = fullBlobUrl;
                    }).catch(() => {});
                }
            }
            
            elLbImg.style.transition = 'none'; 
            const elLbImgBottom = document.getElementById('lb-img-bottom');
            if (elLbImgBottom) elLbImgBottom.style.transition = 'none';
            
            lbState.zoom = 1; lbState.panX = 0; lbState.panY = 0;
            applyLightboxTransform();
            
            // 回归 V3.00 的极简直通赋值：直接将真实原图 URL 赋给 elLbImg，由浏览器底层自行异步流式渲染
            // 彻底杜绝先赋缩略图再在后台 new Image() decode() 导致的二次重绘闪烁与主线程阻塞
            if (elLbImg.src !== nextSrc && elLbImg.getAttribute('src') !== nextSrc) {
                elLbImg.src = nextSrc;
            }
            if (elLbCounter) elLbCounter.textContent = `${lbState.currentIndex + 1} / ${lbState.images.length}`;
            updateLightboxMeta();
        }

        function navLightbox(dir) {
            hideLightboxImgMenu();
            lbState.currentIndex += dir;
            if (lbState.currentIndex < 0) lbState.currentIndex = lbState.images.length - 1;
            if (lbState.currentIndex >= lbState.images.length) lbState.currentIndex = 0;
            updateLightboxView();
        }

        let compareDividerRaf = null;
        let pendingCompareClientX = null;

        function renderCompareDividerNow(clientX) {
            if (!lbState.compareActive || !elLbImg) return;
            const imgRect = elLbImg.getBoundingClientRect();
            if (!imgRect.width || !imgRect.height) return;

            const targetX = (typeof clientX === 'number')
                ? clientX
                : (pendingCompareClientX !== null ? pendingCompareClientX : (imgRect.left + imgRect.width / 2));

            // 严密限制在图片实际渲染包围盒内
            const clampedX = Math.max(imgRect.left, Math.min(imgRect.right, targetX));
            const pctOnImg = Math.max(0, Math.min(100, ((clampedX - imgRect.left) / imgRect.width) * 100));

            // 顶图裁剪：左侧显示图A，右侧透明露出底下的图B
            elLbImg.style.clipPath = `inset(0 ${100 - pctOnImg}% 0 0)`;

            // 分割线严格贴合图片矩形高度与位置，两者像素级完全吻合
            const elDivider = document.getElementById('lb-compare-divider');
            if (elDivider) {
                elDivider.style.left = `${clampedX}px`;
                elDivider.style.top = `${imgRect.top}px`;
                elDivider.style.height = `${imgRect.height}px`;
            }

            // 让图片名铭牌精准悬浮于图片顶部外侧（左上方与右上方），绝不遮挡画面内容
            const elTagLeft = document.getElementById('lb-compare-name-left');
            const elTagRight = document.getElementById('lb-compare-name-right');
            const tagHeight = (elTagLeft && elTagLeft.offsetHeight) || 26;
            const tagTop = Math.max(12, imgRect.top - tagHeight - 8);

            if (elTagLeft) {
                elTagLeft.style.left = `${Math.max(12, imgRect.left)}px`;
                elTagLeft.style.top = `${tagTop}px`;
            }
            if (elTagRight) {
                const rightWidth = (elTagRight && elTagRight.offsetWidth) || 120;
                const rightLeft = Math.min(window.innerWidth - 12 - rightWidth, imgRect.right - rightWidth);
                elTagRight.style.left = `${Math.max(12, rightLeft)}px`;
                elTagRight.style.top = `${tagTop}px`;
            }
        }

        function scheduleCompareDivider(clientX) {
            pendingCompareClientX = clientX;
            if (compareDividerRaf !== null) return;
            compareDividerRaf = requestAnimationFrame(() => {
                compareDividerRaf = null;
                renderCompareDividerNow(pendingCompareClientX);
            });
        }

        function closeLightbox() {
            hideLightboxImgMenu();
            window.lastLightboxCloseAt = Date.now();
            cancelActiveBgLoader();
            cancelCleanupTimer();
            if (compareDividerRaf !== null) {
                cancelAnimationFrame(compareDividerRaf);
                compareDividerRaf = null;
            }
            pendingCompareClientX = null;
            if (lbTransformRaf !== null) {
                cancelAnimationFrame(lbTransformRaf);
                lbTransformRaf = null;
            }
            if (lbWheelTransitionTimer) {
                clearTimeout(lbWheelTransitionTimer);
                lbWheelTransitionTimer = null;
            }
            lbState.isDragging = false;
            lbState.compareActive = false;
            if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                state.interaction.mode = 'idle';
            }
            const elLightbox = document.getElementById('lightbox');
            if (elLightbox) {
                elLightbox.classList.remove('show', 'drag-over', 'lb-compare-active');
            }
            if (elLbImg) {
                elLbImg.style.clipPath = 'none';
            }
            const elLbImgBottom = document.getElementById('lb-img-bottom');
            if (elLbImgBottom) {
                elLbImgBottom.src = '';
            }
            const elDivider = document.getElementById('lb-compare-divider');
            if (elDivider) {
                elDivider.style.display = 'none';
            }
            const elTagLeft = document.getElementById('lb-compare-name-left');
            const elTagRight = document.getElementById('lb-compare-name-right');
            if (elTagLeft) {
                elTagLeft.style.left = '';
                elTagLeft.style.top = '';
            }
            if (elTagRight) {
                elTagRight.style.left = '';
                elTagRight.style.top = '';
            }

            lbState.zoom = 1;
            lbState.panX = 0;
            lbState.panY = 0;
        }

        function openLightboxCompare(nodeId) {
            const node = state.nodes.find(n => n.id === nodeId);
            if (!node || node.type !== 'compare') return;
            
            var directInEdgesCmp = state.edges.filter(function(e) { return e.target === node.id; });
            var cmpSources = directInEdgesCmp.map(function(e) { return state.nodes.find(function(n) { return n.id === e.source; }); }).filter(Boolean);
            var cmpImageSources = cmpSources.map(function(src) {
                return {
                    src: src,
                    url: getNodeCanvasDisplayImageUrl(src),
                    fullUrl: typeof getNodeOutputImageUrl === 'function' ? getNodeOutputImageUrl(src) : ''
                };
            }).filter(function(item) { return !!item.url; });
            
            if (cmpImageSources.length === 0) return;
            
            const imgA = cmpImageSources[0];
            const imgB = cmpImageSources[1] || cmpImageSources[0];
            
            const nameA = imgA.src ? (typeof getNodeImageDisplayName === 'function' ? getNodeImageDisplayName(imgA.src) : imgA.src.title) || '图片 A' : '图片 A';
            const nameB = imgB.src ? (typeof getNodeImageDisplayName === 'function' ? getNodeImageDisplayName(imgB.src) : imgB.src.title) || '图片 B' : '图片 B';

            const entryA = buildLightboxEntry(imgA.fullUrl || imgA.url, {
                name: nameA,
                nodeId: imgA.src?.id || '',
                kind: imgA.src?.type || '',
                sourceType: imgA.src ? `${imgA.src.type}-node` : ''
            });
            
            const entryB = buildLightboxEntry(imgB.fullUrl || imgB.url, {
                name: nameB,
                nodeId: imgB.src?.id || '',
                kind: imgB.src?.type || '',
                sourceType: imgB.src ? `${imgB.src.type}-node` : ''
            });
            
            lbState.images = [entryA, entryB];
            lbState.currentIndex = 0;
            lbState.compareIndex = 1;
            lbState.compareActive = true;
            cancelCleanupTimer();
            window.lastLightboxOpenAt = Date.now();
            if (typeof state !== 'undefined' && state?.interaction?.mode === 'dragging_node') {
                state.interaction.mode = 'idle';
            }
            
            const elLightbox = document.getElementById('lightbox');
            if (elLightbox) {
                elLightbox.classList.add('lb-compare-active', 'show');
            }
            
            // 绑定左上角与右上角纯图片名，无多余前缀与圆点，绝不遮挡图片
            const elTagLeft = document.getElementById('lb-compare-name-left');
            const elTagRight = document.getElementById('lb-compare-name-right');
            if (elTagLeft) elTagLeft.textContent = nameA || '图片 A';
            if (elTagRight) elTagRight.textContent = nameB || '图片 B';

            // 设置顶图为图 A，底图为图 B
            if (elLbImg) {
                elLbImg.src = entryA.url;
            }
            const elLbImgBottom = document.getElementById('lb-img-bottom');
            if (elLbImgBottom) {
                elLbImgBottom.src = entryB.url;
            }
            const elDivider = document.getElementById('lb-compare-divider');
            if (elDivider) {
                elDivider.style.display = 'block';
            }
            if (elLbCounter) {
                elLbCounter.textContent = '对比模式';
            }
            updateLightboxMeta();

            // 图片渲染就绪后立即执行一次贴紧图片左上角/右上角对齐
            requestAnimationFrame(() => {
                renderCompareDividerNow();
            });
        }

        function toggleLightboxCompareMode() {
            if (lbState.images.length < 2) {
                if (typeof showToast === 'function') {
                    showToast('当前预览只有一张图，无法开启对比');
                }
                return;
            }
            lbState.compareActive = !lbState.compareActive;
            
            const elLightbox = document.getElementById('lightbox');
            if (lbState.compareActive) {
                elLightbox.classList.add('lb-compare-active');
                if (lbState.compareIndex === undefined || lbState.compareIndex === lbState.currentIndex) {
                    lbState.compareIndex = (lbState.currentIndex + 1) % lbState.images.length;
                }
                updateLightboxCompareView();
            } else {
                elLightbox.classList.remove('lb-compare-active');
                const elLayerTop = elLightbox.querySelector('.lb-layer-top');
                if (elLayerTop) elLayerTop.style.clipPath = 'none';
                if (elLbImg) elLbImg.style.clipPath = 'none';
                const elNameTags = document.getElementById('lb-compare-name-tags');
                if (elNameTags) elNameTags.style.display = 'none';
            }
            
            updateLightboxCompareControls();
        }

        function updateLightboxCompareView() {
            const elLbImgBottom = document.getElementById('lb-img-bottom');
            if (!elLbImgBottom) return;
            
            const entry = lbState.images[lbState.compareIndex];
            const nextSrc = entry ? entry.url : '';
            if (elLbImgBottom.getAttribute('src') !== nextSrc) {
                elLbImgBottom.classList.remove('kaguya-has-transparency', 'kaguya-checkerboard');
                elLbImgBottom.src = nextSrc;
            }
            if (elLbImgBottom.complete && elLbImgBottom.naturalWidth) {
                handleLightboxImageTransparency(elLbImgBottom);
            }
            applyLightboxTransform();
        }

        function updateLightboxCompareControls() {
            const elNameTags = document.getElementById('lb-compare-name-tags');
            if (!lbState.compareActive || lbState.images.length < 2) {
                if (elNameTags) elNameTags.style.display = 'none';
                return;
            }

            if (elNameTags) elNameTags.style.display = '';
            const elNameLeft = document.getElementById('lb-compare-name-left');
            const elNameRight = document.getElementById('lb-compare-name-right');
            
            const entryA = lbState.images[lbState.currentIndex];
            const entryB = lbState.images[lbState.compareIndex];
            
            if (elNameLeft && entryA) {
                elNameLeft.textContent = entryA.name || '图片 A';
            }
            if (elNameRight && entryB) {
                elNameRight.textContent = entryB.name || '图片 B';
            }
        }

        function onLightboxCompareSelectA(value) {
            const index = parseInt(value);
            if (isNaN(index)) return;
            lbState.currentIndex = index;
            if (lbState.currentIndex === lbState.compareIndex) {
                lbState.compareIndex = (lbState.currentIndex + 1) % lbState.images.length;
            }
            updateLightboxView();
            updateLightboxCompareControls();
        }

        function onLightboxCompareSelectB(value) {
            const index = parseInt(value);
            if (isNaN(index)) return;
            lbState.compareIndex = index;
            if (lbState.compareIndex === lbState.currentIndex) {
                lbState.currentIndex = (lbState.compareIndex + 1) % lbState.images.length;
                updateLightboxView();
            } else {
                updateLightboxCompareView();
                updateLightboxCompareControls();
            }
        }

        var elLbClose = elLightbox.querySelector('.lb-close');
        if (elLbClose) {
            elLbClose.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                closeLightbox();
            });
        }

        elLbImg.addEventListener('load', () => {
            const entry = getCurrentLightboxEntry();
            if (!entry) return;
            const natW = elLbImg.naturalWidth;
            const natH = elLbImg.naturalHeight;
            if (natW && natH) {
                // 如果当前图片尺寸比已有记录的分辨率还要小（例如当前仅渲染了 800 缩略图），保留原真实分辨率并触发切片升级
                const recordedMax = Math.max(Number(entry.width) || 0, Number(entry.origW) || 0);
                if (recordedMax > natW) {
                    // 当前加载的是缩略图，保留真实原图尺寸展示，不让缩略图尺寸篡改原图元数据
                    updateLightboxMeta();
                } else {
                    entry.width = natW;
                    entry.height = natH;
                    entry.resolution = formatResolution(entry.width, entry.height, entry.bytes);
                    updateLightboxMeta();
                }
            }
            if (lbState.compareActive) {
                requestAnimationFrame(() => renderCompareDividerNow());
            }
        });

        elLbImg.addEventListener('error', () => {
            const entry = getCurrentLightboxEntry();
            if (!entry) return;
            console.warn('[Lightbox] 大图原图加载异常，自动降级为清晰缩略图并触发深层原图自愈:', elLbImg.src);

            // 1. 立即优雅降级为清晰缩略图，杜绝破碎图片图标在屏幕中央出现
            const safeThumb = entry.thumbUrl || entry.baseImageUrl || '';
            if (safeThumb && elLbImg.src !== safeThumb && elLbImg.getAttribute('src') !== safeThumb) {
                elLbImg.src = safeThumb;
            }

            // 2. 静默触发深层原图自愈拉取通道
            if (entry.imageRef && typeof getWorkspaceImageBlob === 'function') {
                const refKey = entry.imageRef;
                getWorkspaceImageBlob(refKey).then(blob => {
                    if (!blob || !(blob instanceof Blob) || blob.size <= 32) return;
                    const freshBlobUrl = URL.createObjectURL(blob);
                    window.canvasBlobUrls = window.canvasBlobUrls || [];
                    window.canvasBlobUrls.push(freshBlobUrl);
                    entry.url = freshBlobUrl;
                    const wsRes = typeof getWorkspaceImageResource === 'function' ? getWorkspaceImageResource(refKey) : null;
                    if (wsRes) wsRes.url = freshBlobUrl;

                    // 后台测试解码成功后再升级，绝不盲目覆盖
                    const tester = new Image();
                    tester.onload = () => {
                        const current = getCurrentLightboxEntry();
                        if (current && current.imageRef === refKey && elLbImg) {
                            elLbImg.src = freshBlobUrl;
                            updateLightboxMeta();
                        }
                    };
                    tester.src = freshBlobUrl;
                }).catch(() => {});
            }
        });

        function zoomLightboxAt(clientX, clientY, nextZoom) {
            const oldZoom = Math.max(Number(lbState.zoom) || 1, 0.0001);
            const ratio = nextZoom / oldZoom;
            const rect = elLbImg.getBoundingClientRect();
            const centerX = Number.isFinite(rect.left) && Number.isFinite(rect.width)
                ? rect.left + rect.width / 2
                : window.innerWidth / 2;
            const centerY = Number.isFinite(rect.top) && Number.isFinite(rect.height)
                ? rect.top + rect.height / 2
                : window.innerHeight / 2;
            lbState.panX += (clientX - centerX) * (1 - ratio);
            lbState.panY += (clientY - centerY) * (1 - ratio);
            lbState.zoom = nextZoom;
        }
        
        let lbTransformRaf = null;
        function scheduleApplyLightboxTransform() {
            if (lbTransformRaf !== null) return;
            lbTransformRaf = requestAnimationFrame(() => {
                lbTransformRaf = null;
                applyLightboxTransform();
            });
        }

        let lbWheelTransitionTimer = null;
        elLightbox.addEventListener('wheel', (e) => {
            if(!elLightbox.classList.contains('show')) return;
            hideLightboxImgMenu();
            e.preventDefault(); 
            const delta = e.deltaY * -0.002;
            let newZoom = lbState.zoom * (1 + delta);
            newZoom = Math.max(0.1, Math.min(newZoom, 15));
            zoomLightboxAt(e.clientX, e.clientY, newZoom);
            
            // 连续缩放时取消过渡避免动画曲线反复冲突掉帧
            elLbImg.style.transition = 'none';
            const elLbImgBottom = document.getElementById('lb-img-bottom');
            if (elLbImgBottom) elLbImgBottom.style.transition = 'none';
            
            scheduleApplyLightboxTransform();

            if (lbWheelTransitionTimer) clearTimeout(lbWheelTransitionTimer);
            lbWheelTransitionTimer = setTimeout(() => {
                lbWheelTransitionTimer = null;
                if (elLbImg) elLbImg.style.transition = 'transform 0.15s cubic-bezier(0.2, 0.8, 0.2, 1)';
                if (elLbImgBottom) elLbImgBottom.style.transition = 'transform 0.15s cubic-bezier(0.2, 0.8, 0.2, 1)';
            }, 80);
        }, {passive: false});

        elLightbox.addEventListener('mousedown', (e) => {
            if (e.button === 3 || e.button === 4) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            e.stopPropagation();
            if (isImgContextMenuOpen()) {
                hideLightboxImgMenu();
                if (e.button === 0) return;
            }
            if (e.button !== 0) return;
            const elLbImgBottom = document.getElementById('lb-img-bottom');
            if (e.target !== elLbImg && e.target !== elLbImgBottom && e.target !== elLightbox) return;
            lbState.isDragging = true;
            lbState.startX = e.clientX - lbState.panX;
            lbState.startY = e.clientY - lbState.panY;
            
            elLbImg.style.transition = 'none';
            if (elLbImgBottom) elLbImgBottom.style.transition = 'none';
        });

        elLightbox.addEventListener('click', (e) => {
            e.stopPropagation();
        });

        window.addEventListener('mousemove', (e) => {
            if(lbState.isDragging) {
                lbState.panX = e.clientX - lbState.startX;
                lbState.panY = e.clientY - lbState.startY;
                scheduleApplyLightboxTransform();
            }
        });

        window.addEventListener('mouseup', () => {
            if(lbState.isDragging) {
                lbState.isDragging = false;
            }
        });

        function handleLightboxImageTransparency(imgEl) {
            if (!imgEl) return;
            const asyncScan = () => {
                if (!imgEl || !imgEl.isConnected) return;
                const entry = getCurrentLightboxEntry();
                if (entry && entry.nodeId && typeof state !== 'undefined' && state.nodes) {
                    const nodeEl = document.getElementById(entry.nodeId);
                    if (nodeEl) {
                        const hasAlpha = nodeEl.classList.contains('kaguya-node-has-transparency');
                        imgEl.classList.toggle('kaguya-has-transparency', hasAlpha);
                        imgEl.classList.toggle('kaguya-checkerboard', hasAlpha);
                        return;
                    }
                }
                // 灯箱全屏大图预览阶段，绝不在主线程调用 2D Canvas 的 drawImage/getImageData 采样，杜绝任何 GPU 显存同步回读（ReadPixels）导致的死锁冻结
                const src = imgEl.src || '';
                const isLikelyTransparent = src.includes('.png') || src.includes('.webp') || src.startsWith('data:image/png') || src.startsWith('data:image/webp') || /transparent|rembg|segment|cutout/i.test(src);
                imgEl.classList.toggle('kaguya-has-transparency', isLikelyTransparent);
                imgEl.classList.toggle('kaguya-checkerboard', isLikelyTransparent);
            };
            if (typeof requestIdleCallback === 'function') {
                requestIdleCallback(asyncScan, { timeout: 120 });
            } else {
                setTimeout(asyncScan, 0);
            }
        }
        // elLbImg load event handled above

        elLightbox.addEventListener('contextmenu', (e) => {
            if (!elLightbox.classList.contains('show')) return;
            if (e.target.closest('.lb-nav, .lb-close, .lb-actions, .lb-footer')) return;

            let entry = getCurrentLightboxEntry();
            if (lbState.compareActive && lbState.images[lbState.compareIndex]) {
                const elLbImgBottom = document.getElementById('lb-img-bottom');
                const elDivider = document.getElementById('lb-compare-divider');
                const dividerVisible = !!(elDivider && getComputedStyle(elDivider).display !== 'none');
                const isRightSide = e.target === elLbImgBottom || (dividerVisible && e.clientX > elDivider.getBoundingClientRect().left);
                if (isRightSide) {
                    entry = lbState.images[lbState.compareIndex];
                }
            }

            if (!entry || typeof showImgMenu !== 'function') return;
            const imageUrl = entry.url || entry.baseImageUrl || entry.thumbUrl || '';
            e.preventDefault();
            e.stopPropagation();
            showImgMenu(e.clientX, e.clientY, imageUrl, {
                nodeId: entry.nodeId,
                kind: entry.kind || 'lightbox',
                resultIndex: entry.resultIndex,
                filename: getLightboxEntryFilename(entry),
                forceSingleImage: true
            });
        });

        elLightbox.addEventListener('dblclick', (e) => {
            if (e.target.closest('.lb-nav') || e.target.closest('.lb-close') || e.target.closest('.lb-actions')) return;
            hideLightboxImgMenu();
            e.preventDefault();
            e.stopPropagation();
            if (Date.now() - (window.lastLightboxOpenAt || 0) < 250) return;
            closeLightbox();
        });
        
        elLightbox.addEventListener('mousemove', (e) => {
            if (!lbState.compareActive) return;
            scheduleCompareDivider(e.clientX);
        });
        
        // 全屏大图鼠标侧键前进/后退翻页（捕获阶段优先拦截）
        window.addEventListener('mousedown', (e) => {
            if (!elLightbox || !elLightbox.classList.contains('show')) return;
            if (e.button === 3 || e.button === 4) {
                hideLightboxImgMenu();
                e.preventDefault();
                e.stopPropagation();
                if (typeof handleConfiguredShortcut === 'function' && handleConfiguredShortcut(e)) return;
                if (e.button === 3) {
                    navLightbox(-1);
                } else if (e.button === 4) {
                    navLightbox(1);
                }
            }
        }, true);

        window.addEventListener('keydown', (e) => {
            if (!elLightbox.classList.contains('show')) return;
            if (isLightboxEditableTarget(e.target)) return;
            
            if (typeof handleConfiguredShortcut === 'function' && handleConfiguredShortcut(e)) return;
            
            // 后退 / 上一张图片：左方向键、BrowserBack 键、Alt+左方向键、PageUp 键、Backspace 键
            const isPrevKey = e.key === 'ArrowLeft' || 
                e.key === 'BrowserBack' || 
                (e.altKey && e.key === 'ArrowLeft') || 
                e.key === 'PageUp' || 
                e.key === 'Backspace';
            if (isPrevKey) { 
                e.preventDefault(); 
                navLightbox(-1); 
                return; 
            }

            // 前进 / 下一张图片：右方向键、BrowserForward 键、Alt+右方向键、PageDown 键
            const isNextKey = e.key === 'ArrowRight' || 
                e.key === 'BrowserForward' || 
                (e.altKey && e.key === 'ArrowRight') || 
                e.key === 'PageDown';
            if (isNextKey) { 
                e.preventDefault(); 
                navLightbox(1); 
                return; 
            }

            if (e.key === 'Escape') {
                e.preventDefault();
                if (isImgContextMenuOpen()) {
                    hideLightboxImgMenu();
                    return;
                }
                closeLightbox();
                return;
            }
            if (e.key === ' ' || e.code === 'Space') {
                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                const now = Date.now();
                if (now - lightboxLastSpaceAt <= 350) {
                    lightboxLastSpaceAt = 0;
                    openCurrentLightboxSketch();
                } else {
                    lightboxLastSpaceAt = now;
                    if (typeof showToast === 'function') showToast('再次按 Space 进入草图模式');
                }
            }
        }, true);

        function applyLightboxTransform() {
            const isIdentity = lbState.zoom === 1 && lbState.panX === 0 && lbState.panY === 0;
            const transformStr = isIdentity
                ? 'none'
                : `translate3d(${lbState.panX}px, ${lbState.panY}px, 0px) scale(${lbState.zoom})`;
            const willChangeStr = isIdentity ? 'auto' : 'transform';
            if (elLbImg) {
                if (elLbImg.style.transform !== transformStr) elLbImg.style.transform = transformStr;
                if (elLbImg.style.willChange !== willChangeStr) elLbImg.style.willChange = willChangeStr;
            }
            const elLbImgBottom = document.getElementById('lb-img-bottom');
            if (elLbImgBottom) {
                if (elLbImgBottom.style.transform !== transformStr) elLbImgBottom.style.transform = transformStr;
                if (elLbImgBottom.style.willChange !== willChangeStr) elLbImgBottom.style.willChange = willChangeStr;
            }
            if (lbState.compareActive) {
                scheduleCompareDivider();
            }
        }

        let lightboxLastSpaceAt = 0;

        function isLightboxEditableTarget(target) {
            if (!target) return false;
            if (target.isContentEditable) return true;
            const tag = (target.tagName || '').toUpperCase();
            return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
        }

        function openCurrentLightboxSketch() {
            const entry = getCurrentLightboxEntry();
            if (!entry || !entry.url) {
                if (typeof showToast === 'function') showToast('当前预览没有可编辑图片');
                return;
            }
            if (!entry.nodeId || !entry.sourceType) {
                if (typeof showToast === 'function') showToast('当前图片缺少来源信息，无法进入草图模式');
                return;
            }
            if (!window.SketchPad || typeof window.SketchPad.openImageSketch !== 'function') {
                if (typeof showToast === 'function') showToast('画板模块未加载');
                return;
            }

            // 确保使用真正的超清原图，绝不可把 420px 缩略图当作 baseImageUrl 传入画板
            let fullSourceUrl = entry.url;
            if (entry.imageRef && typeof getWorkspaceImageUrl === 'function') {
                const wsUrl = getWorkspaceImageUrl(entry.imageRef);
                if (wsUrl) fullSourceUrl = wsUrl;
            }
            if (!fullSourceUrl || fullSourceUrl === entry.thumbUrl) {
                fullSourceUrl = (entry.baseImageUrl && entry.baseImageUrl !== entry.thumbUrl) ? entry.baseImageUrl : entry.url;
            }

            const sketchEntry = Object.assign({}, entry, {
                width: entry.width || (elLbImg && elLbImg.naturalWidth) || null,
                height: entry.height || (elLbImg && elLbImg.naturalHeight) || null,
                baseImageUrl: fullSourceUrl,
                url: fullSourceUrl
            });
            closeLightbox();
            window.SketchPad.openImageSketch(sketchEntry);
        }

        elLightbox.addEventListener('dragover', (e) => {
            if (!elLightbox.classList.contains('show')) return;
            const types = e.dataTransfer && e.dataTransfer.types ? Array.from(e.dataTransfer.types) : [];
            if (!types.includes('Files')) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'copy';
            elLightbox.classList.add('drag-over');
        });

        elLightbox.addEventListener('dragleave', (e) => {
            if (e.target !== elLightbox) return;
            elLightbox.classList.remove('drag-over');
        });

        elLightbox.addEventListener('drop', async (e) => {
            if (!elLightbox.classList.contains('show')) return;
            const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
            const imageFiles = files.filter(file => file.type && file.type.startsWith('image/'));
            if (imageFiles.length === 0) return;
            e.preventDefault();
            e.stopPropagation();
            elLightbox.classList.remove('drag-over');
            if (typeof importImageJobsInBatches !== 'function' || typeof prepareImageFileForCanvas !== 'function' || typeof screenToWorld !== 'function') return;
            const dropPoint = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
            closeLightbox();
            await importImageJobsInBatches(imageFiles.map(file => ({
                title: file.name || '图片',
                getSrc: (signal) => prepareImageFileForCanvas(file, signal, { title: file.name || '图片', sourceKind: 'lightbox-drop' })
            })), { x: dropPoint.x, y: dropPoint.y });
        });

window.buildLightboxEntry = buildLightboxEntry;
window.getCurrentLightboxEntry = getCurrentLightboxEntry;
window.getCurrentLightboxUrl = getCurrentLightboxUrl;
window.getCurrentLightboxFilename = getCurrentLightboxFilename;
window.updateLightboxMeta = updateLightboxMeta;
window.openLightbox = openLightbox;
window.openLightboxSingle = openLightboxSingle;
window.updateLightboxView = updateLightboxView;
window.applyLightboxTransform = applyLightboxTransform;
window.navLightbox = navLightbox;
window.closeLightbox = closeLightbox;
window.openCurrentLightboxSketch = openCurrentLightboxSketch;
window.openLightboxCompare = openLightboxCompare;
window.toggleLightboxCompareMode = toggleLightboxCompareMode;
window.updateLightboxCompareView = updateLightboxCompareView;
window.updateLightboxCompareControls = updateLightboxCompareControls;
window.onLightboxCompareSelectA = onLightboxCompareSelectA;
window.onLightboxCompareSelectB = onLightboxCompareSelectB;
