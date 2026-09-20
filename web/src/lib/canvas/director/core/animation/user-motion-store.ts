import localforage from 'localforage';
import { assertUserMotion, type UserMotion, type UserMotionAsset } from './user-motion';
import { assertResourceHeader, modelResourceId, type ModelResource } from '../resources/project-resources';
import { unpackModelFiles } from '../resources/model-package';
import { userScope } from '../web-scope';

function library() {
    return localforage.createInstance({ name: 'yingce-director-motions', storeName: 'motions', description: '导演台本机动作收藏', driver: localforage.INDEXEDDB });
}
const keyFor = (scope: string, id: string) => `${encodeURIComponent(scope)}:${id}`;

export async function listUserMotions(query = '') {
    if (typeof indexedDB === 'undefined') return [];
    const prefix = `${encodeURIComponent(userScope())}:`, needle = query.trim().toLocaleLowerCase(), motions: UserMotion[] = [];
    await library().iterate<UserMotionAsset, void>((asset, key) => {
        if (key.startsWith(prefix) && (!needle || `${asset.motion.name} ${asset.motion.id}`.toLocaleLowerCase().includes(needle))) motions.push(asset.motion);
    });
    return motions.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getUserMotion(id: string): Promise<UserMotionAsset> {
    const value = await library().getItem<UserMotionAsset>(keyFor(userScope(), id));
    if (!value) throw Error('用户动作不存在，请重新查询动作库');
    assertUserMotion(value.motion);
    return value;
}

export async function saveUserMotion(motion: UserMotion, resource: ModelResource) {
    // Capture the account before hashing; switching workbenches cannot redirect an in-flight write.
    const key = keyFor(userScope(), motion.id);
    const asset = structuredClone({ motion, resource });
    assertUserMotion(asset.motion); assertResourceHeader(asset.resource); unpackModelFiles(asset.resource.package);
    if (asset.resource.id !== asset.motion.data.resourceId || await modelResourceId(asset.resource.package) !== asset.resource.id) throw Error('动作资源内容与标识不匹配');
    // One IndexedDB record commits motion and source together; deleting a favorite never mutates a project.
    await library().setItem(key, asset);
}

export async function removeUserMotion(id: string) {
    await library().removeItem(keyFor(userScope(), id));
}
