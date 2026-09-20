/** CDP mouse input exercises pointer capture and the real timeline handlers. */
export async function directorPointerSmoke({ evaluate, send, assert }) {
    const root = `document.querySelector('[data-testid="director-core-root"]').shadowRoot`;
    const project = `window.__directorWebLab.getWorkbench().getEngine().project`;
    const state = () => evaluate(`JSON.stringify(${project})`);
    const click = selector => evaluate(`${root}.querySelector(${JSON.stringify(selector)}).click()`);
    const point = (selector, fraction = .3) => evaluate(`(async () => { const e=${root}.querySelector(${JSON.stringify(selector)}); if(!e)throw Error('Missing pointer target');if(${JSON.stringify(selector)}!=='.ruler')e.scrollIntoView({block:'nearest',inline:'nearest'});await new Promise(requestAnimationFrame);const r=e.getBoundingClientRect(),p={x:r.left+r.width*${fraction},y:r.top+r.height/2};const hit=${root}.elementFromPoint(p.x,p.y);if(!hit||!e.contains(hit))throw Error('Pointer target covered: '+${JSON.stringify(selector)}+' '+JSON.stringify({p,hit:hit?.outerHTML.slice(0,300)}));return p; })()`);
    const mouse = (type, p, extra = {}) => send('Input.dispatchMouseEvent', { type, ...p, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
    const drag = async (selector, dx, { cancel, modifiers = 0, fraction = .3 } = {}) => {
        const p = await point(selector, fraction);
        await mouse('mousePressed', p, { modifiers });
        for (let i=1;i<=5;i++) await mouse('mouseMoved', {x:p.x+dx*i/5,y:p.y}, { modifiers });
        if (cancel === 'Escape') {
            await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        } else if (cancel === 'blur') await evaluate(`window.dispatchEvent(new Event('blur'))`);
        await mouse('mouseReleased', {x:p.x+dx,y:p.y}, { modifiers });
    };
    await evaluate(`window.__directorWebLab.open('standard')`);
    await evaluate(`(() => { const zoom=${root}.querySelector('#timeline-zoom');zoom.value='0.25';zoom.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    const actorIds = await evaluate(`${project}.entities.filter(e=>e.kind==='actor').slice(0,2).map(e=>e.id)`);
    const bar = id => `[data-entity="${id}"][data-clip-id]`;
    const before = await state();
    await drag(bar(actorIds[0]), 28);
    const moved = await state();
    assert(moved !== before && await evaluate(`${project}.entities.find(e=>e.id===${JSON.stringify(actorIds[0])}).clips[0].start>0`), '真实鼠标拖动动作片段更新时间');
    await click('[data-act="undo"]'); assert(await state() === before, '鼠标拖动整次撤销');
    await click('[data-act="redo"]'); assert(await state() === moved, '鼠标拖动重做');
    await click('[data-act="undo"]');
    await drag(bar(actorIds[0]), 28, {cancel:'Escape'}); assert(await state() === before, '鼠标拖动 Esc 回滚无半提交');
    await drag(bar(actorIds[0]), 28, {cancel:'blur'}); assert(await state() === before, '鼠标拖动窗口失焦回滚');
    // First click selects one clip; Ctrl click toggles the second into the group.
    const a=await point(bar(actorIds[0])); await mouse('mousePressed', a); await mouse('mouseReleased', a);
    const b=await point(bar(actorIds[1])); await mouse('mousePressed', b, {modifiers:2}); await mouse('mouseReleased', b, {modifiers:2});
    assert(await evaluate(`${root}.querySelectorAll('[data-clip-id].clip-selected').length===2`), 'Ctrl 鼠标多选两个人物动作片段');
    await drag(bar(actorIds[0]), 28);
    const times = await evaluate(`${project}.entities.filter(e=>${JSON.stringify(actorIds)}.includes(e.id)).map(e=>e.clips[0].start)`);
    assert(times[0] > 0 && times[0] === times[1], '多选片段鼠标整体移动保持相对时间', times);
    await click('[data-act="undo"]'); assert(await state() === before, '多选移动一次撤销恢复全组');
    const againA=await point(bar(actorIds[0])); await mouse('mousePressed', againA); await mouse('mouseReleased', againA);
    const againB=await point(bar(actorIds[1])); await mouse('mousePressed', againB, {modifiers:2}); await mouse('mouseReleased', againB, {modifiers:2});
    await drag(`${bar(actorIds[0])} [data-resize]`, -24, {fraction:.5});
    const ends = await evaluate(`${project}.entities.filter(e=>${JSON.stringify(actorIds)}.includes(e.id)).map(e=>e.clips[0].end)`);
    assert(ends[0]<60 && ends[0]===ends[1], '多选片段拖动时长手柄调整整组', ends);
    await click('[data-act="undo"]'); assert(await state()===before, '多选时长一次撤销恢复全组');
    const splitA=await point(bar(actorIds[0]));await mouse('mousePressed',splitA);await mouse('mouseReleased',splitA);
    const splitB=await point(bar(actorIds[1]));await mouse('mousePressed',splitB,{modifiers:2});await mouse('mouseReleased',splitB,{modifiers:2});
    await evaluate(`(() => {const timeline=${root}.querySelector('#timeline-content');timeline.scrollLeft=0;timeline.scrollTop=0;})()`);
    const splitFraction=await evaluate(`10/Number(${root}.querySelector('.ruler').dataset.duration)`);
    const splitPoint=await point('.ruler',splitFraction);await mouse('mousePressed',splitPoint);await mouse('mouseReleased',splitPoint);
    await click('#timeline-split');
    assert(await evaluate(`${project}.entities.filter(e=>${JSON.stringify(actorIds)}.includes(e.id)).every(e=>e.clips.length===2&&Math.abs(e.clips[0].end-10)<1/${project}.fps&&e.clips[1].start===e.clips[0].end)`),'多选片段在播放头按帧边界分割');
    await click('[data-act="undo"]');assert(await state()===before,'整组分割一次撤销');

    await evaluate(`window.__directorWebLab.open('bedroom')`);
    await evaluate(`(() => { const zoom=${root}.querySelector('#timeline-zoom');zoom.value='0.25';zoom.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    const pathOwner = await evaluate(`${project}.entities.find(e=>e.kind==='actor'&&e.path).id`);
    await click(`[data-select="${pathOwner}"]`);
    await click('[data-timeline-view="curves"]');
    const curveBefore=await state();
    await drag('[data-curve-handle="0"]', 25, {fraction:.5});
    assert(await state()!==curveBefore, '真实鼠标拖动贝塞尔控制柄提交曲线');
    await click('[data-act="undo"]'); assert(await state()===curveBefore, '曲线拖动一次撤销');
    await drag('[data-curve-handle="0"]', 25, {fraction:.5,cancel:'Escape'});
    assert(await state()===curveBefore, '曲线拖动 Esc 取消');
    await drag('[data-curve-handle="0"]', 25, {fraction:.5,cancel:'blur'});
    assert(await state()===curveBefore, '曲线拖动失焦取消');
    await click('[data-timeline-view="tracks"]');
    await evaluate(`(() => {const timeline=${root}.querySelector('#timeline-content');timeline.scrollLeft=0;timeline.scrollTop=0;})()`);
    const original=await state();
    const rangeFraction=await evaluate(`1/Number(${root}.querySelector('.ruler').dataset.duration)`);
    await drag('.ruler', 15, {modifiers:2,fraction:rangeFraction});
    const range=await evaluate(`(() => { const e=${root}.querySelector('.timeline-selection-range');return e?.textContent; })()`);
    assert(Boolean(range), 'Ctrl 拖时间尺建立可见播放范围', range);
    await click('[data-act="play"]');
    const bounds=range.match(/[\d.]+/g).map(Number);
    for(let i=0;i<100;i++) {
        if(await evaluate(`${root}.querySelector('[data-act="play"]').getAttribute('aria-label')==='播放'`)) break;
        await new Promise(resolve=>setTimeout(resolve,200));
    }
    const stopped=await evaluate(`({time:window.__directorWebLab.getWorkbench().getEngine().time,paused:${root}.querySelector('[data-act="play"]').getAttribute('aria-label')==='播放'})`);
    assert(stopped.paused && Math.abs(stopped.time-bounds[1])<.05, '范围播放在选区终点停止', stopped);
    await click('[data-act="loop"]');await click('[data-act="play"]');
    await new Promise(resolve=>setTimeout(resolve,2500));
    const looping=await evaluate(`({time:window.__directorWebLab.getWorkbench().getEngine().time,playing:${root}.querySelector('[data-act="play"]').getAttribute('aria-label')==='暂停',pressed:${root}.querySelector('[data-act="loop"]').getAttribute('aria-pressed')})`);
    assert(looping.playing&&looping.pressed==='true'&&looping.time>=bounds[0]-.05&&looping.time<=bounds[1]+.05,'范围循环保持在选区且开关状态可访问',looping);
    await click('[data-act="play"]');await click('[data-act="loop"]');
    assert(await state()===original, '范围播放不改变工程时长或编辑内容');
}
