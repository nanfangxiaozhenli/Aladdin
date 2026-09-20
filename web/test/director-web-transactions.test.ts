import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import localforage from "localforage";
import { apiClient } from "@/services/api/request";
import { applyDirectorOutput, bindDirectorScene, commitDirectorEnvelope, deleteDirectorDocument, type DirectorCanvasAccess } from "@/services/director/canvas-integration";
import * as resources from "@/services/api/resources";
import * as assets from "@/services/project-asset-sync";
import { readCanvasSyncDrafts } from "@/services/canvas-sync-drafts";
import { resetRemoteUserDataSync, saveRemoteUserDataNow, syncRemoteUserData } from "@/services/user-data-sync";
import { flushCanvasStorePersistence, useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import { flushAssetStorePersistence, useAssetStore } from "@/stores/use-asset-store";
import { useSyncProgressStore } from "@/stores/use-sync-progress-store";
import { CanvasNodeType } from "@/types/canvas";
import type { DirectorDocumentEnvelope } from "@/types/director-document";
import { commitDirectorNodeCopies, prepareDirectorNodeCopies } from "@/services/director/node-copy";

const original = { window: globalThis.window, adapter: apiClient.defaults.adapter, get: localforage.getItem, set: localforage.setItem };
let scope: string, remote: CanvasProject, putCount: number;
let beforePut: (() => void | Promise<void>) | undefined;
let sequence = 0;
const envelope = { format: "yingce-director", schemaVersion: 1, sourceFormat: "director-desk", sourceVersion: 3, documentId: "director-one", name: "测试工程", editRevision: 1, document: { activeSceneId: "scene-one", scenes: [{ id: "scene-one" }] }, resources: [] } as unknown as DirectorDocumentEnvelope;
const graph = { nodes: [{ id: "shot-one", type: CanvasNodeType.Video, title: "镜头", position: { x: 0, y: 0 }, width: 320, height: 180 }], bindings: [{ nodeId: "shot-one", documentId: "director-one", sceneId: "scene-one" }] };

beforeEach(async () => {
    resetRemoteUserDataSync();
    scope = `director-transaction-${++sequence}`; putCount = 0; beforePut = undefined;
    const storage = new Map<string, unknown>();
    Object.defineProperty(globalThis, "window", { configurable: true, value: { setTimeout: () => 1, clearTimeout: () => {}, localStorage: { getItem: () => scope, setItem: () => {} } } });
    localforage.getItem = (async (key: string) => storage.get(key) ?? null) as typeof localforage.getItem;
    localforage.setItem = (async (key: string, value: unknown) => { storage.set(key, value); return value; }) as typeof localforage.setItem;
    remote = { id: "director-canvas", revision: 1, title: "原画布", createdAt: "2026-09-01", updatedAt: "2026-09-01", nodes: [], connections: [], chatSessions: [], activeChatId: null, backgroundMode: "dots", showImageInfo: false, viewport: { x: 0, y: 0, k: 1 }, directorScenes: [] };
    apiClient.defaults.adapter = async (config) => {
        let data: unknown;
        let status = 200;
        if (config.method === "put") {
            putCount += 1;
            await beforePut?.();
            const candidate = JSON.parse(config.data).project as CanvasProject;
            if (candidate.revision !== remote.revision) status = 409;
            else { remote = { ...candidate, revision: remote.revision! + 1 }; data = { project: remote }; }
        } else if (String(config.url).endsWith("snapshot")) data = { projects: [structuredClone(remote)], assets: [] };
        else data = { project: structuredClone(remote) };
        return { config, status, statusText: "", headers: {}, data: { code: status === 200 ? 0 : status, data, msg: status === 409 ? "版本冲突" : "ok" } };
    };
    useCanvasStore.setState({ projects: [] }); useAssetStore.setState({ assets: [] });
    await syncRemoteUserData(scope);
});

afterEach(async () => {
    resetRemoteUserDataSync();
    await Promise.all([flushCanvasStorePersistence(), flushAssetStorePersistence()]);
    apiClient.defaults.adapter = original.adapter; localforage.getItem = original.get; localforage.setItem = original.set;
    if (original.window === undefined) delete (globalThis as { window?: unknown }).window;
    else Object.defineProperty(globalThis, "window", { configurable: true, value: original.window });
});

test("工程和首个节点绑定在一次 CAS 后才发布到本地", async () => {
    let committed = false;
    beforePut = () => {
        expect(useCanvasStore.getState().openProject(remote.id)!.directorDocuments).toBeUndefined();
        expect(useCanvasStore.getState().openProject(remote.id)!.nodes).toHaveLength(0);
        expect(committed).toBe(false);
    };
    await commitDirectorEnvelope(remote.id, scope, envelope, graph, { onCommit: (nodes) => { expect(remote.directorDocuments).toHaveLength(1); expect(nodes).toHaveLength(1); committed = true; } });
    expect(putCount).toBe(1);
    expect(committed).toBe(true);
    expect(useCanvasStore.getState().openProject(remote.id)!.directorBindings).toEqual(graph.bindings);
    await saveRemoteUserDataNow(remote.id);
    expect(putCount).toBe(1);
});

test("网络失败不替换工作工程或绑定，待保存内容作为草稿保留并可重试", async () => {
    beforePut = () => { throw new Error("网络中断"); };
    await expect(commitDirectorEnvelope(remote.id, scope, envelope, graph)).rejects.toThrow("网络中断");
    expect(useCanvasStore.getState().openProject(remote.id)!.nodes).toHaveLength(0);
    expect(useCanvasStore.getState().openProject(remote.id)!.directorDocuments).toBeUndefined();
    expect((await readCanvasSyncDrafts(remote.id))[0].project.directorDocuments).toEqual([envelope]);
    beforePut = undefined;
    await commitDirectorEnvelope(remote.id, scope, envelope, graph);
    expect(remote.directorBindings).toEqual(graph.bindings);
});

test("云端接受期间的并发本地编辑不会被导入覆盖或被自动同步抹除", async () => {
    beforePut = () => { useCanvasStore.getState().renameProject(remote.id, "并发本地编辑"); };
    await expect(commitDirectorEnvelope(remote.id, scope, envelope, graph)).rejects.toThrow("保存期间产生了新编辑");
    expect(remote.directorDocuments).toEqual([envelope]);
    expect(useCanvasStore.getState().openProject(remote.id)!.title).toBe("并发本地编辑");
    expect(useCanvasStore.getState().openProject(remote.id)!.directorDocuments).toBeUndefined();
    expect(useSyncProgressStore.getState().syncingProjects[remote.id].phase).toBe("conflict");
    await expect(saveRemoteUserDataNow(remote.id)).rejects.toThrow("云端画布已有更新");
    expect((await readCanvasSyncDrafts(remote.id)).some((draft) => draft.project.title === "并发本地编辑")).toBe(true);
});

test("离开页面后不执行异步绑定回调，即使服务端已接受事务", async () => {
    let active = true, committed = false;
    beforePut = () => { active = false; };
    await expect(commitDirectorEnvelope(remote.id, scope, envelope, graph, { assertActive: () => { if (!active) throw Error("页面已关闭"); }, onCommit: () => { committed = true; } })).rejects.toThrow("页面已关闭");
    expect(committed).toBe(false);
    expect(useCanvasStore.getState().openProject(remote.id)!.nodes).toHaveLength(0);
    expect(useSyncProgressStore.getState().syncingProjects[remote.id].phase).toBe("conflict");
});

test("账号切换后的旧保存响应不污染新账号缓存", async () => {
    const oldScope = scope;
    beforePut = () => { scope = "other-user"; useCanvasStore.setState({ projects: [] }); };
    await expect(commitDirectorEnvelope(remote.id, oldScope, envelope, graph)).rejects.toThrow("账号已切换");
    expect(useCanvasStore.getState().projects).toHaveLength(0);
    expect(await readCanvasSyncDrafts(remote.id, scope)).toHaveLength(0);
});

test("真实版本冲突保留原工程与可恢复导入草稿", async () => {
    beforePut = () => { remote = { ...remote, revision: 2, title: "他处编辑" }; };
    await expect(commitDirectorEnvelope(remote.id, scope, envelope, graph)).rejects.toThrow("版本冲突");
    expect(remote.title).toBe("他处编辑");
    expect(useCanvasStore.getState().openProject(remote.id)!.title).toBe("原画布");
    expect((await readCanvasSyncDrafts(remote.id))[0].project.directorBindings).toEqual(graph.bindings);
});

test("输出上传成功但 CAS 失败时不提前添加节点，重试与旧 operationId 不重复回写", async () => {
    await commitDirectorEnvelope(remote.id, scope, envelope, graph);
    let nodes = graph.nodes, connections = remote.connections;
    const access = { nodes: () => nodes, connections: () => connections, commit: (nextNodes: typeof nodes, nextConnections: typeof connections) => { nodes = nextNodes; connections = nextConnections; } };
    const token = { scope, canvasId: remote.id, documentId: envelope.documentId, nodeId: "shot-one", sceneId: "scene-one", editRevision: 1 };
    const output = { blob: new Blob(["image"], { type: "image/png" }), kind: "image" as const, sceneId: "scene-one", start: 0, end: 1, width: 320, height: 180, prompt: "新提示词" };
    const upload = spyOn(resources, "uploadResourceFile").mockResolvedValue({ id: "output-resource" } as Awaited<ReturnType<typeof resources.uploadResourceFile>>);
    const asset = spyOn(assets, "ensureCanvasNodeAsset").mockResolvedValue({ assetId: "output-asset", created: true, linkedToProject: false });
    try {
        beforePut = () => { throw Error("回写网络中断"); };
        await expect(applyDirectorOutput(token, output, "operation-one", false, access, () => {})).rejects.toThrow("回写网络中断");
        expect(nodes).toHaveLength(1); expect(connections).toHaveLength(0);
        expect(useCanvasStore.getState().openProject(remote.id)!.nodes).toHaveLength(1);
        beforePut = undefined;
        await applyDirectorOutput(token, output, "operation-one", false, access, () => {});
        expect(nodes).toHaveLength(2); expect(connections).toHaveLength(1);
        const previewId = nodes.find((node) => node.id !== "shot-one")!.id;
        await applyDirectorOutput(token, output, "operation-two", false, access, () => {});
        expect(nodes).toHaveLength(2); expect(nodes.some((node) => node.id === previewId)).toBe(true);
        const uploads = upload.mock.calls.length;
        await applyDirectorOutput(token, output, "operation-one", false, access, () => {});
        expect(upload.mock.calls.length).toBe(uploads);
        expect(remote.directorDocuments![0].outputs?.map((item) => item.operationId)).toEqual(["operation-one", "operation-two"]);
    } finally { upload.mockRestore(); asset.mockRestore(); }
});

test("输出上传期间目标被删除时不入库或回写", async () => {
    await commitDirectorEnvelope(remote.id, scope, envelope, graph);
    let nodes = graph.nodes;
    const upload = spyOn(resources, "uploadResourceFile").mockImplementation(async () => { nodes = []; return { id: "output-resource" } as Awaited<ReturnType<typeof resources.uploadResourceFile>>; });
    const asset = spyOn(assets, "ensureCanvasNodeAsset").mockResolvedValue({ assetId: "unused", created: true, linkedToProject: false });
    try {
        await expect(applyDirectorOutput({ scope, canvasId: remote.id, documentId: envelope.documentId, nodeId: "shot-one", sceneId: "scene-one", editRevision: 1 }, { blob: new Blob(["image"], { type: "image/png" }), kind: "image", sceneId: "scene-one", start: 0, end: 1, width: 320, height: 180, prompt: "" }, "deleted-target", false, { nodes: () => nodes, connections: () => [], commit: () => { throw Error("不应回写"); } }, () => {})).rejects.toThrow("工程、戏段、目标或编辑版本已变化");
        expect(asset.mock.calls).toHaveLength(0);
        expect(remote.directorDocuments![0].outputs).toBeUndefined();
    } finally { upload.mockRestore(); asset.mockRestore(); }
});

test("未绑定戏段的目标、媒体和连线在同一次 CAS 发布，失败无残留且重试去重", async () => {
    const multiScene = structuredClone(envelope);
    multiScene.document.scenes.push({ id: "scene-two", name: "第二场" } as typeof multiScene.document.scenes[number]);
    await commitDirectorEnvelope(remote.id, scope, multiScene, graph);
    let nodes = graph.nodes, connections = remote.connections;
    const access = { nodes: () => nodes, connections: () => connections, commit: (next: typeof nodes, edges: typeof connections) => { nodes = next; connections = edges; } };
    const token = { scope, canvasId: remote.id, documentId: envelope.documentId, nodeId: "", sceneId: "scene-two", editRevision: 1 };
    const output = { blob: new Blob(["video"], { type: "video/webm" }), kind: "video" as const, sceneId: "scene-two", start: 0, end: 1, width: 320, height: 180, prompt: "第二场提示词" };
    const upload = spyOn(resources, "uploadResourceFile").mockResolvedValue({ id: "output-resource" } as Awaited<ReturnType<typeof resources.uploadResourceFile>>);
    const asset = spyOn(assets, "ensureCanvasNodeAsset").mockResolvedValue({ assetId: "output-asset", created: true, linkedToProject: false });
    try {
        beforePut = () => { expect(nodes).toHaveLength(1); expect(remote.directorBindings).toHaveLength(1); throw Error("网络中断"); };
        await expect(applyDirectorOutput(token, output, "unbound-output", true, access, () => {})).rejects.toThrow("网络中断");
        expect(nodes).toHaveLength(1); expect(connections).toHaveLength(0);
        expect(useCanvasStore.getState().openProject(remote.id)!.directorBindings).toHaveLength(1);
        const beforeRetry = putCount;
        beforePut = () => { expect(nodes).toHaveLength(1); expect(connections).toHaveLength(0); };
        await applyDirectorOutput(token, output, "unbound-output", true, access, () => {});
        expect(putCount).toBe(beforeRetry + 1);
        expect(nodes).toHaveLength(3); expect(connections).toHaveLength(1);
        const target = remote.directorBindings!.find((item) => item.sceneId === "scene-two")!;
        expect(nodes.find((item) => item.id === target.nodeId)?.metadata?.composerContent).toBe("第二场提示词");
        expect(connections[0].toNodeId).toBe(target.nodeId);
        expect(remote.directorDocuments![0].outputs![0].mimeType).toBe("video/webm");
        const uploads = upload.mock.calls.length;
        await applyDirectorOutput(token, output, "unbound-output", true, access, () => {});
        expect(upload.mock.calls.length).toBe(uploads);
        expect(nodes).toHaveLength(3); expect(remote.directorBindings).toHaveLength(2);
    } finally { upload.mockRestore(); asset.mockRestore(); }
});

async function managementFixture() {
    const document = structuredClone(envelope);
    document.document.scenes[0].name = "开场";
    const media = { id: "existing-media", type: CanvasNodeType.Image, title: "已导出图片", position: { x: 100, y: 50 }, width: 320, height: 180, metadata: { content: "https://example.com/reference.png", directorOutput: { operationId: "historical-output", documentId: envelope.documentId, sceneId: "scene-one", editRevision: 1, start: 0, end: 1, createdAt: "2026-09-01T00:00:00Z", mimeType: "image/png" } } };
    const archive = { id: "legacy-original", archivedAt: "2026-09-01T00:00:00Z", scene: { raw: ["旧三维数据", 1, 2] }, bindings: [] };
    remote = { ...remote, nodes: [media], directorDocuments: [document], directorBindings: [], directorLegacyArchives: [archive] };
    useCanvasStore.setState({ projects: [] });
    await syncRemoteUserData(scope);
    let nodes = useCanvasStore.getState().openProject(remote.id)!.nodes;
    let connections = remote.connections;
    const access: DirectorCanvasAccess = { nodes: () => nodes, connections: () => connections, commit: (nextNodes, nextConnections) => { nodes = nextNodes; connections = nextConnections; } };
    return { access, media, archive };
}

test("显式戏段绑定一次 CAS 创建镜头，重复绑定复用目标", async () => {
    const { access } = await managementFixture();
    beforePut = () => { expect(access.nodes()).toHaveLength(1); expect(remote.directorBindings).toHaveLength(0); };
    const id = await bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 300, y: 300 }, access, () => {});
    expect(putCount).toBe(1);
    expect(access.nodes()).toHaveLength(2);
    const node = access.nodes().find((item) => item.id === id)!;
    expect(node.type).toBe(CanvasNodeType.Video);
    expect(node.title).toBe("开场");
    expect(node.metadata).toMatchObject({ workflowKind: "shot", directorDocumentId: envelope.documentId, directorSceneId: "scene-one" });
    expect(remote.directorBindings).toEqual([{ nodeId: id, documentId: envelope.documentId, sceneId: "scene-one" }]);
    expect(await bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 900, y: 900 }, access, () => {})).toBe(id);
    expect(putCount).toBe(1);
});

