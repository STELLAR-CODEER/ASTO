/**
 * ASTO: 轻量事件总线，用于菜单栏「工具」菜单与音乐盒/实时协作组件通信。
 * 这些组件分属不同组件树，用事件总线比透传 props 更省心。
 */
const listeners = new Map();

const on = (event, fn) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return () => {
        const set = listeners.get(event);
        if (set) set.delete(fn);
    };
};

const emit = (event, payload) => {
    const set = listeners.get(event);
    if (!set) return;
    set.forEach(fn => {
        try { fn(payload); } catch (e) { /* 单个订阅者异常不影响其它 */ }
    });
};

export {on, emit};
