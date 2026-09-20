import { describe, expect, it } from "bun:test";
import { archiveLegacyDirectorScenes, copyDirectorDocuments } from "../src/lib/canvas/director/document-operations";
import { importPortable } from "../src/services/director/resources";
import { createScene } from "../src/lib/canvas/director/core/scenes";
import type { CanvasProject } from "../src/stores/canvas/use-canvas-store";

describe("director canvas identity and archive protection", () => {
    it("copies document identity without sharing writable state or reusing output slots", async () => {
        const envelope = await importPortable(createScene("blank"), { documentId: "original", transport: { upload: async () => { throw Error("blank needs no upload"); }, download: async () => { throw Error("unused"); } } });
        const source = { nodes: [{ id: "node", metadata: { directorDocumentId: "original", directorSceneId: envelope.document.activeSceneId } }], directorDocuments: [envelope], directorBindings: [{ nodeId: "node", documentId: "original", sceneId: envelope.document.activeSceneId }] } as Partial<CanvasProject>;
        const copy = copyDirectorDocuments(source);
        expect(copy.directorDocuments[0].documentId).not.toBe("original");
        expect(copy.nodes[0].metadata?.directorDocumentId).toBe(copy.directorBindings[0].documentId);
        copy.directorDocuments[0].document.scenes[0].name = "copy-only";
        expect(envelope.document.scenes[0].name).not.toBe("copy-only");
        expect(copy.directorDocuments[0].outputs).toEqual([]);
    });
    it("archives the exact legacy data once and preserves original binding metadata", () => {
        const scene = { id: "legacy", version: 1, customOriginalField: "keep" };
        const source = { directorScenes: [scene], nodes: [{ id: "old-node", metadata: { directorSceneId: "legacy", content: "existing-film" } }] } as unknown as CanvasProject;
        const archives = archiveLegacyDirectorScenes(source);
        expect(archives[0].scene).toEqual(scene);
        expect(archives[0].scene).not.toBe(scene);
        expect(archives[0].bindings).toEqual([{ nodeId: "old-node", metadata: source.nodes[0].metadata }]);
        expect(archiveLegacyDirectorScenes({ ...source, directorLegacyArchives: archives })).toEqual(archives);
    });
});
