import { document, onScopeDispose } from './web-scope';
import type { Project } from './model';
import type { SceneView } from './scenes/sequence-session';

export interface ResourceOwner { resources?: readonly { id: string }[] }
export interface EditorHistory {
    readonly undoStack: readonly ResourceOwner[];
    readonly redoStack: readonly ResourceOwner[];
    readonly pending: Project | null;
    readonly restoredSelection: string | undefined;
    readonly restoredView?: SceneView;
    begin(project: Project): void;
    commit(project: Project): void;
    rollback(): Project | null;
    undo(project: Project): Project | null;
    redo(project: Project): Project | null;
}

export function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    const timer = setTimeout(() => { URL.revokeObjectURL(url); release(); }, 30000);
    const release = onScopeDispose(() => { clearTimeout(timer); URL.revokeObjectURL(url); });
    a.href = url; a.download = name; a.click();
}