test("绑定失败没有残留节点或绑定，重试一次成功", async () => {
    const { access } = await managementFixture();
    beforePut = () => { throw Error("绑定网络中断"); };
    await expect(bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 300, y: 300 }, access, () => {})).rejects.toThrow("绑定网络中断");
    expect(access.nodes()).toHaveLength(1); expect(remote.directorBindings).toHaveLength(0);
    expect(useCanvasStore.getState().openProject(remote.id)!.directorBindings).toHaveLength(0);
    beforePut = undefined;
    await bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 300, y: 300 }, access, () => {});
    expect(access.nodes()).toHaveLength(2); expect(remote.directorBindings).toHaveLength(1);
});

test("绑定拒绝缺失戏段、错误账号与失效目标", async () => {
    const { access } = await managementFixture();
    await expect(bindDirectorScene(remote.id, scope, envelope.documentId, "deleted-scene", { x: 1, y: 1 }, access, () => {})).rejects.toThrow("戏段不存在");
    await expect(bindDirectorScene(remote.id, "another-account", envelope.documentId, "scene-one", { x: 1, y: 1 }, access, () => {})).rejects.toThrow("账号已切换");
    expect(putCount).toBe(0);
    const id = await bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 1, y: 1 }, access, () => {});
    access.commit(access.nodes().filter((item) => item.id !== id), []);
    useCanvasStore.setState((state) => ({ projects: state.projects.map((project) => ({ ...project, nodes: access.nodes() })) }));
    await expect(bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 1, y: 1 }, access, () => {})).rejects.toThrow("绑定目标已变化");
    expect(putCount).toBe(1);
});

