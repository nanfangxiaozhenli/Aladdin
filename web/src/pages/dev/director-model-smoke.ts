import { Box3, Vector3 } from "three";
import { loadModelPackage } from "@/lib/canvas/director/core/resources/model-loader";
import { packModelFiles, type ModelSourceFile } from "@/lib/canvas/director/core/resources/model-package";

// Original, deterministic geometry; no third-party model assets are redistributed.
export async function directorModelFixtures() {
    const text = (path: string, value: string): ModelSourceFile => ({ path, bytes: new TextEncoder().encode(value) });
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 2;
    canvas.getContext("2d")!.fillRect(0, 0, 2, 2);
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error("PNG encode failed")), "image/png"));
    const texture = { path: "texture.png", bytes: new Uint8Array(await png.arrayBuffer()) };
    const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1]);
    const binary = new Uint8Array(vertices.buffer);
    const gltf = {
        asset: { version: "2.0", copyright: "Original acceptance fixture" }, scene: 0,
        scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
        buffers: [{ uri: "mesh.bin", byteLength: binary.length }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 24 }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }, { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" }],
        images: [{ uri: "texture.png" }], textures: [{ source: 0 }],
        materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    };
    const glbDocument = { ...gltf, buffers: [{ byteLength: binary.length }], images: [], textures: [], materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, .2, .1, 1] } }] };
    const json = new TextEncoder().encode(JSON.stringify(glbDocument));
    const jsonLength = Math.ceil(json.length / 4) * 4, glb = new Uint8Array(28 + jsonLength + binary.length), header = new DataView(glb.buffer);
    [0x46546c67, 2, glb.length, jsonLength, 0x4e4f534a].forEach((value, index) => header.setUint32(index * 4, value, true));
    glb.fill(32, 20, 20 + jsonLength); glb.set(json, 20);
    header.setUint32(20 + jsonLength, binary.length, true); header.setUint32(24 + jsonLength, 0x004e4942, true); glb.set(binary, 28 + jsonLength);
    const fbx = `; FBX 7.4.0 project file
FBXHeaderExtension: { FBXVersion: 7400
}
GlobalSettings: { Properties70: {
P: "UnitScaleFactor", "double", "Number", "", 1
P: "UpAxis", "int", "Integer", "", 1
P: "UpAxisSign", "int", "Integer", "", 1
} }
Objects: {
Geometry: 1, "Geometry::Triangle", "Mesh" {
Vertices: *9 { a: 0,0,0,100,0,0,0,100,0
}
PolygonVertexIndex: *3 { a: 0,1,-3
}
}
Model: 2, "Model::Triangle", "Mesh" {
Version: 232
Properties70: {
P: "Lcl Translation", "Lcl Translation", "", "A", 0,0,0
P: "Lcl Rotation", "Lcl Rotation", "", "A", 0,0,0
P: "Lcl Scaling", "Lcl Scaling", "", "A", 1,1,1
}
}
}
Connections: {
C: "OO",1,2
C: "OO",2,0
}
`;
    return [
        { entry: "triangle.glb", files: [{ path: "triangle.glb", bytes: glb }], textured: false },
        { entry: "triangle.gltf", files: [text("triangle.gltf", JSON.stringify(gltf)), { path: "mesh.bin", bytes: binary }, texture], textured: true },
        { entry: "triangle.obj", files: [text("triangle.obj", "mtllib triangle.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nusemtl painted\nf 1/1 2/2 3/3\n"), text("triangle.mtl", "newmtl painted\nKd 1 1 1\nmap_Kd texture.png\n"), texture], textured: true },
        { entry: "triangle.fbx", files: [text("triangle.fbx", fbx)], textured: false },
    ];
}

export async function directorModelSmoke() {
    const fixtures = await directorModelFixtures();
    const evidence = [];
    for (const fixture of fixtures) {
        if (fixture.textured) {
            let rejected = false;
            try { packModelFiles(fixture.entry, fixture.files.filter(file => file.path !== 'texture.png')); }
            catch (error) { rejected = String(error).includes("texture.png"); }
            if (!rejected) throw Error(`${fixture.entry}: missing texture was not reported`);
        }
        const packed = packModelFiles(fixture.entry, fixture.files);
        const model = await loadModelPackage(JSON.parse(JSON.stringify(packed)));
        try {
            const instance = model.instantiate();
            const size = new Box3().setFromObject(instance.root).getSize(new Vector3());
            if (model.inspection.triangles !== 1 || Math.abs(size.x - 1) > 1e-6 || Math.abs(size.y - 1) > 1e-6) throw Error(`${fixture.entry}: geometry/units changed: ${size.toArray()}`);
            let textures = 0;
            instance.root.traverse((object: any) => { for (const material of Array.isArray(object.material) ? object.material : [object.material]) if (material?.map?.image) textures++; });
            if (fixture.textured && textures < 1) throw Error(`${fixture.entry}: texture not decoded`);
            evidence.push({ format: fixture.entry, files: packed.files.length, triangles: model.inspection.triangles, size: size.toArray(), textures, missingDependencyRejected: fixture.textured });
            instance.dispose();
        } finally { model.dispose(); }
    }
    return evidence;
}
