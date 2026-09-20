import { strict as assert } from "node:assert";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Only generated fixtures on the dedicated development backend are changed.
const base = process.env.DIRECTOR_SMOKE_API || "http://127.0.0.1:8081/api";
if (!/^http:\/\/127\.0\.0\.1:\d+\/api$/.test(base)) throw Error("Only loopback test servers are accepted");
const out = resolve("../.local/cache/director-web-security");
mkdirSync(out, { recursive: true });
const report: { assertions: string[]; failure?: string } = { assertions: [] };
const check = (value: unknown, name: string) => { assert.ok(value, name); report.assertions.push(name); console.log("PASS", name); };
async function call(cookie: string, path: string, method = "GET", body?: unknown, denied = false) {
    const response = await fetch(base + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const payload = await response.json();
    if (denied) { assert.ok([400, 401, 403, 404, 409].includes(response.status), `${method} ${path}: expected denial, got ${response.status}`); assert.notEqual(payload.code, 0); }
    else { assert.equal(response.status, 200, `${method} ${path}: ${payload.msg}`); assert.equal(payload.code, 0); }
    return { data: payload.data, cookie: response.headers.get("set-cookie")?.split(";")[0] || cookie };
}
try {
    const password = process.env.DIRECTOR_SMOKE_PASSWORD || readFileSync("../.local/cache/director-smoke-password", "utf8");
    const owner = (await call("", "/auth/login", "POST", { username: "director_smoke", password })).cookie;
    const username = "director_b_" + crypto.randomUUID().slice(0, 8), otherPassword = crypto.randomUUID();
    await call(owner, "/admin/users", "POST", { username, password: otherPassword, role: "user", status: "active" });
    const other = (await call("", "/auth/login", "POST", { username, password: otherPassword })).cookie;
    const listed = (await call(owner, "/canvas-projects")).data.projects;
    const seed = listed.find((item: any) => item.id.startsWith("smoke-"));
    assert.ok(seed, "Run the API smoke first");
    const source = (await call(owner, `/canvas-projects/${seed.id}`)).data.project;
    const id = "security-" + crypto.randomUUID();
    const project = structuredClone(source);
    project.id = id; project.revision = 0; project.title = "独立权限与历史验收";
    await call(owner, `/canvas-projects/${id}`, "PUT", { project });
    project.revision = 1; project.title = "历史后的修改";
    await call(owner, `/canvas-projects/${id}`, "PUT", { project });
    const history = (await call(owner, `/canvas-projects/${id}/history`)).data;
    assert.equal(history.snapshots.length, 1);
    const snapshot = history.snapshots[0].id;
    for (const path of [`/canvas-projects/${id}`, `/canvas-projects/${id}/history`, `/canvas-projects/${id}/history/${snapshot}`]) await call(other, path, "GET", undefined, true);
    await call(other, `/canvas-projects/${id}/history/${snapshot}/restore`, "POST", { revision: 2 }, true);
    await call(other, `/canvas-projects/${id}/share`, "POST", { expiresDays: 1 }, true);
    check(true, "双账号拒绝读取工程、历史、恢复和创建他人分享");
    const foreign = structuredClone(project); foreign.id = "foreign-" + crypto.randomUUID(); foreign.revision = 0;
    await call(other, `/canvas-projects/${foreign.id}`, "PUT", { project: foreign }, true);
    const resource = project.directorDocuments[0].resources[0].resourceId;
    const file = await fetch(`${base}/resources/${resource}/file?proxy=1`, { headers: { Cookie: other } });
    check([403, 404].includes(file.status), "双账号拒绝私有资源下载及将他人资源写入自有工程");
    await call(owner, `/canvas-projects/${id}/history/${snapshot}/restore`, "POST", { revision: 1 }, true);
    await call(owner, `/canvas-projects/${id}/history/${snapshot}/restore`, "POST", { revision: 2 });
    const restored = (await call(owner, `/canvas-projects/${id}`)).data.project;
    check(restored.revision === 3 && restored.title === "独立权限与历史验收" && restored.directorDocuments[0].documentId !== project.directorDocuments[0].documentId && restored.directorBindings[0].documentId === restored.directorDocuments[0].documentId, "历史恢复拒绝陈旧 revision，成功后重建工程身份和节点绑定");
    const share = (await call(owner, `/canvas-projects/${id}/share`, "POST", { expiresDays: 1 })).data.share;
    const shared = (await call("", `/public/canvas-shares/${share.token}`)).data.project;
    for (const field of ["directorDocuments", "directorBindings", "directorScenes", "directorLegacyArchives"]) assert.deepEqual(shared[field], []);
    check(!JSON.stringify(shared).includes(resource), "匿名只读分享不泄露导演工程、旧档案和私有资源引用");
    const privateSharedFile = await fetch(`${base}/public/canvas-shares/${share.token}/resources/${resource}/file`);
    check([403, 404].includes(privateSharedFile.status), "分享 token 无法下载未发布的导演私有资源");
    await call(owner, `/canvas-projects/${id}/share`, "DELETE");
    await call("", `/public/canvas-shares/${share.token}`, "GET", undefined, true);
    check(true, "撤销本次测试分享后原 token 失效");
} catch (error) { report.failure = String(error); process.exitCode = 1; console.error(String(error)); }
finally { writeFileSync(resolve(out, "report.json"), JSON.stringify(report, null, 2)); }
