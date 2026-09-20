/** One mounted workbench owns its DOM, listeners and user-scoped browser preferences. */
interface OwnedListener { target: EventTarget; type: string; listener: EventListenerOrEventListenerObject; capture: boolean; dispose(): void }
let active: { root: ShadowRoot; app: HTMLElement; scope: string; cleanup: Set<() => void>; listeners: Set<OwnedListener>; frames: Set<number>; timers: Set<ReturnType<typeof globalThis.setTimeout>> } | undefined;

function current() {
    if (!active) throw new Error('导演台尚未挂载或已经关闭');
    return active;
}

export function enterWebScope(root: ShadowRoot, app: HTMLElement, scope: string) {
    if (active) throw new Error('同一页面只能打开一个导演工程');
    if (!scope) throw new Error('导演台需要明确的账号 scope');
    const session = { root, app, scope, cleanup: new Set<() => void>(), listeners: new Set<OwnedListener>(), frames: new Set<number>(), timers: new Set<ReturnType<typeof globalThis.setTimeout>>() };
    active = session;
    return () => {
        for (const id of session.frames) globalThis.cancelAnimationFrame(id);
        session.frames.clear();
        for (const id of session.timers) globalThis.clearTimeout(id);
        session.timers.clear();
        for (const dispose of [...session.cleanup].reverse()) dispose();
        session.cleanup.clear();
        if (active === session) active = undefined;
    };
}

export function onScopeDispose(dispose: () => void) {
    const session = current(); session.cleanup.add(dispose);
    return () => session.cleanup.delete(dispose);
}
export function userScope() { return current().scope; }

export const ResizeObserver = function(callback: ResizeObserverCallback) {
    const session = current();
    const observer = new globalThis.ResizeObserver((entries, handle) => { if (active === session) callback(entries, handle); });
    onScopeDispose(() => observer.disconnect());
    return observer;
} as unknown as typeof globalThis.ResizeObserver;

export function requestAnimationFrame(callback: FrameRequestCallback) {
    const session = current();
    const id = globalThis.requestAnimationFrame(time => { session.frames.delete(id); if (active === session) callback(time); });
    session.frames.add(id);
    return id;
}

export function cancelAnimationFrame(id: number) {
    active?.frames.delete(id);
    globalThis.cancelAnimationFrame(id);
}

export function setTimeout(callback: () => void, delay: number) {
    const session = current();
    const id = globalThis.setTimeout(() => { session.timers.delete(id); if (active === session) callback(); }, delay);
    session.timers.add(id);
    return id;
}

export function clearTimeout(id: ReturnType<typeof globalThis.setTimeout> | undefined) {
    if (id !== undefined) active?.timers.delete(id);
    globalThis.clearTimeout(id);
}

export function scopeStatistics() {
    return { mounted: Boolean(active), frames: active?.frames.size ?? 0, timers: active?.timers.size ?? 0, cleanup: active?.cleanup.size ?? 0, listeners: active?.listeners.size ?? 0 };
}

function listen(target: EventTarget, type: string, listener: EventListenerOrEventListenerObject, options?: AddEventListenerOptions | boolean) {
    const session = current(), capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    if ([...session.listeners].some(item => item.target === target && item.type === type && item.listener === listener && item.capture === capture)) return;
    target.addEventListener(type, listener, options);
    const item: OwnedListener = { target, type, listener, capture, dispose() {
        target.removeEventListener(type, listener, capture);
        session.listeners.delete(item); session.cleanup.delete(item.dispose);
    } };
    session.listeners.add(item); session.cleanup.add(item.dispose);
}

function unlisten(target: EventTarget, type: string, listener: EventListenerOrEventListenerObject, options?: EventListenerOptions | boolean) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    target.removeEventListener(type, listener, capture);
    for (const item of current().listeners) if (item.target === target && item.type === type && item.listener === listener && item.capture === capture) item.dispose();
}

export const document = new Proxy({} as Document, {
    get(_target, key) {
        const real = globalThis.document;
        if (key === 'querySelector' || key === 'querySelectorAll') return current().root[key].bind(current().root);
        if (key === 'getElementById') return (id: string) => current().root.getElementById(id);
        if (key === 'body' || key === 'documentElement') return current().app;
        if (key === 'activeElement') return current().root.activeElement;
        if (key === 'addEventListener') return (type: string, listener: EventListenerOrEventListenerObject, options?: AddEventListenerOptions | boolean) => listen(type === 'visibilitychange' ? real : current().root, type, listener, options);
        if (key === 'removeEventListener') return (type: string, listener: EventListenerOrEventListenerObject, options?: EventListenerOptions | boolean) => unlisten(type === 'visibilitychange' ? real : current().root, type, listener, options);
        const value = Reflect.get(real, key, real);
        return typeof value === 'function' ? value.bind(real) : value;
    },
});

export const window = new Proxy({} as Window & typeof globalThis, {
    get(_target, key) {
        const real = globalThis.window;
        if (key === 'addEventListener') return (type: string, listener: EventListenerOrEventListenerObject, options?: AddEventListenerOptions | boolean) => listen(type === 'keydown' || type === 'keyup' ? current().root : real, type, listener, options);
        if (key === 'removeEventListener') return (type: string, listener: EventListenerOrEventListenerObject, options?: EventListenerOptions | boolean) => unlisten(type === 'keydown' || type === 'keyup' ? current().root : real, type, listener, options);
        const value = Reflect.get(real, key, real);
        return typeof value === 'function' ? value.bind(real) : value;
    },
});

export const localStorage = {
    getItem(key: string) { return active ? globalThis.localStorage.getItem(`yingce-director:${active.scope}:${key}`) : null; },
    setItem(key: string, value: string) { globalThis.localStorage.setItem(`yingce-director:${current().scope}:${key}`, value); },
    removeItem(key: string) { globalThis.localStorage.removeItem(`yingce-director:${current().scope}:${key}`); },
};
