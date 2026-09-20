import { nanoid } from "nanoid";
import { getActiveUserScope } from "@/lib/user-scope";
import { canvasContentHash } from "@/lib/canvas/canvas-content";
import { fitNodeSize } from "@/lib/canvas/canvas-node-size";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { archiveLegacyDirectorScenes } from "@/lib/canvas/director/document-operations";
import { resourceFileUrl, resourceStorageKey, uploadResourceFile } from "@/services/api/resources";
import { ensureCanvasNodeAsset } from "@/services/project-asset-sync";
import { saveCanvasProjectTransaction, saveRemoteUserDataNow } from "@/services/user-data-sync";
import { flushCanvasStorePersistence, useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type Position } from "@/types/canvas";
import type { DirectorBinding, DirectorDocumentEnvelope } from "@/types/director-document";

export type DirectorSessionToken = { scope: string; canvasId: string; documentId: string; nodeId: string; sceneId: string; editRevision: number; viewSceneId?: string; sceneTargets?: Record<string, string> };
export type DirectorOutput = { blob: Blob; kind: "image" | "video"; sceneId: string; cameraId?: string; start: number; end: number; width: number; height: number; prompt: string };
export type DirectorCanvasAccess = {
    nodes: () => CanvasNodeData[];
    connections: () => CanvasConnection[];
    commit: (nodes: CanvasNodeData[], connections: CanvasConnection[]) => void;
};

export function assertDirectorContext(token: DirectorSessionToken, access?: DirectorCanvasAccess) {
    if (!token.scope || token.scope === "guest" || getActiveUserScope() !== token.scope) throw Error("账号已切换，请重新打开导演台");
    const project = useCanvasStore.getState().openProject(token.canvasId);
    const envelope = project?.directorDocuments?.find((item) => item.documentId === token.documentId);
    const binding = project?.directorBindings?.find((item) => item.nodeId === token.nodeId);
    const node = (access?.nodes() || project?.nodes || []).find((item) => item.id === token.nodeId);
    if (!project || !envelope || !node || binding?.documentId !== token.documentId || binding.sceneId !== token.sceneId || envelope.editRevision !== token.editRevision || !envelope.document.scenes.some((scene) => scene.id === token.sceneId)) throw Error("工程、戏段、目标或编辑版本已变化，请重新生成输出");
    return { project, envelope, node };
}

export async function persistDirectorCanvas(canvasId: string, scope: string) {
    if (getActiveUserScope() !== scope) throw Error("账号已切换，已停止保存");
    await flushCanvasStorePersistence();
    await saveRemoteUserDataNow(canvasId);
    if (getActiveUserScope() !== scope) throw Error("账号已切换，已停止保存");
    const current = useCanvasStore.getState().openProject(canvasId);
    if (!current || current.remoteContentHash !== await canvasContentHash(current)) throw Error("已缓存到本机，最新修改仍待同步，请重试保存");
}

export async function commitDirectorEnvelope(canvasId: string, scope: string, envelope: DirectorDocumentEnvelope, graph?: { nodes: CanvasNodeData[]; bindings: DirectorBinding[]; connections?: CanvasConnection[] }, options: { assertActive?: () => void; onCommit?: DirectorCanvasAccess["commit"]; approvedUnbindings?: DirectorBinding[] } = {}) {
    if (getActiveUserScope() !== scope || scope === "guest") throw Error("请先登录后保存导演工程");
    return saveCanvasProjectTransaction(canvasId, {
        scope, assertActive: options.assertActive,
        onCommit: options.onCommit ? (saved) => options.onCommit!(saved.nodes, saved.connections) : undefined,
        prepare: (project) => {
            const previous = project.directorDocuments?.find((item) => item.documentId === envelope.documentId);
            if (previous && previous.editRevision > envelope.editRevision) throw Error("保存响应已过期，保留当前编辑");
            const outputs = [...new Map([...(previous?.outputs || []), ...(envelope.outputs || [])].map((output) => [output.operationId, output])).values()];
            if (outputs.length > 1000) throw Error("导演输出记录已超过 1000 条，请复制工程后继续输出；既有记录已保留");
            const next = { ...envelope, ...(outputs.length ? { outputs } : {}) };
            const removed = (project.directorBindings || []).filter((binding) => binding.documentId === envelope.documentId && !envelope.document.scenes.some((scene) => scene.id === binding.sceneId));
            if (removed.some((binding) => !options.approvedUnbindings?.some((approved) => approved.documentId === binding.documentId && approved.sceneId === binding.sceneId && approved.nodeId === binding.nodeId))) throw Error("删除的戏段仍有目标绑定，请先确认解除绑定");
            const removedNodes = new Set(removed.map((binding) => binding.nodeId));
            return { ...project,
                directorDocuments: [...(project.directorDocuments || []).filter((item) => item.documentId !== envelope.documentId), next],
                directorBindings: (graph?.bindings || project.directorBindings || []).filter((binding) => binding.documentId !== envelope.documentId || envelope.document.scenes.some((scene) => scene.id === binding.sceneId)),
                nodes: (graph?.nodes || project.nodes).map((node) => removedNodes.has(node.id) ? { ...node, metadata: { ...node.metadata, directorDocumentId: undefined, directorSceneId: undefined } } : node),
                ...(graph ? { connections: graph.connections || project.connections } : {}),
                directorLegacyArchives: archiveLegacyDirectorScenes(project), directorScenes: [],
            };
        },
    });
}

