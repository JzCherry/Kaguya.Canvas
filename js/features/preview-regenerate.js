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

    function parentAI(tab, previewNode) {
        if (previewNode?.type !== 'preview' || !tab.owns(previewNode)) return null;
        for (const edge of tab.edges) {
            if (edge.target !== previewNode.id) continue;
            const source = tab.findNode(edge.source);
            if (source?.type === 'ai') return source;
        }
        return null;
    }

    function getPreviewParentAIInfo(previewNodeId) {
        const tab = CanvasDocument.active;
        const previewNode = tab.findNode(previewNodeId);
        const aiNode = parentAI(tab, previewNode);
        if (!aiNode) return null;
        const targets = generationPreviews.linkedPreviews(tab, aiNode.id);
        return { previewNode, aiNode, previewIndex: Math.max(0, targets.indexOf(previewNode)) };
    }

    function canRegeneratePreviewNode(nodeOrId) {
        const tab = CanvasDocument.active;
        return !!parentAI(tab, typeof nodeOrId === 'string' ? tab.findNode(nodeOrId) : nodeOrId);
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
        selectPreviewOutputs([{ node: info.previewNode, index: replaceResultIndex }], { focus: false, refresh: false });
        const task = startCanvasNodeTask(info.aiNode.id, {
            targetPreviewId: info.previewNode.id,
            targetTaskIndex: info.previewIndex,
            imageCountOverride: 1,
            replaceResultIndex,
            forceNewPreviews: false,
            historyBatchId: options.historyBatchId,
            historyBatchIndex: options.historyBatchIndex,
            historyBatchCount: options.historyBatchCount
        });
        options.starts?.push(task.started);
        return true;
    }

    function regenerateAllPreviewNode(previewNodeId, starts = null) {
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
        const attempts = retryItems.map((item, itemIdx) => {
            return startCanvasNodeTask(info.aiNode.id, {
                targetPreviewId: info.previewNode.id,
                targetTaskIndex: info.previewIndex,
                imageCountOverride: 1,
                replaceResultIndex: item.index,
                forceNewPreviews: false,
                historyBatchId: sharedBatchId,
                historyBatchIndex: itemIdx + 1,
                historyBatchCount: retryItems.length
            }).started;
        });
        if (starts) starts.push(...attempts);
        else Promise.all(attempts).then(results => {
            const count = results.filter(Boolean).length;
            if (count) showToast(`已开始重试 ${count} 个结果`);
        });
        return true;
    }

    window.canRegeneratePreviewNode = canRegeneratePreviewNode;
    window.regeneratePreviewNode = regeneratePreviewNode;
    window.regenerateAllPreviewNode = regenerateAllPreviewNode;
})();
