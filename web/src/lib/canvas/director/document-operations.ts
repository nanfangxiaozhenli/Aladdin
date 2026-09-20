import { nanoid } from "nanoid";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";

/** Copy only document identities; shared immutable resources retain their owner-checked IDs. */
export function copyDirectorDocuments(source: Partial<CanvasProject>) {
    const documents = structuredClone(source.directorDocuments || []);
    const ids = new Map(documents.map((item) => [item.documentId, nanoid()]));
    for (const item of documents) {
        item.documentId = ids.get(item.documentId)!;
        item.editRevision = 0;
        item.outputs = [];
    }
    return {
        nodes: (source.nodes || []).map((node) => node.metadata?.directorDocumentId ? {
            ...node, metadata: { ...node.metadata, directorDocumentId: ids.get(node.metadata.directorDocumentId), directorOutput: undefined },
        } : node),
        directorDocuments: documents,
        directorBindings: (source.directorBindings || []).filter((binding) => ids.has(binding.documentId)).map((binding) => ({ ...binding, documentId: ids.get(binding.documentId)! })),
        directorLegacyArchives: structuredClone(source.directorLegacyArchives || []),
    };
}

export function archiveLegacyDirectorScenes(project: CanvasProject) {
    const archives = [...(project.directorLegacyArchives || [])];
    for (const scene of project.directorScenes || []) {
        if (archives.some((archive) => archive.id === scene.id)) continue;
        archives.push({ id: scene.id, archivedAt: new Date().toISOString(), scene: structuredClone(scene), bindings: project.nodes.filter((node) => !node.metadata?.directorDocumentId && node.metadata?.directorSceneId === scene.id).map((node) => ({ nodeId: node.id, metadata: structuredClone(node.metadata) })) });
    }
    return archives;
}
