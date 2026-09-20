import type { Engine } from '../engine';
import type { Project } from '../model';
import type { exportVideo } from '../export';
import { jobFrames, type ExportJob } from './plan';

export interface ExportDestination {
    open(job: ExportJob): Promise<FileSystemFileHandle | undefined>;
    save(job: ExportJob, blob: Blob | null): Promise<string>;
    discard?(): Promise<void>;
}
export type ExportStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
export interface ExportResult { job: ExportJob; status: ExportStatus; error?: string; filename?: string }
const snapshotJob = (job: ExportJob): ExportJob => ({ ...job, options: { ...job.options } });
export const createExportResults = (jobs: ExportJob[]): ExportResult[] => jobs.map(job => ({ job: snapshotJob(job), status: 'pending' }));
export function retryExportJobs(results: ExportResult[], failedOnly: boolean): ExportJob[] {
    return results.filter(result => failedOnly ? result.status === 'failed' : ['failed', 'cancelled', 'pending'].includes(result.status)).map(result => snapshotJob(result.job));
}
/** Serial rendering bounds memory to one video. The workspace, history and active scene stay untouched.
 * Caller holds the application's busy lock for the entire batch, including file pickers and restoration. */
export async function runVideoExports(engine: Engine, jobs: ExportJob[], projectFor: (id: string) => Project,
    destination: ExportDestination, signal: AbortSignal,
    progress: (job: ExportJob, index: number, fraction: number) => void,
    completed: (job: ExportJob, filename: string) => void,
    encode: typeof exportVideo, observed?: (result: ExportResult) => void) {
    if (engine.exporting || engine.dragging || engine.drawingPath || engine.disposed) throw Error('请先结束当前编辑或导出操作');
    const original = { project: engine.project, time: engine.time, preview: engine.previewId,
        selected: engine.selected, point: engine.selectedPoint, monochrome: engine.monochrome };
    const total = jobs.reduce((sum, job) => sum + jobFrames(job), 0);
    let frames = 0, changedScene = false;
    try {
        for (const [index, job] of jobs.entries()) {
            signal.throwIfAborted();
            observed?.({ job, status: 'running' });
            try {
            progress(job, index, frames / total);
            const project = projectFor(job.sceneId);
            await engine.externalModels.prepare(project, signal);
            signal.throwIfAborted();
            changedScene = true;
            engine.previewId = 'program';
            engine.rebuild(project);
            try {
                const handle = await destination.open(job);
                signal.throwIfAborted();
                const blob = await encode(engine, job.options, signal,
                    p => progress(job, index, (frames + p * jobFrames(job)) / total), handle);
                // Streaming output is already finalized; record it even if cancellation arrives during save.
                if (blob) signal.throwIfAborted();
                const filename = await destination.save(job, blob);
                completed(job, filename);
                observed?.({ job, status: 'completed', filename });
            } catch (error) {
                await destination.discard?.().catch(() => {});
                throw error;
            }
            frames += jobFrames(job);
            } catch (error) {
                observed?.({ job, status: (error as Error).name === 'AbortError' ? 'cancelled' : 'failed', error: (error as Error).message });
                throw error;
            }
        }
    } finally {
        if (!engine.disposed) {
        engine.previewId = original.preview;
        engine.monochrome = original.monochrome;
        try {
            if (changedScene) engine.rebuild(original.project);
            engine.select(original.selected, original.point);
        } finally { engine.restorePreview(original.time); }
        }
    }
}
