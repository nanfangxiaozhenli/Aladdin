import { strict as assert } from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createScene } from "../src/lib/canvas/director/core/scenes";
import { duplicateDocumentScene, readSceneDocument } from "../src/lib/canvas/director/core/scenes/sequence-project";
import { entity } from "../src/lib/canvas/director/core/model";
import { packModelFiles } from "../src/lib/canvas/director/core/resources/model-package";
import { modelResourceId } from "../src/lib/canvas/director/core/resources/project-resources";
import { exportPortable, hydrateRuntime, importPortable } from "../src/services/director/resources";

const api = "http://127.0.0.1:8081/api";
const reference = resolve(process.env.DIRECTOR_UPSTREAM_PATH || "../../director-desk");
const out = resolve("../.local/cache/director-web-upstream"); mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), "yingce-upstream-browser-"));
const report: any = { assertions: [], errors: [] };
const processes: ReturnType<typeof spawn>[] = []; let ws: WebSocket | undefined;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const port = () => new Promise<number>(resolve => { const server = createServer(); server.listen(0, "127.0.0.1", () => { const value = (server.address() as any).port; server.close(() => resolve(value)); }); });
const check = (value: unknown, label: string) => { assert.ok(value, label); report.assertions.push(label); console.log("PASS", label); };
try {
    report.upstreamCommit = execFileSync("git", ["-C", reference, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    assert.equal(report.upstreamCommit, "eee9234ae38ffc61a7d4576298a0f23739474597");
    const password = process.env.DIRECTOR_SMOKE_PASSWORD || readFileSync("../.local/cache/director-smoke-password", "utf8");
    const login = await fetch(api + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "director_smoke", password }) });
    assert.equal(login.status, 200); const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const transport = {
        async upload(blob: Blob, metadata: any) {
            const body = new FormData(); body.set("kind", "file"); body.set("file", blob, metadata.fileName);
            const response = await fetch(api + "/resources", { method: "POST", headers: { Cookie: cookie }, body });
            assert.equal(response.status, 200); const payload = await response.json(); assert.equal(payload.code, 0);
            return { resourceId: payload.data.resource.id };
        },
        async download(resource: any) {
            const response = await fetch(`${api}/resources/${resource.resourceId}/file?proxy=1`, { headers: { Cookie: cookie } });
            assert.equal(response.status, 200); return response.blob();
        },
    };
    const source = createScene("bedroom"); source.version = 2; source.name = "基线 Web 真实往返";
    const binary = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const gltf = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], buffers: [{ uri: "data:application/octet-stream;base64," + Buffer.from(binary.buffer).toString("base64"), byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] };
    const pack = packModelFiles("triangle.gltf", [{ path: "triangle.gltf", bytes: new TextEncoder().encode(JSON.stringify(gltf)) }]);
    const resourceId = await modelResourceId(pack);
    source.resources = [{ id: resourceId, name: "原创三角形", package: pack, license: "CC0", source: "acceptance", copyright: "" }];
    const model = entity("prop", "external-model", "外部模型"); model.external = { resourceId, appearance: "original", unitScale: 1, orientation: [0, 0, 0] }; source.entities.push(model);
    source.references = [{ id: "reference-one", name: "参考图", data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=" }];
    source.production = { fixedPrompt: "保留制作提示词", notes: [], sceneReferenceIds: ["reference-one"] };
    let document = readSceneDocument(source);
    document = duplicateDocumentScene(document, document.activeSceneId, "第二场", "scene-two");
    document = duplicateDocumentScene(document, document.activeSceneId, "第三场", "scene-three");
    const envelope = await importPortable(document, { documentId: "roundtrip-" + crypto.randomUUID(), transport });
    const portable = await exportPortable(envelope, transport);
    const inputPath = join(out, "input.director"); writeFileSync(inputPath, await portable.text());
    check(!/\/api\/resources\/|resource:/.test(await portable.text()), "影策导出的自包含 v3 无账号资源 URL 依赖");
    const vitePort = await port(), debugPort = await port();
    const vite = spawn("node", ["--input-type=module", "-e", `import {createServer} from 'vite';const s=await createServer({root:${JSON.stringify(reference)},configFile:false,cacheDir:${JSON.stringify(join(out, "vite-cache"))},server:{host:'127.0.0.1',port:${vitePort},strictPort:true,hmr:false}});await s.listen();`], { stdio: "ignore" }); processes.push(vite);
    const chrome = spawn(process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--window-size=1920,1080", "about:blank"], { stdio: "ignore" }); processes.push(chrome);
    let pages: any;
    for (let i = 0; i < 180; i++) { try { const ready = await fetch(`http://127.0.0.1:${vitePort}`); if (ready.ok) { pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json(); break; } } catch {} await sleep(250); }
    ws = new WebSocket(pages.find((page: any) => page.type === "page").webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws!.onopen = resolve; ws!.onerror = reject; });
    let serial = 0; const pending = new Map<number, any>();
    ws.onmessage = event => { const message = JSON.parse(event.data as string); if (message.id) { const call = pending.get(message.id); if (call) { clearTimeout(call.timer); pending.delete(message.id); message.error ? call.reject(Error(JSON.stringify(message.error))) : call.resolve(message.result); } } else if (message.method === "Runtime.exceptionThrown") report.errors.push(message.params.exceptionDetails.text); };
    const send = (method: string, params: any = {}) => new Promise<any>((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject, timer: setTimeout(() => reject(Error("CDP timeout: " + method)), 120000) }); ws!.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression: string) => { const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value; };
    const wait = async (expression: string) => { for (let i = 0; i < 240; i++) { if (await evaluate(expression)) return; await sleep(250); } report.failureUI = await evaluate(`({ name: document.querySelector('#project-name')?.textContent, toasts: document.querySelector('#toasts')?.textContent, modal: document.querySelector('.modal')?.textContent })`); throw Error("UI timeout: " + expression + ": " + JSON.stringify(report.failureUI)); };
    await send("Runtime.enable"); await send("Page.enable");
    report.browser = (await send("Browser.getVersion")).product;
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__downloads=[];const create=URL.createObjectURL;const blobs=new Map();URL.createObjectURL=function(blob){const url=create.call(URL,blob);blobs.set(url,blob);return url};const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download.endsWith('.director')){window.__downloads.push(blobs.get(this.href).text());return}return click.call(this)};` });
    await send("Page.navigate", { url: `http://127.0.0.1:${vitePort}` });
    await wait(`!!document.querySelector('#project-file') && !!document.querySelector('#stage-canvas canvas')`);
    const dom = await send("DOM.getDocument");
    const input = await send("DOM.querySelector", { nodeId: dom.root.nodeId, selector: "#project-file" });
    await send("DOM.setFileInputFiles", { nodeId: input.nodeId, files: [inputPath] });
    await wait(`document.title.startsWith('基线 Web 真实往返') && document.querySelector('#scene-switch')?.options.length === 3`);
    check(await evaluate(`!window.directorDesktop && !!document.querySelector('#shot-canvas canvas')`), "未修改的基线源码在纯 Web 打开三戏段工程与真实双视图");
    await evaluate(`document.querySelector('[data-act="save"]').click()`);
    await wait(`window.__downloads.length === 1`);
    const saved = await evaluate(`window.__downloads[0]`);
    writeFileSync(join(out, "baseline-export.director"), saved);
    assert.deepEqual(JSON.parse(saved), document);
    check(true, "基线 Web 保存后场景、外部模型、动作、切镜、参考图与制作信息完整一致");
    const imported = await importPortable(saved, { documentId: "returned-" + crypto.randomUUID(), transport });
    assert.deepEqual(await hydrateRuntime(imported, transport), document);
    check(true, "基线下载结果重新导入影策，经真实资源服务往返保持完整内容");
    check(report.errors.length === 0, "基线浏览器无未捕获异常");
} catch (error) { report.failure = String(error); process.exitCode = 1; console.error(String(error)); }
finally { writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2)); ws?.close(); for (const process of processes.reverse()) process.kill("SIGTERM"); await sleep(300); rmSync(profile, { recursive: true, force: true }); }
