import localforage from "localforage";
import type { EditorSnapshot } from "@/components/editor/easycut/runtime";

export type EditorDraft = { version: 1; revision: number; savedAt: number; snapshot: EditorSnapshot };
export interface DraftStorage {
    getItem<T>(key: string): Promise<T | null>;
    setItem<T>(key: string, value: T): Promise<T>;
}

export type EditorDraftTarget = string | { kind: "personal" };
export const PERSONAL_EDITOR_DRAFT = { kind: "personal" } as const;

let indexedStore: LocalForage | undefined;
function storage() {
    // Blobs must never fall back to localStorage.
    return indexedStore ??= localforage.createInstance({ name: "infinite-canvas", storeName: "editing_drafts", driver: localforage.INDEXEDDB });
}

export function editorDraftKey(scope: string, projectId: string) {
    if (!scope.trim() || scope === "guest" || !projectId.trim()) throw new Error("请登录并打开有效项目后剪辑");
    return `editor-draft:v1:${encodeURIComponent(scope)}:${encodeURIComponent(projectId)}`;
}

export function editorPersonalDraftKey(scope: string) {
    if (!scope.trim() || scope === "guest") throw new Error("请登录后使用独立剪辑");
    return `editor-personal-draft:v1:${encodeURIComponent(scope)}`;
}

export function assertEditorSnapshot(value: unknown): asserts value is EditorSnapshot {
    if (!value || typeof value !== "object") throw new Error("草稿内容无效");
    const { project, files } = value as EditorSnapshot;
    if (!project || project.schemaVersion !== 1 || !Array.isArray(files)) throw new Error("不支持此草稿版本");
    for (const name of ["sources", "clips", "texts", "stickers", "audio", "fonts"] as const) {
        if (!Array.isArray(project[name])) throw new Error("草稿轨道不完整");
    }
    const ids = new Set<string>();
    for (const file of files) {
        if (!file || typeof file.id !== "string" || !file.id || ids.has(file.id) || !(file.blob instanceof Blob) || typeof file.name !== "string") throw new Error("草稿素材损坏或重复");
        ids.add(file.id);
    }
    for (const item of [...project.sources, ...project.stickers, ...project.audio, ...project.fonts]) {
        if (!item || !ids.has(item.assetId)) throw new Error("草稿引用的素材缺失");
    }
    const sources = new Set(project.sources.map(source => source.id));
    for (const clip of project.clips) {
        if (!clip || !sources.has(clip.sourceId) || ![clip.in, clip.out, clip.lower, clip.upper].every(Number.isFinite) || clip.in < 0 || clip.in >= clip.out || clip.lower < 0 || clip.lower > clip.in || clip.upper < clip.out) throw new Error("草稿视频片段无效");
    }
    if (![project.volume, project.zoom, project.playhead].every(Number.isFinite) || project.volume < 0 || project.volume > 200 || project.zoom < 100 || project.zoom > 400 || project.playhead < 0 || !["original", "16:9", "9:16", "1:1"].includes(project.ratio) || !["mp4", "mov"].includes(project.exportFormat)) throw new Error("草稿画布设置无效");
}

/** Selection and playback navigation do not trigger repeated writes of all media bytes. */
export function editorContentSignature(snapshot: EditorSnapshot) {
    const { playhead, selected, inspectorMode, selectedText, selectedSticker, selectedAudio, zoom, ...content } = snapshot.project;
    return JSON.stringify(content);
}

export function createEditorDraftRepository(scope: string, target: EditorDraftTarget, adapter?: DraftStorage) {
    const key = typeof target === "string" ? editorDraftKey(scope, target) : editorPersonalDraftKey(scope);
    const getStorage = () => adapter ?? storage();
    return {
        key,
        async load() {
            const draft = await getStorage().getItem<EditorDraft>(key);
            if (!draft) return null;
            if (draft.version !== 1 || !Number.isSafeInteger(draft.revision) || draft.revision < 1) throw new Error("草稿版本无效，原记录已保留");
            assertEditorSnapshot(draft.snapshot);
            return draft;
        },
        // The caller holds an exclusive Web Lock for this draft for the entire editing session.
        async save(snapshot: EditorSnapshot, revision: number) {
            assertEditorSnapshot(snapshot);
            const current = await getStorage().getItem<EditorDraft>(key);
            if ((current?.revision ?? 0) !== revision) throw new Error("草稿已在其他页面修改，请重新打开剪辑器");
            const next: EditorDraft = { version: 1, revision: revision + 1, savedAt: Date.now(), snapshot };
            await getStorage().setItem(key, next);
            return next;
        },
    };
}

export async function acquireEditorDraftLock(key: string): Promise<() => Promise<void>> {
    if (!navigator.locks) throw new Error("当前浏览器无法安全保存草稿，请使用 HTTPS 或本机地址上的新版浏览器");
    return new Promise((resolve, reject) => {
        let release: () => void;
        const held = new Promise<void>(done => { release = done; });
        const request = navigator.locks.request(key, { mode: "exclusive", ifAvailable: true }, async lock => {
            if (!lock) throw new Error("这份剪辑草稿正在另一个页面编辑，请关闭该页面后重试");
            resolve(async () => { release(); await request; });
            await held;
        });
        void request.catch(reject);
    });
}
