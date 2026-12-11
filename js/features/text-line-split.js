// === 文本节点按行拆分 ===
(function initTextLineSplitFeature() {
    function getTextLines(content) {
        return String(content || '')
            .replace(/\r\n?/g, '\n')
            .split('\n')
            .map(line => line.trim())
            .filter(Boolean);
    }

    function makeTextNodeId() {
        return 'node_' + Math.random().toString(36).substr(2, 9);
    }

    function getEdgeKey(edge) {
        return [
            edge.source || '',
            edge.target || '',
            edge.sourcePort || 'output',
            edge.targetPort || 'input'
        ].join('::');
    }

    function buildSplitEdges(originalNodeId, nextNodes) {
        const splitNodeIds = nextNodes.map(item => item.id);
        const relatedEdges = state.edges.filter(edge => edge.source === originalNodeId || edge.target === originalNodeId);
        const existingKeys = new Set(state.edges.map(getEdgeKey));
        const createdEdges = [];

        relatedEdges.forEach(edge => {
            splitNodeIds.forEach(splitNodeId => {
                const nextEdge = {
                    ...edge,
                    source: edge.source === originalNodeId ? splitNodeId : edge.source,
                    target: edge.target === originalNodeId ? splitNodeId : edge.target
                };
                const key = getEdgeKey(nextEdge);
                if (existingKeys.has(key)) return;
                existingKeys.add(key);
                createdEdges.push(nextEdge);
            });
        });

        return createdEdges;
    }

    function buildSplitNodeSizes(lines, fallbackWidth, fallbackHeight) {
        if (typeof computeAutoTextNodeSize === 'function') {
            const idealSizes = lines.map(line => computeAutoTextNodeSize(line));
            const unifiedWidth = Math.max(...idealSizes.map(item => item.width));
            return lines.map((line, index) => ({
                width: unifiedWidth,
                height: typeof computeAutoTextNodeHeight === 'function'
                    ? computeAutoTextNodeHeight(line, unifiedWidth)
                    : idealSizes[index].height
            }));
        }
        const safeWidth = Math.max(240, Math.min(fallbackWidth || 300, 920));
        const safeHeight = Math.max(160, Math.min(fallbackHeight || 200, 720));
        return lines.map(() => ({ width: safeWidth, height: safeHeight }));
    }

    function splitTextNodeByLines(nodeId) {
        const node = state.nodes.find(item => item.id === nodeId && item.type === 'text');
        if (!node) return;
        const lines = getTextLines(node.content || '');
        if (lines.length <= 1) {
            showToast('至少需要两行文字才能拆分');
            return;
        }

        const originalHeight = Number(node.height) || 150;
        const originalWidth = Number(node.width) || 300;
        const originalX = Number(node.x) || 0;
        const originalY = Number(node.y) || 0;
        const nodeGapY = 22;
        const nextNodes = [];
        const lineSizes = buildSplitNodeSizes(lines, originalWidth, originalHeight);
        const firstSize = lineSizes[0];
        node.content = lines[0];
        node.placeholder = node.placeholder || '';
        node.width = firstSize.width;
        node.height = firstSize.height;

        let currentY = originalY + firstSize.height + nodeGapY;
        lines.slice(1).forEach((line, index) => {
            const itemSize = lineSizes[index + 1];
            nextNodes.push({
                ...node,
                id: makeTextNodeId(),
                x: originalX,
                y: currentY,
                content: line,
                width: itemSize.width,
                height: itemSize.height,
                debugNode: false,
                debugFilename: ''
            });
            currentY += itemSize.height + nodeGapY;
        });

        state.nodes.push(...nextNodes);
        state.edges.push(...buildSplitEdges(node.id, nextNodes));
        state.selectedNodes.clear();
        state.selectedNodes.add(node.id);
        nextNodes.forEach(item => state.selectedNodes.add(item.id));
        markNodesDirtyByIds([node.id, ...nextNodes.map(item => item.id)]);
        renderNodes();
        renderEdges();
        updateAlignPanelVisibility();
        recordHistory({
            changedNodeIds: [node.id, ...nextNodes.map(item => item.id)],
            topologyChanged: true,
            label: `文本节点行拆分为 ${lines.length} 个节点`
        });
        showToast(`已拆分为 ${lines.length} 个文本节点，连线已同步复制`);
    }

    document.addEventListener('mousedown', event => {
        if (event.target.closest('.text-line-split-btn')) {
            event.preventDefault();
            event.stopPropagation();
        }
    }, true);

    document.addEventListener('click', event => {
        const btn = event.target.closest('.text-line-split-btn');
        if (!btn) return;
        event.preventDefault();
        event.stopPropagation();
        const nodeEl = btn.closest('.node');
        splitTextNodeByLines(nodeEl?.id || '');
    }, true);

    window.splitTextNodeByLines = splitTextNodeByLines;
})();
