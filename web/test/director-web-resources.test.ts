import { describe, expect, it } from "bun:test";
import { demoProject, entity, getFrameCount } from "../src/lib/canvas/director/core/model";
import { defaultSurfaceLayer } from "../src/lib/canvas/director/core/media/model";
import { packModelFiles } from "../src/lib/canvas/director/core/resources/model-package";
import { modelResourceId } from "../src/lib/canvas/director/core/resources/project-resources";
import { assertSceneDocument, duplicateDocumentScene, readSceneDocument } from "../src/lib/canvas/director/core/scenes/sequence-project";
import { sceneContentHash } from "../src/lib/canvas/director/core/scenes/continue-scene";
import { assertDirectorEnvelope, diagnoseDirectorResources, directorSha256, exportPortable, hydrateRuntime, importPortable, repairDirectorResource, repairDirectorResourceFromPortable, type DirectorResourceTransport } from "../src/services/director/resources";
import { validateDirectorImportModels } from "../src/services/director/import-preflight";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";
// 16x16, 5 frames, VP9 WebM produced with ffmpeg. This is an actual video, not a data placeholder.
const webm = "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAI8EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggIm7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjIuMy4xMDBXQYxMYXZmNjIuMy4xMDBEiYhAaQAAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIq0pvAU6bBX2cgQAitZyDdW5kiIEAhoVWX1ZQOYOBASPjg4QCYloA4JCwgRC6gRCagQJVsIRVuYEBElTDZ0B/c3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2Mi4zLjEwMHNz2mPAi2PFiKtKbwFOmwV9Z8ilRaOHRU5DT0RFUkSHmExhdmM2Mi4xMS4xMDAgbGlidnB4LXZwOWfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDAuMjAwMDAwMDAwAB9DtnX554EAo6CBAACAgkmDQgAA8AD2ADgkHBhKAAAwYAAAEL///UiMAKOTgQAoAIYAQJKcAFAAAAMgAABCQKOTgQBQAIYAQJKcAE7gAAMgAABCQKOTgQB4AIYAQJKcAFAAAAMgAABCQKOTgQCgAIYAQJKcAE1AAAMgAABCQBxTu2uRu4+zgQC3iveBAfGCAajwgQM=";
const bytes = (base64: string) => Uint8Array.from(atob(base64), value => value.charCodeAt(0));
async function fixture() {
    const p = demoProject(); p.version = 2;
    const pack = packModelFiles("triangle.gltf", [{ path: "triangle.gltf", bytes: new TextEncoder().encode(JSON.stringify({ asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ name: "三角形" }], scene: 0 })) }]);
    const id = await modelResourceId(pack);
    p.resources = [{ id, name: "测试模型", package: pack, license: "CC0", source: "test", copyright: "" }];
    const prop = entity("prop", "external-model", "模型"); prop.external = { resourceId: id, appearance: "original", unitScale: 1, orientation: [0, 0, 0] }; p.entities.push(prop);
    const mediaId = `media-${await directorSha256(bytes(webm))}`;
    p.media = [{ id: mediaId, name: "测试视频.webm", mime: "video/webm", data: `data:video/webm;base64,${webm}`, width: 16, height: 16, duration: 0.2 }];
    prop.surface = { layers: [defaultSurfaceLayer(mediaId)] };
    p.references = [{ id: "ref-1", name: "参考图.png", data: `data:image/png;base64,${png}` }];
    p.production = { fixedPrompt: "文本 data:image/png;base64,不是文件；resource:保留", notes: [], sceneReferenceIds: ["ref-1"] };
    const document = duplicateDocumentScene(readSceneDocument(p), "scene-main", "接拍", "next");
    const source = document.scenes[0], frameIndex = getFrameCount(0, source.state.duration, source.state.fps) - 1;
    document.scenes[1].origin = { version: 1, sceneId: source.id, sceneName: source.name, sourceHash: await sceneContentHash(source.state), frameIndex, time: frameIndex / source.state.fps, fps: source.state.fps, duration: source.state.duration, state: structuredClone(source.state), notes: [], objects: [], cameraId: source.state.cuts[0].cameraId };
    assertSceneDocument(document); return document;
}
function memoryTransport() {
    const blobs = new Map<string, Blob>(); let uploads = 0;
    const transport: DirectorResourceTransport = {
        async upload(blob, meta) { uploads++; const resourceId = `remote-${meta.id}`; blobs.set(resourceId, blob); return { resourceId }; },
        async download(entry) { const blob = blobs.get(entry.resourceId); if (!blob) throw Error("missing resource"); return blob; },
    };
    return { transport, blobs, uploads: () => uploads };
}
describe("director Web portable resource boundary", () => {
    it("round-trips a real model package, video, references and frozen continuity snapshot", async () => {
        const source = await fixture(), before = structuredClone(source), m = memoryTransport();
        const envelope = await importPortable(source, { documentId: "doc-a", transport: m.transport });
        expect(source).toEqual(before); expect(envelope.resources).toHaveLength(3); expect(m.uploads()).toBe(3);
        expect(JSON.stringify(envelope)).not.toContain(webm); expect(JSON.stringify(envelope)).not.toContain(png);
        expect(envelope.document.scenes[0].state.production?.fixedPrompt).toEqual(source.scenes[0].state.production?.fixedPrompt);
        expect(envelope.document.scenes[1].origin?.state.references[0].dataRef).toBe(envelope.document.scenes[0].state.references[0].dataRef);
        expect(await hydrateRuntime(envelope, m.transport)).toEqual(source);
        const portable = JSON.parse(await (await exportPortable(envelope, m.transport)).text());
        assertSceneDocument(portable); expect(portable).toEqual(source);
        const again = await importPortable(portable, { documentId: "doc-a", editRevision: 1, transport: m.transport, previous: envelope });
        expect(m.uploads()).toBe(3); expect(again.editRevision).toBe(1);
    });
    it("upgrades native v1 only at the file boundary", async () => {
        const m = memoryTransport(), source = demoProject();
        const e = await importPortable(JSON.stringify(source), { documentId: "legacy-file", transport: m.transport });
        expect((await hydrateRuntime(e, m.transport)).version).toBe(3); expect(e.document.scenes).toHaveLength(1);
    });
    it("rejects structurally valid but unusable model imports before uploading or replacing a document", async () => {
        const source = await fixture(), before = structuredClone(source), m = memoryTransport();
        await expect(importPortable(source, { documentId: "invalid-runtime", transport: m.transport, validateRuntime: validateDirectorImportModels })).rejects.toThrow(/网格|骨架/);
        expect(m.uploads()).toBe(0); expect(source).toEqual(before);
    });
    it("rechecks account and cancellation after asynchronous runtime validation before uploading", async () => {
        const source = await fixture(), m = memoryTransport(), controller = new AbortController();
        await expect(importPortable(source, { documentId: "closed-import", transport: m.transport, signal: controller.signal, validateRuntime: async () => { controller.abort(); } })).rejects.toThrow();
        expect(m.uploads()).toBe(0);
    });
    it("validates all content identities before any upload or current-document mutation", async () => {
        const source = await fixture(), m = memoryTransport(); source.media![0].id = `media-${"0".repeat(64)}`;
        source.scenes.forEach(s => { s.state.entities.at(-1)!.surface!.layers[0].resourceId = source.media![0].id; if (s.origin) s.origin.state.entities.at(-1)!.surface!.layers[0].resourceId = source.media![0].id; });
        await expect(importPortable(source, { documentId: "doc-a", transport: m.transport })).rejects.toThrow("媒体资源内容"); expect(m.uploads()).toBe(0);
    });
    it("rejects missing, altered bytes, unreferenced manifests and wrong kinds", async () => {
        const m = memoryTransport(), e = await importPortable(await fixture(), { documentId: "doc-a", transport: m.transport });
        const r = e.resources[0], original = m.blobs.get(r.resourceId)!;
        m.blobs.set(r.resourceId, new Blob([new Uint8Array(original.size)]));
        await expect(hydrateRuntime(e, m.transport)).rejects.toThrow("内容校验失败");
        m.blobs.delete(r.resourceId); await expect(hydrateRuntime(e, m.transport)).rejects.toThrow("missing");
        const broken = structuredClone(e); broken.document.resources[0].packageRef = e.resources[1].id;
        expect(() => assertDirectorEnvelope(broken)).toThrow("类型错误");
    });
    it("aborts stale sessions and does not return a partial upload result", async () => {
        const source = await fixture(), m = memoryTransport(), controller = new AbortController();
        const upload = m.transport.upload;
        m.transport.upload = async (...args) => { const result = await upload(...args); controller.abort(); return result; };
        await expect(importPortable(source, { documentId: "doc-a", transport: m.transport, signal: controller.signal })).rejects.toThrow(); expect(m.uploads()).toBe(1);
    });
    it("preserves host outputs without polluting the native portable file", async () => {
        const m = memoryTransport(), e = await importPortable(await fixture(), { documentId: "doc-a", transport: m.transport });
        e.outputs = [{ operationId: "op", documentId: "doc-a", sceneId: "scene-main", editRevision: 0, start: 0, end: 0, createdAt: new Date().toISOString(), mimeType: "image/png", resourceId: "output-1", storageKey: "resource:output-1", nodeId: "node-1", kind: "image" }];
        const next = await importPortable(await hydrateRuntime(e, m.transport), { documentId: "doc-a", editRevision: 1, transport: m.transport, previous: e });
        expect(next.outputs).toEqual(e.outputs); expect(JSON.parse(await (await exportPortable(next, m.transport)).text()).outputs).toBeUndefined();
    });
    it("diagnoses missing originals and repairs from a portable file without changing source semantics", async () => {
        const source = await fixture(), m = memoryTransport(), e = await importPortable(source, { documentId: "doc-a", transport: m.transport });
        const before = structuredClone(e), resource = e.resources[0]; m.blobs.delete(resource.resourceId);
        const problems = await diagnoseDirectorResources(e, m.transport); expect(problems).toHaveLength(1); expect(problems[0].id).toBe(resource.id);
        await expect(repairDirectorResource(e, resource.id, new Blob(["wrong original"]), m.transport)).rejects.toThrow("不一致");
        const repaired = await repairDirectorResourceFromPortable(e, resource.id, source, m.transport);
        expect(repaired.editRevision).toBe(1); expect(e).toEqual(before); expect(await hydrateRuntime(repaired, m.transport)).toEqual(source);
    });
});