test("删除工程仅移除编辑数据和目标绑定，完整保留媒体、来源记录、节点与旧档案", async () => {
    const { access, media, archive } = await managementFixture();
    const id = await bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 1, y: 1 }, access, () => {});
    const originalNodes = structuredClone(access.nodes());
    beforePut = () => { expect(access.nodes().find((node) => node.id === id)?.metadata?.directorDocumentId).toBe(envelope.documentId); expect(remote.directorDocuments).toHaveLength(1); };
    await deleteDirectorDocument(remote.id, scope, envelope.documentId, 1, access, () => {});
    expect(putCount).toBe(2);
    expect(remote.directorDocuments).toEqual([]); expect(remote.directorBindings).toEqual([]);
    expect(access.nodes().map((node) => node.id)).toEqual(originalNodes.map((node) => node.id));
    expect(access.nodes().find((node) => node.id === media.id)).toEqual(media);
    expect(access.nodes().find((node) => node.id === id)?.metadata).not.toHaveProperty("directorDocumentId");
    expect(access.nodes().find((node) => node.id === id)?.metadata).not.toHaveProperty("directorSceneId");
    expect(remote.directorLegacyArchives).toEqual([archive]);
    expect(remote.connections).toEqual([]);
});

test("删除校验编辑版本；网络失败保留原工程和绑定", async () => {
    const { access } = await managementFixture();
    await bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 1, y: 1 }, access, () => {});
    await expect(deleteDirectorDocument(remote.id, scope, envelope.documentId, 0, access, () => {})).rejects.toThrow("版本已变化");
    expect(putCount).toBe(1);
    beforePut = () => { throw Error("删除网络中断"); };
    await expect(deleteDirectorDocument(remote.id, scope, envelope.documentId, 1, access, () => {})).rejects.toThrow("删除网络中断");
    expect(remote.directorDocuments).toHaveLength(1); expect(remote.directorBindings).toHaveLength(1);
    expect(access.nodes().at(-1)?.metadata?.directorDocumentId).toBe(envelope.documentId);
});

