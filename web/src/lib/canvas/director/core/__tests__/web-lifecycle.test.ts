import test from 'node:test';
import assert from 'node:assert/strict';
import { enterWebScope, document as scopedDocument, window as scopedWindow, requestAnimationFrame, setTimeout as scopedTimeout, scopeStatistics } from '../web-scope';
import { TimelineVideoFrames } from '../media/video-frames';
import { SceneModels } from '../resources/scene-models';
import { createScene } from '../scenes';

test('session listeners and callbacks cannot survive close or mutate the next account', async () => {
    const descriptors = new Map(['window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    const globalEvents = new EventTarget(), firstRoot = new EventTarget(), nextRoot = new EventTarget();
    const frames = new Map<number, FrameRequestCallback>(); let frameId = 0, calls = 0;
    Object.defineProperties(globalThis, {
        window: { configurable: true, value: globalEvents }, document: { configurable: true, value: globalEvents },
        requestAnimationFrame: { configurable: true, value: (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId; } },
        cancelAnimationFrame: { configurable: true, value: (id: number) => frames.delete(id) },
    });
    let leave: (() => void) | undefined;
    try {
        leave = enterWebScope(firstRoot as ShadowRoot, {} as HTMLElement, 'account-a');
        const listener = () => { calls++; };
        scopedWindow.addEventListener('blur', listener);
        scopedDocument.addEventListener('keydown', listener);
        scopedDocument.removeEventListener('keydown', listener);
        assert.equal(scopeStatistics().listeners, 1, 'temporary gesture listeners are removed from ownership as well as DOM');
        scopedTimeout(listener, 0); requestAnimationFrame(listener);
        const staleFrame = [...frames.values()][0];
        leave(); assert.equal(frames.size, 0);
        leave = enterWebScope(nextRoot as ShadowRoot, {} as HTMLElement, 'account-b');
        globalEvents.dispatchEvent(new Event('blur')); firstRoot.dispatchEvent(new Event('keydown')); staleFrame(1);
        await new Promise(resolve => globalThis.setTimeout(resolve, 5));
        assert.equal(calls, 0, 'closed account never invokes callbacks');
        leave(); leave = undefined;
        assert.deepEqual(scopeStatistics(), { mounted: false, frames: 0, timers: 0, cleanup: 0, listeners: 0 });
    } finally {
        leave?.();
        for (const [key, descriptor] of descriptors) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
    }
});

test('closing a video reader during its initial decode releases the iterator', async () => {
    let finish!: (value: IteratorResult<never>) => void, returned = 0;
    const iterator = { next: () => new Promise<IteratorResult<never>>(resolve => { finish = resolve; }), return: async () => { returned++; return { done: true, value: undefined }; } };
    const reader = new TimelineVideoFrames({ canvases: () => iterator } as never);
    const frame = reader.frameAt(0);
    await Promise.resolve(); reader.dispose(); finish({ done: true, value: undefined });
    assert.equal(await frame, null); assert.equal(returned, 1);
});

test('model preparation queued before disposal cannot revive a disposed cache', async () => {
    const models = new SceneModels();
    const pending = models.prepare(createScene('blank'));
    models.dispose();
    await assert.rejects(pending, error => error instanceof DOMException && error.name === 'AbortError');
    await assert.rejects(models.prepare(createScene('blank')), /释放/);
});
