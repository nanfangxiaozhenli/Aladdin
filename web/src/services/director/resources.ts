import { assertSceneDocument, readSceneDocument, type SceneDocument, type SceneState } from "@/lib/canvas/director/core/scenes/sequence-project";
import { decodeModelBytes, encodeModelBytes } from "@/lib/canvas/director/core/resources/model-package";
import { modelResourceId } from "@/lib/canvas/director/core/resources/project-resources";
import type { DirectorCloudState, DirectorDocumentEnvelope, DirectorResourceEntry } from "@/types/director-document";

import { DIRECTOR_LIMITS } from '@/lib/canvas/director/resource-limits';
export { DIRECTOR_LIMITS } from '@/lib/canvas/director/resource-limits';
export interface DirectorResourceTransport {
    upload(blob: Blob, metadata: Omit<DirectorResourceEntry, "resourceId" | "storageKey">, signal?: AbortSignal, operationId?: string): Promise<{ resourceId: string }>;
    download(resource: DirectorResourceEntry, signal?: AbortSignal): Promise<Blob>;
    assertActive?(): void;
}
export type DirectorImportOptions = { documentId: string; editRevision?: number; transport: DirectorResourceTransport; signal?: AbortSignal; previous?: DirectorDocumentEnvelope; validateRuntime?: (document: SceneDocument) => Promise<void> };
const safeId = (value: unknown): value is string => typeof value === "string" && /^[\p{L}\p{N}_:.-]{1,200}$/u.test(value);
const encoder = new TextEncoder();
const jsonBytes = (value: unknown) => encoder.encode(JSON.stringify(value));
export async function directorSha256(bytes: Uint8Array): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
    return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}
function active(transport: DirectorResourceTransport, signal?: AbortSignal) { signal?.throwIfAborted(); transport.assertActive?.(); }
function dataBytes(data: string) {
    const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(data);
    if (!match) throw Error("导演工程资源编码无效");
    const bytes = decodeModelBytes(match[2]);
    if (encodeModelBytes(bytes) !== match[2]) throw Error("导演工程资源 Base64 内容不完整");
    return { bytes, mimeType: match[1] };
}
function validSize(bytes: number) { if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > DIRECTOR_LIMITS.resourceBytes) throw Error("导演资源单项须为 1 字节至 100 MiB"); }