test("删除保存期间发生实时图编辑时不覆盖新编辑并暂停自动同步", async () => {
    const { access } = await managementFixture();
    await bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 1, y: 1 }, access, () => {});
    beforePut = () => { access.commit(access.nodes().map((node) => ({ ...node, title: "实时重命名" })), access.connections()); };
    await expect(deleteDirectorDocument(remote.id, scope, envelope.documentId, 1, access, () => {})).rejects.toThrow("删除期间画布已更新");
    expect(access.nodes().every((node) => node.title === "实时重命名")).toBe(true);
    expect(useCanvasStore.getState().openProject(remote.id)!.directorDocuments).toHaveLength(1);
    expect(useSyncProgressStore.getState().syncingProjects[remote.id].phase).toBe("conflict");
});

test("管理操作不使用落后的编辑器图覆盖 store 中的新内容", async () => {
    const { access } = await managementFixture();
    useCanvasStore.setState((state) => ({ projects: state.projects.map((project) => ({ ...project, nodes: project.nodes.map((node) => ({ ...node, title: "较新图内容" })) })) }));
    await expect(bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 1, y: 1 }, access, () => {})).rejects.toThrow("画布正在同步编辑");
    await expect(deleteDirectorDocument(remote.id, scope, envelope.documentId, 1, access, () => {})).rejects.toThrow("画布正在同步编辑");
    expect(putCount).toBe(0);
    expect(useCanvasStore.getState().openProject(remote.id)!.nodes[0].title).toBe("较新图内容");
});

