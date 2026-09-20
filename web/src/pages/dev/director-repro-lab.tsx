import { useCallback, useEffect, useRef, useState } from 'react';
import { SCENE_TEMPLATES, createScene, type SceneTemplate } from '@/lib/canvas/director/core/scenes';
import { readSceneDocument } from '@/lib/canvas/director/core/scenes/sequence-project';
import type { DirectorWorkbench } from '@/lib/canvas/director/core/workbench';
import { scopeStatistics } from '@/lib/canvas/director/core/web-scope';
import { clip, entity, type Project } from '@/lib/canvas/director/core/model';

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

function standardPerformanceScene(): Project {
    const project = createScene('bedroom');
    project.name = '标准性能样本 · 60 秒'; project.duration = 60; project.aspect = '16:9'; project.fps = 30;
    const actors = project.entities.filter(item => item.kind === 'actor').slice(0, 4);
    const cameras = project.entities.filter(item => item.kind === 'camera').slice(0, 3);
    actors.forEach((actor, index) => { actor.position = [-3 + index * 2, 0, 0]; actor.path = null; actor.handBinding = null; actor.clips = [clip('walk', 0, 60)]; });
    const props = Array.from({ length: 50 }, (_, index) => entity('prop', index % 2 ? 'chair' : 'table', `标准道具 ${index + 1}`, [(index % 10 - 4.5) * 1.6, 0, (Math.floor(index / 10) - 2) * 2]));
    project.entities = [...actors, ...cameras, ...props]; project.room = { enabled: true, width: 20, depth: 16, height: 4 };
    project.cuts = cameras.map((camera, index) => ({ time: index * 20, cameraId: camera.id }));
    return project;
}

