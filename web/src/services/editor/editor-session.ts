import type { EditorRuntime, EditorSnapshot } from "@/components/editor/easycut/runtime";
import { acquireEditorDraftLock, createEditorDraftRepository, editorContentSignature, type EditorDraftTarget } from "./editor-drafts";

type SessionOptions = {
    runtime: EditorRuntime;
    scope: string;
    target: EditorDraftTarget;
    onError(message: string): void;
    onReady(): void;
};

/** A failed restore never opens a writable session over the original record. */
export function createEditorSession({ runtime, scope, target, onError, onReady }: SessionOptions) {
    const repository = createEditorDraftRepository(scope, target);
    let disposed = false;
    let ready = false;
    let failed = false;
    let revision = 0;
    let savedSignature = "";
    let release: (() => Promise<void>) | undefined;
    let pending: Promise<void> = Promise.resolve();
    let writing = false;
    let discardOnClose = false;
    runtime.setEnabled(false);

    const report = (error: unknown) => {
        failed = true;
        const message = error instanceof Error ? error.message : "本机草稿保存失败";
        if (!disposed) { runtime.setSaveState(`保存失败：${message}`, true); onError(message); }
        else console.error("剪辑草稿离页保存失败", error);
    };

    const persist = (snapshot: EditorSnapshot) => {
        const signature = editorContentSignature(snapshot);
        pending = pending.then(async () => {
            if (signature === savedSignature) {
                failed = false;
                if (!disposed) { runtime.setSaveState(revision ? "已保存至本机" : "本机草稿 · 导入素材开始"); onError(""); }
                return;
            }
            writing = true;
            if (!disposed) runtime.setSaveState("正在保存本机草稿…");
            try {
                const draft = await repository.save(snapshot, revision);
                revision = draft.revision;
                savedSignature = signature;
                failed = false;
                if (!disposed) { runtime.setSaveState("已保存至本机"); onError(""); }
            } catch (error) { report(error); }
            finally { writing = false; }
        });
        return pending;
    };

    async function start() {
        try {
            release = await acquireEditorDraftLock(repository.key);
            if (disposed) { await release(); return; }
            const draft = await repository.load();
            if (disposed) { await release(); return; }
            if (draft) { await runtime.restore(draft.snapshot); revision = draft.revision; }
            if (disposed) { await release(); return; }
            savedSignature = editorContentSignature(runtime.snapshot());
            ready = true;
            runtime.setEnabled(true);
            runtime.setSaveState(draft ? "已恢复本机草稿" : "本机草稿 · 导入素材开始");
            onReady();
        } catch (error) {
            report(error);
            await release?.();
        }
    }

    const timer = window.setInterval(() => {
        if (!ready || disposed || runtime.locked() || writing || failed) return;
        void persist(runtime.snapshot());
    }, 1200);

    return {
        start,
        async save() {
            if (!ready || disposed) return;
            if (runtime.locked()) { runtime.setSaveState("请暂停播放并等待当前操作结束后保存", true); return; }
            await persist(runtime.snapshot());
        },
        hasUnsavedChanges() {
            if (!ready || disposed) return false;
            return failed || writing || runtime.locked() || editorContentSignature(runtime.snapshot()) !== savedSignature;
        },
        discardOnClose() { discardOnClose = true; },
        async dispose() {
            if (disposed) return;
            window.clearInterval(timer);
            // Pause first so a stable playing timeline can still be captured on route changes.
            runtime.pause();
            if (ready && !discardOnClose && !runtime.locked()) void persist(runtime.snapshot());
            disposed = true;
            runtime.dispose();
            await pending;
            await release?.();
        },
    };
}
