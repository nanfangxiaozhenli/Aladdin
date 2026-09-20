import { strict as assert } from "node:assert";
import { createScene, SCENE_TEMPLATES } from "../src/lib/canvas/director/core/scenes";
import { importPortable, hydrateRuntime } from "../src/services/director/resources";

const base = process.env.DIRECTOR_SMOKE_API || "http://127.0.0.1:8081/api";
if (!/^http:\/\/127\.0\.0\.1:\d+\/api$/.test(base)) throw Error("Smoke test only accepts a loopback test server");
const username = process.env.DIRECTOR_SMOKE_USER || "director_smoke";
const password = process.env.DIRECTOR_SMOKE_PASSWORD || crypto.randomUUID();
let cookie = "";
async function request(path: string, method = "GET", body?: unknown, expected = 200) {
    const response = await fetch(base + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}) }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
    if (response.headers.get("set-cookie")) cookie = response.headers.get("set-cookie")!.split(";")[0];
    const payload = await response.json() as any;
    assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(payload)}`);
    if (expected === 200) assert.equal(payload.code, 0, `${method} ${path}: business failure`);
    return payload.data;
}
const settings = await request("/auth/settings");
if (settings.firstUser) await request("/auth/register", "POST", { username, password });
else await request("/auth/login", "POST", { username, password });
const transport = {
    async upload(blob: Blob, metadata: any) {
        const body = new FormData(); body.set("kind", "file"); body.set("file", blob, metadata.fileName);
        return { resourceId: (await request("/resources", "POST", body)).resource.id };
    },
    async download(resource: any) {
        const response = await fetch(`${base}/resources/${resource.resourceId}/file?proxy=1`, { headers: { Cookie: cookie } });
        assert.equal(response.status, 200); return response.blob();
    },
};
const result = [];
for (const template of SCENE_TEMPLATES) {
    const id = `smoke-${crypto.randomUUID()}`;
    const source = createScene(template.id);
    source.references.push({ id: "ref-smoke", name: "测试参考", data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=" });
    const envelope = await importPortable(source, { documentId: `doc-${id}`, transport });
    const project = { id, title: template.name, revision: 0, nodes: [{ id: "target", type: "video", title: template.name, position: { x: 0, y: 0 }, width: 360, height: 220, metadata: { workflowKind: "shot", directorDocumentId: envelope.documentId, directorSceneId: envelope.document.activeSceneId } }], connections: [], chatSessions: [], activeChatId: null, directorScenes: [], directorDocuments: [envelope], directorBindings: [{ nodeId: "target", documentId: envelope.documentId, sceneId: envelope.document.activeSceneId }], directorLegacyArchives: [] };
    const saved = await request(`/canvas-projects/${id}`, "PUT", { project });
    assert.equal(saved.project.revision, 1);
    const remote = await request(`/canvas-projects/${id}`);
    const hydrated = await hydrateRuntime(remote.project.directorDocuments[0], transport);
    assert.equal(hydrated.scenes[0].state.entities.length, source.entities.length);
    await request(`/canvas-projects/${id}`, "PUT", { project }, 409);
    const oldClient = { ...project, revision: 1 } as any;
    delete oldClient.directorDocuments; delete oldClient.directorBindings; delete oldClient.directorLegacyArchives;
    await request(`/canvas-projects/${id}`, "PUT", { project: oldClient }, 409);
    result.push({ template: template.id, saveRevision: 1, resourceRoundTrip: true, staleWriteRejected: true, oldClientRejected: true });
}
console.log(JSON.stringify({ kind: "real-loopback-api-smoke", result }, null, 2));
