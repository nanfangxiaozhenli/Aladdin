import type { ModelPackage } from './model-package';
import type { LoadedModel } from './model-runtime';

export async function loadModelPackage(resource: ModelPackage, signal?: AbortSignal): Promise<LoadedModel> {
    if (resource.format === 'fbx') return (await import('./fbx-model')).loadFbxModel(resource, signal);
    if (resource.format === 'obj') return (await import('./obj-model')).loadObjModel(resource, signal);
    return (await import('./gltf-model')).loadGltfModel(resource, signal);
}
