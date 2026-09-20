import { isDeepStrictEqual } from 'node:util';

export function seedManagementScenes(fixture) {
    const envelope = fixture.directorDocuments[0];
    const first = envelope.document.scenes.find(scene => scene.id === envelope.document.activeSceneId);
    envelope.document.scenes = [first, { ...structuredClone(first), id: 'management-bound', name: '待删除绑定戏段' }, { ...structuredClone(first), id: 'management-unbound', name: '无绑定待恢复戏段' }];
    fixture.directorBindings.push({ documentId: envelope.documentId, sceneId: 'management-bound', nodeId: 'bound-target' });
    fixture.nodes.push({ ...structuredClone(fixture.nodes[0]), id: 'bound-target', title: '保留的第二目标', position: { x: 450, y: 0 }, metadata: { ...fixture.nodes[0].metadata, directorSceneId: 'management-bound' } });
}

export async function runManagementSmoke({ evaluate, wait, assert, api, cookie, canvasId, documentId, fixture, report }) {
    const remote = async () => {
        const response = await fetch(`${api}/canvas-projects/${canvasId}`, { headers: { Cookie: cookie } });
        const result = await response.json();
        if (!response.ok || result.code !== 0) throw Error('Management fixture read failed');
        return result.data.project;
    };
    const click = text => evaluate(`(() => {const button=[...document.querySelectorAll('button')].find(item=>item.getClientRects().length&&item.textContent.trim()===${JSON.stringify(text)});if(!button)throw Error('Missing button '+${JSON.stringify(text)});button.click()})()`);
    const core = action => evaluate(`document.querySelector('.director-web-engine').shadowRoot.querySelector('[data-act="${action}"]').click()`);
    const mounted = () => wait(`!!document.querySelector('.director-web-engine')?.shadowRoot?.querySelector('#stage-canvas canvas')`);
    const close = async () => { await click('返回画布'); await wait(`!document.querySelector('.director-web-host')`); };
    const management = async () => {
        await evaluate(`(() => {const button=document.querySelector('button[aria-label="添加节点"],button[title="添加节点"]');if(!button)throw Error('Missing add-node entry');button.click()})()`);
        await wait(`!!document.querySelector('button[title="导演台"]')`);
        await evaluate(`document.querySelector('button[title="导演台"]').click()`);
        await wait(`[...document.querySelectorAll('.ant-modal-title')].some(item=>item.textContent==='导演工程')`);
    };
    const save = async () => { await click('保存到影策'); await wait(`document.querySelector('.director-web-header [role=status]')?.textContent==='已保存到影策'`); };
    await mounted();
    await core('snapshot'); await wait(`!!document.querySelector('img[alt="回写构图预览"]')`);
    await click('确认回写参考素材'); await wait(`!document.querySelector('img[alt="回写构图预览"]')`);
    const outputProject = await remote();
    const output = outputProject.directorDocuments.find(item => item.documentId === documentId).outputs[0];
    assert(output?.resourceId && outputProject.nodes.some(node => node.id === output.nodeId), '工程管理样本具有真实回写媒体及输出引用');
    await close(); await management();
    assert(await evaluate(`document.querySelector('[aria-label="已有导演工程"]').textContent.includes('无绑定待恢复戏段 · 重新绑定并打开')`), '画布导演台入口打开工程管理并区分无绑定戏段');
    await click('待删除绑定戏段 · 打开'); await mounted();
    assert(await evaluate(`document.querySelector('.director-web-engine').shadowRoot.querySelector('#scene-switch').value==='management-bound'`), '已有工程打开指定绑定戏段');
    const beforeDelete = await remote();
    await core('sequence-open'); await core('sequence-delete'); await core('sequence-confirm-delete');
    await wait(`[...document.querySelectorAll('.ant-modal-title')].some(item=>item.textContent==='解除目标绑定后删除戏段')`);
    assert(await evaluate(`document.body.textContent.includes('保留的第二目标')`), '戏段删除二次确认展示绑定目标影响');
    await click('保留戏段');
    await wait(`![...document.querySelectorAll('.ant-modal-title')].some(item=>item.textContent==='解除目标绑定后删除戏段')`);
    assert(isDeepStrictEqual((await remote()).directorDocuments, beforeDelete.directorDocuments) && isDeepStrictEqual((await remote()).directorBindings, beforeDelete.directorBindings), '取消绑定戏段删除不修改云端工程及绑定');
    await core('sequence-confirm-delete');
    await wait(`[...document.querySelectorAll('.ant-modal-title')].some(item=>item.textContent==='解除目标绑定后删除戏段')`);
    await click('确认解除绑定并删除戏段');
    await wait(`document.querySelector('.director-web-engine').shadowRoot.querySelector('#scene-switch').options.length===2`);
    await save();
    const sceneDeleted = await remote();
    const target = sceneDeleted.nodes.find(node => node.id === 'bound-target');
    assert(!sceneDeleted.directorDocuments.find(item => item.documentId === documentId).document.scenes.some(scene => scene.id === 'management-bound') && !sceneDeleted.directorBindings.some(binding => binding.sceneId === 'management-bound') && target && !target.metadata.directorDocumentId && target.metadata.composerContent === fixture.nodes[0].metadata.composerContent && sceneDeleted.nodes.some(node => node.id === output.nodeId), '确认戏段删除后云端原子移除戏段与绑定，目标、提示词及媒体保留');
    await close(); await management();
    await click('无绑定待恢复戏段 · 重新绑定并打开'); await mounted();
    const rebound = await remote();
    const binding = rebound.directorBindings.find(item => item.documentId === documentId && item.sceneId === 'management-unbound');
    assert(binding && rebound.nodes.some(node => node.id === binding.nodeId && node.metadata.directorSceneId === 'management-unbound') && await evaluate(`document.querySelector('.director-web-engine').shadowRoot.querySelector('#scene-switch').value==='management-unbound'`), '无绑定戏段经真实管理入口原子新建目标并打开');
    await close(); await management();
    await click('删除工程');
    await wait(`document.querySelector('[aria-label="已有导演工程"] [role="alert"]')?.textContent.includes('保留输出引用：1 条')`);
    assert(await evaluate(`(() => {const text=document.querySelector('[aria-label="已有导演工程"] [role="alert"]').textContent;return text.includes('验收镜头')&&text.includes('无绑定待恢复戏段')&&text.includes('构图')})()`), '工程删除影响清单列出全部现绑定目标和输出引用');
    const beforeCancel = await remote();
    await click('取消删除');
    assert(isDeepStrictEqual(await remote(), beforeCancel), '取消工程删除保持服务器工程、节点、绑定及输出不变');
    await click('删除工程'); await click('确认解除绑定并删除工程');
    await wait(`document.querySelector('[aria-label="已有导演工程"]')?.textContent.includes('当前画布还没有新版导演工程')`);
    const deleted = await remote();
    assert(!deleted.directorDocuments.some(item => item.documentId === documentId) && !deleted.directorBindings.some(item => item.documentId === documentId) && isDeepStrictEqual(deleted.nodes.map(node => node.id).sort(), beforeCancel.nodes.map(node => node.id).sort()) && isDeepStrictEqual(deleted.connections, beforeCancel.connections), '确认删除工程只移除工程和绑定，全部节点与媒体连线保留');
    const retained = deleted.nodes.find(node => node.id === output.nodeId);
    const resource = await fetch(`${api}/resources/${output.resourceId}/file?proxy=1`, { headers: { Cookie: cookie } });
    assert(isDeepStrictEqual(retained, beforeCancel.nodes.find(node => node.id === output.nodeId)) && resource.ok && (await resource.blob()).size > 0 && deleted.nodes.find(node => node.id === 'target').metadata.composerContent === fixture.nodes[0].metadata.composerContent, '删除后构图节点、真实资源和手工提示词仍可读取');
    assert(report.errors.length === 0, '工程管理及绑定删除无未捕获浏览器异常', report.errors);
}
