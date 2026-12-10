import { afterEach, expect, test } from "bun:test";
import { collectEditorLibraryMedia, collectEditorProjectMedia, readEditorProjectMedia } from "../src/services/editor/editor-project-media";
import type { ProjectAsset, ShotArtifact } from "../src/services/api/projects";
import type { Asset } from "../src/stores/use-asset-store";

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
});

test("collects usable project media and deduplicates shot resources", () => {
    const assets = [{ id: "asset", title: "镜头", mediaType: "video", storageKey: "resource:one" }, { id: "missing", mediaType: "video" }, { id: "text", mediaType: "text", storageKey: "resource:text" }] as ProjectAsset[];
    const shots = [{ id: "duplicate", type: "video", resourceId: "one", status: "ready" }, { id: "audio", type: "audio", resourceId: "two", status: "ready", version: 2 }, { id: "pending", type: "video", resourceId: "three", status: "running" }] as ShotArtifact[];
    expect(collectEditorProjectMedia(assets, shots).map(item => item.id)).toEqual(["asset", "audio"]);
});

test("standalone picker only includes readable, non-archived library media", () => {
    const assets = [
        { id: "clip", title: "剪辑素材", kind: "video", data: { storageKey: "resource:clip" } },
        { id: "image", title: "封面", kind: "image", data: { storageKey: "resource:image" } },
        { id: "no-file", kind: "audio", data: {} },
        { id: "archived", kind: "video", status: "archived", data: { storageKey: "resource:old" } },
        { id: "text", kind: "text", data: { content: "not media" } },
    ] as Asset[];
    expect(collectEditorLibraryMedia(assets).map(item => item.id)).toEqual(["clip", "image"]);
});

test("resource import uses authenticated proxy, propagates errors and cancellation", async () => {
    Object.defineProperty(globalThis, "window", { value: { location: { href: "https://editor.example/projects/film/editor" } }, configurable: true });
    const item = { id: "clip", name: "shot.mp4", kind: "video" as const, storageKey: "resource:one" };
    const controller = new AbortController();
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        expect(url.searchParams.get("proxy")).toBe("1");
        expect(url.searchParams.has("direct")).toBe(false);
        expect(init?.credentials).toBe("include"); expect(init?.signal).toBe(controller.signal);
        return new Response(new Blob(["media"], { type: "video/mp4" }));
    }) as typeof fetch;
    const file = await readEditorProjectMedia(item, controller.signal);
    expect(file.name).toBe("shot.mp4"); expect(await file.text()).toBe("media");
    globalThis.fetch = (async () => new Response("forbidden", { status: 403 })) as typeof fetch;
    await expect(readEditorProjectMedia(item, controller.signal)).rejects.toThrow("403");
    controller.abort();
    let requested = false;
    globalThis.fetch = (async () => { requested = true; throw new Error("must not fetch"); }) as typeof fetch;
    await expect(readEditorProjectMedia(item, controller.signal)).rejects.toThrow();
    expect(requested).toBe(false);
});
