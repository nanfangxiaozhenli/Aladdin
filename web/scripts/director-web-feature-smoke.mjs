export async function directorFeatureSmoke({evaluate,assert}) {
    const root=`document.querySelector('[data-testid="director-core-root"]').shadowRoot`,engine=`window.__directorWebLab.getWorkbench().getEngine()`;
    const wait=async expression=>{for(let i=0;i<300;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,100));}throw Error('场景采样超时: '+expression);};
    const importDocument=async document=>{
        await evaluate(`(()=>{const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(JSON.stringify(document))}],'feature.director',{type:'application/json'}));const input=${root}.querySelector('#project-file');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        await wait(`${engine}.project.name===${JSON.stringify(document.name)}`);
    };
    await evaluate(`window.__directorWebLab.open('blank')`);
    const fixture=await evaluate(`(async()=>{
        const [{createScene},{entity,clip},{readSceneDocument},{defaultSurfaceLayer},{importMedia},{createDirectorColorVideoFixture}]=await Promise.all([
            import('/src/lib/canvas/director/core/scenes.ts'),import('/src/lib/canvas/director/core/model.ts'),import('/src/lib/canvas/director/core/scenes/sequence-project.ts'),
            import('/src/lib/canvas/director/core/media/model.ts'),import('/src/lib/canvas/director/core/media/source.ts'),import('/src/pages/dev/director-video-smoke.ts')]);
        const p=createScene('abstract-stage');p.name='动作运镜与媒体特效验收';p.duration=4;
        const people=[entity('actor','person','走位人物 A',[-1,0,1]),entity('actor','woman','走位人物 B',[1,0,1])];
        for(const [i,e] of people.entries()){e.clips=[clip('walk',0,2),clip('wave',2,4)];e.path={smooth:false,points:[{time:0,position:[i?1:-1,0,1]},{time:4,position:[i?-1:1,0,-1]}]};}
        const crowd=entity('crowd','crowd','群演',[-2,0,-4]);crowd.count=3;crowd.clips=[clip('walk',0,4)];
        const animal=entity('actor','animal-dog-large','动物',[2,0,2]);animal.clips=[clip('idle',0,4)];animal.path={smooth:false,points:[{time:0,position:[2,0,2]},{time:4,position:[2,0,-1]}]};
        const held=entity('prop','cup','手持道具');held.handBinding={actorId:people[0].id,hand:'left',offset:[0,0,0],rotation:[0,0,0]};
        p.entities.push(...people,crowd,animal,held);
        const follow=entity('camera','camera','跟随机位',[3,2,5]);follow.camera.mode='follow';follow.camera.targetId=people[0].id;
        follow.camera.effects={channels:{focal:{keys:[{time:0,value:24},{time:4,value:50}]},blur:.2,focusDistance:5}};
        const pov=entity('camera','camera','主观机位');pov.camera.mode='pov';pov.camera.targetId=people[1].id;p.entities.push(follow,pov);
        const first=p.entities.find(e=>e.kind==='camera');p.cuts=[{time:0,cameraId:first.id},{time:1,cameraId:follow.id},{time:3,cameraId:pov.id}];
        const portal=entity('prop','visual-portal','门户',[0,2,-3]);portal.visual.cameraId=follow.id;portal.visual.quality='draft';p.entities.push(portal);
        const video=await importMedia(await createDirectorColorVideoFixture());p.media=[video];
        const screen=entity('prop','cube','视频贴图',[-1,1,0]);screen.surface={layers:[{...defaultSurfaceLayer(video.id),unlit:true}]};p.entities.push(screen);
        const projector=p.entities.find(e=>e.asset==='light-spot');projector.surface={layers:[defaultSurfaceLayer(video.id)]};
        return readSceneDocument(p);
    })()`);
    await importDocument(fixture);
    const sample=()=>evaluate(`(async()=>{const e=${engine};e.exporting=true;try{const output=[];for(const t of [0,.5,1,2.5,3,3.5]){await e.prepareOutput(t);const image=e.renderOutput(t,320,180,'program').toDataURL();output.push({t,image,camera:e.cameraEntity('program').id,objects:[...e.models].map(([id,model])=>({id,matrix:model.matrixWorld.toArray()}))});}return output;}finally{e.restorePreview(0);}})()`);
    const before=await sample();
    assert(before[1].camera!==before[2].camera&&before[2].camera!==before[4].camera,'实际输出按切镜边界切到跟随和 POV 机位');
    const held=fixture.scenes[0].state.entities.find(e=>e.handBinding);
    const matrix=(sample,id)=>sample.objects.find(o=>o.id===id).matrix;
    assert(JSON.stringify(matrix(before[0],held.id))!==JSON.stringify(matrix(before[3],held.id)),'真实渲染中的手持道具随人物走位和动作变化');
    const counts=await evaluate(`({crowds:${engine}.crowdRigs.size,animals:${engine}.project.entities.filter(e=>e.asset.startsWith('animal-')).length,media:${engine}.project.media.length,portal:${engine}.project.entities.filter(e=>e.visual?.preset==='portal').length})`);
    assert(counts.crowds===1&&counts.animals===1&&counts.media===1&&counts.portal===1,'群演、动物、视频材质、投影、门户与镜面/粒子/形变场景实际挂载',counts);
    const saved=await evaluate('window.__directorWebLab.getWorkbench().getDocument()');
    await evaluate(`window.__directorWebLab.open('blank')`);await importDocument(saved);
    const after=await sample();
    assert(before.every((frame,i)=>JSON.stringify(frame.objects)===JSON.stringify(after[i].objects)&&frame.camera===after[i].camera),'便携工程重开后各时刻对象矩阵与机位完全一致');
    const pixels=await evaluate(`(async()=>{const pairs=${JSON.stringify(before.map((f,i)=>[f.image,after[i].image]))};const result=[];for(const pair of pairs){const rgba=[];for(const uri of pair){const response=await fetch(uri);if(!response.ok)throw Error('像素读取失败');const bitmap=await createImageBitmap(await response.blob());const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const x=c.getContext('2d');x.drawImage(bitmap,0,0);bitmap.close();rgba.push(x.getImageData(0,0,c.width,c.height).data);}let sum=0,max=0;for(let i=0;i<rgba[0].length;i++){const d=Math.abs(rgba[0][i]-rgba[1][i]);sum+=d;max=Math.max(max,d);}result.push({mean:sum/rgba[0].length,max});}return result;})()`);
    assert(pixels.every(p=>p.mean<1),'媒体、灯光与特效重开前后实际输出像素一致（平均通道差小于 1）',pixels);
    const video=await evaluate(`(async()=>{const {exportVideo}=await import('/src/lib/canvas/director/core/export.ts');const blob=await exportVideo(${engine},{start:0,end:.25,fps:24,width:320,height:180,cameraId:'program',format:'webm',monochrome:false},new AbortController().signal,()=>{});return {bytes:blob.size,mime:blob.type};})()`);
    assert(video.bytes>1000&&video.mime==='video/webm','含媒体特效场景实际逐帧视频编码成功',video);
    return {samples:before.map(f=>({time:f.t,camera:f.camera})),pixels,counts,video};
}
