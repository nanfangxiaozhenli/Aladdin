import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createScene } from '../src/lib/canvas/director/core/scenes.ts';
import { importPortable } from '../src/services/director/resources.ts';
import { directorRigFixture } from './director-rig-fixture.mjs';

const base = 'http://127.0.0.1:3002', api = 'http://127.0.0.1:8081/api';
const out = resolve('../.local/cache/director-web-isolation'); mkdirSync(out, { recursive: true });
const password = readFileSync('../.local/cache/director-smoke-password', 'utf8');
const report = { complete: false, phase: 'development-account-login', assertions: [], errors: [], method: '真实 Chrome、真实开发后端；UI 编辑/收藏/输出；账号切换调用登录页同一 login/getAuthSession/applyUserSession 流程；CDP 仅延迟真实上传响应，不替换内容', untested: [] };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = (value, name, detail) => { report.assertions.push({ name, passed: Boolean(value), ...(detail === undefined ? {} : { detail }) }); if (!value) throw Error(name); console.log('PASS', name); };
async function account(username) {
    let response = await fetch(api + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
    if (!response.ok) throw Error(`独立开发测试账号不可用 (${response.status})`);
    const payload = await response.json();
    if (payload.code !== 0) throw Error('独立开发测试账号业务登录失败');
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    if (!cookie) throw Error('独立开发测试账号缺少会话');
    return { username, cookie, scope: payload.data.user.id };
}
async function project(account, id) {
    const response = await fetch(`${api}/canvas-projects/${id}`, { headers: { Cookie: account.cookie } });
    const payload = await response.json(); if (!response.ok || payload.code !== 0) throw Error('读取验收画布失败'); return payload.data.project;
}
let chrome, ws, profile, send, evaluate;
try {
    const a = await account('director_smoke');
    const otherUsername = 'director_iso_' + crypto.randomUUID().slice(0, 8);
    const created = await fetch(api + '/admin/users', { method: 'POST', headers: { Cookie: a.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: otherUsername, password, role: 'user', status: 'active' }) });
    if (!created.ok) throw Error(`独立开发验收账号创建失败 (${created.status})`);
    const b = await account(otherUsername);
    report.phase = 'seed-independent-canvases';
    const run = crypto.randomUUID(), documentId = `isolation-doc-${run}`;
    const canvasA = `isolation-a-${run}`, canvasA2 = `isolation-a2-${run}`, canvasB = `isolation-b-${run}`;
    report.fixtures = { canvasA, canvasA2, canvasB, documentId };
    for (const [owner, id, name] of [[a, canvasA, '账号甲画布一'], [a, canvasA2, '账号甲画布二'], [b, canvasB, '账号乙画布']]) {
        const envelope = await importPortable(createScene('blank'), { documentId, transport: { upload: async () => { throw Error('空白模板不应上传资源'); }, download: async () => { throw Error('空白模板不应下载资源'); } } });
        envelope.name = name; envelope.document.name = name;
        const fixture = { id, title: name, revision: 0, nodes: [{ id: 'target', type: 'video', title: name, position: { x: 0, y: 0 }, width: 360, height: 220, metadata: { workflowKind: 'shot', directorDocumentId: documentId, directorSceneId: envelope.document.activeSceneId } }], connections: [], chatSessions: [], activeChatId: null, directorScenes: [], directorDocuments: [envelope], directorBindings: [{ nodeId: 'target', documentId, sceneId: envelope.document.activeSceneId }], directorLegacyArchives: [] };
        const saved = await fetch(`${api}/canvas-projects/${id}`, { method: 'PUT', headers: { Cookie: owner.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ project: fixture }) });
        if (!saved.ok) throw Error(`隔离验收初始画布保存失败 (${saved.status})`);
    }
    profile = mkdtempSync(join(tmpdir(), 'yingce-director-isolation-'));
    report.phase = 'launch-browser';
    const port = await new Promise(resolve => { const server = createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
    chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1920,1080', 'about:blank'], { stdio: 'ignore' });
    let pages;
    for (let i = 0; i < 120; i++) { try { pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); break; } catch { await sleep(250); } }
    ws = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    const pending = new Map(); let serial = 0, pausedUpload;
    ws.onmessage = event => {
        const message = JSON.parse(event.data);
        if (message.id) { const call = pending.get(message.id); if (call) { clearTimeout(call.timer); pending.delete(message.id); message.error ? call.reject(Error(JSON.stringify(message.error))) : call.resolve(message.result); } }
        if (message.method === 'Runtime.exceptionThrown') report.errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
        if (message.method === 'Fetch.requestPaused') {
            if (message.params.request.method === 'POST' && /\/api\/resources$/.test(message.params.request.url)) pausedUpload = message.params;
            else void send('Fetch.continueRequest', { requestId: message.params.requestId });
        }
    };
    send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial, timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)); }, 60000); pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params })); });
    evaluate = async expression => { const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value; };
    const wait = async (expression, label = '浏览器条件') => { for (let i = 0; i < 160; i++) { if (await evaluate(expression)) return; await sleep(200); } throw Error(label + '等待超时'); };
    const root = `document.querySelector('.director-web-engine')?.shadowRoot`;
    const click = selector => evaluate(`${root}.querySelector(${JSON.stringify(selector)}).click()`);
    const canvasNames = { [canvasA]: '账号甲画布一', [canvasA2]: '账号甲画布二', [canvasB]: '账号乙画布' };
    const navigate = async id => { await evaluate(`history.pushState({},'',${JSON.stringify('/canvas/' + id)});window.dispatchEvent(new PopStateEvent('popstate'));`); await wait(`location.pathname===${JSON.stringify('/canvas/' + id)} && !document.querySelector('.director-web-host') && !!document.querySelector('button[title="打开 3D 导演台"]') && document.querySelector('[data-node-id="target"]')?.textContent.includes(${JSON.stringify(canvasNames[id])})`, '切换画布'); };
    const open = async () => { await evaluate(`document.querySelector('button[title="打开 3D 导演台"]').click()`); await wait(`!!${root}?.querySelector('#stage-canvas canvas') && document.querySelector('.director-web-header [role=status]')?.textContent.includes('已读取')`, '打开导演台'); };
    const header = text => evaluate(`[...document.querySelectorAll('.director-web-header button')].find(button=>button.textContent.includes(${JSON.stringify(text)})).click()`);
    const close = async () => { await header('返回画布'); await wait(`!document.querySelector('.director-web-host')`, '关闭导演台'); };
    const switchAccount = async owner => {
        await evaluate(`(async()=>{const auth=await import('/src/services/api/auth.ts');await auth.login(${JSON.stringify({ username: owner.username, password })});const session=await import('/src/lib/user-session.ts');await session.applyUserSession(await auth.getAuthSession());})()`);
        await wait(`localStorage.getItem('infinite-canvas:active-user-scope')===${JSON.stringify(owner.scope)}`, '实际账号切换');
    };
    await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
    report.browser = (await send('Browser.getVersion')).product;
    const equal = a.cookie.indexOf('='); await send('Network.setCookie', { name: a.cookie.slice(0, equal), value: a.cookie.slice(equal + 1), url: base, httpOnly: true, sameSite: 'Lax' });
    await send('Page.navigate', { url: `${base}/canvas/${canvasA}` });
    report.phase = 'account-and-canvas-isolation';
    await wait(`!!document.querySelector('button[title="打开 3D 导演台"]')`); await open();
    assert(await evaluate(`${root}.querySelector('#project-name').textContent==='账号甲画布一'`), '真实登录账号加载自己的工程');
    await click('[data-act="user-motion-library"]'); await wait(`!!${root}.querySelector('#user-motion-files')`);
    const fixture = JSON.stringify(directorRigFixture());
    await evaluate(`(()=>{const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(fixture)}],'isolation-motion.gltf',{type:'model/gltf+json'}));const input=${root}.querySelector('#user-motion-files');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait(`${root}.querySelector('#user-motion-status')?.textContent.includes('映射完整')`, '动作实际解析');
    await click('#user-motion-save'); await wait(`${root}.querySelectorAll('[data-user-motion-id]').length===1`, '动作收藏');
    assert(true, '账号甲通过真实 glTF 导入和 UI 保存本机动作收藏');
    await click('[data-act="close-modal"]');
    await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await evaluate(`(()=>{const r=${root};r.querySelector('[data-act="project"]').click();r.querySelector('#rename-input').value='仅甲画布一的离线草稿';r.querySelector('[data-act="rename-project"]').click();})()`);
    await header('保存到影策'); await wait(`document.querySelector('.director-web-header [role=status]')?.textContent.includes('尚未同步')`, '离线草稿');
    await header('返回画布'); await wait(`document.body.textContent.includes('缓存草稿后返回')`);
    await evaluate(`[...document.querySelectorAll('.ant-modal button')].find(button=>button.textContent.includes('缓存草稿后返回')).click()`);
    await wait(`!document.querySelector('.director-web-host')`);
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await navigate(canvasA2); await open();
    assert(await evaluate(`${root}.querySelector('#project-name').textContent==='账号甲画布二' && !document.querySelector('.director-web-recovery')`), '同账号不同画布使用相同 documentId 仍隔离工程与草稿');
    await click('[data-act="user-motion-library"]'); await wait(`!!${root}.querySelector('[data-user-motion-id]')`);
    assert(await evaluate(`${root}.querySelectorAll('[data-user-motion-id]').length===1`), '动作收藏按账号跨画布共享'); await click('[data-act="close-modal"]');
    await close(); await switchAccount(b); await navigate(canvasB); await open();
    assert(await evaluate(`${root}.querySelector('#project-name').textContent==='账号乙画布' && !document.querySelector('.director-web-recovery')`), '真实账号切换后工程与草稿不串号');
    await click('[data-act="user-motion-library"]'); await wait(`!!${root}.querySelector('#user-motion-list')`);
    assert(await evaluate(`${root}.querySelectorAll('[data-user-motion-id]').length===0`), '真实账号乙看不到账号甲的 IndexedDB 动作收藏'); await click('[data-act="close-modal"]');
    const forbidden = await fetch(`${api}/canvas-projects/${canvasA}`, { headers: { Cookie: b.cookie } });
    assert(forbidden.status===403 || forbidden.status===404, '后端拒绝账号乙读取账号甲画布', forbidden.status);
    await close(); await switchAccount(a); await navigate(canvasA); await open();
    assert(await evaluate(`!!document.querySelector('.director-web-recovery') && ${root}.querySelector('#project-name').textContent==='账号甲画布一'`), '切回账号甲原画布可发现原草稿且不替换云端工程');
    await click('[data-act="user-motion-library"]'); await wait(`!!${root}.querySelector('[data-user-motion-id]')`);
    assert(await evaluate(`${root}.querySelectorAll('[data-user-motion-id]').length===1`), '切回账号甲仍保留原动作收藏'); await click('[data-act="close-modal"]');
    // Pause the real upload response after the server accepted bytes. This exercises the
    // callback lifetime boundary without fabricating resources or a successful response.
    for (const mode of ['canvas', 'account']) {
        report.phase = `inflight-upload-${mode}-switch`;
        pausedUpload = undefined;
        await send('Fetch.enable', { patterns: [{ urlPattern: '*://127.0.0.1:3002/api/resources', requestStage: 'Response' }] });
        await click('[data-act="snapshot"]'); await wait(`!!document.querySelector('img[alt="回写构图预览"]')`);
        await evaluate(`[...document.querySelectorAll('.ant-modal button')].find(button=>button.textContent.includes('确认回写参考素材')).click()`);
        for (let i=0;i<160&&!pausedUpload;i++) await sleep(100);
        if (!pausedUpload) throw Error('未捕获真实上传响应');
        assert(pausedUpload.responseStatusCode===200, `${mode} 切换场景已实际上传成功，响应等待释放`);
        if (mode==='account') await switchAccount(b);
        await navigate(mode==='canvas'?canvasA2:canvasB);
        await send('Fetch.continueResponse', { requestId: pausedUpload.requestId }); await send('Fetch.disable');
        await sleep(1500);
        const source = await project(a, canvasA), destination = await project(mode==='canvas'?a:b, mode==='canvas'?canvasA2:canvasB);
        assert(source.nodes.length===1 && !source.directorDocuments[0].outputs?.length && destination.nodes.length===1 && !destination.directorDocuments[0].outputs?.length, `${mode==='canvas'?'跨画布':'切换账号'}后旧异步上传响应不回写源或目标画布`);
        if(mode==='canvas'){await navigate(canvasA);await open();}
    }
    const shot = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(out, 'isolation.png'), Buffer.from(shot.data, 'base64'));
    assert(report.errors.length===0, '隔离验收无未捕获浏览器异常', report.errors);
    report.complete = true; report.phase = 'complete';
} catch (error) { report.failure = String(error).replaceAll(password,'[REDACTED]'); report.untested.push(`本次运行在 ${report.phase} 中止，后续断言未验证`); console.error(report.failure); process.exitCode=1; }
finally { report.finishedAt=new Date().toISOString(); writeFileSync(join(out,'report.json'),JSON.stringify(report,null,2)); ws?.close(); chrome?.kill('SIGTERM'); if(profile){await sleep(300);rmSync(profile,{recursive:true,force:true});} console.log('Evidence:',join(out,'report.json')); }
