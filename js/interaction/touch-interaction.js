(function() {
    // Detect mobile device
    const isMobileDevice = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
        || (window.matchMedia && window.matchMedia("(max-width: 768px)").matches && ('ontouchstart' in window || navigator.maxTouchPoints > 0));

    if (!isMobileDevice) return;

    // Apply mobile configurations
    document.addEventListener('DOMContentLoaded', () => {
        document.body.classList.add('touch-mode');
        
        // Prevent default zoom & scaling at the HTML/viewport level
        const meta = document.querySelector('meta[name="viewport"]');
        if (meta) {
            meta.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
        }

        // Setup touch events
        initTouchListeners();
    });

    // Inject touch-optimized styles
    const styles = `
        body.touch-mode {
            overflow: hidden !important;
            touch-action: none !important;
            user-select: none !important;
            -webkit-user-select: none !important;
        }
        body.touch-mode input,
        body.touch-mode textarea,
        body.touch-mode select,
        body.touch-mode [contenteditable="true"],
        body.touch-mode .sidebar-list,
        body.touch-mode .hist-error {
            touch-action: auto !important;
            user-select: text !important;
            -webkit-user-select: text !important;
        }
        /* Connection ports touch optimization */
        body.touch-mode .port {
            width: 14px !important;
            height: 14px !important;
            border-radius: 50% !important;
        }
        body.touch-mode .port::after {
            content: '' !important;
            position: absolute !important;
            top: -15px !important;
            left: -15px !important;
            right: -15px !important;
            bottom: -15px !important;
            z-index: 10 !important;
        }
        /* Resize handles touch optimization */
        body.touch-mode .node-resize-handle {
            width: 22px !important;
            height: 22px !important;
        }
        body.touch-mode .node-resize-handle::after {
            content: '' !important;
            position: absolute !important;
            inset: -8px !important;
            z-index: 10 !important;
        }
        /* Dock and controls touch optimization */
        body.touch-mode #dock-bar {
            height: 48px !important;
            padding: 6px 10px !important;
            bottom: 15px !important;
            right: 15px !important;
        }
        body.touch-mode .dock-btn {
            padding: 0 14px !important;
            font-size: 14px !important;
        }
        body.touch-mode .menu-item {
            padding: 12px 18px !important;
            font-size: 15px !important;
        }
        /* Scrollable areas in touch mode */
        body.touch-mode .sidebar-list {
            overflow-y: auto !important;
            -webkit-overflow-scrolling: touch !important;
        }
    `;

    const styleEl = document.createElement('style');
    styleEl.innerHTML = styles;
    document.head.appendChild(styleEl);

    let lastTapTime = 0;

    function initTouchListeners() {
        const targetContainer = window.container || document.getElementById('canvas-container');
        if (!targetContainer) return;

        targetContainer.addEventListener('touchstart', onTouchStart, { passive: false });
        window.addEventListener('touchmove', onTouchMove, { passive: false });
        window.addEventListener('touchend', onTouchEnd, { passive: false });
        window.addEventListener('touchcancel', onTouchEnd, { passive: false });
    }

    function onTouchStart(e) {
        const touch = e.touches[0];
        if (!touch) return;

        const target = touch.target;

        // Close dropdowns, context menus and align panel when tapping outside
        if (!target.closest('.model-selector') && !target.closest('.ms-dropdown')) {
            document.querySelectorAll('.ms-dropdown.show').forEach(el => {
                el.classList.remove('show');
                el.closest('.node')?.classList.remove('model-dropdown-open');
            });
        }
        if (!target.closest('#context-menu') && !target.closest('#img-context-menu')) {
            if (typeof window.hideMenu === 'function') window.hideMenu();
            if (typeof window.hideImgMenu === 'function') window.hideImgMenu();
        }
        if (!target.closest('#align-panel')) {
            if (window.alignPanel) window.alignPanel.style.display = 'none';
        }

        // Ignore typing, form controls, links and custom interactive elements inside nodes
        const isInteractive = target.closest('button') || 
            target.closest('select') || 
            target.closest('input') || 
            target.closest('textarea') || 
            target.closest('a') ||
            target.isContentEditable || 
            target.closest('[contenteditable="true"]') ||
            target.closest('.model-selector') ||
            target.closest('.ms-dropdown') ||
            target.closest('.ms-trigger') ||
            target.closest('.ms-item') ||
            target.closest('.ms-fav-btn') ||
            target.closest('.ref-img-item') ||
            target.closest('.ref-img-badge') ||
            target.closest('.btn') ||
            target.closest('.option-btn') ||
            target.closest('.action-btn');

        if (isInteractive) {
            return;
        }

        const isBlankCanvas = target === window.container || target === window.viewport || target === window.edgesLayer;

        // Double tap on blank canvas to trigger context menu
        if (isBlankCanvas && e.touches.length === 1) {
            const now = Date.now();
            if (now - lastTapTime < 300) {
                e.preventDefault();
                const wc = window.screenToWorld(touch.clientX, touch.clientY);
                window.showMenu(touch.clientX, touch.clientY, wc.x, wc.y);
                return;
            }
            lastTapTime = now;
        }

        // 2-Finger Pinch Zoom & Pan
        if (e.touches.length === 2) {
            e.preventDefault();
            const touch1 = e.touches[0];
            const touch2 = e.touches[1];
            const dist = Math.hypot(touch1.clientX - touch2.clientX, touch1.clientY - touch2.clientY);
            const centerX = (touch1.clientX + touch2.clientX) / 2;
            const centerY = (touch1.clientY + touch2.clientY) / 2;

            state.interaction.mode = 'pinching';
            state.interaction.pinchStartDist = dist;
            state.interaction.pinchStartZoom = state.zoom;
            state.interaction.pinchStartPanX = state.panX;
            state.interaction.pinchStartPanY = state.panY;
            state.interaction.pinchStartCenter = { x: centerX, y: centerY };
            return;
        }

        // 1-Finger Gestures
        if (e.touches.length === 1) {
            const portEl = target.closest('.port');
            const resizeHandle = target.closest('.node-resize-handle');
            const nodeEl = target.closest('.node');

            if (resizeHandle) {
                e.preventDefault();
                const node = state.nodes.find(n => n.id === nodeEl.id);
                if (node) {
                    const dir = resizeHandle.dataset.resizeDirection || 'se';
                    window.prepareResizeInteraction(node, nodeEl, dir, touch.clientX, touch.clientY);
                }
            } else if (portEl) {
                e.preventDefault();
                state.interaction.mode = 'drawing_edge';
                state.interaction.tempEdgeStartId = portEl.dataset.nodeid;
                state.interaction.tempEdgeStartPort = portEl.dataset.type;
            } else if (nodeEl) {
                e.preventDefault();
                const node = state.nodes.find(n => n.id === nodeEl.id);
                if (node) {
                    // Update selection
                    if (!state.selectedNodes.has(node.id)) {
                        state.selectedNodes.clear();
                        state.selectedNodes.add(node.id);
                        window.refreshNodeSelectionClasses();
                        window.updateAlignPanelVisibility();
                    }

                    state.interaction.mode = 'dragging_node';
                    state.interaction.dragStartX = touch.clientX;
                    state.interaction.dragStartY = touch.clientY;
                    state.interaction.moved = false;
                    window.prepareDraggedNodeItems();

                    const selectedBounds = Array.from(state.selectedNodes).map(id => window.getNodeBounds(id));
                    if (selectedBounds.length > 0) {
                        const minX = Math.min(...selectedBounds.map(b => b.x));
                        const minY = Math.min(...selectedBounds.map(b => b.y));
                        const maxX = Math.max(...selectedBounds.map(b => b.right));
                        const maxY = Math.max(...selectedBounds.map(b => b.bottom));
                        state.interaction.dragSelectionBounds = window.buildBoundsRect(minX, minY, maxX - minX, maxY - minY);
                    } else {
                        state.interaction.dragSelectionBounds = null;
                    }
                }
            } else if (isBlankCanvas) {
                e.preventDefault();
                state.interaction.mode = 'panning';
                state.interaction.panStartX = state.panX;
                state.interaction.panStartY = state.panY;
                state.interaction.startX = touch.clientX;
                state.interaction.startY = touch.clientY;
                state.interaction.moved = false;
                state.interaction.panningMoved = false;
            }
        }
    }

    function onTouchMove(e) {
        if (state.interaction.mode === 'idle') return;

        // 2-Finger Pinch Zoom & Pan
        if (state.interaction.mode === 'pinching' && e.touches.length === 2) {
            e.preventDefault();
            const touch1 = e.touches[0];
            const touch2 = e.touches[1];
            const dist = Math.hypot(touch1.clientX - touch2.clientX, touch1.clientY - touch2.clientY);
            const centerX = (touch1.clientX + touch2.clientX) / 2;
            const centerY = (touch1.clientY + touch2.clientY) / 2;

            const startDist = Number(state.interaction.pinchStartDist) || 0;
            const startZoom = Number(state.interaction.pinchStartZoom) || state.zoom || 1;
            if (startDist <= 1e-3 || startZoom <= 0) return;

            let newZoom = startZoom * (dist / startDist);
            if (!Number.isFinite(newZoom)) return;
            const CANVAS_MIN_ZOOM = window.CANVAS_MIN_ZOOM || 0.03;
            const CANVAS_MAX_ZOOM = window.CANVAS_MAX_ZOOM || 3;
            newZoom = Math.max(CANVAS_MIN_ZOOM, Math.min(newZoom, CANVAS_MAX_ZOOM));

            const worldX = (state.interaction.pinchStartCenter.x - state.interaction.pinchStartPanX) / startZoom;
            const worldY = (state.interaction.pinchStartCenter.y - state.interaction.pinchStartPanY) / startZoom;

            state.panX = centerX - worldX * newZoom;
            state.panY = centerY - worldY * newZoom;
            state.zoom = newZoom;

            if (window.viewport && !window.viewport.classList.contains('is-zooming')) {
                window.viewport.classList.add('is-zooming');
            }
            document.body.classList.add('canvas-is-zooming');
            window.enableViewportGpuComposite?.();
            window.stepZoomLodIfNeeded?.(newZoom);
            window.renderViewport({ skipMaintenance: true, isZooming: true });
            window.scheduleNavigatorViewportUpdate?.({ allowOutOfBounds: true, useCachedLayout: false });
            if (state.edges.length) window.scheduleRenderEdges();
            if (typeof window.scheduleWheelZoomMaintenanceFlush === 'function') {
                window.scheduleWheelZoomMaintenanceFlush();
            } else {
                window.updateNavigator?.();
                window.updateAlignPanelVisibility?.();
            }
            return;
        }

        // 1-Finger Drag Operations
        if (e.touches.length === 1) {
            const touch = e.touches[0];
            if (['resizing', 'dragging_node', 'drawing_edge', 'panning'].includes(state.interaction.mode)) {
                e.preventDefault();
                if (typeof window.processCanvasPointerMove === 'function') {
                    window.processCanvasPointerMove({
                        clientX: touch.clientX,
                        clientY: touch.clientY
                    });
                }
            }
        }
    }

    function onTouchEnd(e) {
        if (state.interaction.mode === 'pinching') {
            state.interaction.mode = 'idle';
            // 与滚轮缩放收尾保持一致：清除 is-zooming 态、同步 --zoom-scale 并触发重栅格化，
            // 否则双指缩放结束后视口会停留在低清渲染状态
            if (typeof window.scheduleWheelZoomMaintenanceFlush === 'function') {
                window.scheduleWheelZoomMaintenanceFlush();
            } else {
                document.body.classList.remove('canvas-is-zooming');
                if (window.viewport) {
                    window.viewport.classList.remove('is-zooming');
                    window.triggerViewportReRasterize?.();
                }
                window.syncSelectedNodesZoomScale?.(Math.max(Number(state.zoom) || 1, 0.0001));
                window.updateNavigator?.();
                window.flushGenerationTickIfNeeded?.();
            }
            return;
        }

        if (state.interaction.mode === 'idle') return;

        const touch = e.changedTouches ? e.changedTouches[0] : null;
        if (touch) {
            e.preventDefault();
            // Find the element under the release touch coordinate to process the drop target
            const dropTarget = (typeof document.elementFromPoint === 'function' && typeof touch.clientX === 'number')
                ? (document.elementFromPoint(touch.clientX, touch.clientY) || document.body)
                : document.body;
            const fakeMouseUp = new MouseEvent('mouseup', {
                bubbles: true,
                cancelable: true,
                clientX: touch.clientX,
                clientY: touch.clientY,
                button: 0,
                buttons: 0
            });
            if (dropTarget && typeof dropTarget.dispatchEvent === 'function') {
                dropTarget.dispatchEvent(fakeMouseUp);
            }
            if (state.interaction.mode !== 'idle') {
                if (typeof resetCanvasInteractionState === 'function') {
                    resetCanvasInteractionState();
                } else {
                    state.interaction.mode = 'idle';
                }
            }
        } else {
            if (typeof resetCanvasInteractionState === 'function') {
                resetCanvasInteractionState();
            } else {
                state.interaction.mode = 'idle';
            }
        }
    }
})();
