/** Exercises the production file inputs and import dialogs with original fixtures. */
export async function directorModelUISmoke({ evaluate, assert }) {
    const root = `document.querySelector('[data-testid="director-core-root"]').shadowRoot`;
    const engine = 'window.__directorWebLab.getWorkbench().getEngine()';
    const click = selector => evaluate(`${root}.querySelector(${JSON.stringify(selector)}).click()`);
    const state = () => evaluate(`JSON.stringify(window.__directorWebLab.getWorkbench().getDocument())`);
    const wait = async expression => {
        for(let i=0;i<120;i++) {
            if(await evaluate(expression)) return;
            await new Promise(resolve=>setTimeout(resolve,100));
        }
        throw Error('模型导入 UI 等待超时: '+expression);
    };
    await evaluate(`window.__directorWebLab.open('blank')`);
    await evaluate(`(async()=>{window.__modelUIFixtures=await (await import('/src/pages/dev/director-model-smoke.ts')).directorModelFixtures();})()`);
    const selectFiles = (index, missing=false) => evaluate(`(()=>{const transfer=new DataTransfer();for(const file of window.__modelUIFixtures[${index}].files){if(${missing}&&file.path==='texture.png')continue;transfer.items.add(new File([file.bytes],file.path));}const input=${root}.querySelector('#model-files');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    const count = await evaluate('window.__modelUIFixtures.length');
    for(let index=0;index<count;index++) {
        const entry = await evaluate(`window.__modelUIFixtures[${index}].entry`);
        const before = await state();
        await click('[data-act="model-import"]');
        await selectFiles(index);
        assert(await evaluate(`${root}.querySelector('#model-entry').value===${JSON.stringify(entry)}`), `${entry} 文件选择后发现正确主文件`);
        if(await evaluate(`window.__modelUIFixtures[${index}].textured`)) {
            await selectFiles(index,true); await click('[data-act="model-load"]');
            await wait(`${root}.querySelector('#toasts').textContent.includes('texture.png')`);
            assert(await state()===before, `${entry} 缺失贴图明确报告且不修改工程`);
            await selectFiles(index);
        }
        await click('[data-act="model-load"]');
        await wait(`!!${root}.querySelector('[data-act="model-place"]')`);
        assert(await evaluate(`${root}.querySelector('#model-size').textContent.includes('宽 1.000 × 高 1.000')`), `${entry} 完整文件解析后显示实际米制尺寸`);
        await click('[data-act="model-cancel"]');
        assert(await state()===before, `${entry} 读取后取消不留下资源或对象`);
        await click('[data-act="model-import"]'); await selectFiles(index); await click('[data-act="model-load"]');
        await wait(`!!${root}.querySelector('[data-act="model-place"]')`);
        await evaluate(`(()=>{for(const [id,value] of [['model-units','0.01'],['model-up','-90'],['model-facing','90']]){const input=${root}.querySelector('#'+id);input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));}${root}.querySelector('#model-name').value=${JSON.stringify('UI '+entry)};})()`);
        await click('[data-act="model-place"]');
        await wait(`!${root}.querySelector('[data-act="model-place"]')`);
        const result = await evaluate(`(()=>{const e=${engine},entity=e.project.entities.find(item=>item.name===${JSON.stringify('UI '+entry)});return {external:entity?.external,resource:!!e.project.resources?.find(item=>item.id===entity?.external?.resourceId),size:e.externalModels.measure(e.project.resources.find(item=>item.id===entity.external.resourceId),entity.external.unitScale,entity.external.orientation)};})()`);
        assert(result.resource && result.external.unitScale===.01 && Math.abs(result.external.orientation[0]+Math.PI/2)<1e-6 && Math.abs(result.external.orientation[1]-Math.PI/2)<1e-6 && Math.abs(Math.max(...result.size)-.01)<1e-6, `${entry} 放置提交单位与朝向校正并保留源资源`, result);
        await click('[data-act="undo"]');
        assert(await state()===before, `${entry} 导入放置一次撤销恢复原工程`);
        await click('[data-act="redo"]');
        assert(await evaluate(`${engine}.project.entities.some(item=>item.name===${JSON.stringify('UI '+entry)})`), `${entry} 重做恢复导入模型`);
    }
    await evaluate('delete window.__modelUIFixtures;window.__directorWebLab.close()');
}