/** This boundary stages every source before uploading; caller commits only its resolved result. */
export async function importPortable(input: unknown, options: DirectorImportOptions): Promise<DirectorDocumentEnvelope> {
    const { transport, signal } = options;
    active(transport, signal);
    if (!safeId(options.documentId) || !Number.isSafeInteger(options.editRevision ?? 0) || (options.editRevision ?? 0) < 0) throw Error("导演工程标识或版本无效");
    if (options.previous) {
        assertDirectorEnvelope(options.previous);
        if (options.previous.documentId !== options.documentId || (options.editRevision ?? 0) < options.previous.editRevision) throw Error("不能复用其他工程或更新版本的资源快照");
    }
    if (typeof input === "string") { if (encoder.encode(input).length > DIRECTOR_LIMITS.portableBytes) throw Error("导演工程文件超过 384 MiB"); input = JSON.parse(input); }
    if (jsonBytes(input).length > DIRECTOR_LIMITS.portableBytes) throw Error("导演工程文件超过 384 MiB");
    const source = readSceneDocument(input);
    const staged = new Map<string, { metadata: Omit<DirectorResourceEntry, "resourceId" | "storageKey">; blob: Blob }>();
    let total = 0;
    async function stage(bytes: Uint8Array, kind: DirectorResourceEntry["kind"], mimeType: string, fileName: string, license = "", provenance = "", copyright = "") {
        validSize(bytes.length);
        const sha256 = await directorSha256(bytes), id = `${kind}-${sha256}`;
        if (!staged.has(id)) {
            total += bytes.length;
            if (total > DIRECTOR_LIMITS.totalResourceBytes || staged.size >= DIRECTOR_LIMITS.resources) throw Error("导演工程最多 512 项资源、资源总量最多 256 MiB");
            staged.set(id, { metadata: { id, kind, sha256, mimeType, fileName, bytes: bytes.length, license, source: provenance, copyright }, blob: new Blob([new Uint8Array(bytes)], { type: mimeType }) });
        }
        return id;
    }
    async function state(input: SceneState): Promise<DirectorCloudState> {
        const { references, ...rest } = input;
        return { ...rest, references: await Promise.all(references.map(async ({ data, ...reference }) => {
            const { bytes, mimeType } = dataBytes(data);
            return { ...reference, dataRef: await stage(bytes, "reference", mimeType, reference.name) };
        })) };
    }
    const { format: _format, version: _version, resources, media, scenes, ...rest } = source;
    const document: DirectorDocumentEnvelope["document"] = { ...rest, resources: [], scenes: [] };
    for (const { package: pack, ...resource } of resources) {
        if (await modelResourceId(pack) !== resource.id) throw Error("模型资源内容与标识不匹配");
        document.resources.push({ ...resource, packageRef: await stage(jsonBytes(pack), "model-package", "application/json", `${resource.id}.json`, resource.license, resource.source, resource.copyright) });
    }
    if (media) {
        document.media = [];
        for (const { data, ...resource } of media) {
            const { bytes, mimeType } = dataBytes(data);
            if (resource.id !== `media-${await directorSha256(bytes)}` || resource.mime !== mimeType) throw Error("媒体资源内容与标识不匹配");
            document.media.push({ ...resource, dataRef: await stage(bytes, "media", mimeType, resource.name) });
        }
    }
    for (const { state: sceneState, origin, ...scene } of scenes) document.scenes.push({ ...scene, state: await state(sceneState), ...(origin ? { origin: { ...origin, state: await state(origin.state) } } : {}) });
    const envelope: DirectorDocumentEnvelope = { format: "yingce-director", schemaVersion: 1, sourceFormat: "director-desk", sourceVersion: 3, documentId: options.documentId, name: source.name, editRevision: options.editRevision ?? 0, document, resources: [], ...(options.previous?.outputs ? { outputs: structuredClone(options.previous.outputs) } : {}) };
    if (jsonBytes(envelope).length > DIRECTOR_LIMITS.envelopeBytes - staged.size * 1500) throw Error("导演工程结构超过画布 4 MiB 容量，请拆分工程");
    // File imports validate actual model bindings before any upload or remote document replacement.
    if (options.validateRuntime) { await options.validateRuntime(source); active(transport, signal); }
    for (const { metadata, blob } of staged.values()) {
        active(transport, signal);
        const reusable = options.previous?.resources.find(r => r.id === metadata.id && r.sha256 === metadata.sha256 && r.bytes === metadata.bytes && r.mimeType === metadata.mimeType);
        const { resourceId } = reusable ?? await transport.upload(blob, metadata, signal);
        active(transport, signal);
        if (!safeId(resourceId)) throw Error("资源上传未返回有效资源标识");
        envelope.resources.push({ ...metadata, resourceId, storageKey: `resource:${resourceId}` });
    }
    assertDirectorEnvelope(envelope);
    return envelope;
}

export async function importPortableFile(file: File, options: DirectorImportOptions): Promise<DirectorDocumentEnvelope> {
    if (file.size <= 0 || file.size > DIRECTOR_LIMITS.portableBytes) throw Error("导演工程文件须为 1 字节至 384 MiB");
    active(options.transport, options.signal);
    return importPortable(await file.text(), options);
}

