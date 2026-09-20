import { getActiveUserScope } from "@/lib/user-scope";
import { resourceFileUrl, uploadResourceFile } from "@/services/api/resources";
import type { DirectorResourceTransport } from "./resources";

/** Scope is captured once; even an in-flight upload cannot commit into another account. */
export function createDirectorResourceTransport(scope = getActiveUserScope()): DirectorResourceTransport {
    function assertActive() {
        if (!scope || scope === "guest" || getActiveUserScope() !== scope) throw Error("登录账号已变化，请重新打开导演工程");
    }
    return {
        assertActive,
        async upload(blob, metadata, signal, operationId) {
            assertActive(); signal?.throwIfAborted();
            const kind = metadata.kind === "model-package" ? "file" : metadata.mimeType.startsWith("video/") ? "video" : "image";
            const resource = await uploadResourceFile(blob, kind, { fileName: metadata.fileName, idempotencyKey: `director:${scope}:${metadata.id}${operationId ? `:repair:${operationId}` : ""}` });
            assertActive(); signal?.throwIfAborted();
            if (!resource.id) throw Error("导演资源上传失败，未返回资源标识");
            return { resourceId: resource.id };
        },
        async download(resource, signal) {
            assertActive(); signal?.throwIfAborted();
            const response = await fetch(`${resourceFileUrl(resource.resourceId)}?proxy=1`, { credentials: "include", signal });
            if (!response.ok) throw Error(`导演资源读取失败（${response.status}）：${resource.fileName}`);
            const blob = await response.blob();
            assertActive(); signal?.throwIfAborted();
            return blob;
        },
    };
}
