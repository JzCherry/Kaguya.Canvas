// === 预览节点再次生成 ===
(function() {
    function getPreviewItemsForRegenerate(node) {
        if (!node) return [];
        if (!Array.isArray(node.results) || node.results.length === 0) {
            return Array.isArray(node.errorMessages) && node.errorMessages.length > 0
                ? [{ res: { type: 'error' }, index: 0 }]
                : [];
        }
        return node.results
            .map((res, index) => ({ res, index }))
            .filter(item => item.res && (item.res.type === 'image' || item.res.type === 'error'));
    }

    function getPreviewParentAIInfo(previewNodeId) {
        const previewNode = state.nodes.find(node => node.id === previewNodeId && node.type === 'preview');
        if (!previewNode) return null;

        const parentEdge = state.edges
            .filter(edge => edge.target === previewNodeId)
            .map(edge => ({ edge, source: state.nodes.find(node => node.id === edge.source) }))
            .find(item => item.source && item.source.type === 'ai');
        if (!parentEdge) return null;

        const linkedPreviews = state.edges
            .filter(edge => edge.source === parentEdge.source.id)
            .map(edge => state.nodes.find(node => node.id === edge.target && node.type === 'preview'))
            .filter(Boolean)
            .sort((a, b) => {
                const diffY = (Number(a.y) || 0) - (Number(b.y) || 0);
                if (Math.abs(diffY) > 5) return diffY;
                return (Number(a.x) || 0) - (Number(b.x) || 0);
            });

        return {
            previewNode,
            aiNode: parentEdge.source,
            previewIndex: Math.max(0, linkedPreviews.findIndex(node => node.id === previewNodeId))
        };
    }

    function canRegeneratePreviewNode(nodeOrId) {
        const nodeId = typeof nodeOrId === 'string' ? nodeOrId : nodeOrId?.id;
        return !!getPreviewParentAIInfo(nodeId);
    }

    function getFallbackPreviewResultIndex(node) {
        const retryItems = getPreviewItemsForRegenerate(node);
        if (retryItems.some(item => item.index === node.activePreviewIndex)) return node.activePreviewIndex;
        if (retryItems.length > 0) return retryItems[0].index;
        return 0;
    }

    function normalizePreviewResultIndex(node, value) {
        const parsedIndex = parseInt(value, 10);
        if (Number.isInteger(parsedIndex) && parsedIndex >= 0) return parsedIndex;
        return getFallbackPreviewResultIndex(node);
    }

    function regeneratePreviewNode(previewNodeId, options = {}) {
        const info = getPreviewParentAIInfo(previewNodeId);
        if (!info) {
            showToast('当前预览节点没有连接上级绘图节点');
            return false;
        }
        if (typeof generateAIImage !== 'function') {
            showToast('绘图服务尚未加载完成');
            return false;
        }

        const replaceResultIndex = normalizePreviewResultIndex(info.previewNode, options.replaceResultIndex);
        info.previewNode.activePreviewIndex = replaceResultIndex;
        generateAIImage(info.aiNode.id, {
            targetPreviewId: info.previewNode.id,
            targetTaskIndex: info.previewIndex,
            imageCountOverride: 1,
            replaceResultIndex,
            forceNewPreviews: false,
            historyBatchId: options.historyBatchId,
            historyBatchIndex: options.historyBatchIndex,
            historyBatchCount: options.historyBatchCount
        });
        return true;
    }

    function regenerateAllPreviewNode(previewNodeId) {
        const info = getPreviewParentAIInfo(previewNodeId);
        if (!info) {
            showToast('当前预览节点没有连接上级绘图节点');
            return false;
        }
        if (typeof generateAIImage !== 'function') {
            showToast('绘图服务尚未加载完成');
            return false;
        }
        const retryItems = getPreviewItemsForRegenerate(info.previewNode);
        if (retryItems.length === 0) {
            showToast('当前预览节点没有可重试的图片');
            return false;
        }
        // 同一预览节点内的多个图选择全部重试时，共享同一个历史记录 batchId，在历史记录中合并显示
        const sharedBatchId = 'hist_batch_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
        retryItems.forEach((item, itemIdx) => {
            generateAIImage(info.aiNode.id, {
                targetPreviewId: info.previewNode.id,
                targetTaskIndex: info.previewIndex,
                imageCountOverride: 1,
                replaceResultIndex: item.index,
                forceNewPreviews: false,
                historyBatchId: sharedBatchId,
                historyBatchIndex: itemIdx + 1,
                historyBatchCount: retryItems.length
            });
        });
        showToast(`已开始重试 ${retryItems.length} 个结果`);
        return true;
    }

    window.canRegeneratePreviewNode = canRegeneratePreviewNode;
    window.regeneratePreviewNode = regeneratePreviewNode;
    window.regenerateAllPreviewNode = regenerateAllPreviewNode;
})();