test("删除已绑定戏段必须显式确认，并与保存一起解绑且保留媒体", async () => {
    const { access, media } = await managementFixture();
    const nodeId = await bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 1, y: 1 }, access, () => {});
    const next = structuredClone(envelope);
    next.editRevision = 2;
    next.document.scenes = [{ ...next.document.scenes[0], id: "scene-two" }];
    next.document.activeSceneId = "scene-two";
    const bindings = structuredClone(remote.directorBindings!);
    const savedGraph = { nodes: access.nodes(), connections: access.connections(), bindings };
    await expect(commitDirectorEnvelope(remote.id, scope, next, savedGraph)).rejects.toThrow("请先确认解除绑定");
    expect(remote.directorBindings).toEqual(bindings);
    await commitDirectorEnvelope(remote.id, scope, next, savedGraph, { approvedUnbindings: bindings, onCommit: access.commit });
    expect(remote.directorBindings).toEqual([]);
    expect(access.nodes().find((node) => node.id === nodeId)?.metadata?.directorDocumentId).toBeUndefined();
    expect(access.nodes().find((node) => node.id === media.id)).toEqual(media);
});

test("复制节点建立独立工程，保留多戏段内部关系并共享不可变资源", async () => {
    const original = structuredClone(envelope);
    original.document.scenes.push({ ...original.document.scenes[0], id: "scene-two" });
    const sources = ["scene-one", "scene-two"].map((sceneId, index) => ({ ...graph.nodes[0], id: `source-${index}`, metadata: { directorDocumentId: original.documentId, directorSceneId: sceneId } }));
    const copies = sources.map((node) => ({ ...node, id: `copy-${node.id}`, metadata: { copiedFromNodeId: node.id } }));
    const result = prepareDirectorNodeCopies(sources, copies, [original]);
    expect(result.documents).toHaveLength(1);
    expect(result.documents[0].documentId).not.toBe(original.documentId);
    expect(result.bindings.map((binding) => binding.sceneId)).toEqual(["scene-one", "scene-two"]);
    expect(result.bindings.every((binding) => binding.documentId === result.documents[0].documentId)).toBe(true);
    result.documents[0].document.scenes[0].name = "独立修改";
    expect(original.document.scenes[0].name).not.toBe("独立修改");
    expect(result.documents[0].outputs).toEqual([]);
    expect(() => prepareDirectorNodeCopies(sources, copies, [])).toThrow("来源工程或戏段缺失");
});

