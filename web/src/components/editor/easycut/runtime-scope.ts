/** Own all browser effects created by one editor instance; never patch global DOM APIs. */
export function createRuntimeScope(root: ShadowRoot) {
    const controller = new AbortController();
    const cleanups: Array<() => void> = [];
    const urls = new Set<string>();
    const media = new Set<HTMLMediaElement>();
    const timers = new Set<number>();
    const intervals = new Set<number>();
    const frames = new Set<number>();
    const events = new EventTarget();
    const body = root.querySelector<HTMLElement>(".editor-root")!;
    let disposed = false;

    const listen = (target: EventTarget, type: string, handler: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
        target.addEventListener(type, handler, options);
        cleanups.push(() => target.removeEventListener(type, handler, options));
    };
    const scopedDocument = {
        body,
        fonts: document.fonts,
        get activeElement() { return root.activeElement || body; },
        // Retain this mount's subtree so late async cleanup cannot touch a replacement mount.
        getElementById: (id: string) => body.querySelector(`#${CSS.escape(id)}`),
        querySelector: body.querySelector.bind(body),
        querySelectorAll: body.querySelectorAll.bind(body),
        createElement: (tag: string) => {
            controller.signal.throwIfAborted();
            const element = document.createElement(tag);
            if (element instanceof HTMLMediaElement) media.add(element);
            return element;
        },
        addEventListener: (type: string, handler: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => listen(root, type, handler, options),
    };
    const scopedWindow: Record<string, unknown> = {
        MediaRecorder: globalThis.MediaRecorder,
        ImageDecoder: Reflect.get(globalThis, "ImageDecoder"),
        addEventListener(type: string, handler: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) {
            const target = type.startsWith("key") ? root : type.startsWith("editor-") ? events : window;
            listen(target, type, handler, options);
        },
        dispatchEvent: events.dispatchEvent.bind(events),
    };

    return {
        document: scopedDocument,
        window: scopedWindow,
        signal: controller.signal,
        URL: {
            createObjectURL(blob: Blob) {
                controller.signal.throwIfAborted();
                const url = URL.createObjectURL(blob);
                urls.add(url);
                return url;
            },
            revokeObjectURL(url: string) { urls.delete(url); URL.revokeObjectURL(url); },
        },
        setTimeout(callback: () => void, delay: number) {
            if (disposed) return 0;
            const timer = window.setTimeout(() => { timers.delete(timer); callback(); }, delay);
            timers.add(timer);
            return timer;
        },
        clearTimeout(timer: number) { timers.delete(timer); window.clearTimeout(timer); },
        setInterval(callback: () => void, delay: number) {
            if (disposed) return 0;
            const timer = window.setInterval(callback, delay);
            intervals.add(timer);
            return timer;
        },
        requestAnimationFrame(callback: FrameRequestCallback) {
            if (disposed) return 0;
            const frame = window.requestAnimationFrame(time => { frames.delete(frame); callback(time); });
            frames.add(frame);
            return frame;
        },
        onDispose: (cleanup: () => void) => cleanups.push(cleanup),
        dispose() {
            if (disposed) return;
            disposed = true;
            controller.abort();
            for (const cleanup of cleanups.reverse()) {
                try { cleanup(); } catch (error) { console.warn("剪辑资源清理失败", error); }
            }
            timers.forEach(window.clearTimeout);
            intervals.forEach(window.clearInterval);
            frames.forEach(window.cancelAnimationFrame);
            for (const element of media) {
                element.onplaying = element.onwaiting = element.onended = element.onseeked = element.onerror = null;
                element.pause();
                element.removeAttribute("src");
                element.load();
            }
            urls.forEach(URL.revokeObjectURL);
            urls.clear(); media.clear(); cleanups.length = 0;
        },
    };
}
