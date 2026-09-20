import { describe, expect, test } from 'bun:test';
import { assertDirectorSourceFiles, DIRECTOR_LIMITS } from '../src/lib/canvas/director/resource-limits';
import { packModelFiles } from '../src/lib/canvas/director/core/resources/model-package';

describe('director source import budget', () => {
    test('rejects oversize source metadata without reading file bytes', () => {
        const file = { name: 'large.glb', size: DIRECTOR_LIMITS.resourceBytes + 1, arrayBuffer() { throw Error('must not read'); } };
        expect(() => assertDirectorSourceFiles([file])).toThrow('100 MiB');
        expect(() => assertDirectorSourceFiles([{ ...file, size: NaN }])).toThrow('大小无效');
    });
    test('bounds a selected folder before parallel reads', () => {
        const size = DIRECTOR_LIMITS.resourceBytes;
        expect(() => assertDirectorSourceFiles(['model','texture-a','texture-b'].map(name=>({name,size})))).toThrow('256 MiB');
        expect(() => assertDirectorSourceFiles([{name:'model',size},{name:'texture',size}])).not.toThrow();
    });
    test('rejects an encoded package that exceeds upload size even when source bytes fit', () => {
        // Source JSON can fit the limit while its portable base64 package exceeds it.
        const bytes = new TextEncoder().encode(JSON.stringify({asset:{version:'2.0'},extras:{padding:' '.repeat(76*1024**2)}}));
        expect(bytes.byteLength).toBeLessThan(DIRECTOR_LIMITS.resourceBytes);
        expect(()=>packModelFiles('large.gltf',[{path:'large.gltf',bytes}])).toThrow('模型资源包超过 100 MiB');
    });
});
