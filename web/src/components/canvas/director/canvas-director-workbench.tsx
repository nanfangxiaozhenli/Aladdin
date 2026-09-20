import { useEffect, useRef, useState } from "react";
import { App, Button, Checkbox, Alert } from "antd";
import { nanoid } from "nanoid";
import { AppModal } from "@/components/ui/product/app-modal";
import { CanvasDirectorTemplateModal } from "./canvas-director-template-modal";
import { mountDirectorDesk, type DirectorWorkbench, type DirectorOutput as EngineOutput } from "@/lib/canvas/director/core/workbench";
import type { SceneTemplate } from "@/lib/canvas/director/core/scenes";
import type { SceneDocument } from "@/lib/canvas/director/core/scenes/sequence-project";
import type { DirectorBinding } from "@/types/director-document";
import { getActiveUserScope } from "@/lib/user-scope";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { CanvasNodeType } from "@/types/canvas";
import { importPortable, hydrateRuntime, exportPortable, diagnoseDirectorResources, repairDirectorResource, repairDirectorResourceFromPortable, type DirectorResourceProblem } from "@/services/director/resources";
import { createDirectorResourceTransport } from "@/services/director/resource-transport";
import { directorDrafts, type DirectorDraft } from "@/services/director/drafts";
import { validateDirectorImportModels } from "@/services/director/import-preflight";
import { applyDirectorOutput, commitDirectorEnvelope, type DirectorCanvasAccess, type DirectorSessionToken } from "@/services/director/canvas-integration";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useSyncProgressStore } from "@/stores/use-sync-progress-store";
import "./director-web-host.css";

