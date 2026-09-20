import { useEffect, useState } from "react";
import { App, Button } from "antd";
import { AppModal } from "@/components/ui/product/app-modal";
import type { SceneTemplate } from "@/lib/canvas/director/core/scenes";
import type { DirectorDocumentEnvelope, DirectorBinding } from "@/types/director-document";
import type { CanvasNodeData } from "@/types/canvas";
import type { SceneDocument } from "@/lib/canvas/director/core/scenes/sequence-project";

type Management = {
    documents: DirectorDocumentEnvelope[]; bindings: DirectorBinding[]; nodes: CanvasNodeData[];
    onOpen(documentId: string, sceneId: string): Promise<void>;
    onDelete(documentId: string, revision: number): Promise<void>;
};
export function CanvasDirectorTemplateModal({ open, onClose, onSelect, management }: { open: boolean; onClose: () => void; onSelect: (template: SceneTemplate, portable?: unknown) => void; management?: Management }) {
    const [templates, setTemplates] = useState<ReadonlyArray<{ id: SceneTemplate; name: string; type: string; detail: string }>>([]);
    const { message } = App.useApp();
    const [removing, setRemoving] = useState<DirectorDocumentEnvelope | null>(null);
    const [busy, setBusy] = useState(false);
    const [importPreview, setImportPreview] = useState<SceneDocument | null>(null);
    useEffect(() => { if (!open) { setRemoving(null); setImportPreview(null); } }, [open]);
    const run = async (action: () => Promise<void>, close: boolean) => {
        if (busy) return;
        setBusy(true);
        try { await action(); setRemoving(null); if (close) onClose(); }
        catch (error) { message.error(error instanceof Error ? error.message : "工程操作失败"); }
        finally { setBusy(false); }
    };
    useEffect(() => { if (open) void import("@/lib/canvas/director/core/scenes").then((module) => setTemplates(module.SCENE_TEMPLATES)).catch((error) => message.error(String(error))); }, [open, message]);
    return <AppModal open={open} onCancel={() => { if (!busy) onClose(); }} footer={null} width={720} title={management ? "导演工程" : "新建导演工程"}>
        {management && <section aria-label="已有导演工程">
            <h3>已有工程</h3>
            <p>选择戏段进入。未绑定的戏段会在保存成功后创建目标节点。</p>
            {!management.documents.length && <p>当前画布还没有新版导演工程。</p>}
            {management.documents.map((document) => <div key={document.documentId} className="mb-3 rounded border p-3">
                <strong>{document.name}</strong>
                <Button danger disabled={busy} className="ml-2" onClick={() => setRemoving(document)}>删除工程</Button>
                <div className="mt-2 flex flex-wrap gap-2">{document.document.scenes.map((scene) => {
                    const binding = management.bindings.find((item) => item.documentId === document.documentId && item.sceneId === scene.id && management.nodes.some((node) => node.id === item.nodeId));
                    return <Button key={scene.id} disabled={busy} onClick={() => void run(() => management.onOpen(document.documentId, scene.id), true)}>{scene.name} · {binding ? "打开" : "重新绑定并打开"}</Button>;
                })}</div>
            </div>)}
            {removing && <div role="alert" className="mb-4 rounded border p-3">
                <strong>删除工程「{removing.name}」？</strong>
                <p>解除以下目标的导演绑定；已有节点、提示词、构图、视频及旧档案保留。工程资源仍受历史和业务引用保护。</p>
                <ul>{management.bindings.filter((item) => item.documentId === removing.documentId).map((item) => <li key={item.nodeId}>{management.nodes.find((node) => node.id === item.nodeId)?.title || item.nodeId}</li>)}</ul>
                <p>保留输出引用：{removing.outputs?.length || 0} 条</p>
                <ul>{removing.outputs?.map((output) => <li key={output.operationId}>{management.nodes.find((node) => node.id === output.nodeId)?.title || output.nodeId} · {output.kind === "image" ? "构图" : "参考视频"}</li>)}</ul>
                <Button disabled={busy} onClick={() => setRemoving(null)}>取消删除</Button>
                <Button danger loading={busy} onClick={() => void run(async () => {
                    if (JSON.stringify(management.documents.find((document) => document.documentId === removing.documentId)) !== JSON.stringify(removing)) throw Error("工程或输出引用已变化，请重新查看删除清单");
                    await management.onDelete(removing.documentId, removing.editRevision);
                }, false)}>确认解除绑定并删除工程</Button>
            </div>}
            <h3>新建工程</h3>
        </section>}
        <p>选择模板后保存到影策。空白场地仅有地面和摄影机。</p>
        <div className="grid grid-cols-2 gap-2">
            {templates.map((template) => <Button key={template.id} disabled={busy} className="!h-auto !whitespace-normal !p-3" onClick={() => { onSelect(template.id); onClose(); }}>
                <span className="text-left"><strong>{template.name}</strong><span className="block text-xs">{template.detail}</span></span>
            </Button>)}
        </div>
        <label className="mt-4 block">导入 .director（最多 384 MiB；512 项资源，单项 100 MiB，总计 256 MiB，服务端配额以账号设置为准）
            <input type="file" disabled={busy} accept=".director,application/json" onChange={async (event) => {
                const file = event.target.files?.[0]; if (!file) return;
                try { if (file.size > 384 * 1024 ** 2) throw Error("工程超过 384 MiB 限制"); const { readSceneDocument } = await import("@/lib/canvas/director/core/scenes/sequence-project"); setImportPreview(readSceneDocument(JSON.parse(await file.text()))); }
                catch (error) { message.error(error instanceof Error ? error.message : "工程读取失败"); }
            }} />
        </label>
        {importPreview && <section aria-label="导入工程预览" className="mt-3 rounded border p-3">
            <strong>{importPreview.name}</strong>
            <p>{importPreview.scenes.length} 个戏段 · {importPreview.resources.length} 项模型 · {importPreview.media?.length || 0} 项媒体 · {new Set(importPreview.scenes.flatMap((scene) => [...scene.state.references, ...(scene.origin?.state.references || [])].map((reference) => reference.id))).size} 张参考图</p>
            <p>格式校验通过。确认后继续校验资源完整性、体积和模型，再上传保存为独立工程。原工程保留。</p>
            <Button onClick={() => setImportPreview(null)}>取消导入</Button>
            <Button type="primary" onClick={() => { onSelect("blank", importPreview); onClose(); }}>确认导入独立工程</Button>
        </section>}
    </AppModal>;
}
