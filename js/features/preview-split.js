// === 预览节点打散 ===
(function() {
    function getSplitPreviewImageItems(node) {
        if (!node || !Array.isArray(node.results)) return [];
        return node.results
            .map((res, index) => ({ res, index }))
            .filter(item => item.res && item.res.type === 'image');
    }

    function clonePreviewResultForSplit(res) {
        try {
            return JSON.parse(JSON.stringify(res || {}));
        } catch (e) {
            return { ...(res || {}) };
        }
    }

    function getPreviewSplitFullUrl(res) {
        if (!res) return '';
        if (typeof getPreviewResultFullUrl === 'function') return getPreviewResultFullUrl(res) || res.url || res.originalUrl || '';
        if (res.imageRef && typeof getWorkspaceImageUrl === 'function') {
            const packedUrl = getWorkspaceImageUrl(res.imageRef);
            if (packedUrl) return packedUrl;
        }
        return res.originalUrl || res.fullImage || res.url || '';
    }

    function getSafePreviewSplitThumb(res, thumb) {
        if (!thumb) return '';
        if (typeof isSafeCanvasThumbnailUrl === 'function') {
            return isSafeCanvasThumbnailUrl(thumb, [getPreviewSplitFullUrl(res), res?.url, res?.originalUrl, res?.fullImage].filter(Boolean));
        }
        const fullUrl = getPreviewSplitFullUrl(res);
        return thumb && thumb !== fullUrl && thumb !== res?.url ? thumb : '';
    }

    async function preparePreviewResultForSplit(res) {
        const cloned = clonePreviewResultForSplit(res);
        const safeExistingThumb = getSafePreviewSplitThumb(cloned, cloned.thumb || '');
        const existingThumbTagged = Number(cloned.canvasThumbMaxSize || 0) > 0;
        if (safeExistingThumb && (!safeExistingThumb.startsWith('data:image/') || existingThumbTagged)) {
            cloned.thumb = safeExistingThumb;
            return cloned;
        }

        cloned.thumb = '';
        cloned.canvasThumbMaxSize = 0;
        const fullUrl = getPreviewSplitFullUrl(cloned);
        if (!fullUrl || typeof buildCanvasPreviewImage !== 'function') return cloned;

        try {
            const generatedThumb = await buildCanvasPreviewImage(fullUrl);
            const safeGeneratedThumb = getSafePreviewSplitThumb(cloned, generatedThumb);
            if (safeGeneratedThumb) {
                cloned.thumb = safeGeneratedThumb;
                cloned.canvasThumbMaxSize = getCanvasPreviewImageSizeLimit();
            }
        } catch (e) {}
        return cloned;
    }

    function getSplitPreviewCandidateCount(node) {
        if (!node || !Array.isArray(node.results)) return 0;
        return node.results.filter(res => res && (res.type === 'image' || res.type === 'error')).length;
    }

    function canSplitPreviewNode(node) {
        return getSplitPreviewCandidateCount(node) > 1 && getSplitPreviewImageItems(node).length > 0;
    }

    async function splitPreviewNode(nodeId) {
        const owner = CanvasDocument.active;
        const node = owner.nodes.find(item => item.id === nodeId);
        const imageItems = getSplitPreviewImageItems(node);
        if (!node || !canSplitPreviewNode(node)) {
            showToast('当前预览节点没有可打散的成功图片结果');
            return [];
        }

        const sourceW = Number(node.width) || 380;
        const sourceH = Number(node.height) || 300;
        const itemW = Math.max(220, Math.min(sourceW, 420));
        const itemH = Math.max(220, Math.min(sourceH, 420));
        const gap = 8;
        const cols = imageItems.length <= 3 ? 1 : 2;
        const rows = Math.ceil(imageItems.length / cols);
        const totalH = rows * itemH + (rows - 1) * gap;
        const startX = (Number(node.x) || 0) + sourceW + 72;
        const startY = (Number(node.y) || 0) + (sourceH - totalH) / 2;
        const sourceKeys = imageItems.map(({ res }) => [res.imageRef, res.originalUrl, res.fullImage, res.url]);
        const preparedItems = await Promise.all(imageItems.map(async item => ({
            ...item,
            res: await preparePreviewResultForSplit(item.res)
        })));

        // 异步准备期间可能切页、删除来源或替换同一格的图片。
        if (!canvasTabs.isOpen(owner) || !owner.owns(node) ||
            imageItems.some(({ index, res }, i) => node.results?.[index] !== res ||
                [res.imageRef, res.originalUrl, res.fullImage, res.url].some((value, j) => value !== sourceKeys[i][j]))) return [];
        const nodes = preparedItems.map((item, idx) => {
            const col = idx % cols;
            const row = Math.floor(idx / cols);
            return buildCanvasNode({
                x: startX + col * (itemW + gap),
                y: startY + row * (itemH + gap),
                title: `${node.title || '预览'} ${item.index + 1}`,
                type: 'preview',
                results: [item.res],
                previewMode: 'grid',
                activePreviewIndex: 0,
                width: itemW,
                height: itemH,
                fromAutoChain: true,
                deferRender: true
            });
        });
        const newNodeIds = nodes.map(item => item.id);

        if (newNodeIds.length > 0) {
            insertCanvasGraph(nodes, [], { graph: owner });
            canvasTabs.recordChange(owner, { changedNodeIds: newNodeIds, label: '打散预览' });
            if (owner !== CanvasDocument.active) return newNodeIds;
            state.selectedNodes.clear();
            newNodeIds.forEach(id => state.selectedNodes.add(id));
            markNodesDirtyByIds(newNodeIds);
            renderNodes();
            renderEdges();
            updateAlignPanelVisibility();
            showToast(`已打散为 ${newNodeIds.length} 个单图预览节点`);
        }

        return newNodeIds;
    }

    window.canSplitPreviewNode = canSplitPreviewNode;
    window.splitPreviewNode = splitPreviewNode;
})();