test("导演节点副本与工程同一次 CAS 发布，网络失败不留下残缺副本", async () => {
    const { access } = await managementFixture();
    const id = await bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 1, y: 1 }, access, () => {});
    const source = access.nodes().find((node) => node.id === id)!;
    const copy = { ...source, id: "independent-copy", metadata: { copiedFromNodeId: id } };
    beforePut = () => { throw Error("副本保存中断"); };
    await expect(commitDirectorNodeCopies(remote.id, scope, [source], [copy], remote.directorDocuments!, [...access.nodes(), copy], access.connections(), access, () => {})).rejects.toThrow("副本保存中断");
    expect(access.nodes().some((node) => node.id === copy.id)).toBe(false);
    expect(remote.directorDocuments).toHaveLength(1);
    beforePut = undefined;
    await commitDirectorNodeCopies(remote.id, scope, [source], [copy], remote.directorDocuments!, [...access.nodes(), copy], access.connections(), access, () => {});
    expect(remote.directorDocuments).toHaveLength(2);
    expect(access.nodes().find((node) => node.id === copy.id)?.metadata?.directorDocumentId).not.toBe(envelope.documentId);
    expect(remote.directorBindings).toHaveLength(2);
});

test("绑定发送后页面失效不会发布目标或绑定到当前页面", async () => {
    const { access } = await managementFixture();
    let active = true;
    beforePut = () => { active = false; };
    await expect(bindDirectorScene(remote.id, scope, envelope.documentId, "scene-one", { x: 1, y: 1 }, access, () => { if (!active) throw Error("页面已关闭"); })).rejects.toThrow("页面已关闭");
    expect(access.nodes()).toHaveLength(1);
    expect(useCanvasStore.getState().openProject(remote.id)!.directorBindings).toHaveLength(0);
    expect(useSyncProgressStore.getState().syncingProjects[remote.id].phase).toBe("conflict");
});
