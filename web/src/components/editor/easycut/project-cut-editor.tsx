import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { Alert, Button, Input, Select, Spin } from "antd";
import { AppModal } from "@/components/ui/product/app-modal";
import { getProject, type ProjectDetail } from "@/services/api/projects";
import { listRemoteAssetsPage } from "@/services/api/user-data";
import { createEditorSession } from "@/services/editor/editor-session";
import { PERSONAL_EDITOR_DRAFT } from "@/services/editor/editor-drafts";
import { collectEditorLibraryMedia, collectEditorProjectMedia, readEditorProjectMedia, type EditorProjectMedia } from "@/services/editor/editor-project-media";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { mountEditor, type EditorRuntime, type MediaKind } from "./runtime";
import template from "./template.html?raw";
import editorStyles from "./editor.css?raw";

type EditorWorkspace = { kind: "project"; detail: ProjectDetail } | { kind: "personal" };

export function CutEditor({ scope, workspace }: { scope: string; workspace: EditorWorkspace }) {
    const host = useRef<HTMLDivElement>(null);
    const runtime = useRef<EditorRuntime | null>(null);
    const session = useRef<ReturnType<typeof createEditorSession> | null>(null);
    const projectName = useRef(workspace.kind === "project" ? workspace.detail.project.name : "独立剪辑");
    const request = useRef<AbortController | null>(null);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [media, setMedia] = useState<EditorProjectMedia[]>([]);
    const [mediaError, setMediaError] = useState("");
    const [loading, setLoading] = useState(false);
    const [importing, setImporting] = useState("");
    const [query, setQuery] = useState("");
    const [mediaKind, setMediaKind] = useState<MediaKind>("video");
    const [mediaPage, setMediaPage] = useState(1);
    const [mediaTotal, setMediaTotal] = useState(0);
    const debouncedQuery = useDebouncedValue(query.trim(), 250);
    const projectId = workspace.kind === "project" ? workspace.detail.project.id : "";
    const personal = workspace.kind === "personal";
    const requestedKind = personal ? mediaKind : null;
    const requestedPage = personal ? mediaPage : 0;
    const requestedQuery = personal ? debouncedQuery : "";
    const blocker = useBlocker(() => session.current?.hasUnsavedChanges() ?? false);

    useEffect(() => {
        const element = host.current!;
        const shadow = element.shadowRoot || element.attachShadow({ mode: "open" });
        const styles = document.createElement("style");
        styles.textContent = editorStyles;
        const root = document.createElement("div");
        root.className = "editor-root";
        // Build-time static template only. User names and imported filenames use textContent.
        root.innerHTML = template;
        if (personal) root.querySelector<HTMLElement>("#project-assets")!.textContent = "＋ 从资产导入";
        shadow.replaceChildren(styles, root);
        let active = true;
        let editing: ReturnType<typeof createEditorSession> | undefined;
        let editor: EditorRuntime | undefined;
        setReady(false);
        setError("");
        // Defer lock acquisition so StrictMode's discarded effect never claims a project lock.
        const start = window.setTimeout(() => {
            try {
                editor = mountEditor(shadow, {
                    projectName: projectName.current,
                    onSave: () => { void editing?.save(); },
                    onProjectAssets: () => setPickerOpen(true),
                });
                runtime.current = editor;
                editing = createEditorSession({
                    runtime: editor, scope, target: personal ? PERSONAL_EDITOR_DRAFT : projectId,
                    onError: message => { if (active) setError(message); },
                    onReady: () => { if (active) setReady(true); },
                });
                session.current = editing;
                void editing.start();
            } catch (failure) {
                editor?.dispose();
                if (active) setError(failure instanceof Error ? failure.message : "剪辑工作台初始化失败");
            }
        }, 0);
        const beforeUnload = (event: BeforeUnloadEvent) => {
            if (!editing?.hasUnsavedChanges()) return;
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", beforeUnload);
        return () => {
            active = false;
            window.clearTimeout(start);
            window.removeEventListener("beforeunload", beforeUnload);
            request.current?.abort();
            runtime.current = null;
            session.current = null;
            if (editing) void editing.dispose();
            else editor?.dispose();
        };
    }, [scope, projectId, personal, attempt]);

    useEffect(() => {
        if (!pickerOpen) return;
        let active = true;
        const controller = new AbortController();
        setLoading(true);
        setMediaError("");
        setMediaTotal(0);
        const load = personal
            ? listRemoteAssetsPage({ page: requestedPage, pageSize: 40, status: "active", kind: requestedKind ?? undefined, query: requestedQuery || undefined, signal: controller.signal })
                .then(result => ({ items: collectEditorLibraryMedia(result.assets), total: result.total }))
            : getProject(projectId).then(project => ({ items: collectEditorProjectMedia(project.assets, project.shotArtifacts), total: 0 }));
        load.then(result => {
            if (active) { setMedia(result.items); setMediaTotal(result.total); }
        }).catch(failure => {
            if (active) { setMedia([]); setMediaError(failure instanceof Error ? failure.message : "素材加载失败"); }
        }).finally(() => { if (active) setLoading(false); });
        return () => { active = false; controller.abort(); };
    }, [pickerOpen, projectId, personal, requestedKind, requestedPage, requestedQuery]);

    const importMedia = useCallback(async (item: EditorProjectMedia) => {
        const editor = runtime.current;
        if (!editor || importing) return;
        const controller = new AbortController();
        request.current?.abort();
        request.current = controller;
        setImporting(item.id);
        setMediaError("");
        try {
            if (editor.locked()) throw new Error("请暂停播放并等待当前编辑操作结束");
            const file = await readEditorProjectMedia(item, controller.signal);
            controller.signal.throwIfAborted();
            await editor.importFiles([file], item.kind);
            controller.signal.throwIfAborted();
            await session.current?.save();
            setPickerOpen(false);
        } catch (failure) {
            if (!controller.signal.aborted) setMediaError(failure instanceof Error ? failure.message : "素材导入失败");
        } finally {
            if (!controller.signal.aborted) setImporting("");
        }
    }, [importing]);

    const filtered = personal ? media : media.filter(item => item.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
    return (
        <section className="editor-workbench relative flex h-full min-h-0 flex-col overflow-hidden bg-[var(--director-workspace-bg)]" aria-label={personal ? "独立剪辑工作台" : "剪辑成片工作台"}>
            {error && ready && <Alert type="error" title={`本机草稿未保存：${error}`} action={<Button size="small" onClick={() => void session.current?.save()}>重试保存</Button>} />}
            <div ref={host} className="block min-h-0 min-w-0 flex-1" />
            {!ready && <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[var(--director-workspace-bg)] p-6 text-[var(--director-dock-fg-strong)]">
                {error ? <><p role="alert" className="max-w-md text-center text-sm">{error}。原草稿未被覆盖。</p><Button onClick={() => setAttempt(value => value + 1)}>重新读取草稿</Button></> : <Spin description="正在打开本机草稿…" />}
            </div>}
            <AppModal title={personal ? "从资产导入" : "导入项目素材"} open={pickerOpen} onCancel={() => { request.current?.abort(); setImporting(""); setPickerOpen(false); }} footer={null} width={600}>
                <p className="mb-3 text-sm text-[var(--muted-foreground)]">视频追加到主轨；音频、图片需要先添加一段视频。导入后保存在本机草稿中。</p>
                <div className="flex gap-2">
                    {personal && <Select className="shrink-0" aria-label="素材类型" value={mediaKind} onChange={value => { setMediaKind(value); setMediaPage(1); }} options={[{ value: "video", label: "视频" }, { value: "audio", label: "音频" }, { value: "image", label: "图片" }]} />}
                    <Input className="min-w-0 flex-1" aria-label={personal ? "搜索资产" : "搜索项目素材"} placeholder="搜索素材名称" value={query} onChange={event => { setQuery(event.target.value); setMediaPage(1); }} />
                </div>
                {mediaError && <Alert className="mt-3" type="error" title={mediaError} />}
                <div className="mt-3 max-h-96 overflow-y-auto">
                    {loading ? <div className="p-8 text-center"><Spin /></div> : filtered.length ? filtered.map(item => <div key={item.id} className="flex items-center gap-3 border-b border-[var(--border)] py-3">
                        <span className="shrink-0 text-xs text-[var(--muted-foreground)]">{item.kind === "video" ? "视频" : item.kind === "audio" ? "音频" : "图片"}</span>
                        <span className="min-w-0 flex-1 truncate text-sm" title={item.name}>{item.name}</span>
                        <Button size="small" disabled={Boolean(importing)} loading={importing === item.id} onClick={() => void importMedia(item)}>添加到时间线</Button>
                    </div>) : !mediaError && <p className="py-8 text-center text-sm text-[var(--muted-foreground)]">{query ? "没有匹配的素材" : personal ? "资产中暂无此类媒体，可先导入本机文件。" : "项目暂无可用媒体，可先导入本机视频。"}</p>}
                </div>
                {personal && mediaTotal > 40 && <div className="mt-3 flex items-center justify-end gap-2 text-xs text-[var(--muted-foreground)]">
                    <Button size="small" disabled={loading || mediaPage === 1} onClick={() => setMediaPage(page => page - 1)}>上一页</Button>
                    <span>{mediaPage} / {Math.ceil(mediaTotal / 40)}</span>
                    <Button size="small" disabled={loading || mediaPage * 40 >= mediaTotal} onClick={() => setMediaPage(page => page + 1)}>下一页</Button>
                </div>}
            </AppModal>
            <AppModal title="离开剪辑工作台？" open={blocker.state === "blocked"} onCancel={() => blocker.state === "blocked" && blocker.reset()} footer={[
                <Button key="stay" onClick={() => blocker.state === "blocked" && blocker.reset()}>继续剪辑</Button>,
                <Button key="discard" danger onClick={() => { session.current?.discardOnClose(); if (blocker.state === "blocked") blocker.proceed(); }}>放弃未保存修改</Button>,
                <Button key="save" type="primary" onClick={async () => {
                    runtime.current?.pause();
                    await session.current?.save();
                    if (!session.current?.hasUnsavedChanges() && blocker.state === "blocked") blocker.proceed();
                }}>保存后离开</Button>,
            ]}>
                <p>当前有未保存的更改或媒体操作正在进行。导入、拖动和导出完成后，可保存草稿再离开。</p>
            </AppModal>
        </section>
    );
}
