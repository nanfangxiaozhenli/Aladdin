import { nanoid } from "nanoid";
import { getActiveUserScope } from "@/lib/user-scope";
import { saveCanvasProjectTransaction } from "@/services/user-data-sync";
import type { CanvasNodeData, CanvasConnection } from "@/types/canvas";
import type { DirectorDocumentEnvelope, DirectorBinding } from "@/types/director-document";
import type { DirectorCanvasAccess } from "./canvas-integration";

/** Preserve internal scene identities while giving a copied group an independent document. */
export function prepareDirectorNodeCopies(sources: CanvasNodeData[], copies: CanvasNodeData[], available: DirectorDocumentEnvelope[]) {
    const documents: DirectorDocumentEnvelope[] = [], bindings: DirectorBinding[] = [];
    const identities = new Map<string, string>();
    const nodes = copies.map((node) => {
        const source = sources.find((item) => item.id === node.metadata?.copiedFromNodeId);
        const documentId = source?.metadata?.directorDocumentId, sceneId = source?.metadata?.directorSceneId;
        if (!documentId) return node;
        const document = available.find((item) => item.documentId === documentId);
        if (!document || !document.document.scenes.some((scene) => scene.id === sceneId)) throw Error("复制来源工程或戏段缺失，请打开来源画布后重新复制");
        let identity = identities.get(documentId);
        if (!identity) {
            identity = nanoid(); identities.set(documentId, identity);
            documents.push({ ...structuredClone(document), documentId: identity, editRevision: 0, outputs: [] });
        }
        bindings.push({ nodeId: node.id, documentId: identity, sceneId: sceneId! });
        return { ...node, metadata: { ...node.metadata, directorDocumentId: identity, directorSceneId: sceneId } };
    });
    return { nodes, documents, bindings };
}

export async function commitDirectorNodeCopies(canvasId: string, scope: string, sources: CanvasNodeData[], copies: CanvasNodeData[], available: DirectorDocumentEnvelope[], nodes: CanvasNodeData[], connections: CanvasConnection[], access: DirectorCanvasAccess, assertActive: () => void) {
    if (scope === "guest" || getActiveUserScope() !== scope) throw Error("账号已切换，请重新复制导演台节点");
    const prepared = prepareDirectorNodeCopies(sources, copies, available);
    const replacements = new Map(prepared.nodes.map((node) => [node.id, node]));
    const sourceGraph = JSON.stringify([access.nodes(), access.connections()]);
    await saveCanvasProjectTransaction(canvasId, {
        scope,
        assertActive: () => { assertActive(); if (getActiveUserScope() !== scope || JSON.stringify([access.nodes(), access.connections()]) !== sourceGraph) throw Error("复制期间账号或画布已变化，当前编辑已保留，请重试"); },
        prepare: (project) => ({ ...project, nodes: nodes.map((node) => replacements.get(node.id) || node), connections, directorDocuments: [...(project.directorDocuments || []), ...prepared.documents], directorBindings: [...(project.directorBindings || []), ...prepared.bindings] }),
        onCommit: (project) => access.commit(project.nodes, project.connections),
    });
}
