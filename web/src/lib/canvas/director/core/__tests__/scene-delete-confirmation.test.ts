import test from 'node:test';
import assert from 'node:assert/strict';
import { demoProject } from '../model';
import { SceneWorkspace } from '../scenes/scene-workspace';
import { duplicateDocumentScene, readSceneDocument } from '../scenes/sequence-project';
import { deleteSceneWithConfirmation } from '../scenes/delete-scene';

function fixture(single = false) {
    const project = demoProject();
    const scenes = new SceneWorkspace(project, () => ({ time: 0, preview: 'program', selected: project.entities[0].id }));
    if (!single) scenes.reset(duplicateDocumentScene(readSceneDocument(project), 'scene-main', '第二场', 'second'));
    const ctx = {
        closed: false, busy: false, playing: true, draft: null, history: scenes, scenes,
        beforeDeleteScene: async (_id: string) => true,
        updateTimeUI() {},
        applyDocument: (...args: Parameters<SceneWorkspace['replace']>) => { scenes.replace(...args); },
    };
    return { ctx, scenes };
}

test('cancelled host confirmation preserves the document, history and playback state', async () => {
    const { ctx, scenes } = fixture(), before = scenes.document();
    ctx.beforeDeleteScene = async id => { assert.equal(id, 'second'); assert.equal(ctx.busy, true); return false; };
    assert.equal(await deleteSceneWithConfirmation(ctx, 'second'), false);
    assert.deepEqual(scenes.document(), before); assert.equal(scenes.undoStack.length, 0);
    assert.equal(ctx.busy, false); assert.equal(ctx.playing, true);
});

test('confirmed deletion is one undoable document transaction', async () => {
    const { ctx, scenes } = fixture(), before = scenes.document();
    assert.equal(await deleteSceneWithConfirmation(ctx, 'second'), true);
    assert.deepEqual(scenes.list().map(scene => scene.id), ['scene-main']);
    assert.equal(scenes.undoStack.length, 1); assert.equal(ctx.busy, false); assert.equal(ctx.playing, false);
    scenes.undo(scenes.project()); assert.deepEqual(scenes.document(), before);
});

test('last scene is rejected before requesting binding confirmation', async () => {
    const { ctx, scenes } = fixture(true); let calls = 0;
    ctx.beforeDeleteScene = async () => { calls++; return true; };
    await assert.rejects(deleteSceneWithConfirmation(ctx, 'scene-main'), /至少保留/);
    assert.equal(calls, 0); assert.equal(scenes.undoStack.length, 0); assert.equal(ctx.busy, false);
});

test('closed or changed sessions cannot publish an awaited confirmation', async () => {
    for (const invalidate of ['close', 'switch', 'reset'] as const) {
        const { ctx, scenes } = fixture();
        let expectedUndoCount = 0;
        ctx.beforeDeleteScene = async () => {
            if (invalidate === 'close') ctx.closed = true;
            if (invalidate === 'switch') scenes.switchScene('scene-main', scenes.context);
            if (invalidate === 'reset') scenes.reset(scenes.document());
            expectedUndoCount = scenes.undoStack.length;
            return true;
        };
        await assert.rejects(deleteSceneWithConfirmation(ctx, 'second'), /已关闭|已变化/);
        assert.equal(scenes.list().length, 2); assert.equal(scenes.undoStack.length, expectedUndoCount); assert.equal(ctx.busy, false);
    }
});

test('confirmation failures release the lock and keep the document unchanged', async () => {
    const { ctx, scenes } = fixture(), before = scenes.document();
    ctx.beforeDeleteScene = async () => { throw Error('binding lookup failed'); };
    await assert.rejects(deleteSceneWithConfirmation(ctx, 'second'), /binding lookup failed/);
    assert.deepEqual(scenes.document(), before); assert.equal(scenes.undoStack.length, 0);
    assert.equal(ctx.busy, false); assert.equal(ctx.playing, true);
});
