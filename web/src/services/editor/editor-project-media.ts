import type { ProjectAsset, ProjectDetail } from "@/services/api/projects";
import { resourceFileUrl, resourceIdFromStorageKey, resourceStorageKey } from "@/services/api/resources";
import { getMediaBlob } from "@/services/file-storage";
import { getImageBlob } from "@/services/image-storage";
import type { MediaKind } from "@/components/editor/easycut/runtime";
import type { Asset } from "@/stores/use-asset-store";

export type EditorProjectMedia = { id: string; name: string; kind: MediaKind; storageKey: string };

export function collectEditorLibraryMedia(assets: Asset[]): EditorProjectMedia[] {
    return assets.flatMap(asset => {
        if (asset.kind !== "video" && asset.kind !== "audio" && asset.kind !== "image") return [];
        if (asset.status === "archived" || !asset.data.storageKey) return [];
        return [{ id: asset.id, name: asset.title || "未命名素材", kind: asset.kind, storageKey: asset.data.storageKey }];
    });
}

export function collectEditorProjectMedia(assets: ProjectAsset[], artifacts: ProjectDetail["shotArtifacts"]): EditorProjectMedia[] {
    const result: EditorProjectMedia[] = [];
    const seen = new Set<string>();
    for (const asset of assets) {
        if (!asset.storageKey || !["video", "audio", "image"].includes(asset.mediaType)) continue;
        seen.add(asset.storageKey);
        result.push({ id: asset.id, name: asset.title || "未命名素材", kind: asset.mediaType as MediaKind, storageKey: asset.storageKey });
    }
    for (const artifact of artifacts) {
        if (artifact.status !== "ready" || !artifact.resourceId || !["video", "audio"].includes(artifact.type)) continue;
        const storageKey = resourceStorageKey(artifact.resourceId);
        if (seen.has(storageKey)) continue;
        seen.add(storageKey);
        result.push({ id: artifact.id, name: `镜头${artifact.type === "video" ? "视频" : "音频"} · v${artifact.version}`, kind: artifact.type as MediaKind, storageKey });
    }
    return result;
}

export async function readEditorProjectMedia(item: EditorProjectMedia, signal: AbortSignal): Promise<File> {
    signal.throwIfAborted();
    const id = resourceIdFromStorageKey(item.storageKey);
    let blob: Blob | null;
    if (id) {
        // Use the authenticated resource proxy so private OSS objects do not require public CORS.
        const url = new URL(resourceFileUrl(id), window.location.href);
        url.searchParams.delete("direct");
        url.searchParams.set("proxy", "1");
        const response = await fetch(url, { credentials: "include", signal });
        if (!response.ok) throw new Error(`素材读取失败（${response.status}）`);
        blob = await response.blob();
    } else {
        blob = item.kind === "image" ? await getImageBlob(item.storageKey) : await getMediaBlob(item.storageKey);
    }
    signal.throwIfAborted();
    if (!blob?.size) throw new Error("素材文件缺失或为空");
    if (blob.type && !blob.type.startsWith(`${item.kind}/`) && blob.type !== "application/octet-stream") throw new Error("素材内容与媒体类型不一致");
    return new File([blob], item.name, { type: blob.type });
}
