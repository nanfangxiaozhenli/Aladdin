import { ALL_FORMATS, BlobSource, Input, BufferTarget, Output, WebMOutputFormat, CanvasSource } from "mediabunny";
import type { Engine } from "@/lib/canvas/director/core/engine";
import { exportVideo, type ExportOptions } from "@/lib/canvas/director/core/export";
import { ASPECTS, FRAME_RATES, getFrameCount, outputSize } from "@/lib/canvas/director/core/model";
import { createExportResults, retryExportJobs, runVideoExports } from "@/lib/canvas/director/core/exporting/batch";
import type { ExportJob } from "@/lib/canvas/director/core/exporting/plan";

export async function createDirectorColorVideoFixture() {
    const canvas = document.createElement("canvas"); canvas.width = 64; canvas.height = 64;
    const paint = canvas.getContext("2d")!;
    const target = new BufferTarget(), output = new Output({ format: new WebMOutputFormat(), target });
    const source = new CanvasSource(canvas, { codec: "vp9", bitrate: 1_000_000 });
    output.addVideoTrack(source, { frameRate: 24 }); await output.start();
    for (let frame = 0; frame < 24; frame++) { paint.fillStyle = frame < 12 ? "#ff3300" : "#0055ff"; paint.fillRect(0, 0, 64, 64); await source.add(frame / 24, 1 / 24); }
    source.close(); await output.finalize();
    return new File([target.buffer!], "original-colors.webm", { type: "video/webm" });
}

export async function directorVideoSmoke(engine: Engine) {
    const evidence: unknown[] = [];
    const inspect = async (blob: Blob | null, options: ExportOptions) => {
        if (!blob || blob.type !== `video/${options.format}`) throw Error("视频 MIME 不匹配");
        const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
        try {
            const track = await input.getPrimaryVideoTrack();
            if (!track) throw Error("视频轨道缺失");
            const { packetCount } = await track.computePacketStats();
            const duration = await input.computeDuration([track]);
            if (track.displayWidth !== options.width || track.displayHeight !== options.height || packetCount !== getFrameCount(options.start, options.end, options.fps) || Math.abs(duration - (options.end - options.start)) > 1 / options.fps + .01) throw Error("编码尺寸、帧数或时长不符合计划");
            return { ...options, packets: packetCount, duration, bytes: blob.size };
        } finally { input.dispose(); }
    };
    const defaults = { start: 0, end: .1, cameraId: "program", monochrome: false };
    // Every supported dimension is encoded; the complete Cartesian plan is covered by unit tests.
    for (const format of ["mp4", "webm"] as const) {
        for (const [index, fps] of FRAME_RATES.entries()) {
            const [width, height] = outputSize(ASPECTS[index % ASPECTS.length], [640, 1280, 1920][index % 3]);
            const options = { ...defaults, format, fps, width, height };
            evidence.push(await inspect(await exportVideo(engine, options, new AbortController().signal, () => {}), options));
            console.log("DIRECTOR_VIDEO_PROGRESS", `${format} ${width}x${height} ${fps}fps`);
        }
        engine.project.duration = 60;
        const long = { ...defaults, format, fps: 24, width: 640, height: 360, end: 60 };
        evidence.push(await inspect(await exportVideo(engine, long, new AbortController().signal, () => {}), long));
        console.log("DIRECTOR_VIDEO_PROGRESS", `${format} 60 seconds`);
    }
    const original = engine.project;
    const jobs: ExportJob[] = ["one", "two", "three"].map(sceneId => ({ sceneId, sceneName: sceneId, filename: sceneId + ".webm", options: { ...defaults, format: "webm", fps: 24, width: 640, height: 360, end: 1 } }));
    const results = createExportResults(jobs), completed: string[] = [];
    const aborter = new AbortController();
    const destination = { open: async () => undefined, save: async (job: ExportJob, blob: Blob | null) => { await inspect(blob, job.options); return job.filename; } };
    try {
        await runVideoExports(engine, jobs, () => structuredClone(original), destination, aborter.signal,
            (_job, index, fraction) => { if (index === 1 && fraction > 1 / 3) aborter.abort(); },
            job => completed.push(job.sceneId), exportVideo, result => { results[jobs.findIndex(job => job.sceneId === result.job.sceneId)] = result; });
        throw Error("批量取消未中止");
    } catch (error) { if ((error as Error).name !== "AbortError") throw error; }
    if (completed.join() !== "one" || results.map(result => result.status).join() !== "completed,cancelled,pending" || engine.project !== original || engine.exporting) throw Error("批量取消未保留完成项或恢复工作场景");
    await runVideoExports(engine, retryExportJobs(results, false), () => structuredClone(original), destination, new AbortController().signal, () => {}, job => completed.push(job.sceneId), exportVideo);
    if (completed.join() !== "one,two,three") throw Error("重试重复导出已完成项");
    return { encoded: evidence, batch: { completed, cancelledStatuses: results.map(result => result.status), originalSceneRestored: engine.project === original, idle: !engine.exporting } };
}
