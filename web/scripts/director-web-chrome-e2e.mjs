import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const freePort = () => new Promise(resolve => { const server = createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
const report = { startedAt: new Date().toISOString(), browser: '', assertions: [], errors: [], requests: [] };
const performanceMode = process.env.DIRECTOR_PERFORMANCE_MS ? Number(process.env.DIRECTOR_PERFORMANCE_MS) : 0;
const videoMode = process.env.DIRECTOR_VIDEO_MATRIX === '1';
const editingMode = process.env.DIRECTOR_EDITING_SMOKE === '1';
const productionMode = process.env.DIRECTOR_PRODUCTION_SMOKE === '1';
const motionMode = process.env.DIRECTOR_MOTION_SMOKE === '1';
const featureMode = process.env.DIRECTOR_FEATURE_SMOKE === '1';
const noEncoderMode = process.env.DIRECTOR_NO_ENCODER === '1';
const orbitMode = process.env.DIRECTOR_ORBIT_SMOKE === '1';
const browserSmokeMode = process.env.DIRECTOR_BROWSER_SMOKE === '1';
const modelUIMode = process.env.DIRECTOR_MODEL_UI_SMOKE === '1';
const out = resolve(process.env.DIRECTOR_EVIDENCE_DIR || (featureMode ? '../.local/cache/director-web-features' : motionMode ? '../.local/cache/director-web-motion' : productionMode ? '../.local/cache/director-web-production' : editingMode ? '../.local/cache/director-web-editing' : videoMode ? '../.local/cache/director-web-video' : performanceMode ? '../.local/cache/director-web-performance' : '../.local/cache/director-web-core')); mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'yingce-director-web-'));
const chrome = process.env.CHROME_BIN || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
if (!chrome) throw Error('需要 Chrome 或 CHROME_BIN');
const port = await freePort(), cdpPort = await freePort();
const processes = []; let ws;
const assert = (condition, name, detail) => { report.assertions.push({ name, passed: Boolean(condition), detail }); if (!condition) throw Error(name + ': ' + JSON.stringify(detail)); console.log('PASS', name); };
async function ready(url, child) {
    for (let count = 0; count < 180; count++) { if (child.exitCode !== null) throw Error('预览进程退出'); try { const r = await fetch(url, { signal: AbortSignal.timeout(2000) }); if (r.ok) return await r.json().catch(() => ({})); } catch {} await sleep(250); }
    throw Error('预览服务启动超时');
}
try {
    const vite = spawn('node', ['--input-type=module', '-e', `import { createServer } from 'vite'; const server = await createServer({ server: { host: '127.0.0.1', port: ${port}, strictPort: true, hmr: false } }); await server.listen();`], { stdio: 'ignore' }); processes.push(vite);
    await ready(`http://127.0.0.1:${port}/dev/director-repro`, vite);
    const browser = spawn(chrome, ['--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1920,1080', ...(performanceMode ? [] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']), 'about:blank'], { stdio: 'ignore' }); processes.push(browser);
    const version = await ready(`http://127.0.0.1:${cdpPort}/json/version`, browser); report.browser = version.Browser;
    const pages = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    ws = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0; const pending = new Map();
    ws.onmessage = event => {
        const message = JSON.parse(event.data), p = message.params;
        if (message.id) { const call = pending.get(message.id); if (call) { clearTimeout(call.timer); pending.delete(message.id); message.error ? call.reject(Error(JSON.stringify(message.error))) : call.resolve(message.result); } return; }
        if (message.method === 'Runtime.exceptionThrown') report.errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
        if (message.method === 'Runtime.consoleAPICalled' && p.type === 'error') report.errors.push(p.args.map(arg => arg.value ?? arg.description).join(' '));
        if (message.method === 'Runtime.consoleAPICalled' && p.args[0]?.value === 'DIRECTOR_PERF_PROGRESS') console.log('Performance minute', p.args[1]?.value);
        if (message.method === 'Runtime.consoleAPICalled' && p.args[0]?.value === 'DIRECTOR_VIDEO_PROGRESS') console.log('Encoded', p.args[1]?.value);
        if (message.method === 'Network.requestWillBeSent') report.requests.push({ url: p.request.url, type: p.type });
    };
    const send = (method, params = {}, timeout = 120000) => new Promise((resolve, reject) => { const key = ++id; const timer = setTimeout(() => { pending.delete(key); reject(Error('CDP 超时: ' + method)); }, timeout); pending.set(key, { resolve, reject, timer }); ws.send(JSON.stringify({ id: key, method, params })); });
    const evaluate = async (expression, timeout = 120000) => { const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, timeout); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text); return result.result.value; };
    await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
    if (noEncoderMode) await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window,'VideoEncoder',{value:undefined,configurable:true});Object.defineProperty(window,'showDirectoryPicker',{value:undefined,configurable:true});` });
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/dev/director-repro` });
    for (let count = 0; count < 240; count++) { if (await evaluate('!!window.__directorWebLab')) break; await sleep(250); }
    assert(await evaluate('!!window.__directorWebLab'), 'DEV 实验室实际挂载');
    report.environment = await evaluate('window.__directorWebLab.inspect()');
    if (noEncoderMode) {
        await evaluate(`window.__directorWebLab.open('blank')`);
        const result = await evaluate(`(async()=>{const workbench=window.__directorWebLab.getWorkbench(),engine=workbench.getEngine();const {exportVideo}=await import('/src/lib/canvas/director/core/export.ts');let error='';try{await exportVideo(engine,{start:0,end:1,fps:24,width:640,height:360,cameraId:'program',format:'mp4',monochrome:false},new AbortController().signal,()=>{})}catch(reason){error=reason.message}const canvas=engine.renderOutput(0,320,180,'program');return {error,idle:!engine.exporting,image:canvas.toDataURL().startsWith('data:image/png'),document:workbench.getDocument().version,directory:typeof window.showDirectoryPicker};})()`);
        assert(result.error.includes('不能编码') && result.error.includes('明确选择'), '无编码能力时明确拒绝输出并提示改选规格', result);
        assert(result.idle && result.image && result.document === 3 && result.directory === 'undefined', '无编码/目录 API 时继续编辑、构图和便携工程读取', result);
        assert(report.errors.length === 0, '能力降级无未处理异常', report.errors);
    } else if (modelUIMode) {
        await (await import('./director-web-model-ui-smoke.mjs')).directorModelUISmoke({ evaluate, assert });
    } else if (browserSmokeMode) {
        await evaluate(`document.querySelector('[data-testid="browser-smoke"]').click()`);
        for (let count=0;count<240;count++) {
            if (await evaluate(`document.querySelector('[data-testid="lab-status"]').textContent.includes('浏览器能力验收')`)) break;
            await sleep(250);
        }
        report.browserSmoke = await evaluate(`JSON.parse(document.querySelector('[data-testid="lab-results"]').textContent)[0]`);
        assert(report.browserSmoke?.passed, '页面浏览器验收入口完成编辑、编码探测和资源释放', report.browserSmoke);
    } else if (orbitMode) {
        await (await import('./director-web-orbit-smoke.mjs')).directorOrbitSmoke({ evaluate, send, assert });
    } else if (featureMode) {
        report.features = await (await import('./director-web-feature-smoke.mjs')).directorFeatureSmoke({ evaluate, assert });
    } else if (motionMode) {
        report.motion = await (await import('./director-web-motion-smoke.mjs')).directorMotionSmoke({ evaluate, assert });
    } else if (productionMode) {
        report.production = await (await import('./director-web-production-smoke.mjs')).directorProductionSmoke({ evaluate, send, assert, out });
    } else if (editingMode) {
        report.editing = await evaluate('window.__directorWebLab.editingSmoke()');
        assert(report.editing.length === 15, '真实 UI 数值事务、撤销重做、Esc/失焦、锁定与三戏段操作', report.editing);
        await (await import('./director-web-pointer-smoke.mjs')).directorPointerSmoke({ evaluate, send, assert });
    } else if (videoMode) {
        report.video = await evaluate('window.__directorWebLab.videoMatrix()', 600000);
        assert(report.video.encoded.length === 16, '六画幅、三长边、七帧率、双格式及各 60 秒真实编码', report.video.encoded);
        assert(report.video.batch.completed.join() === 'one,two,three' && report.video.batch.idle && report.video.batch.originalSceneRestored, '真实批量编码中途取消保留已完成项，重试仅处理未完成项', report.video.batch);
    } else if (performanceMode) {
        await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
        report.performance = await evaluate(`window.__directorWebLab.performance(${performanceMode})`, performanceMode + 120000);
        assert(report.performance.environment.props === 50 && report.performance.environment.actors === 4 && report.performance.environment.cameras === 3 && report.performance.environment.duration === 60, '标准性能样本数量与时长', report.performance.environment);
        assert(report.performance.medianFps >= 30 && report.performance.editP95Ms <= 100, '标准样本 median >=30fps / 参数 P95 <=100ms', report.performance);
        assert(report.errors.length === 0, '持续编辑无未处理异常', report.errors);
    } else {
    report.models = await evaluate('window.__directorWebLab.modelSmoke()');
    assert(report.models.length === 4, 'GLB/glTF/OBJ/FBX 真实解析、纹理解码、缺文件修复与米制尺寸', report.models);
    const templates = await evaluate('window.__directorWebLab.templatesSmoke()');
    assert(templates.length === await evaluate('window.__directorWebLab.templates.length'), '全部模板加载、三帧采样和工程再校验', templates);
    const cycles = await evaluate('window.__directorWebLab.stress(20, "blank")');
    assert(cycles.length === 20 && cycles.every(item => !item.released.mounted && !item.released.frames && !item.released.timers && !item.released.listeners && !item.released.canvases), '开关 20 次资源边界清空', cycles);
    await evaluate('window.__directorWebLab.open("bedroom")');
    const shortcut = await evaluate(`(() => { const lab = window.__directorWebLab, root = document.querySelector('[data-testid="director-core-root"]').shadowRoot; let leaked = 0; const listener = () => leaked++; window.addEventListener('keydown', listener); const canvas = root.querySelector('#stage-canvas canvas'); canvas.focus(); canvas.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, composed: true })); const playing = root.querySelector('[data-act="play"]').getAttribute('aria-label') === '暂停'; canvas.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, composed: true })); const input = root.querySelector('#search'); input.focus(); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true, composed: true })); window.removeEventListener('keydown', listener); return { leaked, playing, objects: lab.inspect().objects }; })()`);
    assert(shortcut.playing && shortcut.leaked === 0, '核心快捷键工作且不穿透宿主', shortcut);
    for (const [width, height] of [[1920, 1080], [1280, 720]]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
            await evaluate(`document.documentElement.classList.toggle('dark', ${theme === 'dark'})`); await sleep(200);
            const shot = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(out, `${width}-${height}-${theme}.png`), Buffer.from(shot.data, 'base64'));
            const layout = await evaluate(`(() => { const root = document.querySelector('[data-testid="director-core-root"]'); const app = root.shadowRoot.querySelector('#app'); return { theme: root.dataset.theme, width: app.clientWidth, height: app.clientHeight, scrollWidth: app.scrollWidth, scrollHeight: app.scrollHeight }; })()`);
            assert(layout.theme === theme && layout.scrollWidth <= width, `${width}×${height} ${theme} 布局`, layout);
        }
    }
    await evaluate('window.__directorWebLab.close()');
    assert(!report.requests.some(request => /directorDesktop|mcp|updates\/|localhost:[^/]*\/public/.test(request.url)), '运行请求未进入桌面服务');
    report.encode = await evaluate('window.__directorWebLab.encodeSmoke()', 180000);
    assert(report.encode.mp4.width === 640 && report.encode.mp4.height === 360 && report.encode.mp4.packets === 24 && Math.abs(report.encode.mp4.duration - 1) < 0.1, '真实 MP4 编码尺寸、时长和帧数', report.encode.mp4);
    assert(report.encode.webm.width === 640 && report.encode.webm.height === 360 && report.encode.webm.packets === 24 && Math.abs(report.encode.webm.duration - 1) < 0.1, '真实 WebM 编码尺寸、时长和帧数', report.encode.webm);
    assert(report.encode.visual.labelsChangePixels && report.encode.visual.selectionDoesNotChangeOutput, '标签输出与选择辅助线隔离', report.encode.visual);
    await evaluate('window.__directorWebLab.close()');
    // App bootstrap can report the unavailable API in this isolated core harness; record it separately.
    report.bootstrapErrors = report.errors.filter(error => /ERR_CONNECTION_REFUSED|502 \(Bad Gateway\)|504 \(Gateway Timeout\)/.test(error));
    const coreErrors = report.errors.filter(error => !report.bootstrapErrors.includes(error));
    assert(coreErrors.length === 0, '真实核心无未处理异常', coreErrors);
    }
    if (featureMode || motionMode || productionMode || editingMode || orbitMode || browserSmokeMode || modelUIMode) assert(report.errors.length === 0, '专项验收无浏览器异常或错误日志', report.errors);
} catch (error) { report.failure = error.stack ?? String(error); console.error(report.failure); process.exitCode = 1; }
finally {
    report.finishedAt = new Date().toISOString(); writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
    ws?.close(); for (const child of processes.reverse()) child.kill('SIGTERM');
    await sleep(500); rmSync(profile, { recursive: true, force: true });
    console.log('Evidence:', join(out, 'report.json'));
}
