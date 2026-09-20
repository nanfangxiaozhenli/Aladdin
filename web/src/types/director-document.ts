import type { SceneDocument, SceneEntry, SceneState } from "@/lib/canvas/director/core/scenes/sequence-project";
import type { ReferenceImage } from "@/lib/canvas/director/core/model";

export type DirectorCloudReference = Omit<ReferenceImage, "data"> & { dataRef: string };
export type DirectorCloudState = Omit<SceneState, "references"> & { references: DirectorCloudReference[] };
export type DirectorCloudScene = Omit<SceneEntry, "state" | "origin"> & {
    state: DirectorCloudState;
    origin?: Omit<NonNullable<SceneEntry["origin"]>, "state"> & { state: DirectorCloudState };
};
export type DirectorCloudDocument = Omit<SceneDocument, "format" | "version" | "resources" | "media" | "scenes"> & {
    resources: (Omit<SceneDocument["resources"][number], "package"> & { packageRef: string })[];
    media?: (Omit<NonNullable<SceneDocument["media"]>[number], "data"> & { dataRef: string })[];
    scenes: DirectorCloudScene[];
};
export type DirectorResourceEntry = {
    id: string;
    kind: "model-package" | "media" | "reference";
    resourceId: string;
    storageKey: string;
    sha256: string;
    fileName: string;
    mimeType: string;
    bytes: number;
    license: string;
    source: string;
    copyright: string;
};
export type DirectorDocumentEnvelope = {
    format: "yingce-director";
    schemaVersion: 1;
    sourceFormat: "director-desk";
    sourceVersion: 3;
    documentId: string;
    name: string;
    editRevision: number;
    document: DirectorCloudDocument;
    resources: DirectorResourceEntry[];
    outputs?: DirectorOutputRecord[];
};
export type DirectorOutputRecord = { operationId: string; documentId: string; sceneId: string; editRevision: number; cameraId?: string; start: number; end: number; createdAt: string; mimeType: string; resourceId: string; storageKey: string; nodeId: string; kind: "image" | "video" };
export type DirectorBinding = { nodeId: string; documentId: string; sceneId: string };
export type DirectorLegacyArchive = { id: string; archivedAt: string; scene: unknown; bindings: unknown[] };
