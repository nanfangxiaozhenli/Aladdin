import type { AppContext } from '../app-context';
import { removeDocumentScene } from './sequence-project';

type DeleteContext = Pick<AppContext, 'closed' | 'busy' | 'playing' | 'draft' | 'history' | 'scenes' | 'beforeDeleteScene' | 'applyDocument' | 'updateTimeUI'>;

/** Host confirmation authorizes a later atomic save; it must not unbind live canvas nodes. */
export async function deleteSceneWithConfirmation(ctx: DeleteContext, sceneId: string): Promise<boolean> {
    if (ctx.closed || ctx.busy || ctx.draft || ctx.history.pending) throw Error('请先完成当前编辑或任务');
    const context = ctx.scenes.context;
    if (sceneId !== context.sceneId) throw Error('当前戏段已变化，请重新确认删除');
    // Validate before prompting, without publishing an edit or touching the undo stack.
    const next = removeDocumentScene(ctx.scenes.document(), sceneId);
    const wasPlaying = ctx.playing;
    let deleted = false;
    ctx.busy = true;
    ctx.playing = false;
    ctx.updateTimeUI();
    try {
        if (ctx.beforeDeleteScene && !await ctx.beforeDeleteScene(sceneId)) return false;
        const current = ctx.scenes.context;
        if (ctx.closed) throw new DOMException('导演台已关闭', 'AbortError');
        if (current.sessionId !== context.sessionId || current.sceneId !== context.sceneId || current.revision !== context.revision)
            throw Error('工程已变化，请重新确认删除');
        ctx.applyDocument(next, context, '删除戏段');
        deleted = true;
        return true;
    } finally {
        ctx.busy = false;
        if (!ctx.closed) { if (!deleted) ctx.playing = wasPlaying; ctx.updateTimeUI(); }
    }
}
