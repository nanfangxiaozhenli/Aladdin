import { expect, it } from "bun:test";
import { demoProject } from "../src/lib/canvas/director/core/model";
import { readSceneDocument } from "../src/lib/canvas/director/core/scenes/sequence-project";
import { createDirectorDraftRepository, directorDraftKey, type DirectorDraft, type DirectorDraftStorage } from "../src/services/director/drafts";

function fixture() {
    const values = new Map<string, unknown>(); let active = "user-a", quota = false;
    const store: DirectorDraftStorage = { async getItem<T>(key: string) { return (values.get(key) as T) ?? null; }, async setItem<T>(key: string, value: T) { if (quota) throw Error("QuotaExceededError"); values.set(key, value); return value; }, async removeItem(key) { values.delete(key); }, async keys() { return [...values.keys()]; } };
    const repo = createDirectorDraftRepository(store, () => active);
    const draft: DirectorDraft = { scope: active, canvasId: "canvas-a", documentId: "doc-a", baseRevision: 2, savedAt: new Date().toISOString(), editRevision: 1, document: readSceneDocument(demoProject()) };
    return { repo, draft, values, setScope: (scope: string) => active = scope, quota: () => quota = true };
}
it("isolates draft keys by account, canvas, document and base revision", async () => {
    const f = fixture(); await f.repo.write(f.draft);
    expect(await f.repo.read(f.draft)).toEqual(f.draft);
    for (const variant of [{ scope: "user-b" }, { canvasId: "canvas-b" }, { documentId: "doc-b" }, { baseRevision: 3 }]) expect(directorDraftKey({ ...f.draft, ...variant })).not.toBe(directorDraftKey(f.draft));
    f.setScope("user-b"); await expect(f.repo.read(f.draft)).rejects.toThrow("账号已切换"); expect(await f.repo.read({ ...f.draft, scope: "user-b" })).toBeNull();
});
it("never silently overwrites a newer draft and exposes quota failure", async () => {
    const f = fixture(); await f.repo.write({ ...f.draft, editRevision: 3 });
    await expect(f.repo.write(f.draft)).rejects.toThrow("较旧"); expect((await f.repo.read(f.draft))?.editRevision).toBe(3);
    f.quota(); await expect(f.repo.write({ ...f.draft, editRevision: 4 })).rejects.toThrow("QuotaExceededError");
});
it("keeps five conflicting bases and requires explicit cleanup instead of deleting unsaved work", async () => {
    const f = fixture(); for (let baseRevision = 0; baseRevision < 5; baseRevision++) await f.repo.write({ ...f.draft, baseRevision });
    await expect(f.repo.write({ ...f.draft, baseRevision: 5 })).rejects.toThrow("5 个"); expect(await f.repo.list(f.draft)).toHaveLength(5);
    await f.repo.remove({ ...f.draft, baseRevision: 0 }); await f.repo.write({ ...f.draft, baseRevision: 5 });
});
