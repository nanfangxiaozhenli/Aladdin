import { afterEach, expect, test } from "bun:test";
import { createRuntimeScope } from "../src/components/editor/easycut/runtime-scope";

const originals = Object.fromEntries(["window", "document", "HTMLMediaElement"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const createURL = URL.createObjectURL, revokeURL = URL.revokeObjectURL;
afterEach(() => {
    for (const [key, descriptor] of Object.entries(originals)) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
    URL.createObjectURL = createURL; URL.revokeObjectURL = revokeURL;
});

test("runtime scope isolates events, cancels effects and releases media exactly once", () => {
    const hostEvents = new EventTarget();
    const rootEvents = new EventTarget();
    let next = 0, paused = 0, loaded = 0, disposed = 0;
    const jobs = new Map<number, () => void>();
    const cancelled: number[] = [];
    const released: string[] = [];
    const schedule = (callback: () => void) => { const id = ++next; jobs.set(id, callback); return id; };
    const cancel = (id: number) => { jobs.delete(id); cancelled.push(id); };
    class Media {
        onplaying = null; onwaiting = null; onended = null; onseeked = null; onerror = null;
        pause() { paused++; }
        removeAttribute() {}
        load() { loaded++; }
    }
    const body = { querySelector: () => null, querySelectorAll: () => [] };
    Object.defineProperty(globalThis, "HTMLMediaElement", { value: Media, configurable: true });
    Object.defineProperty(globalThis, "window", { value: Object.assign(hostEvents, { setTimeout: schedule, clearTimeout: cancel, setInterval: schedule, clearInterval: cancel, requestAnimationFrame: schedule, cancelAnimationFrame: cancel }), configurable: true });
    Object.defineProperty(globalThis, "document", { value: { fonts: {}, createElement: () => new Media() }, configurable: true });
    const root = Object.assign(rootEvents, { querySelector: () => body, querySelectorAll: () => [], getElementById: () => null, activeElement: null }) as unknown as ShadowRoot;
    URL.createObjectURL = () => `blob:owned-${++next}`;
    URL.revokeObjectURL = url => released.push(url);
    const scope = createRuntimeScope(root);
    let keys = 0, pointers = 0;
    const listen = scope.window.addEventListener as (type: string, handler: EventListener) => void;
    listen("keydown", () => keys++);
    listen("pointerup", () => pointers++);
    hostEvents.dispatchEvent(new Event("keydown"));
    expect(keys).toBe(0);
    rootEvents.dispatchEvent(new Event("keydown"));
    hostEvents.dispatchEvent(new Event("pointerup"));
    expect(keys).toBe(1); expect(pointers).toBe(1);
    scope.document.createElement("video");
    const url = scope.URL.createObjectURL(new Blob(["test"]));
    scope.setTimeout(() => {}, 10); scope.setInterval(() => {}, 10); scope.requestAnimationFrame(() => {});
    scope.onDispose(() => disposed++);
    scope.dispose(); scope.dispose();
    rootEvents.dispatchEvent(new Event("keydown")); hostEvents.dispatchEvent(new Event("pointerup"));
    expect(keys).toBe(1); expect(pointers).toBe(1);
    expect(jobs.size).toBe(0); expect(cancelled).toHaveLength(3);
    expect(released).toEqual([url]); expect(paused).toBe(1); expect(loaded).toBe(1); expect(disposed).toBe(1);
    expect(scope.signal.aborted).toBe(true);
    expect(scope.requestAnimationFrame(() => {})).toBe(0);
    expect(() => scope.URL.createObjectURL(new Blob())).toThrow();
});