function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url; anchor.download = name; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function CanvasDirectorWorkbench({ canvasId, nodeId, access, onClose, onCreate, onOpenNode }: {
    canvasId: string; nodeId: string; access: DirectorCanvasAccess; onClose(): void;
    onCreate(template: SceneTemplate, portable?: unknown): Promise<void>;
    onOpenNode(nodeId: string): void;
}) {
    const { message } = App.useApp();
    const root = useRef<HTMLDivElement>(null), engine = useRef<DirectorWorkbench | null>(null);
    const scope = useRef(getActiveUserScope()).current;
    const project = useCanvasStore((state) => state.projects.find((item) => item.id === canvasId));
    const binding = project?.directorBindings?.find((item) => item.nodeId === nodeId);
    const sessionDocumentId = useRef(binding?.documentId).current;
    const envelope = project?.directorDocuments?.find((item) => item.documentId === (binding?.documentId || sessionDocumentId));
    const documentId = envelope?.documentId;
    const activeNode = useRef(nodeId), liveAccess = useRef(access); liveAccess.current = access;
    const state = useRef({ revision: envelope?.editRevision || 0, savedRevision: envelope?.editRevision || 0, alive: true, document: null as SceneDocument | null });
    const saveQueue = useRef<Promise<void>>(Promise.resolve());
    const outputDecision = useRef<{ resolve(): void; reject(error: Error): void } | null>(null);
    const deleteDecision = useRef<((confirmed: boolean) => void) | null>(null);
    const importDecision = useRef<((confirmed: boolean) => void) | null>(null);
    const [importPreview, setImportPreview] = useState<SceneDocument | null>(null);
    const approvedUnbindings = useRef<DirectorBinding[]>([]);
    const [deleteScene, setDeleteScene] = useState<{ name: string; bindings: DirectorBinding[] } | null>(null);
    const autosave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const legacyRead = useRef<AbortController | null>(null);
    const saveAction = useRef<() => Promise<boolean>>(async () => false);
    const [status, setStatus] = useState("正在读取工程"), [error, setError] = useState("");
    const [busy, setBusy] = useState(false), [createOpen, setCreateOpen] = useState(false), [exitOpen, setExitOpen] = useState(false);
    const [helpOpen, setHelpOpen] = useState(false);
    const [summaryOnly] = useState(() => window.matchMedia("(max-width: 760px)").matches);
    const [recoveries, setRecoveries] = useState<DirectorDraft[]>([]);
    const [problems, setProblems] = useState<DirectorResourceProblem[]>([]);
    const [reloadKey, setReloadKey] = useState(0);
    const [preview, setPreview] = useState<{ output: EngineOutput; token: DirectorSessionToken; operationId: string; url: string } | null>(null);
    const [replacePrompt, setReplacePrompt] = useState(false);
    const [reuseLegacyPrompt, setReuseLegacyPrompt] = useState(false), [reuseLegacyImages, setReuseLegacyImages] = useState(false);
    const sync = useSyncProgressStore((store) => store.syncingProjects[canvasId]);
    const baseRevision = useRef(project?.revision || 0).current;
    const identity = { scope, canvasId, documentId: documentId || "missing", baseRevision };
    const assertSession = () => { if (!state.current.alive || getActiveUserScope() !== scope) throw Error("导演会话已关闭或账号已切换"); };
    const report = (reason: unknown) => { if (state.current.alive) { setError(reason instanceof Error ? reason.message : String(reason)); setStatus("尚未同步，请保留页面或下载工程"); } };
    useEffect(() => () => legacyRead.current?.abort(), [canvasId, nodeId]);

    saveAction.current = async () => {
        if (!documentId || !state.current.document) return false;
        const snapshot = structuredClone(state.current.document), revision = state.current.revision;
        setStatus("正在保存工程");
        const task = saveQueue.current.catch(() => undefined).then(async () => {
            assertSession();
            let localError: unknown;
            try { await directorDrafts.write({ ...identity, editRevision: revision, savedAt: new Date().toISOString(), document: snapshot }); setStatus("已缓存到本机，正在同步"); }
            catch (reason) { localError = reason; setStatus("本地缓存失败，正在尝试云端保存"); }
            const previous = useCanvasStore.getState().openProject(canvasId)?.directorDocuments?.find((item) => item.documentId === documentId);
            const next = await importPortable(snapshot, { documentId, editRevision: revision, previous, transport: createDirectorResourceTransport(scope) });
            assertSession();
            const sourceGraph = JSON.stringify([liveAccess.current.nodes(), liveAccess.current.connections()]);
            try { await commitDirectorEnvelope(canvasId, scope, next, { nodes: liveAccess.current.nodes(), connections: liveAccess.current.connections(), bindings: useCanvasStore.getState().openProject(canvasId)?.directorBindings || [] }, {
                approvedUnbindings: approvedUnbindings.current,
                assertActive: () => { assertSession(); if (JSON.stringify([liveAccess.current.nodes(), liveAccess.current.connections()]) !== sourceGraph) throw Error("保存期间画布已更新，请重试"); },
                onCommit: (nodes, connections) => liveAccess.current.commit(nodes, connections),
            }); }
            catch (reason) { if (localError) throw Error(`本地与云端保存均失败，请下载备份：${String(reason)}`); throw reason; }
            assertSession();
            state.current.savedRevision = revision;
            if (state.current.revision === revision) {
                setStatus("已保存到影策"); setError("");
                try { await directorDrafts.remove(identity); }
                catch { setStatus("已保存到影策；本机旧草稿清理失败，可稍后重试"); }
            }
            else setStatus("有新修改等待保存");
        });
        saveQueue.current = task;
        try { await task; return true; } catch (reason) { report(reason); return false; }
    };

    useEffect(() => {
        state.current.alive = true;
        state.current.document = null;
        state.current.revision = envelope?.editRevision || 0;
        state.current.savedRevision = envelope?.editRevision || 0;
        activeNode.current = nodeId;
        if (summaryOnly) { setStatus("手机仅查看摘要与下载"); return () => { state.current.alive = false; }; }
        if (!documentId || !envelope || !root.current) return () => { state.current.alive = false; };
        const aborter = new AbortController();
        const mountedRoot = root.current;
        const onChange = (doc: SceneDocument) => {
            state.current.document = doc; state.current.revision += 1;
            setStatus("有未保存修改");
            clearTimeout(autosave.current);
            autosave.current = setTimeout(() => { void saveAction.current(); }, 1200);
        };
        void (async () => {
            const runtime = await hydrateRuntime(envelope, createDirectorResourceTransport(scope), aborter.signal);
            if (aborter.signal.aborted) return;
            if (binding) runtime.activeSceneId = binding.sceneId;
            state.current.document = runtime;
            const drafts = await directorDrafts.list(identity);
            if (aborter.signal.aborted) return;
            setRecoveries(drafts.filter((draft) => draft.editRevision > envelope.editRevision));
            const handle = await mountDirectorDesk(mountedRoot, {
                document: runtime, scope, canvasId, documentId,
                signal: aborter.signal,
                onChange, onError: report,
                onSave: () => saveAction.current(),
                onBeforeDeleteScene: async (sceneId) => {
                    assertSession();
                    const bindings = (useCanvasStore.getState().openProject(canvasId)?.directorBindings || []).filter((item) => item.documentId === documentId && item.sceneId === sceneId);
                    if (!bindings.length) return true;
                    setDeleteScene({ name: state.current.document?.scenes.find((scene) => scene.id === sceneId)?.name || sceneId, bindings });
                    const confirmed = await new Promise<boolean>((resolve) => { deleteDecision.current = resolve; });
                    setDeleteScene(null); deleteDecision.current = null;
                    if (confirmed) { assertSession(); approvedUnbindings.current.push(...bindings); }
                    return confirmed;
                },
                onSceneChange: (sceneId) => {
                    const current = useCanvasStore.getState().openProject(canvasId);
                    if (!current) return;
                    const target = current.directorBindings?.find((item) => item.documentId === documentId && item.sceneId === sceneId);
                    // Scene browsing is a view preference; target creation occurs only on an explicit output command.
                    activeNode.current = target?.nodeId || "";
                },
                onOutputStart: () => ({ scope, canvasId, documentId, sceneId: engine.current?.getSceneId() || runtime.activeSceneId, viewSceneId: engine.current?.getSceneId() || runtime.activeSceneId, nodeId: activeNode.current, editRevision: state.current.revision,
                    sceneTargets: Object.fromEntries((useCanvasStore.getState().openProject(canvasId)?.directorBindings || []).filter((item) => item.documentId === documentId).map((item) => [item.sceneId, item.nodeId])),
                }),
                onOutput: async (output) => {
                    assertSession();
                    const token = output.sessionToken as DirectorSessionToken | undefined;
                    if (!token || token.editRevision !== state.current.revision || token.viewSceneId !== engine.current?.getSceneId()) throw Error("输出期间编排或戏段已变化，请重新输出");
                    const target = { ...token, sceneId: output.sceneId, nodeId: token.sceneTargets?.[output.sceneId] || "" };
                    setReplacePrompt(false);
                    setPreview({ output, token: target, operationId: nanoid(), url: URL.createObjectURL(output.blob) });
                    await new Promise<void>((resolve, reject) => { outputDecision.current = { resolve, reject }; });
                },
                onImport: async (file) => {
                    if (file.size > 384 * 1024 ** 2) throw Error("工程超过 384 MiB 限制");
                    const importRevision = state.current.revision;
                    const assertImport = () => { assertSession(); aborter.signal.throwIfAborted(); if (state.current.revision !== importRevision) throw Error("导入期间工程已修改，请重新导入"); };
                    const next = await importPortable(await file.text(), { documentId: nanoid(), transport: createDirectorResourceTransport(scope), signal: aborter.signal, validateRuntime: async (document) => {
                        assertImport(); await validateDirectorImportModels(document); assertImport();
                        setImportPreview(document);
                        const confirmed = await new Promise<boolean>((resolve) => { importDecision.current = resolve; });
                        setImportPreview(null); importDecision.current = null;
                        if (!confirmed) throw new DOMException("已取消导入，原工程保留", "AbortError");
                        assertImport();
                        if (state.current.savedRevision !== state.current.revision && !await saveAction.current()) throw Error("当前工程尚未保存，已停止导入");
                    } });
                    assertImport();
                    const current = useCanvasStore.getState().openProject(canvasId)!;
                    const source = liveAccess.current.nodes().find((node) => node.id === nodeId);
                    const target = createCanvasNode(CanvasNodeType.Video, { x: (source?.position.x || 0) + 400, y: source?.position.y || 0 }, { workflowKind: "shot", generationMode: "video", directorDocumentId: next.documentId, directorSceneId: next.document.activeSceneId });
                    target.title = next.name;
                    const nodes = [...liveAccess.current.nodes(), target], connections = liveAccess.current.connections();
                    const sourceGraph = JSON.stringify([liveAccess.current.nodes(), connections]);
                    const bindings = [...(current.directorBindings || []), { nodeId: target.id, documentId: next.documentId, sceneId: next.document.activeSceneId }];
                    await commitDirectorEnvelope(canvasId, scope, next, { nodes, bindings, connections }, { assertActive: () => { assertImport(); if (JSON.stringify([liveAccess.current.nodes(), liveAccess.current.connections()]) !== sourceGraph) throw Error("导入期间画布已更新，请重试"); }, onCommit: (savedNodes, savedConnections) => liveAccess.current.commit(savedNodes, savedConnections) });
                    assertSession(); onOpenNode(target.id);
                    return null;
                },
            });
            if (aborter.signal.aborted) { handle.dispose(); return; }
            engine.current = handle; setStatus("已读取影策工程");
        })().catch((reason) => {
            if (!aborter.signal.aborted) {
                report(reason);
                void diagnoseDirectorResources(envelope, createDirectorResourceTransport(scope), aborter.signal).then((items) => { if (!aborter.signal.aborted) setProblems(items); }).catch(() => undefined);
            }
        });
        const beforeUnload = (event: BeforeUnloadEvent) => { if (state.current.revision !== state.current.savedRevision) { event.preventDefault(); event.returnValue = ""; } };
        window.addEventListener("beforeunload", beforeUnload);
        return () => {
            state.current.alive = false; aborter.abort(); clearTimeout(autosave.current);
            outputDecision.current?.reject(new DOMException("导演会话已关闭", "AbortError")); outputDecision.current = null;
            deleteDecision.current?.(false); deleteDecision.current = null;
            importDecision.current?.(false); importDecision.current = null;
            window.removeEventListener("beforeunload", beforeUnload);
            engine.current?.dispose(); engine.current = null;
        };
    }, [canvasId, nodeId, documentId, scope, reloadKey, summaryOnly]);

    useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

    const exportCurrent = async () => {
        try {
            assertSession();
            const current = state.current.document;
            if (current) { download(new Blob([JSON.stringify(current)], { type: "application/json" }), `${current.name}.director`); message.info("已发起工程下载"); }
            else if (envelope) { download(await exportPortable(envelope, createDirectorResourceTransport(scope)), `${envelope.name}.director`); message.info("已发起工程下载"); }
            else {
                const old = project?.directorScenes?.find((item) => item.id === access.nodes().find((node) => node.id === nodeId)?.metadata?.directorSceneId);
                const legacyId = access.nodes().find((node) => node.id === nodeId)?.metadata?.directorSceneId;
                const archive = project?.directorLegacyArchives?.find((item) => item.id === legacyId || (item.scene && typeof item.scene === "object" && "id" in item.scene && item.scene.id === legacyId));
                download(new Blob([JSON.stringify(archive?.scene || old || { error: "工程缺失", nodeId }, null, 2)], { type: "application/json" }), "director-legacy-archive.json");
            }
        } catch (reason) { report(reason); }
    };

    const publish = async () => {
        if (!preview || !documentId) return;
        setBusy(true);
        try {
            assertSession();
            if (state.current.revision !== preview.token.editRevision || engine.current?.getSceneId() !== preview.token.viewSceneId) throw Error("预览已过期，请重新输出");
            if (!(await saveAction.current())) throw Error("工程尚未保存，未回写");
            const token = preview.token;
            await applyDirectorOutput(token, { ...preview.output, prompt: preview.output.prompt || "" }, preview.operationId, replacePrompt, liveAccess.current, () => {
                assertSession(); if (state.current.revision !== token.editRevision || engine.current?.getSceneId() !== token.viewSceneId) throw Error("输出上下文已变化，未回写");
            });
            activeNode.current = useCanvasStore.getState().openProject(canvasId)?.directorBindings?.find((item) => item.documentId === documentId && item.sceneId === token.viewSceneId)?.nodeId || "";
            setPreview(null); outputDecision.current?.resolve(); outputDecision.current = null; message.success("参考素材已回写并保存到影策");
        } catch (reason) { report(reason); } finally { setBusy(false); }
    };

    return <section className="director-web-host" role="dialog" aria-modal="true" aria-label="导演台" data-canvas-no-zoom data-canvas-wheel-scroll onKeyDown={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}>
        <header className="director-web-header">
            <Button onClick={() => state.current.revision !== state.current.savedRevision || engine.current?.hasPendingEdit() ? setExitOpen(true) : onClose()}>返回画布</Button>
            <strong>{envelope?.name || "旧版工程 / 工程缺失"}</strong>
            <span role="status">{sync?.phase === "conflict" ? "云端版本冲突，请下载草稿后重新加载" : status}</span>
            <Button onClick={() => void exportCurrent()}>下载工程</Button>
            <Button onClick={() => setHelpOpen(true)}>帮助与许可</Button>
            {envelope && !summaryOnly && <Button type="primary" onClick={() => void saveAction.current()}>保存到影策</Button>}
        </header>
        {error && <Alert type="error" title={error} closable onClose={() => setError("")} />}
        {problems.length > 0 && <div className="director-web-recovery"><strong>资源需要修复，当前工程未被替换</strong>{problems.map((problem) => <label key={problem.id}>{problem.fileName}：{problem.message} · 选择原件或包含原件的 .director<input type="file" onChange={async (event) => {
            const file = event.target.files?.[0]; if (!file || !envelope) return;
            try {
                const transport = createDirectorResourceTransport(scope);
                const repaired = file.name.endsWith(".director") ? await repairDirectorResourceFromPortable(envelope, problem.id, await file.text(), transport) : await repairDirectorResource(envelope, problem.id, file, transport);
                await commitDirectorEnvelope(canvasId, scope, repaired, undefined, { assertActive: assertSession }); setProblems([]); setReloadKey((value) => value + 1);
            } catch (reason) { report(reason); }
        }} /></label>)}</div>}
        {recoveries.length > 0 && <div className="director-web-recovery">发现本机未同步草稿。
            {recoveries.map((draft) => <Button key={`${draft.baseRevision}:${draft.editRevision}`} onClick={() => download(new Blob([JSON.stringify(draft.document)], { type: "application/json" }), `${draft.document.name}-草稿.director`)}>下载草稿 v{draft.editRevision}</Button>)}
            <span>可通过文件菜单导入恢复，云端冲突需先返回并加载最新版本。</span>
        </div>}
        {envelope && summaryOnly ? <div className="director-web-archive"><h2>{envelope.name}</h2><p>{envelope.document.scenes.length} 个戏段 · {envelope.resources.length} 项资源 · 编辑版本 {envelope.editRevision}</p><p>请在电脑浏览器中编辑三维工程。可下载完整工程，或返回画布查看既有构图与视频。</p></div> : envelope ? <div ref={root} className="director-web-engine" /> : <div className="director-web-archive">
            <h2>旧版工程以原始档案保留</h2><p>既有构图、视频和提示词仍在画布中。新版不转换旧三维数据；请选择模板或导入 DirectorDesk 工程。</p>
            <div><Checkbox checked={reuseLegacyPrompt} onChange={event => setReuseLegacyPrompt(event.target.checked)}>将手工提示词带入新工程</Checkbox></div>
            <div><Checkbox checked={reuseLegacyImages} onChange={event => setReuseLegacyImages(event.target.checked)}>将已有图片参考带入新工程</Checkbox></div>
            <p>原有媒体与提示词继续保留在画布；这里只决定是否复制到新工程，不转换旧三维对象。</p>
            <Button onClick={() => void exportCurrent()}>下载原始 JSON</Button><Button loading={busy} onClick={() => setCreateOpen(true)}>新建新版工程</Button>
        </div>}
        <CanvasDirectorTemplateModal open={createOpen} onClose={() => setCreateOpen(false)} onSelect={(template, portable) => void (async () => {
            setBusy(true);
            try {
                let input = portable;
                if (!envelope && (reuseLegacyPrompt || reuseLegacyImages)) {
                    const nodes = structuredClone(liveAccess.current.nodes()), target = nodes.find(node => node.id === nodeId);
                    if (!target) throw Error("旧节点已删除");
                    const graph = JSON.stringify(liveAccess.current.nodes());
                    legacyRead.current?.abort(); const controller = new AbortController(); legacyRead.current = controller;
                    const { prepareLegacyDirectorInputs } = await import("@/services/director/legacy-inputs");
                    input = await prepareLegacyDirectorInputs(template, portable, target, nodes, { prompt: reuseLegacyPrompt, images: reuseLegacyImages, signal: controller.signal, assertActive: () => { controller.signal.throwIfAborted(); assertSession(); if (JSON.stringify(liveAccess.current.nodes()) !== graph) throw Error("读取参考素材期间画布已修改，请重新创建"); } });
                }
                assertSession(); await onCreate(template, input);
            } catch (reason) { report(reason); } finally { if (state.current.alive) setBusy(false); }
        })()} />
        <AppModal open={helpOpen} title="导演台帮助与许可" onCancel={() => setHelpOpen(false)} footer={<Button onClick={() => setHelpOpen(false)}>关闭帮助</Button>}>
            <p>文件菜单管理便携 .director 工程和素材包；场景菜单管理多戏段、接拍、楼层与区域。下载不会自动回写，回写不会启动生成或扣费。</p>
            <p>视频为无声三维预演，支持浏览器可用的 MP4/H.264 与 WebM/VP9。无编码能力时仍可导出工程和构图。动作收藏保存在当前账号的本机浏览器，应用到工程后随资源上传。</p>
            <p>核心来源 DirectorDesk 0.4.8，MIT 许可；Three.js 与 fflate 为 MIT，mediabunny 1.55.7 为 MPL-2.0；Quaternius Universal Animation Library 为 CC0。第三方文件和版权声明随源代码保留，导入素材的权利仍由其原许可决定。</p>
            <p><a href="/licenses/director-desk.txt" target="_blank" rel="noreferrer">查看完整第三方许可与来源</a></p>
            <p>搭景偏好只影响资产选择，不清空或转换已有对象。快捷键和完整操作列表见工作区“帮助”菜单。</p>
        </AppModal>
        <AppModal open={exitOpen} title="还有未保存修改" onCancel={() => setExitOpen(false)} footer={<><Button onClick={() => void exportCurrent()}>下载备份</Button><Button onClick={async () => {
            try { if (!state.current.document) throw Error("工程尚未读取完成，请先下载备份"); await directorDrafts.write({ ...identity, document: state.current.document, editRevision: state.current.revision, savedAt: new Date().toISOString() }); onClose(); } catch (reason) { report(reason); }
        }}>缓存草稿后返回</Button><Button type="primary" onClick={async () => { if (await saveAction.current()) onClose(); }}>保存后返回</Button></>}>
            <p>仅服务器确认后才算同步完成。离开前请保存或下载备份；尚在进行的拖动会取消。</p>
        </AppModal>
        <AppModal open={Boolean(preview)} width={720} title="预览回写内容" onCancel={() => { if (!busy) { setPreview(null); outputDecision.current?.reject(new DOMException("已取消回写", "AbortError")); outputDecision.current = null; } }} footer={<><Button onClick={() => preview && download(preview.output.blob, `导演台参考.${preview.output.kind === "image" ? "png" : preview.output.mimeType.includes("webm") ? "webm" : "mp4"}`)}>下载本次输出</Button><Button type="primary" loading={busy} onClick={() => void publish()}>确认回写参考素材</Button></>}>
            {preview && <><p>戏段：{preview.output.sceneId} · 目标：{preview.token.nodeId || "新建独立节点"} · 范围：{preview.output.start.toFixed(2)}–{preview.output.end.toFixed(2)} 秒</p>
                {preview.output.kind === "image" ? <img src={preview.url} alt="回写构图预览" className="director-web-output" /> : <video src={preview.url} controls className="director-web-output" />}
                <p>仅更新导演台参考槽，保留已生成成片和额外引用。</p>
                <label>当前手工稿<textarea readOnly value={liveAccess.current.nodes().find((node) => node.id === preview.token.nodeId)?.metadata?.composerContent || ""} /></label>
                <label>戏段提示词<textarea readOnly value={preview.output.prompt || ""} /></label>
                <Checkbox checked={replacePrompt} onChange={(event) => setReplacePrompt(event.target.checked)}>用戏段提示词替换下一版草稿</Checkbox>
            </>}
        </AppModal>
        <AppModal open={Boolean(deleteScene)} title="解除目标绑定后删除戏段" onCancel={() => deleteDecision.current?.(false)} footer={<><Button onClick={() => deleteDecision.current?.(false)}>保留戏段</Button><Button danger onClick={() => deleteDecision.current?.(true)}>确认解除绑定并删除戏段</Button></>}>
            <p>戏段「{deleteScene?.name}」仍绑定以下目标。确认后，保存工程时一并解除绑定；目标节点、提示词和已有构图、视频保留。</p>
            <ul>{deleteScene?.bindings.map((binding) => <li key={binding.nodeId}>{liveAccess.current.nodes().find((node) => node.id === binding.nodeId)?.title || binding.nodeId}</li>)}</ul>
        </AppModal>
        <AppModal open={Boolean(importPreview)} title="确认导入独立工程" onCancel={() => importDecision.current?.(false)} footer={<><Button onClick={() => importDecision.current?.(false)}>取消导入</Button><Button type="primary" onClick={() => importDecision.current?.(true)}>确认创建独立工程</Button></>}>
            <p>工程：{importPreview?.name} · {importPreview?.scenes.length || 0} 个戏段 · {(importPreview?.resources.length || 0) + (importPreview?.media?.length || 0)} 项模型/媒体资源 · {new Set(importPreview?.scenes.flatMap((scene) => [...scene.state.references, ...(scene.origin?.state.references || [])].map((reference) => reference.id))).size} 张参考图</p>
            <p>格式、资源大小、内容哈希与模型已校验。确认后保存当前修改，上传导入资源并创建新的目标节点；原工程与全部绑定保留。</p>
        </AppModal>
    </section>;
}
