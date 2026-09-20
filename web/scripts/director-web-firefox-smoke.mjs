import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const base = process.env.DIRECTOR_HOST_URL || 'http://127.0.0.1:3002';
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw Error('Only loopback preview is accepted');
if (!process.env.FIREFOX_BIN) throw Error('FIREFOX_BIN is required');
const out = resolve('../.local/cache/director-web-firefox'); mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'yingce-director-firefox-'));
const port = await new Promise(resolve => { const server = createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
const report = { assertions: [], errors: [], startedAt: new Date().toISOString() };
const browser = spawn(process.env.FIREFOX_BIN, ['-headless', '-no-remote', '-profile', profile, '--remote-debugging-port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
let diagnostics = ''; browser.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-5000); });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let ws, serial = 0; const pending = new Map();
const assert = (passed, name, detail) => { report.assertions.push({ name, passed: Boolean(passed), detail }); if (!passed) throw Error(name); console.log('PASS', name); };
try {
    for (let i = 0; i < 120; i++) {
        try { ws = new WebSocket(`ws://127.0.0.1:${port}/session`); await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; }); break; }
        catch { ws?.close(); if (browser.exitCode !== null) throw Error('Firefox exited: ' + diagnostics); await sleep(250); }
    }
    if (!ws || ws.readyState !== WebSocket.OPEN) throw Error('Firefox BiDi did not start: ' + diagnostics);
    ws.onmessage = event => {
        const message = JSON.parse(event.data);
        if (message.id) { const call = pending.get(message.id); if (call) { clearTimeout(call.timer); pending.delete(message.id); message.type === 'error' ? call.reject(Error(message.error + ': ' + message.message)) : call.resolve(message.result); } }
        if (message.method === 'log.entryAdded' && message.params.level === 'error') report.errors.push(message.params.text);
    };
    const send = (method, params = {}, timeout = 120000) => new Promise((resolve, reject) => { const id = ++serial, timer = setTimeout(() => { pending.delete(id); reject(Error('BiDi timeout: ' + method)); }, timeout); pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params })); });
    report.session = await send('session.new', { capabilities: {} });
    await send('session.subscribe', { events: ['log.entryAdded'] });
    const { context } = await send('browsingContext.create', { type: 'tab' });
    await send('browsingContext.setViewport', { context, viewport: { width: 1280, height: 720 }, devicePixelRatio: 1 });
    await send('browsingContext.navigate', { context, url: base + '/dev/director-repro', wait: 'complete' });
    const evaluate = async expression => {
        const result = await send('script.evaluate', { expression: `(async()=>JSON.stringify(await (${expression})))()`, target: { context }, awaitPromise: true });
        if (result.type === 'exception') throw Error(result.exceptionDetails.text);
        return result.result.value === undefined ? undefined : JSON.parse(result.result.value);
    };
    for (let i = 0; i < 200; i++) { if (await evaluate('!!window.__directorWebLab')) break; await sleep(250); }
    assert(await evaluate('!!window.__directorWebLab'), 'Firefox DEV 页面加载完成');
    await evaluate(`window.__directorWebLab.open('blank')`);
    const mounted = await evaluate('window.__directorWebLab.inspect()');
    assert(mounted.mounted && mounted.canvases >= 2, 'Firefox WebGL 双视图真实挂载', mounted);
    const editing = await evaluate('window.__directorWebLab.editingSmoke()');
    assert(editing.length === 15, 'Firefox 对象事务与多戏段 DOM 交互通过', editing);
    const capability = await evaluate(`(async()=>{const workbench=window.__directorWebLab.getWorkbench(),engine=workbench.getEngine();const {exportVideo}=await import('/src/lib/canvas/director/core/export.ts');const results=[];for(const format of ['mp4','webm']){try{const blob=await exportVideo(engine,{start:0,end:.25,fps:24,width:320,height:180,cameraId:'program',format,monochrome:false},new AbortController().signal,()=>{});results.push({format,bytes:blob.size,mime:blob.type});}catch(error){results.push({format,error:error.message});}}return {results,idle:!engine.exporting,image:engine.renderOutput(0,320,180,'program').toDataURL().startsWith('data:image/png'),version:workbench.getDocument().version,directory:typeof window.showDirectoryPicker};})()`);
    assert(capability.results.every(result => result.bytes > 0 && result.mime === 'video/' + result.format || /不能编码.*规格/.test(result.error || '')), 'Firefox 编码能力实测或明确规格降级', capability);
    assert(capability.idle && capability.image && capability.version === 3, 'Firefox 构图、便携数据与失败后编辑继续可用', capability);
    for (const theme of ['light', 'dark']) {
        await evaluate(`document.documentElement.classList.toggle('dark',${theme === 'dark'})`); await sleep(100);
        const layout = await evaluate(`(()=>{const host=document.querySelector('[data-testid="director-core-root"]');return {theme:host.dataset.theme,width:host.shadowRoot.querySelector('#app').scrollWidth};})()`);
        assert(layout.theme === theme && layout.width <= 1280, 'Firefox 1280×720 ' + theme + ' 布局', layout);
    }
    await evaluate('window.__directorWebLab.close()');
    const released = await evaluate('window.__directorWebLab.inspect()');
    assert(!released.mounted && !released.frames && !released.listeners && !released.canvases, 'Firefox 关闭释放引擎和事件', released);
    report.bootstrapErrors = report.errors.filter(error => /HTTP.*50[24]|ERR_CONNECTION_REFUSED/.test(error));
    assert(report.errors.length === report.bootstrapErrors.length, 'Firefox 核心无未处理异常', report.errors);
    await send('session.end');
} catch (error) { report.failure = error.stack || String(error); report.diagnostics = diagnostics; console.error(report.failure); process.exitCode = 1; }
finally { report.finishedAt = new Date().toISOString(); writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2)); ws?.close(); browser.kill('SIGTERM'); await sleep(500); rmSync(profile, { recursive: true, force: true }); console.log('Evidence:', join(out, 'report.json')); }
