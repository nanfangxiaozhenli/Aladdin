export type EditorFile = {
    id: string;
    name: string;
    type: string;
    size: number;
    lastModified: number;
    blob: Blob;
};

export type EditorProject = {
    schemaVersion: 1;
    sources: Array<{ id: number; assetId: string }>;
    clips: Array<{ id: number; sourceId: number; in: number; out: number; lower: number; upper: number }>;
    texts: Array<Record<string, unknown>>;
    stickers: Array<Record<string, unknown> & { assetId: string }>;
    audio: Array<Record<string, unknown> & { assetId: string }>;
    fonts: Array<Record<string, unknown> & { assetId: string }>;
    ratio: string;
    volume: number;
    zoom: number;
    playhead: number;
    selected: number;
    inspectorMode: string;
    selectedText?: number;
    selectedSticker?: number;
    selectedAudio?: number;
    exportName: string;
    exportFormat: string;
};

export type EditorSnapshot = { project: EditorProject; files: EditorFile[] };
export type MediaKind = "video" | "audio" | "image";
export type EditorRuntime = {
    snapshot(): EditorSnapshot;
    restore(snapshot: EditorSnapshot): Promise<void>;
    locked(): boolean;
    pause(): void;
    importFiles(files: File[], kind: MediaKind): Promise<void>;
    setSaveState(message: string, failed?: boolean): void;
    setEnabled(enabled: boolean): void;
    dispose(): void;
};

export function mountEditor(root: ShadowRoot, options: {
    projectName: string;
    onSave(): void;
    onProjectAssets(): void;
}): EditorRuntime;