function directorManagementContext(canvasId: string, scope: string, documentId: string, assertActive: () => void) {
    assertActive();
    if (!scope || scope === "guest" || getActiveUserScope() !== scope) throw Error("账号已切换或未登录，已停止工程管理操作");
    const project = useCanvasStore.getState().openProject(canvasId);
    const envelope = project?.directorDocuments?.find((item) => item.documentId === documentId);
    if (!project || !envelope) throw Error("导演工程不存在或已删除，请刷新工程列表");
    return { project, envelope };
}

/** An explicit scene binding creates its target only after the same CAS saves both. */
export async function bindDirectorScene(canvasId: string, scope: string, documentId: string, sceneId: string, position: Position, access: DirectorCanvasAccess, assertActive: () => void): Promise<string> {
    const initial = directorManagementContext(canvasId, scope, documentId, assertActive);
    const graph = JSON.stringify([access.nodes(), access.connections()]);
    if (JSON.stringify([initial.project.nodes, initial.project.connections]) !== graph) throw Error("画布正在同步编辑，请稍后重试绑定");
    const scene = initial.envelope.document.scenes.find((item) => item.id === sceneId);
    if (!scene) throw Error("戏段不存在或已删除，请刷新工程列表");
    const existing = initial.project.directorBindings?.find((item) => item.documentId === documentId && item.sceneId === sceneId);
    if (existing) {
        const target = access.nodes().find((node) => node.id === existing.nodeId);
        if (!target || target.type !== CanvasNodeType.Video || target.metadata?.directorDocumentId !== documentId || target.metadata.directorSceneId !== sceneId) throw Error("戏段绑定目标已变化，请刷新画布后重试");
        return target.id;
    }
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) throw Error("镜头目标位置无效");
    const node = createCanvasNode(CanvasNodeType.Video, position, { workflowKind: "shot", generationMode: "video", status: "idle", directorDocumentId: documentId, directorSceneId: sceneId });
    node.title = scene.name || initial.envelope.name;
    await saveCanvasProjectTransaction(canvasId, {
        scope,
        assertActive: () => {
            const current = directorManagementContext(canvasId, scope, documentId, assertActive);
            if (current.envelope.editRevision !== initial.envelope.editRevision || !current.envelope.document.scenes.some((item) => item.id === sceneId) || current.project.directorBindings?.some((item) => item.documentId === documentId && item.sceneId === sceneId)) throw Error("工程版本或戏段绑定已变化，请刷新后重试");
            if (JSON.stringify([access.nodes(), access.connections()]) !== graph || JSON.stringify([current.project.nodes, current.project.connections]) !== graph) throw Error("绑定期间画布已更新，当前编辑已保留，请重试");
        },
        prepare: (project) => ({ ...project, nodes: [...access.nodes(), node], connections: access.connections(), directorBindings: [...(project.directorBindings || []), { nodeId: node.id, documentId, sceneId }] }),
        onCommit: (saved) => access.commit(saved.nodes, saved.connections),
    });
    return node.id;
}

