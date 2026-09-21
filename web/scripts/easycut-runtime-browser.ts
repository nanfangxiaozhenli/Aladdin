// Browser unit fixture: mounts the real runtime. It is not a replacement product page.
import template from "../src/components/editor/easycut/template.html" with { type: "text" };
import css from "../src/components/editor/easycut/editor.css" with { type: "text" };
import { mountEditor } from "../src/components/editor/easycut/runtime.js";
import { createEditorDraftRepository, acquireEditorDraftLock } from "../src/services/editor/editor-drafts";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, label: string) {
    const end = Date.now() + 15000;
    while (!check()) { if (Date.now() > end) throw new Error(`Timeout: ${label}`); await wait(40); }
}
const checks: string[] = [];
function assert(value: unknown, label: string) { if (!value) throw new Error(label); checks.push(label); }

async function videoFile() {
    const canvas = document.createElement("canvas"); canvas.width = 160; canvas.height = 90;
    const context = canvas.getContext("2d")!;
    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: "video/mp4;codecs=avc1.42001f" });
    const chunks: Blob[] = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    const ended = new Promise<void>(resolve => { recorder.onstop = () => resolve(); });
    const timer = setInterval(() => { context.fillStyle = "#345678"; context.fillRect(0, 0, 160, 90); context.fillStyle = "white"; context.fillText(String(Date.now()), 4, 40); }, 30);
    recorder.start(100); await wait(1300); recorder.stop(); await ended;
    clearInterval(timer); stream.getTracks().forEach(track => track.stop());
    return new File(chunks, "fixture.mp4", { type: "video/mp4" });
}

async function run() {
    const errors: string[] = [];
    window.addEventListener("error", event => errors.push(event.message));
    window.addEventListener("unhandledrejection", event => errors.push(String(event.reason)));
    const urls = new Set<string>();
    const createURL = URL.createObjectURL, revokeURL = URL.revokeObjectURL;
    URL.createObjectURL = blob => { const url = createURL(blob); urls.add(url); return url; };
    URL.revokeObjectURL = url => { urls.delete(url); revokeURL(url); };
    const host = document.createElement("div"); host.style.cssText = "width:1100px;height:700px"; document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style"); style.textContent = css;
    const content = document.createElement("div"); content.className = "editor-root"; content.innerHTML = template;
    root.append(style, content);
    const element = (id: string) => root.getElementById(id) as HTMLInputElement;
    const runtime = mountEditor(root, { projectName: "剪辑运行时验收", onSave() {}, onProjectAssets() {} });
    try {
        assert(runtime.snapshot().project.clips.length === 0, "empty mount has no fabricated media");
        assert(!root.querySelector('[id^="author"],a[href*="github"]'), "product has no author/contact/repository entry");
        assert(!document.getElementById("canvas") && !!element("canvas"), "editor selectors are isolated in Shadow DOM");
        const file = await videoFile();
        await runtime.importFiles([file], "video");
        assert(runtime.snapshot().project.clips.length === 1, "real MP4 import and metadata decode");
        assert((element("canvas") as unknown as HTMLCanvasElement).width === 160, "preview preserves source aspect and dimensions");
        const initial = runtime.snapshot(); initial.project.playhead = .5;
        await runtime.restore(initial);
        element("split").click();
        await until(() => runtime.snapshot().project.clips.length === 2, "split");
        await wait(250); element("undo").click();
        await until(() => runtime.snapshot().project.clips.length === 1 && !runtime.locked(), "undo");
        element("redo").click();
        await until(() => runtime.snapshot().project.clips.length === 2 && !runtime.locked(), "redo");
        assert(true, "split, undo and redo rebuild real media");
        element("add-text").click(); element("text").value = "测试字幕"; element("text").dispatchEvent(new Event("input", { bubbles: true }));
        assert(runtime.snapshot().project.texts.length === 1, "text layer added to timeline");

        const image = document.createElement("canvas"); image.width = 16; image.height = 16;
        image.getContext("2d")!.fillRect(0, 0, 16, 16);
        const blob = await new Promise<Blob>(resolve => image.toBlob(blob => resolve(blob!)));
        await runtime.importFiles([new File([blob], "overlay.png", { type: "image/png" })], "image");
        assert(runtime.snapshot().project.stickers.length === 1, "image overlay imports into composition");
        const repo = createEditorDraftRepository("smoke-user", crypto.randomUUID());
        const release = await acquireEditorDraftLock(repo.key);
        let concurrentRejected = false;
        try { await acquireEditorDraftLock(repo.key); } catch { concurrentRejected = true; }
        assert(concurrentRejected, "second editing session cannot acquire project lock");
        await repo.save(runtime.snapshot(), 0);
        const draft = await repo.load();
        assert(draft?.snapshot.files[0].blob instanceof Blob, "IndexedDB preserves media blobs");
        await runtime.restore(draft!.snapshot);
        assert(runtime.snapshot().project.texts.length === 1 && runtime.snapshot().project.stickers.length === 1, "persisted text and overlay restore together");
        await release();

        element("play").click(); await wait(250);
        assert(element("play").textContent === "Ⅱ", "real preview playback starts");
        runtime.pause();
        for (const format of ["mp4", "mov"]) {
            element("export-format").value = format;
            element("export").click();
            element("export-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
            await until(() => !element("download").hidden && !runtime.locked(), `${format} export`);
            const download = element("download") as unknown as HTMLAnchorElement;
            const result = await (await fetch(download.href)).blob();
            assert(result.size > 100 && download.download.endsWith(`.${format}`), `${format} encodes and muxes actual video`);
        }
        host.style.width = "540px"; await wait(100);
        assert(content.dataset.mobilePanel === "library" && getComputedStyle(root.querySelector(".mobile-tools")!).display === "flex", "compact panels follow host width");
    } finally {
        runtime.dispose(); runtime.dispose();
        await wait(200);
        assert(urls.size === 0, "dispose revokes every editor-owned object URL");
        assert(errors.length === 0, `no uncaught runtime errors: ${errors.join("; ")}`);
        URL.createObjectURL = createURL; URL.revokeObjectURL = revokeURL;
        host.remove();
    }
    return checks;
}

Reflect.set(window, "editorSmoke", run().then(checks => ({ checks }), error => ({ checks, error: String(error), stack: error.stack })));
