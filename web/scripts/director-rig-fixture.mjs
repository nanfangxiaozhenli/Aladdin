/** Original, self-contained skinned block figure: 15 joints, native one-second arm motion. */
export function directorRigFixture() {
    const nodes=[{name:'OriginalRig',children:[]}], bones=[], world=[];
    const add=(name,parent,position)=>{
        const index=nodes.length,translation=position;
        nodes.push({name,translation,children:[]});nodes[parent].children.push(index);
        const p=parent?world[parent]:[0,0,0];world[index]=position.map((v,i)=>v+p[i]);bones.push(index);return index;
    };
    const hips=add('hips',0,[0,1,0]),spine=add('spine',hips,[0,.1,0]);add('head',spine,[0,.55,0]);
    for(const [side,sign] of [['left',1],['right',-1]]){
        const arm=add(side+'UpperArm',spine,[sign*.2,.4,0]);
        const elbow=add(side+'LowerArm',arm,[sign*.3,0,0]);add(side+'Hand',elbow,[sign*.25,0,0]);
        const leg=add(side+'UpperLeg',hips,[sign*.1,0,0]);
        const knee=add(side+'LowerLeg',leg,[0,-.45,0]);add(side+'Foot',knee,[0,-.5,.02]);
    }
    const positions=[],joints=[],weights=[],indices=[],inverses=[];
    for(const [boneIndex,nodeIndex] of bones.entries()){
        const center=world[nodeIndex],base=positions.length/3;
        for(const x of [-.06,.06])for(const y of [-.08,.08])for(const z of [-.05,.05]){
            positions.push(center[0]+x,center[1]+y,center[2]+z);joints.push(boneIndex,0,0,0);weights.push(1,0,0,0);
        }
        indices.push(...[0,1,3,0,3,2,4,6,7,4,7,5,0,4,5,0,5,1,2,3,7,2,7,6,0,2,6,0,6,4,1,5,7,1,7,3].map(i=>base+i));
        inverses.push(1,0,0,0,0,1,0,0,0,0,1,0,-center[0],-center[1],-center[2],1);
    }
    const chunks=[],bufferViews=[],accessors=[];let offset=0;
    const append=(array,type,componentType,extra={})=>{
        const bytes=new Uint8Array(array.buffer),padded=new Uint8Array(Math.ceil(bytes.length/4)*4);padded.set(bytes);
        bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length});offset+=padded.length;chunks.push(padded);
        const dimensions={SCALAR:1,VEC3:3,VEC4:4,MAT4:16};accessors.push({bufferView:bufferViews.length-1,componentType,count:array.length/dimensions[type],type,...extra});return accessors.length-1;
    };
    const pos=append(new Float32Array(positions),'VEC3',5126,{min:[-.9,0,-.1],max:[.9,1.8,.1]});
    const joint=append(new Uint16Array(joints),'VEC4',5123),weight=append(new Float32Array(weights),'VEC4',5126),index=append(new Uint16Array(indices),'SCALAR',5123);
    const inverse=append(new Float32Array(inverses),'MAT4',5126),times=append(new Float32Array([0,.5,1]),'SCALAR',5126,{min:[0],max:[1]});
    const rotations=append(new Float32Array([0,0,0,1,0,0,Math.sin(Math.PI/8),Math.cos(Math.PI/8),0,0,0,1]),'VEC4',5126);
    nodes[0].children.push(nodes.length);nodes.push({name:'SkinnedBlocks',mesh:0,skin:0});
    const data=new Uint8Array(offset);let at=0;for(const chunk of chunks){data.set(chunk,at);at+=chunk.length;}
    return {asset:{version:'2.0',generator:'Original Yingce acceptance fixture',copyright:'CC0'},scene:0,scenes:[{nodes:[0]}],nodes,
        buffers:[{byteLength:data.length,uri:'data:application/octet-stream;base64,'+Buffer.from(data).toString('base64')}],bufferViews,accessors,
        skins:[{joints:bones,skeleton:hips,inverseBindMatrices:inverse}],
        materials:[{pbrMetallicRoughness:{baseColorFactor:[.4,.6,.8,1],metallicFactor:0,roughnessFactor:.8}}],
        meshes:[{primitives:[{attributes:{POSITION:pos,JOINTS_0:joint,WEIGHTS_0:weight},indices:index,material:0}]}],
        animations:[{name:'OriginalArmWave',samplers:[{input:times,output:rotations,interpolation:'LINEAR'}],channels:[{sampler:0,target:{node:nodes.findIndex(n=>n.name==='leftUpperArm'),path:'rotation'}}]}]};
}
