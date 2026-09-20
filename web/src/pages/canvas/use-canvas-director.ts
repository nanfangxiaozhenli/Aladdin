import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { App } from "antd";
import { nanoid } from "nanoid";
import { getActiveUserScope } from "@/lib/user-scope";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type Position } from "@/types/canvas";
import type { SceneTemplate } from "@/lib/canvas/director/core/scenes";
import { commitDirectorEnvelope, bindDirectorScene, deleteDirectorDocument } from "@/services/director/canvas-integration";

type Options = {
    projectId: string;
    nodesRef: { current: CanvasNodeData[] };
    connectionsRef: { current: CanvasConnection[] };
    getCanvasCenter: () => Position;
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    setSelectedNodeIds: Dispatch<SetStateAction<Set<string>>>;
    setSelectedConnectionId: Dispatch<SetStateAction<string | null>>;
    setDirectorNodeId: Dispatch<SetStateAction<string | null>>;
};

export function useCanvasDirector({ projectId, nodesRef, connectionsRef, getCanvasCenter, setNodes, setConnections, setSelectedNodeIds, setSelectedConnectionId, setDirectorNodeId }: Options) {
    const { message } = App.useApp();
    const lifetime = useRef({ projectId, active: true, generation: 0 });
    if (lifetime.current.projectId !== projectId) lifetime.current = { projectId, active: true, generation: lifetime.current.generation + 1 };
    useEffect(() => {
        const session = lifetime.current;
        session.active = true;
        return () => { session.active = false; session.generation += 1; };
    }, [projectId]);
    const createDirectorShot = useCallback(async (template: SceneTemplate, position?: Position, portable?: unknown, existingNodeId?: string) => {
        const scope = getActiveUserScope();
        const session = lifetime.current, generation = ++session.generation;
        const assertActive = () => {
            if (!session.active || lifetime.current !== session || generation !== session.generation) throw Error("画布已关闭或创建操作已变更，已停止绑定");
            if (getActiveUserScope() !== scope) throw Error("账号已切换，已停止绑定");
        };
        try {
            const [{ createScene }, { importPortable }, { createDirectorResourceTransport }, { validateDirectorImportModels }] = await Promise.all([
                import("@/lib/canvas/director/core/scenes"), import("@/services/director/resources"), import("@/services/director/resource-transport"),
                import("@/services/director/import-preflight"),
            ]);
            assertActive();
            const envelope = await importPortable(portable || createScene(template), { documentId: nanoid(), transport: createDirectorResourceTransport(scope), validateRuntime: async (document) => { assertActive(); await validateDirectorImportModels(document); assertActive(); } });
            assertActive();
            const project = useCanvasStore.getState().openProject(projectId);
            if (!project) throw Error("画布已关闭");
            const existing = existingNodeId ? nodesRef.current.find((node) => node.id === existingNodeId) : undefined;
            if (existingNodeId && !existing) throw Error("原节点已删除，已停止创建工程");
            const node = existing || createCanvasNode(CanvasNodeType.Video, position || getCanvasCenter(), { workflowKind: "shot", generationMode: "video", status: "idle" });
            const bound = { ...node, title: existing?.title || envelope.name, metadata: { ...node.metadata, directorDocumentId: envelope.documentId, directorSceneId: envelope.document.activeSceneId } };
            const nodes = existing ? nodesRef.current.map((item) => item.id === existing.id ? bound : item) : [...nodesRef.current, bound];
            const bindings = [...(project.directorBindings || []).filter((item) => item.nodeId !== bound.id), { nodeId: bound.id, documentId: envelope.documentId, sceneId: envelope.document.activeSceneId }];
            const sourceGraph = JSON.stringify([nodesRef.current, connectionsRef.current]);
            await commitDirectorEnvelope(projectId, scope, envelope, { nodes, bindings, connections: connectionsRef.current }, {
                assertActive: () => {
                    assertActive();
                    if (JSON.stringify([nodesRef.current, connectionsRef.current]) !== sourceGraph) throw Error("创建期间画布已更新，当前编辑已保留，请重试");
                },
                onCommit: (savedNodes, savedConnections) => {
                    nodesRef.current = savedNodes; connectionsRef.current = savedConnections;
                    setNodes(savedNodes); setConnections(savedConnections);
                },
            });
            assertActive();
            setSelectedNodeIds(new Set([bound.id]));
            setSelectedConnectionId(null);
            setDirectorNodeId(bound.id);
        } catch (error) { if (session.active && lifetime.current === session) message.error(error instanceof Error ? error.message : "创建导演工程失败"); }
    }, [connectionsRef, getCanvasCenter, message, nodesRef, projectId, setConnections, setDirectorNodeId, setNodes, setSelectedConnectionId, setSelectedNodeIds]);
    const openDirectorWorkbench = useCallback((nodeId: string) => {
        if (nodesRef.current.some((node) => node.id === nodeId)) setDirectorNodeId(nodeId);
    }, [nodesRef, setDirectorNodeId]);
    const directorAccess = {
        nodes: () => nodesRef.current,
        connections: () => connectionsRef.current,
        commit: (nodes: CanvasNodeData[], connections: CanvasConnection[]) => {
            nodesRef.current = nodes; connectionsRef.current = connections;
            setNodes(nodes); setConnections(connections);
        },
    };
    const managementGuard = () => {
        const scope = getActiveUserScope(), session = lifetime.current, generation = session.generation;
        return { scope, assertActive: () => {
            if (!session.active || lifetime.current !== session || generation !== session.generation || getActiveUserScope() !== scope) throw Error("画布或账号已切换，请重新打开工程管理");
        } };
    };
    const openManagedDirector = async (documentId: string, sceneId: string) => {
        const { scope, assertActive } = managementGuard();
        const nodeId = await bindDirectorScene(projectId, scope, documentId, sceneId, getCanvasCenter(), directorAccess, assertActive);
        assertActive(); setSelectedNodeIds(new Set([nodeId])); setSelectedConnectionId(null); setDirectorNodeId(nodeId);
    };
    const removeManagedDirector = async (documentId: string, revision: number) => {
        const { scope, assertActive } = managementGuard();
        await deleteDirectorDocument(projectId, scope, documentId, revision, directorAccess, assertActive);
    };
    return { createDirectorShot, openDirectorWorkbench, directorAccess, openManagedDirector, removeManagedDirector };
}
