export async function directorOrbitSmoke({ evaluate, send, assert }) {
    await evaluate(`window.__directorWebLab.open('blank')`);
    const added = await evaluate(`(()=>{const root=document.querySelector('[data-testid="director-core-root"]').shadowRoot,e=window.__directorWebLab.getWorkbench().getEngine();const before=e.project.entities.length;root.querySelector('[data-side="assets"]').click();root.querySelector('[data-asset]').click();return e.project.entities.length===before+1;})()`);
    assert(added, '从真实资产面板添加对象后验收鼠标释放');
    const point = await evaluate(`(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);const root=document.querySelector('[data-testid="director-core-root"]').shadowRoot,e=window.__directorWebLab.getWorkbench().getEngine();e.orbit.enableDamping=false;const canvas=e.editorRenderer.domElement,r=canvas.getBoundingClientRect(),p={x:r.x+25,y:r.y+80},hit=root.elementFromPoint(p.x,p.y);if(hit!==canvas)throw Error('Orbit target covered: '+JSON.stringify({p,hit:hit?.outerHTML.slice(0,500)}));return p;})()`);
    const view = () => evaluate(`(()=>{const e=window.__directorWebLab.getWorkbench().getEngine();return [...e.editorCamera.position.toArray(),...e.orbit.target.toArray()];})()`);
    const move = (x, y, buttons = 0) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons, button: buttons ? 'left' : 'none' });
    const frames = () => evaluate(`new Promise(r=>{let n=4;function tick(){if(--n)requestAnimationFrame(tick);else r(true)}requestAnimationFrame(tick)})`);
    const initial = await view();
    await move(point.x, point.y);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1 });
    await frames();
    for (let i=1;i<=5;i++) { await move(point.x + 15*i, point.y + 4*i, 1); await frames(); }
    assert(JSON.stringify(await view()) !== JSON.stringify(initial), '按住鼠标拖动时布景视角正常旋转');
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x + 75, y: point.y + 20, button: 'left', buttons: 0, clickCount: 1 });
    await frames(); const released = await view();
    await move(point.x + 160, point.y + 60); await frames();
    assert(JSON.stringify(await view()) === JSON.stringify(released), '松开鼠标后移动不会继续改变视角');
    await evaluate(`(()=>{const e=window.__directorWebLab.getWorkbench().getEngine();window.__orbitLeaks=0;window.__orbitLeakListener=()=>window.__orbitLeaks++;window.addEventListener('pointerup',window.__orbitLeakListener);})()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1 });
    await move(point.x + 50, point.y + 20, 1); await frames();
    await evaluate(`window.dispatchEvent(new Event('blur'))`);
    const blurred = await view();
    await move(point.x + 120, point.y + 50); await frames();
    assert(JSON.stringify(await view()) === JSON.stringify(blurred), '窗口失焦结束视角手势，回到页面后不会继续转动');
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x + 120, y: point.y + 50, button: 'left', buttons: 0, clickCount: 1 });
    assert(await evaluate(`window.__orbitLeaks===0`), '结束手势不向宿主泄漏 pointerup');
    await move(point.x, point.y);
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',buttons:1,clickCount:1});
    await move(point.x+20,point.y+10,1); await frames();
    await evaluate(`window.__directorWebLab.getWorkbench().getEngine().editorRenderer.domElement.releasePointerCapture(1)`);
    const captured = await view();
    await move(point.x+45,point.y+15,1); await frames();
    assert(JSON.stringify(await view())===JSON.stringify(captured),'丢失鼠标捕获后结束旋转手势');
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x+45,y:point.y+15,button:'left',buttons:0,clickCount:1});
    await evaluate(`window.__directorWebLab.open('blank')`);
    await evaluate(`(()=>{const r=document.querySelector('[data-testid="director-core-root"]').shadowRoot;r.querySelector('[data-side="assets"]').click();r.querySelector('[data-asset]').click();})()`);
    await frames();
    const state = () => evaluate(`JSON.stringify(window.__directorWebLab.getWorkbench().getEngine().project)`);
    const beforeTransform = await state();
    const gizmoPoint = () => evaluate(`(()=>{const e=window.__directorWebLab.getWorkbench().getEngine(),r=e.editorRenderer.domElement.getBoundingClientRect(),center=e.proxy.position.clone().project(e.editorCamera);for(let dx=-90;dx<=90;dx+=3)for(let dy=-90;dy<=90;dy+=3){const x=r.x+(center.x+1)*r.width/2+dx,y=r.y+(1-center.y)*r.height/2+dy;e.gizmo.pointerHover({x:(x-r.x)/r.width*2-1,y:1-(y-r.y)/r.height*2,button:0});if(e.gizmo.axis==='X')return {x,y};}throw Error('未找到可见 X 轴手柄');})()`);
    const dragGizmo = async cancel => {
        const p = await gizmoPoint(); await move(p.x,p.y);
        await send('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',buttons:1,clickCount:1});
        await frames();
        for(let i=1;i<=5;i++){await move(p.x+6*i,p.y,1);await frames();}
        if(cancel) await evaluate(`window.dispatchEvent(new Event('blur'))`);
        await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x+30,y:p.y,button:'left',buttons:0,clickCount:1});
        await frames();
    };
    await dragGizmo(false);
    assert(await state()!==beforeTransform, '实际拖动对象手柄松开后保留变换提交');
    await evaluate(`document.querySelector('[data-testid="director-core-root"]').shadowRoot.querySelector('[data-act="undo"]').click()`); await frames();
    assert(await state()===beforeTransform, '对象手柄拖动一次撤销恢复');
    await dragGizmo(true);
    assert(await state()===beforeTransform, '对象手柄拖动失焦回滚且不会提交半个操作');
    await evaluate(`window.removeEventListener('pointerup',window.__orbitLeakListener);delete window.__orbitLeakListener;delete window.__orbitLeaks;window.__directorWebLab.close()`);
}
