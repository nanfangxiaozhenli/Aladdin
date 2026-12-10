import { describe, expect, test } from "bun:test";
import { assertEditorSnapshot, createEditorDraftRepository, editorContentSignature, editorDraftKey, editorPersonalDraftKey, PERSONAL_EDITOR_DRAFT, type DraftStorage } from "../src/services/editor/editor-drafts";
import type { EditorSnapshot } from "../src/components/editor/easycut/runtime";

function snapshot(): EditorSnapshot {
    return {
        project: { schemaVersion: 1, sources: [{ id: 1, assetId: "video" }], clips: [{ id: 2, sourceId: 1, in: 0, out: 2, lower: 0, upper: 2 }], texts: [], stickers: [], audio: [], fonts: [], ratio: "original", volume: 100, zoom: 100, playhead: 0, selected: 0, inspectorMode: "video", exportName: "测试", exportFormat: "mp4" },
        files: [{ id: "video", name: "shot.mp4", type: "video/mp4", size: 3, lastModified: 0, blob: new Blob(["abc"], { type: "video/mp4" }) }],
    };
}

function memoryStore() {
    const values = new Map<string, unknown>();
    const store: DraftStorage = {
        async getItem<T>(key: string) { return values.get(key) as T ?? null; },
        async setItem<T>(key: string, value: T) { values.set(key, value); return value; },
    };
    return { values, store };
}

describe("project editing drafts", () => {
    test("standalone editing never shares a draft or lock with projects or another account", async () => {
        const { store } = memoryStore();
        const personal = createEditorDraftRepository("alice", PERSONAL_EDITOR_DRAFT, store);
        const project = createEditorDraftRepository("alice", "personal", store);
        const otherAccount = createEditorDraftRepository("bob", PERSONAL_EDITOR_DRAFT, store);
        expect(new Set([personal.key, project.key, otherAccount.key]).size).toBe(3);
        expect(editorPersonalDraftKey("a:b")).not.toBe(editorPersonalDraftKey("a%3Ab"));
        expect(() => editorPersonalDraftKey("guest")).toThrow();
        await personal.save(snapshot(), 0);
        expect(await project.load()).toBeNull();
        expect(await otherAccount.load()).toBeNull();
        const projectSnapshot = snapshot(); projectSnapshot.project.exportName = "项目成片";
        await project.save(projectSnapshot, 0);
        expect((await personal.load())?.snapshot.project.exportName).toBe("测试");
        expect((await project.load())?.snapshot.project.exportName).toBe("项目成片");
    });

    test("isolates accounts and projects, including delimiter-like IDs", async () => {
        const { store } = memoryStore();
        const a = createEditorDraftRepository("alice", "film", store);
        await a.save(snapshot(), 0);
        expect(await createEditorDraftRepository("bob", "film", store).load()).toBeNull();
        expect(await createEditorDraftRepository("alice", "another", store).load()).toBeNull();
        expect(editorDraftKey("a:b", "c")).not.toBe(editorDraftKey("a", "b:c"));
        expect(await (await a.load())!.snapshot.files[0].blob.text()).toBe("abc");
        expect(() => editorDraftKey("guest", "film")).toThrow();
        expect(() => editorDraftKey("alice", "")).toThrow();
    });

    test("rejects stale writes and preserves the newer draft", async () => {
        const { store } = memoryStore();
        const repo = createEditorDraftRepository("alice", "film", store);
        await repo.save(snapshot(), 0);
        const edit = snapshot(); edit.project.clips[0].out = 1;
        await repo.save(edit, 1);
        await expect(repo.save(snapshot(), 1)).rejects.toThrow("其他页面");
        expect((await repo.load())!.snapshot.project.clips[0].out).toBe(1);
    });

    test("quota failures propagate without changing the saved record", async () => {
        const { store } = memoryStore();
        const repo = createEditorDraftRepository("alice", "film", store);
        await repo.save(snapshot(), 0);
        store.setItem = async () => { throw new DOMException("Quota exceeded", "QuotaExceededError"); };
        const edit = snapshot(); edit.project.exportName = "未保存";
        await expect(repo.save(edit, 1)).rejects.toThrow("Quota");
        expect((await repo.load())!.revision).toBe(1);
        expect((await repo.load())!.snapshot.project.exportName).toBe("测试");
    });

    test("rejects missing files and corrupt trims before writing", async () => {
        const { store, values } = memoryStore();
        const repo = createEditorDraftRepository("alice", "film", store);
        const missing = snapshot(); missing.files = [];
        await expect(repo.save(missing, 0)).rejects.toThrow("缺失");
        const invalid = snapshot(); invalid.project.clips[0].out = Infinity;
        expect(() => assertEditorSnapshot(invalid)).toThrow("片段");
        const duplicate = snapshot(); duplicate.files.push(duplicate.files[0]);
        expect(() => assertEditorSnapshot(duplicate)).toThrow("重复");
        expect(values.size).toBe(0);
    });

    test("corrupt persisted data cannot silently turn into an empty draft", async () => {
        const { store, values } = memoryStore();
        const repo = createEditorDraftRepository("alice", "film", store);
        values.set(repo.key, { version: 2, revision: 1 });
        await expect(repo.load()).rejects.toThrow("原记录已保留");
        expect(values.get(repo.key)).toEqual({ version: 2, revision: 1 });
    });

    test("playback/selection do not rewrite media; actual edits do", () => {
        const a = snapshot(); const b = snapshot();
        b.project.playhead = 1; b.project.zoom = 200; b.project.selectedText = 3;
        expect(editorContentSignature(a)).toBe(editorContentSignature(b));
        b.project.clips[0].in = .5;
        expect(editorContentSignature(a)).not.toBe(editorContentSignature(b));
    });
});
