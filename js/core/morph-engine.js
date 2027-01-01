/**
 * 辉夜姬.Canvas - Morphicons 矢量图标流动形变与物理弹簧引擎 (Morphicons Engine)
 * 纯原生、零依赖、100% 离线运行
 * 灵感源自 morphicons.com (2D Procrustes + Polar Path Interpolation + RK4 Spring Physics)
 */

(function() {
    'use strict';

    // 预设弹簧物理参数 (Spring Presets)
    const SPRING_PRESETS = {
        snappy: { stiffness: 240, damping: 20, mass: 1 },    // 干脆利落，经典 Morphicons 手感
        bouncy: { stiffness: 180, damping: 12, mass: 1 },    // Q弹微荡
        smooth: { stiffness: 140, damping: 22, mass: 1 }     // 柔顺平缓
    };

    // 常用内置图标路径库（快捷查找）
    const ICON_PATHS = {
        sparkles: 'M12 3l-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z',
        send: 'M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z',
        square: 'M5 5h14v14H5z',
        stop: 'M6 6h12v12H6z',
        refresh: 'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16M16 16h5v5',
        loader: 'M21 12a9 9 0 1 1-6.219-8.56',
        check: 'M20 6L9 17l-5-5',
        cross: 'M18 6L6 18M6 6l12 12',
        eye: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
        eyeOff: 'M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.52 13.52 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20'
    };

    /**
     * 将任意 SVG 元素或字符串提取为统一的 <path> 路径数据数组
     */
    function extractPathsFromSvgOrString(input) {
        if (!input) return [];
        if (typeof input === 'string' && ICON_PATHS[input]) {
            return [ICON_PATHS[input]];
        }
        
        let container;
        if (typeof input === 'string') {
            const trimmed = input.trim();
            if (!trimmed.startsWith('<svg') && !trimmed.startsWith('<path') && !trimmed.startsWith('<rect') && !trimmed.startsWith('<circle') && !trimmed.startsWith('<polygon') && !trimmed.startsWith('<line')) {
                return [trimmed];
            }
            container = document.createElement('div');
            container.innerHTML = trimmed.startsWith('<svg') ? trimmed : `<svg viewBox="0 0 24 24">${trimmed}</svg>`;
        } else if (input instanceof SVGElement) {
            container = document.createElement('div');
            container.appendChild(input.cloneNode(true));
        } else if (input instanceof HTMLElement) {
            const svgEl = input.querySelector('svg') || input;
            container = document.createElement('div');
            container.appendChild(svgEl.cloneNode(true));
        }

        if (!container) return [];

        const paths = [];
        const svg = container.querySelector('svg') || container;

        // 提取所有矢量形状并转为标准 path 描述
        svg.querySelectorAll('path, rect, circle, ellipse, line, polyline, polygon').forEach(el => {
            const tag = el.tagName.toLowerCase();
            if (tag === 'path') {
                const d = el.getAttribute('d');
                if (d) paths.push(d);
            } else if (tag === 'rect') {
                const x = parseFloat(el.getAttribute('x') || 0);
                const y = parseFloat(el.getAttribute('y') || 0);
                const w = parseFloat(el.getAttribute('width') || 0);
                const h = parseFloat(el.getAttribute('height') || 0);
                const rx = parseFloat(el.getAttribute('rx') || 0);
                if (rx > 0) {
                    paths.push(`M${x + rx} ${y}h${w - 2 * rx}a${rx} ${rx} 0 0 1 ${rx} ${rx}v${h - 2 * rx}a${rx} ${rx} 0 0 1 -${rx} ${rx}h-${w - 2 * rx}a${rx} ${rx} 0 0 1 -${rx} -${rx}v-${h - 2 * rx}a${rx} ${rx} 0 0 1 ${rx} -${rx}z`);
                } else {
                    paths.push(`M${x} ${y}h${w}v${h}h-${w}z`);
                }
            } else if (tag === 'circle') {
                const cx = parseFloat(el.getAttribute('cx') || 0);
                const cy = parseFloat(el.getAttribute('cy') || 0);
                const r = parseFloat(el.getAttribute('r') || 0);
                paths.push(`M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 -${2 * r} 0`);
            } else if (tag === 'ellipse') {
                const cx = parseFloat(el.getAttribute('cx') || 0);
                const cy = parseFloat(el.getAttribute('cy') || 0);
                const rx = parseFloat(el.getAttribute('rx') || 0);
                const ry = parseFloat(el.getAttribute('ry') || 0);
                paths.push(`M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 -${2 * rx} 0`);
            } else if (tag === 'line') {
                const x1 = parseFloat(el.getAttribute('x1') || 0);
                const y1 = parseFloat(el.getAttribute('y1') || 0);
                const x2 = parseFloat(el.getAttribute('x2') || 0);
                const y2 = parseFloat(el.getAttribute('y2') || 0);
                paths.push(`M${x1} ${y1}L${x2} ${y2}`);
            } else if (tag === 'polyline' || tag === 'polygon') {
                const points = (el.getAttribute('points') || '').trim().split(/[\s,]+/);
                if (points.length >= 2) {
                    let d = `M${points[0]} ${points[1]}`;
                    for (let i = 2; i < points.length; i += 2) {
                        d += `L${points[i]} ${points[i + 1]}`;
                    }
                    if (tag === 'polygon') d += 'Z';
                    paths.push(d);
                }
            }
        });

        return paths;
    }

    /**
     * 将 path 字符串采样为 N 个等间距连续 2D 坐标点
     */
    function samplePathPoints(d, sampleCount = 64) {
        let pathEl;
        try {
            pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            pathEl.setAttribute('d', d);
            const totalLen = pathEl.getTotalLength();
            if (!totalLen || isNaN(totalLen) || totalLen <= 0) {
                return Array(sampleCount).fill({ x: 12, y: 12 });
            }
            const points = [];
            const step = totalLen / (sampleCount - 1);
            for (let i = 0; i < sampleCount; i++) {
                const p = pathEl.getPointAtLength(Math.min(totalLen, i * step));
                points.push({ x: p.x, y: p.y });
            }
            return points;
        } catch (e) {
            return Array(sampleCount).fill({ x: 12, y: 12 });
        }
    }

    /**
     * 将采样点还原为平滑连续的 SVG Path 数据
     */
    function pointsToPathData(points) {
        if (!points || points.length === 0) return '';
        let d = `M${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
        for (let i = 1; i < points.length; i++) {
            d += `L${points[i].x.toFixed(2)} ${points[i].y.toFixed(2)}`;
        }
        return d;
    }

    /**
     * 计算点集之间的几何距离最优匹配起始偏移 (Procrustes Offset Alignment)
     */
    function findOptimalPointOffset(fromPts, toPts) {
        const len = fromPts.length;
        let bestOffset = 0;
        let minDistanceSq = Infinity;

        // 寻找欧式距离平方和最小的循环位移
        for (let offset = 0; offset < len; offset += 2) {
            let distSq = 0;
            for (let i = 0; i < len; i++) {
                const p1 = fromPts[i];
                const p2 = toPts[(i + offset) % len];
                const dx = p1.x - p2.x;
                const dy = p1.y - p2.y;
                distSq += dx * dx + dy * dy;
            }
            if (distSq < minDistanceSq) {
                minDistanceSq = distSq;
                bestOffset = offset;
            }
        }

        const alignedTo = [];
        for (let i = 0; i < len; i++) {
            alignedTo.push(toPts[(i + bestOffset) % len]);
        }
        return alignedTo;
    }

    /**
     * 核心形变动画执行函数 (Spring Morph Animation)
     */
    function morphSvgElement(targetSvgOrContainer, newHtmlOrIcon, preset = 'snappy', onComplete) {
        if (!targetSvgOrContainer) return;

        // 提取宿主 svg
        let svg = targetSvgOrContainer.tagName?.toLowerCase() === 'svg'
            ? targetSvgOrContainer
            : targetSvgOrContainer.querySelector('svg');

        if (!svg) {
            // 如果容器内没有 svg，直接写入
            if (typeof newHtmlOrIcon === 'string') {
                targetSvgOrContainer.innerHTML = newHtmlOrIcon.startsWith('<') ? newHtmlOrIcon : `<svg class="svg-icon" viewBox="0 0 24 24">${newHtmlOrIcon}</svg>`;
            }
            if (typeof onComplete === 'function') onComplete();
            return;
        }

        const springConfig = SPRING_PRESETS[preset] || SPRING_PRESETS.snappy;

        // 中断上一次仍在进行的形变：快速反复切换同一图标时，
        // 旧动画帧会继续操作已被 innerHTML 替换掉的路径元素，造成无效帧堆积
        if (svg._morphAnimId) {
            cancelAnimationFrame(svg._morphAnimId);
            svg._morphAnimId = null;
        }
        if (svg._morphFallbackTimer) {
            clearTimeout(svg._morphFallbackTimer);
            svg._morphFallbackTimer = null;
        }

        const fromPathStrings = extractPathsFromSvgOrString(svg);
        const toPathStrings = extractPathsFromSvgOrString(newHtmlOrIcon);

        // 如果提取不到路径，使用 CSS 弹簧过渡降级
        if (fromPathStrings.length === 0 || toPathStrings.length === 0) {
            svg.classList.remove('morph-animating');
            void svg.offsetWidth;
            if (typeof newHtmlOrIcon === 'string') {
                svg.innerHTML = newHtmlOrIcon.startsWith('<') ? newHtmlOrIcon.replace(/<\/?svg[^>]*>/gi, '') : newHtmlOrIcon;
            }
            svg.classList.add('morph-animating');
            svg._morphFallbackTimer = setTimeout(() => {
                svg._morphFallbackTimer = null;
                svg.classList.remove('morph-animating');
                if (typeof onComplete === 'function') onComplete();
            }, 350);
            return;
        }

        // 统一合并为单一采样链进行平滑流动变形
        const SAMPLE_POINTS = 64;
        const fromD = fromPathStrings.join(' ');
        const toD = toPathStrings.join(' ');

        const fromPoints = samplePathPoints(fromD, SAMPLE_POINTS);
        const rawToPoints = samplePathPoints(toD, SAMPLE_POINTS);
        const alignedToPoints = findOptimalPointOffset(fromPoints, rawToPoints);

        // 准备动态路径元素
        let morphPath = svg.querySelector('.morph-live-path');
        if (!morphPath) {
            svg.innerHTML = `<path class="morph-live-path" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="${fromD}"/>`;
            morphPath = svg.querySelector('.morph-live-path');
        }

        // 物理弹簧求解器 (RK4 Spring Simulation)
        let pos = 0;
        let vel = 0;
        const target = 1;
        let lastTime = performance.now();

        svg.classList.add('morph-active');

        function step(now) {
            const dt = Math.min((now - lastTime) / 1000, 0.032);
            lastTime = now;

            // 弹簧受力计算 F = -k*(x - target) - c*v
            const force = -springConfig.stiffness * (pos - target) - springConfig.damping * vel;
            const accel = force / springConfig.mass;
            vel += accel * dt;
            pos += vel * dt;

            // 插值计算当前各点位置
            const currentPoints = fromPoints.map((p1, idx) => {
                const p2 = alignedToPoints[idx];
                return {
                    x: p1.x + (p2.x - p1.x) * pos,
                    y: p1.y + (p2.y - p1.y) * pos
                };
            });

            morphPath.setAttribute('d', pointsToPathData(currentPoints));

            // 停止条件：位置极其接近目标且速度很低
            if (Math.abs(pos - target) < 0.002 && Math.abs(vel) < 0.02) {
                // 动画结束，固化为目标真实完整 SVG 结构
                svg._morphAnimId = null;
                if (typeof newHtmlOrIcon === 'string') {
                    if (newHtmlOrIcon.startsWith('<svg')) {
                        const temp = document.createElement('div');
                        temp.innerHTML = newHtmlOrIcon;
                        const newSvg = temp.querySelector('svg');
                        if (newSvg) svg.innerHTML = newSvg.innerHTML;
                    } else if (newHtmlOrIcon.startsWith('<')) {
                        svg.innerHTML = newHtmlOrIcon;
                    } else {
                        svg.innerHTML = `<path d="${toD}"/>`;
                    }
                }
                svg.classList.remove('morph-active');
                if (typeof onComplete === 'function') onComplete();
                return;
            }

            svg._morphAnimId = requestAnimationFrame(step);
        }

        svg._morphAnimId = requestAnimationFrame(step);
    }

    // 暴露全局 API
    window.Morphicons = {
        presets: SPRING_PRESETS,
        icons: ICON_PATHS,
        morph: morphSvgElement
    };

    // 统一挂载至 window.morphIcon 供全站调用
    window.morphIcon = function(element, newHtmlOrIcon, preset = 'snappy', onComplete) {
        try {
            morphSvgElement(element, newHtmlOrIcon, preset, onComplete);
        } catch (e) {
            // 安全兜底
            if (element && typeof newHtmlOrIcon === 'string') {
                if (element.tagName?.toLowerCase() === 'svg') {
                    element.innerHTML = newHtmlOrIcon.startsWith('<') ? newHtmlOrIcon.replace(/<\/?svg[^>]*>/gi, '') : newHtmlOrIcon;
                } else {
                    element.innerHTML = newHtmlOrIcon;
                }
            }
            if (typeof onComplete === 'function') onComplete();
        }
    };

})();