/** Removing an editable document leaves its targets, media, provenance and legacy archives intact. */
export async function deleteDirectorDocument(canvasId: string, scope: string, documentId: string, expectedRevision: number, access: DirectorCanvasAccess, assertActive: () => void): Promise<void> {
    const initial = directorManagementContext(canvasId, scope, documentId, assertActive);
    if (!Number.isSafeInteger(expectedRevision) || initial.envelope.editRevision !== expectedRevision) throw Error("导演工程版本已变化，请刷新后再删除");
    const graph = JSON.stringify([access.nodes(), access.connections()]);
    if (JSON.stringify([initial.project.nodes, initial.project.connections]) !== graph) throw Error("画布正在同步编辑，请稍后重试删除");
    const initialBindings = JSON.stringify(initial.project.directorBindings || []);
    await saveCanvasProjectTransaction(canvasId, {
        scope,
        assertActive: () => {
            const current = directorManagementContext(canvasId, scope, documentId, assertActive);
            if (current.envelope.editRevision !== expectedRevision || JSON.stringify(current.project.directorBindings || []) !== initialBindings) throw Error("工程版本或绑定已变化，请刷新后再删除");
            if (JSON.stringify([access.nodes(), access.connections()]) !== graph || JSON.stringify([current.project.nodes, current.project.connections]) !== graph) throw Error("删除期间画布已更新，当前编辑已保留，请重试");
        },
        prepare: (project) => ({
            ...project,
            directorDocuments: project.directorDocuments!.filter((item) => item.documentId !== documentId),
            directorBindings: (project.directorBindings || []).filter((item) => item.documentId !== documentId),
            nodes: access.nodes().map((node) => {
                if (node.metadata?.directorDocumentId !== documentId) return node;
                const { directorDocumentId: _documentId, directorSceneId: _sceneId, ...metadata } = node.metadata;
                return { ...node, metadata };
            }),
            connections: access.connections(),
        }),
        onCommit: (saved) => access.commit(saved.nodes, saved.connections),
    });
}

const operations = new Map<string, Promise<void>>();

