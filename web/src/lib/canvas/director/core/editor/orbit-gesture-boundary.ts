import { document, window } from '../web-scope';

/** End OrbitControls gestures before the ShadowRoot stops pointerup at the host boundary. */
export function bindOrbitGestureBoundary(canvas: HTMLCanvasElement, signal: AbortSignal) {
    const pointers = new Map<number, string>();
    const cancel = (pointerId: number) => {
        const pointerType = pointers.get(pointerId);
        if (pointerType === undefined) return;
        pointers.delete(pointerId);
        // Three r185 listens for pointerup on ownerDocument, but pointercancel on
        // the canvas. Use its public DOM cancellation path without leaking a host
        // event or accessing private controls state. Target handlers (including
        // TransformControls' commit) have already run when root pointerup fires.
        canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId, pointerType }));
    };
    const cancelAll = () => { for (const id of [...pointers.keys()]) cancel(id); };
    canvas.addEventListener('pointerdown', event => pointers.set(event.pointerId, event.pointerType), { signal });
    canvas.addEventListener('pointercancel', event => pointers.delete(event.pointerId), { signal });
    canvas.addEventListener('lostpointercapture', event => cancel(event.pointerId), { signal });
    document.addEventListener('pointerup', event => cancel(event.pointerId), { signal });
    document.addEventListener('visibilitychange', cancelAll, { signal });
    window.addEventListener('blur', cancelAll, { signal });
    signal.addEventListener('abort', cancelAll, { once: true });
}
