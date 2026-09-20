import { nanoid } from "nanoid";
import { createScene, type SceneTemplate } from "@/lib/canvas/director/core/scenes";
import { readSceneDocument } from "@/lib/canvas/director/core/scenes/sequence-project";
import { encodeModelBytes } from "@/lib/canvas/director/core/resources/model-package";
import { getResource, resourceIdFromStorageKey, resourceFileUrl } from "@/services/api/resources";
import type { CanvasNodeData } from "@/types/canvas";
import { DIRECTOR_LIMITS } from "./resources";

/** Explicitly reuse media/prompt inputs; legacy geometry is never interpreted or converted. */
export async function prepareLegacyDirectorInputs(template: SceneTemplate, portable: unknown, target: CanvasNodeData, nodes: CanvasNodeData[], options: { prompt: boolean; images: boolean; signal: AbortSignal; assertActive(): void }) {
    options.signal.throwIfAborted();
    options.assertActive();
    const document = readSceneDocument(portable || createScene(template));
    const scene = document.scenes.find(item => item.id === document.activeSceneId)!;
    if (options.prompt) {
        scene.state.production ??= { fixedPrompt: "", notes: [], sceneReferenceIds: [] };
        scene.state.production.fixedPrompt = [...new Set([scene.state.production.fixedPrompt, target.metadata?.composerContent || ""].filter(Boolean))].join("\n\n");
    }
    if (options.images) {
        const ids = new Set([...(target.metadata?.referenceAssetNodeIds || []), target.metadata?.directorPreviewNodeId].filter(Boolean));
        let bytes = 0;
        for (const node of nodes.filter(item => ids.has(item.id) && item.type === "image")) {
            options.assertActive();
            const id = resourceIdFromStorageKey(node.metadata?.storageKey);
            if (!id) throw Error(`参考图片“${node.title}”尚未上传，请先保存画布`);
            const resource = await getResource(id);
            options.assertActive();
            if (resource.status !== "ready" || resource.size > DIRECTOR_LIMITS.resourceBytes || !/^image\/(png|jpeg|webp)$/.test(resource.mimeType)) throw Error(`参考图片“${node.title}”未就绪、过大或格式不支持（仅支持 PNG、JPEG、WebP）`);
            const response = await fetch(`${resourceFileUrl(id)}?proxy=1`, { credentials: "include", signal: options.signal });
            if (!response.ok) throw Error(`读取参考图片“${node.title}”失败（${response.status}）`);
            const data = new Uint8Array(await response.arrayBuffer());
            options.assertActive();
            bytes += data.length;
            if (!data.length || data.length > DIRECTOR_LIMITS.resourceBytes || bytes > DIRECTOR_LIMITS.totalResourceBytes) throw Error("旧节点参考图片超过导演工程资源预算");
            const referenceId = nanoid();
            scene.state.references.push({ id: referenceId, name: node.title, data: `data:${resource.mimeType};base64,${encodeModelBytes(data)}` });
            scene.state.production ??= { fixedPrompt: "", notes: [], sceneReferenceIds: [] };
            scene.state.production.sceneReferenceIds.push(referenceId);
        }
    }
    options.assertActive();
    options.signal.throwIfAborted();
    return readSceneDocument(document);
}
