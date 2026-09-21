import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const out = resolve("../.local/cache/easycut-runtime");
mkdirSync(out, { recursive: true });
const build = await Bun.build({ entrypoints: ["scripts/easycut-runtime-browser.ts"], target: "browser", format: "iife" });
if (!build.success) throw new Error(build.logs.join("\n"));
const script = await build.outputs[0].text();
writeFileSync(join(out, "fixture.html"), `<!doctype html><html><head><meta charset="utf-8"></head><body><script>${script.replaceAll("</script", "<\\/script")}</script></body></html>`);
const profile = mkdtempSync(join(tmpdir(), "easycut-test-"));
const chrome = spawn(process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required", "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
    let id = 0;
    let sessionId;
    let buffer = "";
    const pending = new Map();
    const exceptions = [];
    chrome.stdio[4].on("data", chunk => {
        buffer += chunk.toString();
        let boundary;
        while ((boundary = buffer.indexOf("\0")) >= 0) {
            const message = JSON.parse(buffer.slice(0, boundary)); buffer = buffer.slice(boundary + 1);
            if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails);
            if (message.id) { const item = pending.get(message.id); pending.delete(message.id); if (item) { clearTimeout(item.timer); message.error ? item.reject(message.error) : item.resolve(message.result); } }
        }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const next = ++id;
        const timer = setTimeout(() => { pending.delete(next); reject(new Error(`Chrome timeout: ${method}`)); }, 65000);
        pending.set(next, { resolve, reject, timer });
        chrome.stdio[3].write(JSON.stringify({ id: next, method, params, sessionId }) + "\0");
    });
    chrome.on("exit", () => { for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error("Headless Chrome exited")); } pending.clear(); });
    const target = await send("Target.createTarget", { url: "about:blank" });
    sessionId = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true })).sessionId;
    await send("Runtime.enable");
    await send("Page.navigate", { url: `file://${join(out, "fixture.html")}` });
    for (let attempt = 0; attempt < 50; attempt++) {
        const state = await send("Runtime.evaluate", { expression: "Boolean(window.editorSmoke)", returnByValue: true });
        if (state.result?.value || exceptions.length) break;
        await sleep(100);
    }
    const result = await send("Runtime.evaluate", { expression: "window.editorSmoke", awaitPromise: true, returnByValue: true, timeout: 60000 });
    const report = result.result?.value || { error: result.exceptionDetails || exceptions || "Smoke did not initialize" };
    writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (report.error) process.exitCode = 1;
} finally {
    chrome.kill("SIGTERM"); await sleep(300); rmSync(profile, { recursive: true, force: true });
}