/** DEV-only real engine harness. Persistence and account acceptance belong to the canvas host. */
export default function DirectorReproLab() {
    const root = useRef<HTMLDivElement>(null);
    const instance = useRef<DirectorWorkbench | null>(null);
    const mounting = useRef<AbortController | null>(null);
    const alive = useRef(true);
    const queue = useRef(Promise.resolve());
    const [template, setTemplate] = useState<SceneTemplate>('blank');
    const [status, setStatus] = useState('选择模板开始真实 Web 引擎验收');
    const [results, setResults] = useState<unknown[]>([]);
    const [checkingBrowser, setCheckingBrowser] = useState(false);
    const close = useCallback(() => {
        mounting.current?.abort(); instance.current?.dispose(); instance.current = null;
        if (alive.current) setStatus('已关闭 · ' + JSON.stringify(scopeStatistics()));
    }, []);
    const open = useCallback((id: SceneTemplate | 'standard', scope = 'dev-director-core-lab') => {
        close();
        const controller = new AbortController(); mounting.current = controller;
        const task = queue.current.then(async () => {
            if (controller.signal.aborted || !root.current) return;
            const started = performance.now();
            setStatus(`正在挂载 ${id}`);
            const { mountDirectorDesk } = await import('@/lib/canvas/director/core/workbench');
            controller.signal.throwIfAborted();
            const handle = await mountDirectorDesk(root.current, {
                document: readSceneDocument(id === 'standard' ? standardPerformanceScene() : createScene(id)), scope, canvasId: 'dev', documentId: id,
                signal: controller.signal,
                onChange() {}, onError(error) { if (alive.current) setStatus(error.message); },
            });
            if (controller.signal.aborted || !alive.current) { handle.dispose(); return; }
            instance.current = handle;
            await nextFrame(); await nextFrame();
            setStatus(`${id} 可编辑 · ${(performance.now() - started).toFixed(0)} ms`);
        });
        queue.current = task.catch(error => { if (alive.current && error.name !== 'AbortError') setStatus(error.message); });
        return task;
    }, [close]);
    const inspect = useCallback(() => {
        const engine = instance.current?.getEngine();
        return { ...scopeStatistics(), sceneId: instance.current?.getSceneId(), objects: engine?.project.entities.length,
            canvases: root.current?.shadowRoot?.querySelectorAll('canvas').length ?? 0,
            geometries: engine ? engine.editorRenderer.info.memory.geometries + engine.shotRenderer.info.memory.geometries : 0,
            textures: engine ? engine.editorRenderer.info.memory.textures + engine.shotRenderer.info.memory.textures : 0,
            browser: navigator.userAgent, dpr: devicePixelRatio, width: innerWidth, height: innerHeight };
    }, []);
    const stress = useCallback(async (count = 20, id: SceneTemplate = 'blank') => {
        const evidence = [];
        for (let i = 0; i < count; i++) {
            await open(id);
            if (!instance.current) throw Error('实验室挂载中断');
            const mounted = inspect(); close(); await nextFrame();
            const released = inspect();
            if (released.mounted || released.canvases || released.frames || released.timers) throw Error('关闭后仍有工作台资源');
            evidence.push({ cycle: i + 1, mounted, released });
        }
        if (alive.current) { setResults(evidence); setStatus(`${count} 次真实引擎挂载/销毁完成`); }
        return evidence;
    }, [open, close, inspect]);
    const checkBrowser = async () => {
        if (checkingBrowser) return;
        setCheckingBrowser(true); setResults([]);
        const report: Record<string, unknown> = { startedAt: new Date().toISOString(), browser: navigator.userAgent };
        try {
            await open('bedroom');
            if (!instance.current || !root.current?.shadowRoot) throw Error('实验室挂载中断');
            report.mounted = inspect();
            report.editing = await (await import('./director-editing-smoke')).directorEditingSmoke(instance.current, root.current.shadowRoot);
            report.capabilities = await (await import('./director-browser-smoke')).directorBrowserSmoke(instance.current);
            close(); await nextFrame();
            const released = inspect(); report.released = released;
            if (released.mounted || released.frames || released.timers || released.listeners || released.canvases) throw Error('关闭后仍有会话资源');
            report.passed = true; setStatus('浏览器能力验收通过 · 详见证据与范围');
        } catch (error) {
            report.passed = false; report.error = error instanceof Error ? error.message : String(error);
            close(); setStatus(`浏览器能力验收失败：${report.error}`);
        } finally {
            report.finishedAt = new Date().toISOString();
            if (alive.current) { setResults([report]); setCheckingBrowser(false); }
        }
    };
    useEffect(() => {
        alive.current = true;
        const api = { open, close, inspect, stress, templates: SCENE_TEMPLATES,
            getWorkbench: () => instance.current,
            async modelSmoke() { return (await import('./director-model-smoke')).directorModelSmoke(); },
            async videoMatrix() { await open('blank'); return (await import('./director-video-smoke')).directorVideoSmoke(instance.current!.getEngine()); },
            async editingSmoke() { await open('bedroom'); return (await import('./director-editing-smoke')).directorEditingSmoke(instance.current!, root.current!.shadowRoot!); },
            async performance(durationMs = 30 * 60 * 1000) {
                await open('standard');
                const engine = instance.current!.getEngine(), shadow = root.current!.shadowRoot!;
                const gl = engine.editorRenderer.getContext(), debug = gl.getExtension('WEBGL_debug_renderer_info');
                const environment = { ...inspect(), renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR), duration: engine.project.duration, props: engine.project.entities.filter(item => item.kind === 'prop').length, actors: engine.project.entities.filter(item => item.kind === 'actor').length, cameras: engine.project.entities.filter(item => item.kind === 'camera').length };
                const button = (action: string) => shadow.querySelector<HTMLButtonElement>(`[data-act="${action}"]`)!.click();
                button('loop'); button('play');
                const frames: number[] = [], edits: number[] = [], samples: unknown[] = [];
                const started = performance.now(); let previous = started, lastEdit = started, lastSample = started, editCount = 0;
                while (performance.now() - started < durationMs) {
                    await nextFrame(); const now = performance.now(); frames.push(now - previous); previous = now;
                    if (!instance.current || engine.disposed) throw Error('长时间验证中工作台被关闭');
                    if (now - lastEdit > 2000) {
                        lastEdit = now;
                        const input = shadow.querySelector<HTMLInputElement>('[data-field="pos.0"]');
                        if (!input) throw Error('标准样本缺少参数编辑入口');
                        const before = performance.now(); input.value = String(-3 + (editCount++ % 2 ? .1 : 0));
                        input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
                        button('play'); await nextFrame(); edits.push(performance.now() - before);
                    }
                    if (now - lastSample > 60000) { lastSample = now; samples.push({ elapsed: Math.round(now - started), ...inspect() }); console.info('DIRECTOR_PERF_PROGRESS', Math.round((now - started) / 60000)); }
                }
                button('play');
                const percentile = (values: number[], q: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))];
                return { environment, elapsedMs: performance.now() - started, frames: frames.length, edits: edits.length, medianFps: 1000 / percentile(frames, .5), frameP95Ms: percentile(frames, .95), editP95Ms: percentile(edits, .95), samples, final: inspect() };
            },
            async templatesSmoke() {
                const evidence = [];
                for (const item of SCENE_TEMPLATES) {
                    await open(item.id);
                    const handle = instance.current;
                    if (!handle) throw Error('实验室挂载中断');
                    const engine = handle.getEngine();
                    for (const time of [0, engine.project.duration / 2, engine.project.duration]) { engine.sample(time); engine.render(true); }
                    readSceneDocument(handle.getDocument());
                    evidence.push({ template: item.id, ...inspect() });
                    close();
                }
                setResults(evidence); setStatus(`${evidence.length} 个模板已挂载、采样并校验工程`);
                return evidence;
            },
            async encodeSmoke() {
                await open('bedroom');
                const handle = instance.current;
                if (!handle) throw Error('实验室挂载中断');
                const engine = handle.getEngine();
                const { exportVideo } = await import('@/lib/canvas/director/core/export');
                const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
                const base = { start: 0, end: 1, fps: 24, width: 640, height: 360, cameraId: 'program', monochrome: false } as const;
                const inspectBlob = async (blob: Blob, format: 'mp4' | 'webm') => {
                    if (blob.type !== (format === 'mp4' ? 'video/mp4' : 'video/webm') || blob.size < 1000) throw Error(`${format} 输出类型或大小无效`);
                    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
                    try {
                        const track = await input.getPrimaryVideoTrack();
                        if (!track) throw Error(`${format} 缺少视频轨道`);
                        const packets = await track.computePacketStats();
                        const duration = await input.computeDuration([track]);
                        return { mime: blob.type, bytes: blob.size, width: track.displayWidth, height: track.displayHeight, duration, packets: packets.packetCount };
                    } finally { input.dispose(); }
                };
                const output: Record<string, unknown> = {};
                for (const format of ['mp4', 'webm'] as const) {
                    const blob = await exportVideo(engine, { ...base, format }, new AbortController().signal, () => {});
                    output[format] = await inspectBlob(blob!, format);
                }
                let progressSeen = false;
                const controller = new AbortController();
                await (async () => {
                    try {
                        await exportVideo(engine, { ...base, format: 'webm' }, controller.signal, progress => { if (progress > 0) { progressSeen = true; controller.abort(); } });
                        throw Error('取消导出未抛出 AbortError');
                    } catch (error) {
                        if ((error as Error).name !== 'AbortError' || !progressSeen) throw error;
                    }
                })();
                if (engine.exporting || engine.disposed) throw Error('取消导出后引擎未恢复');
                const actor = engine.project.entities.find(item => item.kind === 'actor');
                if (!actor) throw Error('编码样本缺少人物');
                const oldLabels = engine.project.referenceLabels, oldSelected = engine.selected;
                engine.project.referenceLabels = false; engine.select(actor.id); const withoutHelper = engine.renderOutput(0, 640, 360, 'program').toDataURL('image/png');
                engine.project.referenceLabels = true; const withLabels = engine.renderOutput(0, 640, 360, 'program').toDataURL('image/png');
                engine.project.referenceLabels = false; engine.select(''); const deselected = engine.renderOutput(0, 640, 360, 'program').toDataURL('image/png');
                engine.project.referenceLabels = oldLabels; engine.select(oldSelected); engine.restorePreview(engine.time);
                output.visual = { labelsChangePixels: withLabels !== withoutHelper, selectionDoesNotChangeOutput: withoutHelper === deselected };
                if (withLabels === withoutHelper || withoutHelper !== deselected) throw Error('视频取景标签或选择辅助线污染输出');
                setStatus('真实 MP4/WebM 编码、取消和取景输出验收完成');
                setResults([output]);
                return output;
            },
        };
        Object.assign(window, { __directorWebLab: api });
        return () => { alive.current = false; close(); delete (window as unknown as Record<string, unknown>).__directorWebLab; };
    }, [open, close, inspect, stress]);
    return <div style={{ height: '100dvh', display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)', background: 'var(--bg)', color: 'var(--fg)' }}>
        <header style={{ padding: 8, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <strong>导演台 Web 验收实验室（仅开发）</strong>
            <select aria-label="模板" value={template} onChange={event => setTemplate(event.target.value as SceneTemplate)}>
                {SCENE_TEMPLATES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <button data-testid="open-workbench" disabled={checkingBrowser} onClick={() => void open(template)}>打开模板</button>
            <button data-testid="close-workbench" onClick={close}>关闭导演台</button>
            <button data-testid="stress-workbench" disabled={checkingBrowser} onClick={() => void stress(20, template).catch(error => setStatus(error.message))}>开关 20 次</button>
            <button data-testid="browser-smoke" disabled={checkingBrowser} onClick={() => void checkBrowser()}>{checkingBrowser ? '正在验收浏览器' : '浏览器能力验收'}</button>
            <output data-testid="lab-status" aria-live="polite">{status}</output>
            <details><summary>证据与范围</summary><p>使用真实核心；不模拟影策服务器保存、账号权限或输出回写。通过模板采样不能替代全部交互和性能验收。</p><pre data-testid="lab-results">{JSON.stringify(results, null, 2)}</pre></details>
        </header>
        <div ref={root} data-testid="director-core-root" style={{ minHeight: 0, overflow: 'hidden' }} />
    </div>;
}