export function assertDirectorEnvelope(value: unknown): asserts value is DirectorDocumentEnvelope {
    const e = value as DirectorDocumentEnvelope;
    if (!e || e.format !== "yingce-director" || e.schemaVersion !== 1 || e.sourceFormat !== "director-desk" || e.sourceVersion !== 3 || !safeId(e.documentId) || !Number.isSafeInteger(e.editRevision) || e.editRevision < 0 || typeof e.name !== "string" || e.name.length > 200 || !e.document || e.document.name !== e.name || !Array.isArray(e.document.scenes) || !e.document.scenes.length || !Array.isArray(e.document.resources) || !Array.isArray(e.resources)) throw Error("导演工程封套无效");
    if (Object.keys(e).some(key => !["format", "schemaVersion", "sourceFormat", "sourceVersion", "documentId", "name", "editRevision", "document", "resources", "outputs"].includes(key)) || "format" in e.document || "version" in e.document) throw Error("导演云端封套包含未知格式字段");
    if (jsonBytes(e).length > DIRECTOR_LIMITS.envelopeBytes || e.resources.length > DIRECTOR_LIMITS.resources) throw Error("导演工程结构或资源数量超限");
    const entries = new Map<string, DirectorResourceEntry>();
    let total = 0;
    for (const r of e.resources) {
        if (!r || !["model-package", "media", "reference"].includes(r.kind) || !/^[a-f0-9]{64}$/.test(r.sha256) || r.id !== `${r.kind}-${r.sha256}` || entries.has(r.id) || !safeId(r.resourceId) || r.storageKey !== `resource:${r.resourceId}` || [r.fileName, r.mimeType, r.license, r.source, r.copyright].some(v => typeof v !== "string" || v.length > 10000)) throw Error("导演资源清单无效");
        validSize(r.bytes); total += r.bytes; entries.set(r.id, r);
    }
    if (total > DIRECTOR_LIMITS.totalResourceBytes) throw Error("导演工程资源总量超过 256 MiB");
    const used = new Set<string>();
    function reference(id: string, kind: DirectorResourceEntry["kind"]) { if (entries.get(id)?.kind !== kind) throw Error("导演工程资源引用缺失或类型错误"); used.add(id); }
    for (const r of e.document.resources) { if ("package" in r) throw Error("模型包必须外置"); reference(r.packageRef, "model-package"); }
    for (const r of e.document.media ?? []) { if ("data" in r) throw Error("媒体必须外置"); reference(r.dataRef, "media"); }
    for (const scene of e.document.scenes) for (const s of [scene.state, scene.origin?.state]) if (s) {
        if (!Array.isArray(s.references)) throw Error("导演工程参考图列表无效");
        for (const r of s.references) { if ("data" in r) throw Error("参考图必须外置"); reference(r.dataRef, "reference"); }
    }
    if (used.size !== entries.size) throw Error("导演资源清单包含未引用资源");
    if (e.outputs !== undefined) {
        if (!Array.isArray(e.outputs) || e.outputs.length > 1000) throw Error("导演输出记录无效");
        const operations = new Set<string>();
        for (const output of e.outputs) {
            if (!output || !safeId(output.operationId) || operations.has(output.operationId) || output.documentId !== e.documentId || !safeId(output.sceneId) || !safeId(output.nodeId) || !safeId(output.resourceId) || output.storageKey !== `resource:${output.resourceId}` || !["image", "video"].includes(output.kind) || !output.mimeType.startsWith(`${output.kind}/`) || !Number.isSafeInteger(output.editRevision) || output.editRevision < 0 || output.editRevision > e.editRevision || !Number.isFinite(output.start) || !Number.isFinite(output.end) || output.start < 0 || output.end < output.start || !Number.isFinite(Date.parse(output.createdAt))) throw Error("导演输出来源记录无效");
            operations.add(output.operationId);
        }
    }
}

/** A failed fetch or digest never exposes a partially hydrated document. */
export async function hydrateRuntime(envelope: DirectorDocumentEnvelope, transport: DirectorResourceTransport, signal?: AbortSignal): Promise<SceneDocument> {
    assertDirectorEnvelope(envelope);
    const snapshot = structuredClone(envelope), loaded = new Map<string, Uint8Array>();
    for (const r of snapshot.resources) {
        active(transport, signal);
        const blob = await transport.download(r, signal);
        active(transport, signal);
        if (blob.size !== r.bytes) throw Error(`导演资源大小校验失败：${r.fileName}`);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (await directorSha256(bytes) !== r.sha256) throw Error(`导演资源内容校验失败：${r.fileName}`);
        loaded.set(r.id, bytes);
    }
    function data(id: string, mime?: string) {
        const metadata = snapshot.resources.find(r => r.id === id)!;
        if (mime && metadata.mimeType !== mime) throw Error("媒体 MIME 类型不匹配");
        return `data:${metadata.mimeType};base64,${encodeModelBytes(loaded.get(id)!)}`;
    }
    function state(input: DirectorCloudState): SceneState { return { ...input, references: input.references.map(({ dataRef, ...r }) => ({ ...r, data: data(dataRef) })) }; }
    const { resources, media, scenes, ...rest } = snapshot.document;
    const result: SceneDocument = { ...rest, format: "director-desk", version: 3, resources: resources.map(({ packageRef, ...r }) => ({ ...r, package: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(loaded.get(packageRef)!)) })), ...(media ? { media: media.map(({ dataRef, ...r }) => ({ ...r, data: data(dataRef, r.mime) })) } : {}), scenes: scenes.map(({ state: s, origin, ...scene }) => ({ ...scene, state: state(s), ...(origin ? { origin: { ...origin, state: state(origin.state) } } : {}) })) };
    assertSceneDocument(result);
    for (const r of result.resources) if (await modelResourceId(r.package) !== r.id) throw Error("模型资源内容与标识不匹配");
    for (const r of result.media ?? []) if (r.id !== `media-${await directorSha256(dataBytes(r.data).bytes)}`) throw Error("媒体资源内容与标识不匹配");
    active(transport, signal);
    return result;
}

