// === 3D 空间机位与视角控制器 (Camera Angle Node) ===

(function() {
    'use strict';

    // 常用机位预设
    const CAMERA_PRESETS = [
        { id: 'front', label: '正视 0°', yaw: 0, pitch: 0, roll: 0, desc: '正面平视' },
        { id: 'iso_front', label: '45°侧微俯', yaw: 45, pitch: 28, roll: 0, desc: '经典侧俯视展示' },
        { id: 'side_right', label: '正侧 90°', yaw: 90, pitch: 0, roll: 0, desc: '正侧面平视' },
        { id: 'iso_back', label: '后侧 135°', yaw: 135, pitch: 20, roll: 0, desc: '后侧方微俯' },
        { id: 'back', label: '正背面 180°', yaw: 180, pitch: 0, roll: 0, desc: '正背面' },
        { id: 'top_down', label: '垂直顶视 90°', yaw: 0, pitch: 85, roll: 0, desc: '纯俯瞰鸟瞰' },
        { id: 'hero_low', label: '微仰拍 -18°', yaw: 25, pitch: -18, roll: 0, desc: '英雄视角仰拍' },
        { id: 'dutch_angle', label: '动态倾斜角', yaw: 35, pitch: 15, roll: 18, desc: '荷兰角倾斜' }
    ];

    // 景别距离
    const CAMERA_DISTANCES = [
        { id: 'macro', label: '微距特写', desc: '微观材质与工艺' },
        { id: 'close', label: '近景特写', desc: '主体核心轮廓' },
        { id: 'medium', label: '中景单体', desc: '主体完整适中' },
        { id: 'full', label: '全景全身', desc: '完整全貌空间' },
        { id: 'wide', label: '广角远景', desc: '广阔环境纵深' }
    ];

    // 镜头焦段
    const CAMERA_FOCALS = [
        { id: 'wide', label: '广角 (24mm)', desc: '透视拉伸' },
        { id: 'standard', label: '标准 (50mm)', desc: '真实自然' },
        { id: 'tele', label: '长焦 (100mm)', desc: '背景压缩' }
    ];

    // 题材增强模式
    const CAMERA_TARGET_MODES = [
        { id: 'universal', label: '纯机位 (通用)', desc: '纯摄影机位，不限题材' },
        { id: 'product', label: '产品/静物', desc: '商业静物布光与质感' },
        { id: 'character', label: '人物/角色', desc: '人像视线与姿态' },
        { id: 'scene', label: '场景/空间', desc: '空间层次与环境' }
    ];

    const CAMERA_PASSTHROUGH_STORAGE_KEY = 'kaguya.camera.passthroughRef';

    function getCameraPassthroughMemory() {
        try {
            return localStorage.getItem(CAMERA_PASSTHROUGH_STORAGE_KEY) !== 'false';
        } catch (e) {
            return true;
        }
    }

    function setCameraPassthroughMemory(val) {
        try {
            localStorage.setItem(CAMERA_PASSTHROUGH_STORAGE_KEY, String(!!val));
        } catch (e) {}
    }

    // 格式化规范化角度
    function normalizeAngle360(deg) {
        let val = Number(deg) || 0;
        val = val % 360;
        if (val < 0) val += 360;
        return Math.round(val);
    }

    function clampPitch(deg) {
        const val = Number(deg) || 0;
        return Math.max(-85, Math.min(85, Math.round(val)));
    }

    function clampRoll(deg) {
        const val = Number(deg) || 0;
        return Math.max(-45, Math.min(45, Math.round(val)));
    }

    // 获取上游输入图片（若有连线）
    function getCameraNodeInputImage(node) {
        if (!node || !window.state) return null;
        const inEdges = state.edges.filter(e => e.target === node.id);
        for (const edge of inEdges) {
            const src = state.nodes.find(n => n.id === edge.source);
            if (!src) continue;
            if (src.type === 'image' || src.type === 'sketch') {
                const url = typeof getNodeOutputImageUrl === 'function' ? getNodeOutputImageUrl(src) : (src.fullImage || src.content || src.thumb);
                if (url) return url;
            }
            if (src.type === 'preview' && Array.isArray(src.results)) {
                const item = src.results.find(r => r && r.type === 'image' && (r.url || r.thumb));
                if (item) return item.url || item.thumb;
            }
            if (src.type === 'crop' && (src.cropResultUrl || src.fullImage || src.content)) {
                return src.cropResultUrl || src.fullImage || src.content;
            }
            if (src.type === 'imageProcessor' && (src.processedUrl || src.fullImage || src.thumb)) {
                return src.processedUrl || src.fullImage || src.thumb;
            }
        }
        return null;
    }

    // 核心：生成中文高质量机位与摄影构图提示词
    function generateCameraPrompt(node) {
        if (!node) return '';
        const yaw = normalizeAngle360(node.yaw != null ? node.yaw : 45);
        const pitch = clampPitch(node.pitch != null ? node.pitch : 28);
        const roll = clampRoll(node.roll != null ? node.roll : 0);
        const distance = node.distance || 'medium';
        const focal = node.focalLength || 'standard';
        const mode = node.targetMode || 'universal';
        const quality = node.lightingQuality !== false;

        const parts = [];

        // 1. 水平方位与透视描述
        let yawDesc = '';
        if ((yaw >= 345 && yaw <= 360) || (yaw >= 0 && yaw <= 15)) {
            yawDesc = '正前方正视视角，对称正面机位';
        } else if (yaw > 15 && yaw < 75) {
            yawDesc = `${yaw}度斜侧前方等轴透视视角，微侧方3/4构图`;
        } else if (yaw >= 75 && yaw <= 105) {
            yawDesc = '90度正侧面机位，正侧方侧视视角';
        } else if (yaw > 105 && yaw < 165) {
            yawDesc = `${yaw}度后侧方3/4透视视角，斜后方观察机位`;
        } else if (yaw >= 165 && yaw <= 195) {
            yawDesc = '180度正后方背面视角，背影平视机位';
        } else if (yaw > 195 && yaw < 255) {
            yawDesc = `${360 - yaw}度左后侧方3/4透视视角，斜后侧机位`;
        } else if (yaw >= 255 && yaw <= 285) {
            yawDesc = '左侧面90度正侧视机位';
        } else {
            yawDesc = `${360 - yaw}度左前侧方45度斜侧透视视角，前侧方3/4机位`;
        }
        parts.push(yawDesc);

        // 2. 垂直高低机位与俯仰视角
        let pitchDesc = '';
        if (pitch >= 70) {
            pitchDesc = '90度正上方垂直顶视鸟瞰视角，纯俯瞰平视排布';
        } else if (pitch >= 20) {
            pitchDesc = `${pitch}度微高机位微俯拍视角，俯视呈现主体顶部轮廓与纵深层次`;
        } else if (pitch >= -10 && pitch < 20) {
            pitchDesc = '平视眼平机位，自然视平线水平构图';
        } else if (pitch >= -45 && pitch < -10) {
            pitchDesc = `${Math.abs(pitch)}度低机位微仰拍视角，自下而上仰望构图，展现稳重与立体气场`;
        } else {
            pitchDesc = `${Math.abs(pitch)}度极低机位垂直仰拍视角，虫视仰拍，极具视觉冲击力与张力`;
        }
        parts.push(pitchDesc);

        // 3. 镜头滚转/倾斜角 (Roll)
        if (Math.abs(roll) >= 6) {
            parts.push(`荷兰角${Math.abs(roll)}度微倾斜动态构图，对角线视觉张力`);
        }

        // 4. 景别距离
        const distMap = {
            macro: '局部微距特写机位，极致浅景深浅焦拍摄，背景自然柔和虚化奶油般散景，清晰展现微观细节与细腻肌理',
            close: '近景特写景别构图，突出主体核心轮廓与精致细节，景深层次分明',
            medium: '中景单体居中构图，比例均衡舒适，主体轮廓完整清晰',
            full: '全景全身完整构图，清晰呈现主体全貌形态与周围空间关系',
            wide: '超广角远景大景深构图，展现开阔大场景与纵深空间感'
        };
        if (distMap[distance]) parts.push(distMap[distance]);

        // 5. 镜头焦段与透视感
        const focalMap = {
            wide: '24mm广角镜头透视，透视拉伸感强，画面富有动态冲击力',
            standard: '50mm标准镜头焦段，真实自然的空间透视，无畸变',
            tele: '100mm长焦镜头空间压缩感，背景柔美虚化，空间关系紧凑平整'
        };
        if (focalMap[focal]) parts.push(focalMap[focal]);

        // 6. 题材模式增强
        if (mode === 'product') {
            parts.push('专业商业静物产品摄影，柔和漫反射工作室布光，细腻真实的材质肌理与表面反射，自然的落地柔和接触阴影');
        } else if (mode === 'character') {
            parts.push('大师级人像写真摄影，生动自然的眼神视线，柔和的面部与服饰轮廓光，细腻的肤质与发丝细节');
        } else if (mode === 'scene') {
            parts.push('大师级室内与空间建筑摄影，丰富的光影空间层次与自然漫射光，纵深感鲜明，优雅从容的氛围感');
        }

        // 7. 画质与光影修饰
        if (quality) {
            parts.push('8k分辨率，顶级商业摄影画质，精致的光影层次与明暗过渡，Octane渲染级光影，清晰锐利的轮廓边缘');
        }

        return parts.filter(Boolean).join('，');
    }

    // 构建机位节点的 Inner HTML
    function buildCameraNodeContent(node) {
        if (!node) return '';
        const yaw = normalizeAngle360(node.yaw != null ? node.yaw : 45);
        const pitch = clampPitch(node.pitch != null ? node.pitch : 28);
        const roll = clampRoll(node.roll != null ? node.roll : 0);
        const distance = node.distance || 'medium';
        const focal = node.focalLength || 'standard';
        const mode = node.targetMode || 'universal';
        const quality = node.lightingQuality !== false;
        const passthrough = node.passthroughReferenceImage != null
            ? !!node.passthroughReferenceImage
            : getCameraPassthroughMemory();
        node.passthroughReferenceImage = passthrough;

        const generatedPrompt = generateCameraPrompt(node);
        node.generatedPrompt = generatedPrompt;

        const inputImageUrl = getCameraNodeInputImage(node);

        // 3D 变换样式：rotateX(-pitch) rotateY(yaw) rotateZ(roll)
        const cubeTransform = `rotateX(${-pitch}deg) rotateY(${yaw}deg) rotateZ(${roll}deg)`;

        // 预设芯片 HTML
        const presetChipsHtml = CAMERA_PRESETS.map(p => {
            const isMatch = Math.abs(normalizeAngle360(node.yaw) - p.yaw) <= 10 && Math.abs(clampPitch(node.pitch) - p.pitch) <= 10;
            return `<button type="button" class="camera-preset-chip ${isMatch ? 'active' : ''}" data-camera-preset="${p.id}" title="${p.desc}">${p.label}</button>`;
        }).join('');

        // 景别选项 HTML
        const distanceOptionsHtml = CAMERA_DISTANCES.map(d => {
            const isSel = distance === d.id;
            return `<button type="button" class="camera-seg-btn ${isSel ? 'active' : ''}" data-camera-distance="${d.id}" title="${d.desc}">${d.label}</button>`;
        }).join('');

        // 焦段选项 HTML
        const focalOptionsHtml = CAMERA_FOCALS.map(f => {
            const isSel = focal === f.id;
            return `<button type="button" class="camera-seg-btn ${isSel ? 'active' : ''}" data-camera-focal="${f.id}" title="${f.desc}">${f.label}</button>`;
        }).join('');

        // 题材模式选项 HTML
        const modeOptionsHtml = CAMERA_TARGET_MODES.map(m => {
            const isSel = mode === m.id;
            return `<button type="button" class="camera-mode-chip ${isSel ? 'active' : ''}" data-camera-mode="${m.id}" title="${m.desc}">${m.label}</button>`;
        }).join('');

        return `
            <div class="camera-node-container" data-nodeid="${node.id}">
                <!-- 顶部：3D 空间交互转盘视口 -->
                <div class="camera-viewport-card" data-camera-viewport="${node.id}" title="按住左键拖拽旋转空间角度，Shift+拖拽调节倾斜角">
                    <div class="camera-viewport-3d">
                        <div class="camera-stage" style="transform: ${cubeTransform};">
                            <!-- 3D 方位立方体 -->
                            <div class="camera-cube">
                                <div class="camera-face face-front">
                                    ${inputImageUrl ? `<img src="${inputImageUrl}" class="camera-ref-img" alt="前视参考" />` : ''}
                                    <span class="camera-face-tag">前 (0°)</span>
                                </div>
                                <div class="camera-face face-back">
                                    <span class="camera-face-tag">后 (180°)</span>
                                </div>
                                <div class="camera-face face-left">
                                    <span class="camera-face-tag">左 (270°)</span>
                                </div>
                                <div class="camera-face face-right">
                                    <span class="camera-face-tag">右 (90°)</span>
                                </div>
                                <div class="camera-face face-top">
                                    <span class="camera-face-tag">顶 (+90°)</span>
                                </div>
                                <div class="camera-face face-bottom">
                                    <span class="camera-face-tag">底 (-90°)</span>
                                </div>
                                <!-- 中心立柱与基底盘 -->
                                <div class="camera-grid-ring"></div>
                            </div>
                        </div>
                    </div>

                    <!-- 视口左上角状态与重置 -->
                    <div class="camera-viewport-overlay">
                        <div class="camera-angle-readout">
                            <span class="readout-item" title="水平偏航角 Yaw"><i class="readout-axis">Y</i> ${yaw}°</span>
                            <span class="readout-item" title="垂直俯仰角 Pitch"><i class="readout-axis">P</i> ${pitch}°</span>
                            ${Math.abs(roll) > 0 ? `<span class="readout-item" title="镜头滚转角 Roll"><i class="readout-axis">R</i> ${roll}°</span>` : ''}
                        </div>
                        <button type="button" class="camera-reset-btn" data-action="reset-camera" title="重置为默认45°侧微俯">
                            <svg viewBox="0 0 24 24" class="svg-icon"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
                        </button>
                    </div>
                </div>

                <!-- 8向常用机位一键秒切 -->
                <div class="camera-section">
                    <div class="camera-section-title">
                        <span>经典机位预设</span>
                    </div>
                    <div class="camera-presets-grid">
                        ${presetChipsHtml}
                    </div>
                </div>

                <!-- 景别与焦段选择 -->
                <div class="camera-section">
                    <div class="camera-section-row">
                        <div class="camera-row-item">
                            <div class="camera-section-title"><span>景别距离</span></div>
                            <div class="camera-segmented-group">
                                ${distanceOptionsHtml}
                            </div>
                        </div>
                    </div>
                    <div class="camera-section-row" style="margin-top: 6px;">
                        <div class="camera-row-item">
                            <div class="camera-section-title"><span>镜头焦段</span></div>
                            <div class="camera-segmented-group">
                                ${focalOptionsHtml}
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 题材模式与画质/参考图传递开关 -->
                <div class="camera-section">
                    <div class="camera-section-title">
                        <span>题材适配增强</span>
                    </div>
                    <div class="camera-mode-chips">
                        ${modeOptionsHtml}
                    </div>
                    <div class="camera-toggle-row">
                        <label class="camera-toggle-label" title="开启时下游绘图节点同时接收提示词与参考图，关闭时仅传递提示词">
                            <input type="checkbox" class="camera-passthrough-checkbox" ${passthrough ? 'checked' : ''} />
                            <span class="camera-toggle-text">连线传递输入参考图至下游</span>
                        </label>
                    </div>
                    <div class="camera-toggle-row">
                        <label class="camera-toggle-label">
                            <input type="checkbox" class="camera-quality-checkbox" ${quality ? 'checked' : ''} />
                            <span class="camera-toggle-text">附加 8K 商业摄影画质与 Octane 级光影修饰</span>
                        </label>
                    </div>
                </div>

                <!-- 提示词输出预览区 -->
                <div class="camera-prompt-card">
                    <div class="camera-prompt-header">
                        <span class="camera-prompt-title">生成的中文机位提示词</span>
                        <div class="camera-prompt-actions">
                            <button type="button" class="camera-copy-btn" data-action="copy-camera-prompt" title="复制提示词到剪贴板">
                                <svg viewBox="0 0 24 24" class="svg-icon-mini"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                                复制
                            </button>
                        </div>
                    </div>
                    <div class="camera-prompt-content" title="连线至下游绘图节点可自动注入生图">${escapeHtml(generatedPrompt)}</div>
                </div>
            </div>
        `;
    }

    // 绑定机位节点的 DOM 事件
    function bindCameraNodeEvents(nodeEl, node) {
        if (!nodeEl || !node) return;

        // 1. 3D 视口拖拽旋转与滚轮缩放
        const viewportEl = nodeEl.querySelector('.camera-viewport-card');
        if (viewportEl) {
            let isDragging = false;
            let startX = 0;
            let startY = 0;
            let initialYaw = 0;
            let initialPitch = 0;
            let initialRoll = 0;

            const onMouseDown = (e) => {
                // 如果点击的是重置按钮，不触发拖拽
                if (e.target.closest('.camera-reset-btn')) return;
                e.preventDefault();
                e.stopPropagation();

                isDragging = true;
                startX = e.clientX;
                startY = e.clientY;
                initialYaw = Number(node.yaw != null ? node.yaw : 45);
                initialPitch = Number(node.pitch != null ? node.pitch : 28);
                initialRoll = Number(node.roll != null ? node.roll : 0);

                viewportEl.classList.add('is-dragging');

                const onMouseMove = (moveEvent) => {
                    if (!isDragging) return;
                    moveEvent.preventDefault();
                    moveEvent.stopPropagation();

                    const dx = moveEvent.clientX - startX;
                    const dy = moveEvent.clientY - startY;

                    // 按住 Shift 时调节 Roll 倾斜角，否则调节 Yaw / Pitch
                    if (moveEvent.shiftKey) {
                        node.roll = clampRoll(initialRoll + dx * 0.4);
                    } else {
                        // 水平偏航角
                        node.yaw = normalizeAngle360(initialYaw + dx * 0.8);
                        // 垂直俯仰角 (已反转为顺手操作方向)
                        node.pitch = clampPitch(initialPitch + dy * 0.6);
                    }

                    // 实时原地更新 3D stage 与数字指示，避免每次 move 全量 DOM 重建导致闪烁
                    updateCameraNodeUIInPlace(nodeEl, node);
                };

                const onMouseUp = (upEvent) => {
                    if (!isDragging) return;
                    isDragging = false;
                    viewportEl.classList.remove('is-dragging');
                    window.removeEventListener('mousemove', onMouseMove, true);
                    window.removeEventListener('mouseup', onMouseUp, true);

                    // 记录历史并标记脏节点
                    if (typeof recordHistory === 'function') recordHistory();
                    if (typeof markNodeDirty === 'function') markNodeDirty(node.id);
                    if (typeof renderNodes === 'function') renderNodes();
                };

                window.addEventListener('mousemove', onMouseMove, true);
                window.addEventListener('mouseup', onMouseUp, true);
            };

            viewportEl.addEventListener('mousedown', onMouseDown);
        }

        // 2. 预设芯片点击
        nodeEl.querySelectorAll('[data-camera-preset]').forEach(btn => {
            btn.addEventListener('mousedown', e => e.stopPropagation());
            btn.addEventListener('click', e => {
                e.stopPropagation();
                const presetId = btn.dataset.cameraPreset;
                const preset = CAMERA_PRESETS.find(p => p.id === presetId);
                if (!preset) return;

                node.yaw = preset.yaw;
                node.pitch = preset.pitch;
                node.roll = preset.roll || 0;

                if (typeof markNodeDirty === 'function') markNodeDirty(node.id);
                if (typeof renderNodes === 'function') renderNodes();
                if (typeof recordHistory === 'function') recordHistory();
            });
        });

        // 3. 重置按钮点击
        const resetBtn = nodeEl.querySelector('[data-action="reset-camera"]');
        if (resetBtn) {
            resetBtn.addEventListener('mousedown', e => e.stopPropagation());
            resetBtn.addEventListener('click', e => {
                e.stopPropagation();
                node.yaw = 45;
                node.pitch = 28;
                node.roll = 0;
                node.distance = 'medium';
                node.focalLength = 'standard';

                if (typeof markNodeDirty === 'function') markNodeDirty(node.id);
                if (typeof renderNodes === 'function') renderNodes();
                if (typeof recordHistory === 'function') recordHistory();
            });
        }

        // 4. 景别档位切换
        nodeEl.querySelectorAll('[data-camera-distance]').forEach(btn => {
            btn.addEventListener('mousedown', e => e.stopPropagation());
            btn.addEventListener('click', e => {
                e.stopPropagation();
                node.distance = btn.dataset.cameraDistance;
                if (typeof markNodeDirty === 'function') markNodeDirty(node.id);
                if (typeof renderNodes === 'function') renderNodes();
                if (typeof recordHistory === 'function') recordHistory();
            });
        });

        // 5. 焦段切换
        nodeEl.querySelectorAll('[data-camera-focal]').forEach(btn => {
            btn.addEventListener('mousedown', e => e.stopPropagation());
            btn.addEventListener('click', e => {
                e.stopPropagation();
                node.focalLength = btn.dataset.cameraFocal;
                if (typeof markNodeDirty === 'function') markNodeDirty(node.id);
                if (typeof renderNodes === 'function') renderNodes();
                if (typeof recordHistory === 'function') recordHistory();
            });
        });

        // 6. 题材模式切换
        nodeEl.querySelectorAll('[data-camera-mode]').forEach(btn => {
            btn.addEventListener('mousedown', e => e.stopPropagation());
            btn.addEventListener('click', e => {
                e.stopPropagation();
                node.targetMode = btn.dataset.cameraMode;
                if (typeof markNodeDirty === 'function') markNodeDirty(node.id);
                if (typeof renderNodes === 'function') renderNodes();
                if (typeof recordHistory === 'function') recordHistory();
            });
        });

        // 7. 参考图透传开关 (带记忆功能)
        const passthroughCheckbox = nodeEl.querySelector('.camera-passthrough-checkbox');
        if (passthroughCheckbox) {
            passthroughCheckbox.addEventListener('mousedown', e => e.stopPropagation());
            passthroughCheckbox.addEventListener('change', e => {
                e.stopPropagation();
                node.passthroughReferenceImage = passthroughCheckbox.checked;
                setCameraPassthroughMemory(passthroughCheckbox.checked);
                if (typeof syncAllNodeOrderedReferenceImages === 'function') {
                    syncAllNodeOrderedReferenceImages();
                }
                if (typeof markNodeDirty === 'function') markNodeDirty(node.id);
                if (typeof renderNodes === 'function') renderNodes();
                if (typeof renderEdges === 'function') renderEdges();
                if (typeof recordHistory === 'function') recordHistory();
                if (typeof showToast === 'function') {
                    showToast(passthroughCheckbox.checked ? '已开启：连线同时传递参考图与提示词' : '已关闭：连线仅传递提示词');
                }
            });
        }

        // 8. 画质开关
        const qualityCheckbox = nodeEl.querySelector('.camera-quality-checkbox');
        if (qualityCheckbox) {
            qualityCheckbox.addEventListener('mousedown', e => e.stopPropagation());
            qualityCheckbox.addEventListener('change', e => {
                e.stopPropagation();
                node.lightingQuality = qualityCheckbox.checked;
                if (typeof markNodeDirty === 'function') markNodeDirty(node.id);
                if (typeof renderNodes === 'function') renderNodes();
                if (typeof recordHistory === 'function') recordHistory();
            });
        }

        // 9. 复制提示词按钮
        const copyBtn = nodeEl.querySelector('[data-action="copy-camera-prompt"]');
        if (copyBtn) {
            copyBtn.addEventListener('mousedown', e => e.stopPropagation());
            copyBtn.addEventListener('click', async e => {
                e.stopPropagation();
                const prompt = node.generatedPrompt || generateCameraPrompt(node);
                if (!prompt) return;

                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(prompt);
                    } else {
                        const ta = document.createElement('textarea');
                        ta.value = prompt;
                        document.body.appendChild(ta);
                        ta.select();
                        document.execCommand('copy');
                        ta.remove();
                    }
                    if (typeof showToast === 'function') showToast('已复制中文机位提示词');
                    copyBtn.textContent = '已复制!';
                    setTimeout(() => {
                        copyBtn.innerHTML = `
                            <svg viewBox="0 0 24 24" class="svg-icon-mini"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                            复制
                        `;
                    }, 1500);
                } catch (err) {
                    if (typeof showToast === 'function') showToast('复制失败，请手动选中文本');
                }
            });
        }
    }

    // 拖拽过程中的轻量原地 DOM 更新（高帧率丝滑响应）
    function updateCameraNodeUIInPlace(nodeEl, node) {
        if (!nodeEl || !node) return;
        const yaw = normalizeAngle360(node.yaw != null ? node.yaw : 45);
        const pitch = clampPitch(node.pitch != null ? node.pitch : 28);
        const roll = clampRoll(node.roll != null ? node.roll : 0);

        // 更新 3D 变换
        const stageEl = nodeEl.querySelector('.camera-stage');
        if (stageEl) {
            stageEl.style.transform = `rotateX(${-pitch}deg) rotateY(${yaw}deg) rotateZ(${roll}deg)`;
        }

        // 更新数字指示
        const readoutEl = nodeEl.querySelector('.camera-angle-readout');
        if (readoutEl) {
            readoutEl.innerHTML = `
                <span class="readout-item" title="水平偏航角 Yaw"><i class="readout-axis">Y</i> ${yaw}°</span>
                <span class="readout-item" title="垂直俯仰角 Pitch"><i class="readout-axis">P</i> ${pitch}°</span>
                ${Math.abs(roll) > 0 ? `<span class="readout-item" title="镜头滚转角 Roll"><i class="readout-axis">R</i> ${roll}°</span>` : ''}
            `;
        }

        // 实时重新生成提示词并更新预览
        const prompt = generateCameraPrompt(node);
        node.generatedPrompt = prompt;
        const promptContentEl = nodeEl.querySelector('.camera-prompt-content');
        if (promptContentEl) {
            promptContentEl.textContent = prompt;
        }
    }

    // 全局导出
    window.CAMERA_PRESETS = CAMERA_PRESETS;
    window.CAMERA_DISTANCES = CAMERA_DISTANCES;
    window.CAMERA_FOCALS = CAMERA_FOCALS;
    window.CAMERA_TARGET_MODES = CAMERA_TARGET_MODES;
    window.generateCameraPrompt = generateCameraPrompt;
    window.buildCameraNodeContent = buildCameraNodeContent;
    window.bindCameraNodeEvents = bindCameraNodeEvents;
    window.updateCameraNodeUIInPlace = updateCameraNodeUIInPlace;
    window.getCameraNodeInputImage = getCameraNodeInputImage;
    window.getCameraPassthroughMemory = getCameraPassthroughMemory;
    window.setCameraPassthroughMemory = setCameraPassthroughMemory;

    // 向节点插件注册表注册机位节点插件 (解耦接入)
    if (window.NodeRegistry && typeof window.NodeRegistry.register === 'function') {
        window.NodeRegistry.register('camera', {
            type: 'camera',
            title: '机位',
            renderContent: buildCameraNodeContent,
            bindEvents: bindCameraNodeEvents
        });
    }

})();
