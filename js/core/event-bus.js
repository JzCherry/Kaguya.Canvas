/**
 * 辉夜姬.Canvas - 安全业务事件总线 (CanvasBus)
 * 核心职责：提供松耦合、跨模块的安全发布/订阅 (Pub/Sub) 机制，彻底消除模块间网状点对点强引用。
 * 安全保障：所有监听者独立沙箱执行，单个监听者崩溃绝不波及其他监听者或调用发起方。
 */

(function () {
    'use strict';

    // 标准化画布核心事件名称枚举
    const CanvasEvents = Object.freeze({
        // 节点生命周期与交互
        NODE_CREATED: 'node:created',
        NODE_UPDATED: 'node:updated',
        NODE_REMOVED: 'node:removed',
        NODE_SELECTION_CHANGED: 'node:selection-changed',
        NODE_DIRTY: 'node:dirty',

        // 连线生命周期
        EDGE_CREATED: 'edge:created',
        EDGE_REMOVED: 'edge:removed',

        // 配置已经提交。只通知视图刷新，不传递凭据。
        SETTINGS_EDITED: 'settings:edited',
        STORAGE_SETTINGS_SAVED: 'settings:storage-saved',
        SETTINGS_REPLACED: 'settings:replaced',
        SETTINGS_THEME_RESTORED: 'settings:theme-restored',

        // 生图任务生命周期
        GENERATION_STARTED: 'generation:started',
        GENERATION_PROGRESS: 'generation:progress',
        GENERATION_OUTPUT: 'generation:output',
        GENERATION_HISTORY: 'generation:history',
        GENERATION_NOTICE: 'generation:notice',
        GENERATION_SETTLED: 'generation:settled',
        GENERATION_COMPLETED: 'generation:completed',
        GENERATION_CANCELED: 'generation:canceled',

        // 画布视口与交互
        CANVAS_PAN_ZOOM: 'canvas:pan-zoom',
        CANVAS_DIRTY: 'canvas:dirty',
        CANVAS_HISTORY_CHANGED: 'canvas:history-changed',
        WORKSPACE_COMMITTED: 'workspace:committed',
        WORKSPACE_IMAGES_READY: 'workspace:images-ready',
        CANVAS_TAB_SWITCHED: 'canvas:tab-switched',
        CANVAS_THEME_CHANGED: 'canvas:theme-changed'
    });

    class EventBus {
        constructor() {
            // 事件映射表: Map<string, Array<{ handler: Function, once: boolean, priority: number }>>
            this._events = new Map();
        }

        /**
         * 订阅事件
         * @param {string} event 事件名
         * @param {Function} handler 回调函数
         * @param {Object} [options] 配置项 { once: false, priority: 0 }
         * @returns {Function} 解除订阅的快捷函数
         */
        on(event, handler, options = {}) {
            if (typeof event !== 'string' || typeof handler !== 'function') {
                console.warn('[CanvasBus] Invalid event or handler for subscribe:', event);
                return () => {};
            }

            if (!this._events.has(event)) {
                this._events.set(event, []);
            }

            const listener = {
                handler,
                once: !!options.once,
                priority: Number(options.priority) || 0
            };

            const list = this._events.get(event);
            list.push(listener);
            // 按优先级从高到低排序
            if (listener.priority !== 0) {
                list.sort((a, b) => b.priority - a.priority);
            }

            // 返回便捷解绑函数
            return () => this.off(event, handler);
        }

        /**
         * 订阅单次事件（触发一次后自动注销）
         * @param {string} event 
         * @param {Function} handler 
         * @param {Object} [options] 
         */
        once(event, handler, options = {}) {
            return this.on(event, handler, { ...options, once: true });
        }

        /**
         * 注销事件订阅
         * @param {string} event 
         * @param {Function} [handler] 若不传则清空该事件全部监听
         */
        off(event, handler) {
            if (!this._events.has(event)) return;

            if (typeof handler !== 'function') {
                this._events.delete(event);
                return;
            }

            const list = this._events.get(event);
            const filtered = list.filter(item => item.handler !== handler);
            if (filtered.length > 0) {
                this._events.set(event, filtered);
            } else {
                this._events.delete(event);
            }
        }

        /**
         * 安全发布事件（携带独立 try-catch 沙箱，保证一人出错不影响整队）
         * @param {string} event 事件名
         * @param  {...any} args 传递给回调的参数
         * @returns {boolean} 是否有监听者成功被调用
         */
        emit(event, ...args) {
            if (!this._events.has(event)) return false;

            const list = this._events.get(event);
            if (!list || list.length === 0) return false;

            // 快照浅拷贝，防止监听器内部新增或移除监听导致并发迭代异常
            const snapshot = [...list];
            let hasActiveListeners = false;

            for (let i = 0; i < snapshot.length; i++) {
                const item = snapshot[i];
                if (!item || typeof item.handler !== 'function') continue;

                // 如果标记为 once，立即从原列表中移除
                if (item.once) {
                    this.off(event, item.handler);
                }

                // 核心安全沙箱：隔离执行
                try {
                    item.handler(...args);
                    hasActiveListeners = true;
                } catch (listenerError) {
                    // 仅向控制台输出警告与调用栈，绝不向上抛出，保护调用方和其它模块
                    console.error(`[CanvasBus] Error executing listener for "${event}":`, listenerError);
                }
            }

            return hasActiveListeners;
        }

        /**
         * 检查某事件是否已有订阅者
         * @param {string} event 
         * @returns {boolean}
         */
        has(event) {
            return this._events.has(event) && (this._events.get(event)?.length || 0) > 0;
        }

        /**
         * 清空所有事件或指定事件
         * @param {string} [event] 
         */
        clear(event) {
            if (event) {
                this._events.delete(event);
            } else {
                this._events.clear();
            }
        }
    }

    // 挂载至全局，提供全局单例
    const globalBus = new EventBus();
    window.CanvasBus = globalBus;
    window.kaguyaBus = globalBus;
    window.CanvasEvents = CanvasEvents;
})();
