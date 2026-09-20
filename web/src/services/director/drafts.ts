import localforage from "localforage";
import { getActiveUserScope } from "@/lib/user-scope";
import { assertSceneDocument, type SceneDocument } from "@/lib/canvas/director/core/scenes/sequence-project";
import { DIRECTOR_LIMITS } from "./resources";

export type DirectorDraftIdentity = { scope: string; canvasId: string; documentId: string; baseRevision: number };
export type DirectorDraft = DirectorDraftIdentity & { savedAt: string; editRevision: number; document: SceneDocument };
export const DIRECTOR_DRAFT_POLICY = Object.freeze({ maxVersions: 5, maxBytes: 256 * 1024 ** 2, protectionHours: 24 });
export interface DirectorDraftStorage {
    getItem<T>(key: string): Promise<T | null>;
    setItem<T>(key: string, value: T): Promise<T>;
    removeItem(key: string): Promise<void>;
    keys(): Promise<string[]>;
}
const storage = localforage.createInstance({ name: "infinite-canvas", storeName: "director_drafts" });
function prefix(identity: Omit<DirectorDraftIdentity, "baseRevision">) { return `director:${encodeURIComponent(identity.scope)}:${encodeURIComponent(identity.canvasId)}:${encodeURIComponent(identity.documentId)}:`; }
export function directorDraftKey(identity: DirectorDraftIdentity) {
    if ([identity.scope, identity.canvasId, identity.documentId].some(value => !value || value === "guest") || !Number.isSafeInteger(identity.baseRevision) || identity.baseRevision < 0) throw Error("导演草稿账号、工程或基准版本无效");
    return `${prefix(identity)}${identity.baseRevision}`;
}
const queues = new Map<string, Promise<unknown>>();
export function createDirectorDraftRepository(store: DirectorDraftStorage = storage, activeScope = getActiveUserScope) {
    function check(identity: DirectorDraftIdentity) { directorDraftKey(identity); if (activeScope() !== identity.scope) throw Error("账号已切换，导演草稿操作已取消"); }
    return {
        async read(identity: DirectorDraftIdentity): Promise<DirectorDraft | null> {
            check(identity);
            const draft = await store.getItem<DirectorDraft>(directorDraftKey(identity));
            check(identity);
            if (draft && (draft.scope !== identity.scope || draft.canvasId !== identity.canvasId || draft.documentId !== identity.documentId || draft.baseRevision !== identity.baseRevision)) throw Error("导演草稿归属校验失败");
            if (draft) assertSceneDocument(draft.document);
            return draft ? structuredClone(draft) : null;
        },
        async list(identity: DirectorDraftIdentity): Promise<DirectorDraft[]> {
            check(identity);
            const keys = (await store.keys()).filter(key => key.startsWith(prefix(identity)));
            const drafts = await Promise.all(keys.map(key => store.getItem<DirectorDraft>(key)));
            check(identity);
            return structuredClone(drafts.filter((draft): draft is DirectorDraft => !!draft && draft.scope === identity.scope && draft.canvasId === identity.canvasId && draft.documentId === identity.documentId).sort((a, b) => b.savedAt.localeCompare(a.savedAt)));
        },
        async write(draft: DirectorDraft): Promise<void> {
            check(draft); assertSceneDocument(draft.document);
            if (!Number.isSafeInteger(draft.editRevision) || draft.editRevision < 0 || !Number.isFinite(Date.parse(draft.savedAt))) throw Error("导演草稿版本无效");
            const snapshot = structuredClone(draft), key = directorDraftKey(snapshot), queueKey = prefix(snapshot);
            const task = (queues.get(queueKey) ?? Promise.resolve()).catch(() => undefined).then(async () => {
                check(snapshot);
                const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).length;
                if (bytes > Math.min(DIRECTOR_DRAFT_POLICY.maxBytes, DIRECTOR_LIMITS.portableBytes)) throw Error("导演草稿超过本地 256 MiB 预算，请先导出工程");
                const keys = (await store.keys()).filter(item => item.startsWith(queueKey));
                if (!keys.includes(key) && keys.length >= DIRECTOR_DRAFT_POLICY.maxVersions) throw Error("已有 5 个冲突版本草稿，请先导出并清理草稿");
                let totalBytes = bytes;
                for (const otherKey of keys) if (otherKey !== key) {
                    const other = await store.getItem<DirectorDraft>(otherKey);
                    if (other) totalBytes += new TextEncoder().encode(JSON.stringify(other)).length;
                }
                if (totalBytes > DIRECTOR_DRAFT_POLICY.maxBytes) throw Error("本工程草稿总量超过 256 MiB，请先导出并清理已有草稿");
                const previous = await store.getItem<DirectorDraft>(key);
                if (previous && previous.editRevision > snapshot.editRevision) throw Error("较旧导演草稿不能覆盖新编辑版本");
                check(snapshot);
                await store.setItem(key, snapshot);
                check(snapshot);
            });
            queues.set(queueKey, task);
            try { await task; } finally { if (queues.get(queueKey) === task) queues.delete(queueKey); }
        },
        async remove(identity: DirectorDraftIdentity): Promise<void> { check(identity); await store.removeItem(directorDraftKey(identity)); check(identity); },
    };
}
export const directorDrafts = createDirectorDraftRepository();
