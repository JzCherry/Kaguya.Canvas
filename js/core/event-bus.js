





(function () {
    'use strict';


    const CanvasEvents = Object.freeze({

        NODE_CREATED: 'node:created',
        NODE_UPDATED: 'node:updated',
        NODE_REMOVED: 'node:removed',
        NODE_SELECTION_CHANGED: 'node:selection-changed',
        NODE_DIRTY: 'node:dirty',


        EDGE_CREATED: 'edge:created',
        EDGE_REMOVED: 'edge:removed',


        SETTINGS_EDITED: 'settings:edited',
        STORAGE_SETTINGS_SAVED: 'settings:storage-saved',
        SETTINGS_REPLACED: 'settings:replaced',
        SETTINGS_THEME_RESTORED: 'settings:theme-restored',


        GENERATION_STARTED: 'generation:started',
        GENERATION_PROGRESS: 'generation:progress',
        GENERATION_OUTPUT: 'generation:output',
        GENERATION_HISTORY: 'generation:history',
        GENERATION_NOTICE: 'generation:notice',
        GENERATION_SETTLED: 'generation:settled',
        GENERATION_COMPLETED: 'generation:completed',
        GENERATION_CANCELED: 'generation:canceled',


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

            this._events = new Map();
        }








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

            if (listener.priority !== 0) {
                list.sort((a, b) => b.priority - a.priority);
            }


            return () => this.off(event, handler);
        }







        once(event, handler, options = {}) {
            return this.on(event, handler, { ...options, once: true });
        }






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







        emit(event, ...args) {
            if (!this._events.has(event)) return false;

            const list = this._events.get(event);
            if (!list || list.length === 0) return false;


            const snapshot = [...list];
            let hasActiveListeners = false;

            for (let i = 0; i < snapshot.length; i++) {
                const item = snapshot[i];
                if (!item || typeof item.handler !== 'function') continue;


                if (item.once) {
                    this.off(event, item.handler);
                }


                try {
                    item.handler(...args);
                    hasActiveListeners = true;
                } catch (listenerError) {

                    console.error(`[CanvasBus] Error executing listener for "${event}":`, listenerError);
                }
            }

            return hasActiveListeners;
        }






        has(event) {
            return this._events.has(event) && (this._events.get(event)?.length || 0) > 0;
        }





        clear(event) {
            if (event) {
                this._events.delete(event);
            } else {
                this._events.clear();
            }
        }
    }


    const globalBus = new EventBus();
    window.CanvasBus = globalBus;
    window.kaguyaBus = globalBus;
    window.CanvasEvents = CanvasEvents;
})();