export async function exportPortable(envelope: DirectorDocumentEnvelope, transport: DirectorResourceTransport, signal?: AbortSignal): Promise<Blob> {
    const document = await hydrateRuntime(structuredClone(envelope), transport, signal);
    const bytes = jsonBytes(document);
    if (bytes.length > DIRECTOR_LIMITS.portableBytes) throw Error("导演工程文件超过 384 MiB");
    return new Blob([new Uint8Array(bytes)], { type: "application/json" });
}

export type DirectorResourceProblem = Pick<DirectorResourceEntry, "id" | "fileName" | "kind"> & { message: string };
export async function diagnoseDirectorResources(envelope: DirectorDocumentEnvelope, transport: DirectorResourceTransport, signal?: AbortSignal): Promise<DirectorResourceProblem[]> {
    assertDirectorEnvelope(envelope);
    const problems: DirectorResourceProblem[] = [];
    for (const resource of envelope.resources) {
        active(transport, signal);
        try {
            const blob = await transport.download(resource, signal);
            active(transport, signal);
            if (blob.size !== resource.bytes) throw Error("资源字节数不匹配");
            if (await directorSha256(new Uint8Array(await blob.arrayBuffer())) !== resource.sha256) throw Error("资源内容 hash 不匹配");
        } catch (error) {
            active(transport, signal);
            problems.push({ id: resource.id, fileName: resource.fileName, kind: resource.kind, message: error instanceof Error ? error.message : "资源无法读取" });
        }
    }
    return problems;
}

/** Repairs location only, never substitutes a different model/media for the original source. */
export async function repairDirectorResource(envelope: DirectorDocumentEnvelope, logicalId: string, original: Blob, transport: DirectorResourceTransport, signal?: AbortSignal, operationId = crypto.randomUUID()): Promise<DirectorDocumentEnvelope> {
    assertDirectorEnvelope(envelope); active(transport, signal);
    const next = structuredClone(envelope), resource = next.resources.find(item => item.id === logicalId);
    if (!resource) throw Error("待修复资源不属于当前导演工程");
    if (original.size !== resource.bytes || await directorSha256(new Uint8Array(await original.arrayBuffer())) !== resource.sha256) throw Error("所选文件与原始导演资源不一致，不能替换");
    const { resourceId: _resourceId, storageKey: _storageKey, ...metadata } = resource;
    const result = await transport.upload(new Blob([original], { type: resource.mimeType }), metadata, signal, operationId);
    active(transport, signal);
    if (!safeId(result.resourceId)) throw Error("修复上传未返回资源标识");
    resource.resourceId = result.resourceId; resource.storageKey = `resource:${result.resourceId}`;
    next.editRevision++;
    assertDirectorEnvelope(next);
    return next;
}

export async function repairDirectorResourceFromPortable(envelope: DirectorDocumentEnvelope, logicalId: string, input: unknown, transport: DirectorResourceTransport, signal?: AbortSignal): Promise<DirectorDocumentEnvelope> {
    assertDirectorEnvelope(envelope);
    const target = envelope.resources.find(resource => resource.id === logicalId);
    if (!target) throw Error("待修复资源不属于当前导演工程");
    if (typeof input === "string") { if (encoder.encode(input).length > DIRECTOR_LIMITS.portableBytes) throw Error("导演工程文件超过 384 MiB"); input = JSON.parse(input); }
    const source = readSceneDocument(input);
    const candidates: Uint8Array[] = [];
    if (target.kind === "model-package") for (const resource of source.resources) candidates.push(jsonBytes(resource.package));
    if (target.kind === "media") for (const resource of source.media ?? []) candidates.push(dataBytes(resource.data).bytes);
    if (target.kind === "reference") for (const scene of source.scenes) for (const state of [scene.state, scene.origin?.state]) if (state) for (const reference of state.references) candidates.push(dataBytes(reference.data).bytes);
    for (const bytes of candidates) {
        active(transport, signal);
        if (bytes.length === target.bytes && await directorSha256(bytes) === target.sha256) return repairDirectorResource(envelope, logicalId, new Blob([new Uint8Array(bytes)], { type: target.mimeType }), transport, signal);
    }
    throw Error("所选便携工程不包含原始资源，请选择原工程或原件");
}
