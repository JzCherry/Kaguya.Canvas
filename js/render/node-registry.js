/**
 * 辉夜姬.Canvas - 节点插件化注册表 (NodeRegistry)
 * 核心职责：提供节点类型的开放插拔体系，解耦 7000+ 行的单体 render-nodes.js。
 * 设计思想：每种节点类型是一个自洽的独立插件，负责自己的数据构造、模板渲染、事件绑定与生命周期清理。
 */

(function () {
    'use strict';

    class NodeRegistry {
        constructor() {
            // 节点定义集合: Map<string, NodeDefinition>
            this._registry = new Map();
        }

        /**
         * 注册一个节点类型
         * @param {string} type 节点类型标识 (如 'camera', 'compare', 'crop' 等)
         * @param {Object} definition 节点契约定义
         */
        register(type, definition) {
            if (!type || typeof type !== 'string') {
                console.error('[NodeRegistry] Failed to register: type must be a non-empty string.');
                return;
            }
            if (!definition || typeof definition !== 'object') {
                console.error(`[NodeRegistry] Failed to register "${type}": definition must be an object.`);
                return;
            }

            // 规范化并注入默认空实现，保证契约调用安全（先透传扩展字段，再由规范化字段覆盖保障契约）
            const normalized = {
                ...definition,
                type,
                title: definition.title || type,
                icon: definition.icon || '',
                // 默认数据生成
                createDefaultData: typeof definition.createDefaultData === 'function' 
                    ? definition.createDefaultData 
                    : (options = {}) => ({ ...options }),
                // 模板渲染函数 (返回 HTML 字符串或 DOM 元素)
                renderContent: typeof definition.renderContent === 'function' 
                    ? definition.renderContent 
                    : null,
                // 事件绑定函数
                bindEvents: typeof definition.bindEvents === 'function' 
                    ? definition.bindEvents 
                    : null,
                // 节点销毁/移除时的清理钩子
                onDestroy: typeof definition.onDestroy === 'function' 
                    ? definition.onDestroy 
                    : null,
                // 尺寸变化响应钩子
                onResize: typeof definition.onResize === 'function' 
                    ? definition.onResize 
                    : null,
                // 自定义复杂属性深拷贝钩子 (状态机撤销重做时调用)
                cloneCustomData: typeof definition.cloneCustomData === 'function' 
                    ? definition.cloneCustomData 
                    : null,
                // 自定义内容差异比对钩子 (历史快照差分比对时调用)
                isContentEqual: typeof definition.isContentEqual === 'function' 
                    ? definition.isContentEqual 
                    : null
            };

            this._registry.set(type, normalized);
            // 触发注册事件
            if (window.CanvasBus && typeof window.CanvasBus.emit === 'function') {
                window.CanvasBus.emit('node-registry:registered', { type, definition: normalized });
            }
        }

        /**
         * 获取某类型的节点定义
         * @param {string} type 
         * @returns {Object|null}
         */
        get(type) {
            return this._registry.get(type) || null;
        }

        /**
         * 检查某类型是否已被注册
         * @param {string} type 
         * @returns {boolean}
         */
        has(type) {
            return this._registry.has(type);
        }

        /**
         * 获取所有已注册的类型列表
         * @returns {string[]}
         */
        getAllTypes() {
            return Array.from(this._registry.keys());
        }

        /**
         * 安全渲染节点内容（带异常隔离沙箱）
         * @param {Object} node 画布节点数据对象
         * @param {Object} [options] 额外上下文选项
         * @returns {string|null} HTML 字符串或 null（若未注册或渲染失败）
         */
        safeRenderContent(node, options = {}) {
            if (!node || !node.type) return null;
            const def = this.get(node.type);
            if (!def || typeof def.renderContent !== 'function') return null;

            try {
                return def.renderContent(node, options);
            } catch (err) {
                console.error(`[NodeRegistry] Error rendering content for node "${node.id}" (type: ${node.type}):`, err);
                return `<div class="node-plugin-error" style="padding:12px; color:var(--danger, #ef4444); font-size:12px;">节点 [${node.type}] 渲染异常，请查看控制台。</div>`;
            }
        }

        /**
         * 安全绑定节点内部事件（带异常隔离沙箱）
         * @param {HTMLElement} el 节点外层卡片 DOM
         * @param {Object} node 画布节点数据对象
         */
        safeBindEvents(el, node) {
            if (!el || !node || !node.type) return false;
            const def = this.get(node.type);
            if (!def || typeof def.bindEvents !== 'function') return false;

            try {
                def.bindEvents(el, node);
                return true;
            } catch (err) {
                console.error(`[NodeRegistry] Error binding events for node "${node.id}" (type: ${node.type}):`, err);
                return false;
            }
        }

        /**
         * 安全执行节点销毁钩子
         * @param {Object} node 画布节点数据对象
         */
        safeDestroy(node) {
            if (!node || !node.type) return;
            const def = this.get(node.type);
            if (!def || typeof def.onDestroy !== 'function') return;

            try {
                def.onDestroy(node);
            } catch (err) {
                console.error(`[NodeRegistry] Error destroying node "${node.id}" (type: ${node.type}):`, err);
            }
        }

        /**
         * 安全执行节点尺寸自适应调整
         * @param {Object} node 
         * @param {number} width 
         * @param {number} height 
         */
        safeResize(node, width, height) {
            if (!node || !node.type) return;
            const def = this.get(node.type);
            if (!def || typeof def.onResize !== 'function') return;

            try {
                def.onResize(node, width, height);
            } catch (err) {
                console.error(`[NodeRegistry] Error resizing node "${node.id}" (type: ${node.type}):`, err);
            }
        }

        /**
         * 安全调用节点的自定义数据深拷贝
         * @param {Object} node 
         * @returns {Object|null}
         */
        safeCloneCustomData(node) {
            if (!node || !node.type) return null;
            const def = this.get(node.type);
            if (!def || typeof def.cloneCustomData !== 'function') return null;

            try {
                return def.cloneCustomData(node);
            } catch (err) {
                console.error(`[NodeRegistry] Error cloning custom data for node "${node.id}" (type: ${node.type}):`, err);
                return null;
            }
        }
    }

    // 挂载至全局
    window.NodeRegistry = new NodeRegistry();
})();
