import type { SceneDocument } from "@/lib/canvas/director/core/scenes/sequence-project";

/** A private model cache validates every scene, then releases its resources without mounting an editor. */
export async function validateDirectorImportModels(document: SceneDocument) {
    if (!document.resources.length) return;
    const [{ SceneModels }, { prepareDocumentModels }] = await Promise.all([
        import("@/lib/canvas/director/core/resources/scene-models"),
        import("@/lib/canvas/director/core/scenes/document-models"),
    ]);
    const models = new SceneModels();
    try { await prepareDocumentModels(models, document); }
    finally { models.dispose(); }
}
