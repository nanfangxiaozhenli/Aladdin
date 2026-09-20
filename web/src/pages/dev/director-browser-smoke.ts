import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import type { DirectorWorkbench } from '@/lib/canvas/director/core/workbench';
import { exportVideo } from '@/lib/canvas/director/core/export';

/** Runs inside the actual browser, including engines without WebDriver access. */
export async function directorBrowserSmoke(workbench: DirectorWorkbench) {
    const engine = workbench.getEngine();
    const results = [];
    for (const format of ['mp4', 'webm'] as const) {
        let blob: Blob | null;
        try {
            blob = await exportVideo(engine, {
                start: 0, end: .25, fps: 24, width: 320, height: 180,
                cameraId: 'program', format, monochrome: false,
            }, new AbortController().signal, () => {});
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (!message.includes('不能编码') || !message.includes('明确选择')) throw error;
            results.push({ format, status: 'unsupported', reason: message });
            continue;
        }
        if (!blob || blob.type !== `video/${format}` || !blob.size) throw Error(`${format}: 输出为空或类型错误`);
        const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
        try {
            const track = await input.getPrimaryVideoTrack();
            if (!track) throw Error(`${format}: 缺少视频轨道`);
            const packets = await track.computePacketStats();
            const duration = await input.computeDuration([track]);
            if (track.displayWidth !== 320 || track.displayHeight !== 180 || packets.packetCount !== 6 || Math.abs(duration - .25) > .05) {
                throw Error(`${format}: 编码尺寸、帧数或时长不符`);
            }
            results.push({ format, status: 'encoded', bytes: blob.size, width: track.displayWidth, height: track.displayHeight, packets: packets.packetCount, duration });
        } finally { input.dispose(); }
    }
    if (engine.exporting || engine.disposed) throw Error('编码检查后编辑器未恢复空闲');
    const image = engine.renderOutput(0, 320, 180, 'program').toDataURL('image/png');
    if (!image.startsWith('data:image/png') || workbench.getDocument().version !== 3) throw Error('构图或便携工程读取失败');
    engine.restorePreview(0);
    return { results, image: true, portableVersion: 3, directoryPicker: 'showDirectoryPicker' in window };
}