/** Upload and asset registration finish before one synchronous graph commit. */
export function applyDirectorOutput(token: DirectorSessionToken, output: DirectorOutput, operationId: string, replacePrompt: boolean, access: DirectorCanvasAccess, assertSession: () => void) {
    const key = `${token.scope}:${token.canvasId}:${operationId}`;
    const pending = operations.get(key);
    if (pending) return pending;
    const task = (async () => {
        assertSession();
        const source = useCanvasStore.getState().openProject(token.canvasId);
        const sourceEnvelope = source?.directorDocuments?.find((item) => item.documentId === token.documentId);
        if (getActiveUserScope() !== token.scope || !token.scope || token.scope === "guest") throw Error("账号已切换，请重新打开导演台");
        if (sourceEnvelope?.outputs?.some((item) => item.operationId === operationId)) { await persistDirectorCanvas(token.canvasId, token.scope); return; }
        const scene = sourceEnvelope?.document.scenes.find((item) => item.id === token.sceneId);
        const pendingTarget = !token.nodeId && scene ? createCanvasNode(CanvasNodeType.Video, { x: 200, y: 200 }, { workflowKind: "shot", directorDocumentId: token.documentId, directorSceneId: token.sceneId, generationMode: "video" }) : undefined;
        if (pendingTarget) pendingTarget.title = scene!.name;
        const targetId = pendingTarget?.id || token.nodeId;
        // An unbound scene's target remains private until the same CAS commits its media and binding.
        const context = () => {
            if (!pendingTarget) return assertDirectorContext(token, access);
            const project = useCanvasStore.getState().openProject(token.canvasId);
            const envelope = project?.directorDocuments?.find((item) => item.documentId === token.documentId);
            if (getActiveUserScope() !== token.scope || !project || !envelope || envelope.editRevision !== token.editRevision || !envelope.document.scenes.some((item) => item.id === token.sceneId) || project.directorBindings?.some((item) => item.documentId === token.documentId && item.sceneId === token.sceneId)) throw Error("工程、戏段、目标或编辑版本已变化，请重新生成输出");
            return { project, envelope, node: pendingTarget };
        };
        const initial = context();
        if (initial.envelope.outputs?.some((item) => item.operationId === operationId)) { await persistDirectorCanvas(token.canvasId, token.scope); return; }
        if ((initial.envelope.outputs?.length || 0) >= 1000) throw Error("导演输出记录已达到 1000 条，请复制工程后继续输出；既有记录已保留");
        if (output.sceneId !== token.sceneId) throw Error("回写戏段与目标绑定不一致");
        const extension = output.kind === "image" ? "png" : output.blob.type.includes("webm") ? "webm" : "mp4";
        const resource = await uploadResourceFile(output.blob, output.kind, { fileName: `${initial.node.title}.${extension}`, idempotencyKey: `director:${operationId}` });
        assertSession();
        const { project, node } = context();
        const slot = output.kind === "image" ? "directorPreviewNodeId" : "directorClayVideoNodeId";
        const outputId = node.metadata?.[slot] || `${output.kind}-director-${nanoid()}`;
        const existing = access.nodes().find((item) => item.id === outputId);
        const size = fitNodeSize(output.width, output.height);
        const provenance = { operationId, documentId: token.documentId, sceneId: token.sceneId, editRevision: token.editRevision, cameraId: output.cameraId, start: output.start, end: output.end, createdAt: new Date().toISOString(), mimeType: output.blob.type };
        let mediaNode: CanvasNodeData = {
            ...existing, id: outputId, type: output.kind === "image" ? CanvasNodeType.Image : CanvasNodeType.Video,
            title: `${node.title} · ${output.kind === "image" ? "导演台构图" : "参考视频"}`,
            position: existing?.position || { x: node.position.x - size.width - 36, y: node.position.y }, ...size,
            metadata: { ...existing?.metadata, content: resourceFileUrl(resource.id), storageKey: resourceStorageKey(resource.id), mimeType: output.blob.type, bytes: output.blob.size, naturalWidth: output.width, naturalHeight: output.height, durationMs: (output.end - output.start) * 1000, hasAudio: false, status: "success", workflowKind: output.kind === "image" ? "reference_set" : "reference_video", directorOutput: provenance },
        };
        const asset = await ensureCanvasNodeAsset({ canvasId: token.canvasId, domainProjectId: project.projectId, node: mediaNode, source: "canvas-manual" });
        assertSession();
        const latest = context();
        mediaNode = { ...mediaNode, metadata: { ...mediaNode.metadata, assetId: asset.assetId } };
        const nodes = [...access.nodes(), ...(pendingTarget ? [pendingTarget] : [])].filter((item) => item.id !== outputId).map((item) => item.id === targetId ? {
            ...item, metadata: { ...item.metadata, [slot]: outputId, ...(replacePrompt ? { composerContent: output.prompt } : {}), referenceAssetNodeIds: [...new Set([...(item.metadata?.referenceAssetNodeIds || []), outputId])] },
        } : item);
        nodes.push(mediaNode);
        const connections = [...access.connections()];
        if (!connections.some((item) => item.fromNodeId === outputId && item.toNodeId === targetId)) connections.push({ id: nanoid(), fromNodeId: outputId, toNodeId: targetId });
        const envelope = { ...latest.envelope, outputs: [...(latest.envelope.outputs || []), { ...provenance, resourceId: resource.id, storageKey: resourceStorageKey(resource.id), nodeId: outputId, kind: output.kind }] };
        const sourceGraph = JSON.stringify([access.nodes(), access.connections()]);
        await saveCanvasProjectTransaction(token.canvasId, {
            scope: token.scope,
            assertActive: () => {
                assertSession();
                context();
                if (JSON.stringify([access.nodes(), access.connections()]) !== sourceGraph) throw Error("输出保存期间画布已更新，请重试回写");
            },
            prepare: (project) => ({ ...project, nodes, connections, directorBindings: [...(project.directorBindings || []), ...(pendingTarget ? [{ nodeId: targetId, documentId: token.documentId, sceneId: token.sceneId }] : [])], directorDocuments: project.directorDocuments!.map((item) => item.documentId === envelope.documentId ? envelope : item) }),
            onCommit: (saved) => access.commit(saved.nodes, saved.connections),
        });
    })();
    operations.set(key, task);
    void task.finally(() => operations.delete(key)).catch(() => undefined);
    return task;
}
