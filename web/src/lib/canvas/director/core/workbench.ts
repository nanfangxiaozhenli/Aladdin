import { setSelectedEntities, playbackRange } from './editor/timeline-selection';
import { mountApplicationMenu } from './ui/application-menu';
import { mountSettings } from './ui/settings-panel';
import { bindLiveFields } from './ui/live-fields';
import { selectClip } from './ui/clip-controls';
import { captureStructureEdits, syncStructureLinks } from './building/structure-links';
import { syncFloorElevations } from './building/floors';
import { editBoundTransform } from './animation/hand-binding';
import { isAnimalAsset } from './asset-catalog';
import { recordPositionKey } from './editor/position-keys';
import * as T from 'three';
import { extendTimelineView } from './ui/timeline-zoom';
import { assertLockedEntitiesUnchanged } from './editor/invariants';
import { freezeCamera } from './editor/camera-editing';
import { bindNavigation } from './editor/navigation';
import { mountModelControl } from './ui/model-control';
import { bindResizableLayout } from './ui/resizable-layout';
import { createScene, type SceneTemplate } from './scenes';
import { createEditingTools } from './editor/operations';
import { Engine } from './engine';
import type { Action, Entity, Project, Vec3 } from './model';
import { assertProject, clone } from './model';
import { SceneWorkspace } from './scenes/scene-workspace';
import { readSceneDocument, projectForScene, type SceneDocument } from './scenes/sequence-project';
import type { SceneContext } from './scenes/sequence-session';
import { prepareDocumentModels } from './scenes/document-models';
import { renderSceneSwitcher } from './ui/scene-sequence-panel';
import { cameraMonitor } from './ui/camera-monitor';
import { entityPosition, shiftPath } from './timeline';
import { createCommands } from './ui/commands';
import type { AppContext } from './app-context';
import { createDialogs } from './ui/dialogs';
import { bindEvents } from './ui/events';
import { createInspector } from './ui/inspector';
import { mountLayout } from './ui/layout';
import { createSidebar } from './ui/sidebar';
import { createTimeline } from './ui/timeline';
import { createVideoPanel } from './ui/video-panel';
import { $, escape, icon } from './ui/common';
import { document, window, enterWebScope, onScopeDispose, requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout } from './web-scope';
import { styles } from './styles';
import { editorPreferences } from './editor/preferences';
import { libraryPreferences } from './assets/library-preferences';
import { outputSize } from './model';
import type { ExportOptions } from './export';

export interface DirectorOutput {
    blob: Blob; kind: 'image' | 'video'; sceneId: string; cameraId: string;
    start: number; end: number; width: number; height: number;
    mimeType: string; duration?: number; prompt?: string; sessionToken?: unknown;
}
export interface DirectorWorkbenchOptions {
    document: SceneDocument; scope: string; canvasId: string; documentId: string;
    signal?: AbortSignal;
    onChange(document: SceneDocument): void;
    onError(error: Error): void;
    onSceneChange?(sceneId: string): void;
    /** Confirm binding impact; defer binding changes until the document save transaction. */
    onBeforeDeleteScene?(sceneId: string): Promise<boolean>;
    onSave?(): Promise<boolean>;
    onOutput?(output: DirectorOutput): Promise<void>;
    onOutputStart?(): unknown;
    onImport?(file: File): Promise<SceneDocument | null>;
}
export interface DirectorWorkbench {
    dispose(): void;
    getDocument(): SceneDocument;
    getEngine(): Engine;
    getSceneId(): string;
    hasPendingEdit(): boolean;
    snapshot(): Promise<void>;
    exportVideo(options: ExportOptions, signal: AbortSignal, progress?: (value: number) => void): Promise<Blob>;
    switchScene(sceneId: string): void;
}

export async function mountDirectorDesk(root: HTMLElement, options: DirectorWorkbenchOptions): Promise<DirectorWorkbench> {
    options.signal?.throwIfAborted();
    const shadow = root.shadowRoot ?? root.attachShadow({ mode: 'open' });
    const style = globalThis.document.createElement('style');
    style.textContent = styles + '\n:host{display:block;width:100%;height:100%;min-height:0}#app{height:100%;width:100%}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}';
    const app = globalThis.document.createElement('div'); app.id = 'app'; app.tabIndex = -1;
    const leave = enterWebScope(shadow, app, options.scope);
    shadow.replaceChildren(style, app);
    const scopeEvents = new AbortController();
    onScopeDispose(() => scopeEvents.abort());
    root.setAttribute('data-canvas-no-zoom', '');
    root.setAttribute('data-canvas-wheel-scroll', '');
    for (const type of ['keydown', 'keyup', 'wheel', 'pointerdown', 'pointerup', 'dblclick']) {
        shadow.addEventListener(type, event => event.stopPropagation(), { signal: scopeEvents.signal });
    }
    const syncTheme = () => { root.dataset.theme = globalThis.document.documentElement.classList.contains('dark') ? 'dark' : 'light'; };
    syncTheme();
    const themeObserver = new MutationObserver(syncTheme);
    themeObserver.observe(globalThis.document.documentElement, { attributes: true, attributeFilter: ['class'] });
    let disposed = false, viewOnly = false, frameId = 0;
    let mountedEngine: Engine | undefined;
    try {
    editorPreferences.reload(); libraryPreferences.reload(); selectClip(null);
let project = projectForScene(options.document), selected = project.entities[0].id, inspectorTab = 'base', sidebarTab = 'scene', assetFilter = '全部', query = '';
let time = 0, playing = false, loop = false, mode = 'split', preview = 'program', revision = 0, dirty = false, busy = false;
let inspectorRenderedFor = '';
let draft: {
    id: string;
} | null = null;
const history = new SceneWorkspace(project, () => ({ time, selected, preview }));
let inspectorSeekTimer: ReturnType<typeof setTimeout> | undefined;
let aborter: AbortController | null = null;
let transformError: Error | undefined;
project = history.reset(options.document);
mountLayout(project);
$('#timeline-to-ai').remove();
$('#creation-mode').title = '搭景模式';
const engine = new Engine(project, $('#stage-canvas'), $('#shot-canvas'), {
    select: selectEntity, point: i => { engine.select(selected, i); inspectorTab = 'path'; renderInspector(); }, ground: addGroundPoint,
    transformStart: () => { transformError=undefined; playing = false; history.begin(project); const e = current(); if (e?.camera && e.camera.mode !== 'free') freezeCamera(engine, e); },
    transform: (p, r, s) => {
        const e = current();
        if (!e || transformError)
            return;
        const beforeTransform = captureStructureEdits(project);
        if (e.handBinding && engine.gizmo.getMode() !== 'scale') {
            editBoundTransform(e, engine.handFrame(e.handBinding), engine.gizmo.getMode() === 'translate' ? p : undefined, engine.gizmo.getMode() === 'rotate' ? r : undefined);
        }
        else if (!e.structureLink && engine.positionKeying && engine.gizmo.getMode() === 'translate') {
            try { recordPositionKey(e,time,p,project.fps); extendDuration(); } catch(error) {transformError=error as Error;engine.syncProxy();return;}
            engine.proxy.position.fromArray(p);
        }
        else if (engine.selectedPoint >= 0 && e.path)
            e.path.points[engine.selectedPoint].position = p;
        else if (engine.gizmo.getMode() === 'translate') {
            const snapped = engine.snapObjectPosition(e.id, p, engine.gizmo.axis ?? 'XYZ');
            shiftPath(e, new T.Vector3(...snapped).sub(entityPosition(e, time)));
            engine.proxy.position.fromArray(snapped);
        }
        else if (engine.gizmo.getMode() === 'rotate')
            e.rotation = r;
        else {
            e.scale = s.map(v => Math.max(.05, v)) as Vec3;
        }
        try { syncStructureLinks(project, beforeTransform); } catch (error) { transformError = error as Error; return; }
        engine.sample(time);
        engine.refreshHelpers();
    }, transformEnd: (cancel=false) => {
        try {
            if(cancel || transformError)throw transformError ?? new Error('已取消拖动');
            assertLockedEntitiesUnchanged(history.pending!,project);assertProject(project);
            history.commit(project);changed(false);
        }catch(error){
            project=history.rollback()??project;selected=history.restoredSelection??selected;
            engine.selected=selected;engine.rebuild(project);renderPanels();
            if(!cancel)toast((error as Error).message,true);
        }
        transformError=undefined;
    },
});
mountedEngine = engine;
function current() { return project.entities.find(e => e.id === selected); }
function toast(message: string, error = false) { if (disposed) return; if (error) options.onError(new Error(message)); const el = document.createElement('div'); el.className = 'toast' + (error ? ' error' : ''); el.textContent = message; $('#toasts').append(el); while ($('#toasts').children.length > 3) $('#toasts').firstElementChild!.remove(); setTimeout(() => el.remove(), 5000); }
function changed(rebuild = true) { if (!viewOnly) { revision++; dirty = true; } time = Math.max(0, time); if (!current()) selected = project.entities.find(e => e.kind === 'actor')?.id ?? project.entities[0].id; engine.selected = selected; $('#save-status').textContent = '更改待保存'; if (rebuild)
    engine.rebuild(project);
else {
    engine.project = project;
    engine.sample(time);
    engine.refreshHelpers();
} engine.select(selected, engine.selectedPoint); renderPanels(); engine.externalModels.retain([project, ...history.undoStack, ...history.redoStack]); if (!disposed && !viewOnly) options.onChange(history.document()); }
function change(fn: () => void, rebuild = true): boolean { if (disposed || busy)
    return false; if (draft || history.pending) { toast('请先完成或取消当前绘制／拖动操作'); return false; } playing = false; const original = project; history.begin(project); try {
    fn();
    if (project === original) { syncFloorElevations(project, history.pending!); syncStructureLinks(project, history.pending!); }
    if (project === original) assertLockedEntitiesUnchanged(history.pending!, project);
    assertProject(project);
    engine.externalModels.assertReady(project);
    history.commit(project);
    changed(rebuild);
    return true;
}
catch (error) {
    project = history.rollback() ?? project;
    selected = history.restoredSelection || selected;
    engine.selected = selected;
    engine.rebuild(project);
    renderPanels();
    selectClip(null);
    toast((error as Error).message, true);
    return false;
} }
function extendDuration() { for (const e of project.entities) {
    project.duration = Math.max(project.duration, ...e.clips.map(c => c.end), ...(e.path?.sections?.map(s => s.end) ?? e.path?.points.map(p => p.time) ?? []), ...e.poseKeys.map(k => k.time), ...(e.camera?.targetPath?.points.map(p => p.time) ?? []));
} }
function selectEntity(id: string, preserveTimelineSelection = false) { if(!preserveTimelineSelection)setSelectedEntities([id]); if (draft)
    finishPath(); selected = id; const e = current(); if (!e)
    return; if (e.light) inspectorTab = 'light';
else if (e.kind === 'camera')
    inspectorTab = 'camera';
else if (!['base', 'path', 'actions', 'pose', 'structure'].includes(inspectorTab) || e.kind === 'prop' && ['actions', 'pose'].includes(inspectorTab))
    inspectorTab = 'base'; engine.select(id); renderPanels(); }
function renderPanels() {
    if (disposed) return;
    $('#project-name').textContent = project.name;

    renderSceneSwitcher(uiContext);
    $('#aspect').value = project.aspect;
    document.querySelectorAll<HTMLElement>('[data-creation-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.creationMode === (project.creationMode ?? 'full'))));
    $<HTMLInputElement>('#reference-labels').checked = project.referenceLabels ?? false;
    $('#fps').value = String(project.fps);
    $('#duration').value = String(project.duration);
    $('#duration-label').textContent = `${project.duration.toFixed(1)} s`;
    $('#room-badge').textContent = project.room.enabled ? `${project.room.width} × ${project.room.depth} m / 层高 ${project.room.height} m` : '室外 / 自由搭建 · 1 格 = 1 米';
    const animalCount = project.entities.filter(e => isAnimalAsset(e.asset)).length;
    $('#scene-status').textContent = `${project.entities.filter(e => e.kind === 'actor' && !isAnimalAsset(e.asset)).length} 人${animalCount ? ` · ${animalCount} 只动物` : ''} · ${project.entities.filter(e => e.kind === 'camera').length} 台摄影机 · ${project.entities.filter(e => e.kind === 'prop').length} 件道具`;
    $('#selection-status').textContent = current() ? `已选：${current()!.name}` : '请选择人物、道具或摄影机';
    renderSidebar();
    renderInspector();
    renderTimeline();
    renderCameras();
    updateTimeUI();
}
function renderCameras() {
    const cameras = project.entities.filter(e => e.kind === 'camera');
    if (preview !== 'program' && !cameras.some(c => c.id === preview))
        preview = 'program';
    engine.previewId = preview;
    $('#camera-buttons').innerHTML = cameraMonitor(cameras, preview);
    document.querySelector<HTMLButtonElement>('[data-act="insert-cut"]')!.disabled = preview === 'program';
}
function timeCode(t: number) { const frames = Math.round(t * project.fps), f = frames % project.fps, s = Math.floor(frames / project.fps); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, f].map(x => String(x).padStart(2, '0')).join(':'); }
function updateTimeUI() {
    if (disposed) return;
    $('#timecode').textContent = timeCode(time);
    $('#shot-time').textContent = timeCode(time);
    $('#timeline-content').style.setProperty('--timeline-playhead', String(time));
    const play = $<HTMLButtonElement>('[data-act="play"]');
    const range = playbackRange(project), ranged = range.start > 0 || range.end < project.duration;
    play.title = ranged ? `播放选中范围 ${range.start.toFixed(2)}–${range.end.toFixed(2)} 秒 / 暂停 Space` : '播放 / 暂停 Space；Ctrl 拖时间尺可选择播放范围';
    const loopButton = $<HTMLButtonElement>('[data-act="loop"]');
    loopButton.textContent = ranged ? '范围循环' : '整场循环';
    loopButton.setAttribute('aria-pressed', String(loop));
    const label = playing ? '暂停' : '播放';
    // Preserve the pointer target between press and release, including a slow click.
    if (play.getAttribute('aria-label') !== label) {
        play.innerHTML = icon(playing ? 'pause' : 'play');
        play.setAttribute('aria-label', label);
    }
}
const labelNodes = new Map<string, HTMLButtonElement>();
const frameFields = new Map(['object-snap-status','shot-name','shot-lens','shot-warning'].map(id => [id,$('#'+id)]));
function frameText(id: string, value: string) { const node=frameFields.get(id)!; if(node.textContent!==value)node.textContent=value; }
engine.onFrame = () => {
    frameText('object-snap-status', engine.objectSnapEnabled && engine.objectSnapTarget ? `已吸附：${engine.objectSnapTarget}` : '');
    const camera = engine.cameraEntity();
    frameText('shot-name', camera.name + (preview === 'program' ? ' · 成片' : ''));
    frameText('shot-lens', `${camera.camera!.focal} mm · ${project.aspect}`);
    const p = engine.getShotCamera().position, r = project.room;
    const outside = r.enabled && (Math.abs(p.x) > r.width / 2 || Math.abs(p.z) > r.depth / 2 || p.y > r.height || p.y < 0);
    const hiddenObjects = camera.camera!.hiddenEntityIds?.length ?? 0;
    frameText('shot-warning', hiddenObjects ? `本机位隐藏 ${hiddenObjects} 个对象${camera.camera!.hideWalls.length ? `、${camera.camera!.hideWalls.length} 面房间墙体` : ''}` : outside && !camera.camera!.hideWalls.length ? '机位在房间外 · 墙体保留' : camera.camera!.hideWalls.length ? `已移除 ${camera.camera!.hideWalls.length} 面拍摄墙体` : '同场景真实取景');
    if (mode === 'shot') return;
    const labels = engine.getProjectedLabels(), ids = new Set(labels.map(l => l.id));
    for (const [id, node] of labelNodes)
        if (!ids.has(id)) {
            node.remove();
            labelNodes.delete(id);
        }
    for (const l of labels) {
        let node = labelNodes.get(l.id);
        if (!node) {
            node = document.createElement('button');
            node.dataset.select = l.id;
            $('#object-labels').append(node);
            labelNodes.set(l.id, node);
        }
        const className='object-label' + (l.id === selected ? ' active' : '');
        if(node.className!==className)node.className=className;
        if(node.style.left!==l.x+'px')node.style.left=l.x+'px';
        if(node.style.top!==l.y+'px')node.style.top=l.y+'px';
        if(node.hidden===l.visible)node.hidden=!l.visible;
        if (node.dataset.name !== l.name || node.dataset.color !== l.color) {
            node.innerHTML = `<i style="background:${l.color}"></i>${escape(l.name)}`;
            node.dataset.name = l.name;
            node.dataset.color = l.color;
        }
    }
};
function seek(t: number, deferSample = false) { if (busy)
    return; time = Math.max(0, Number.isFinite(t) ? t : 0); extendTimelineView(uiContext, time); if(!deferSample)engine.sample(time); updateTimeUI();
    clearTimeout(inspectorSeekTimer);
    inspectorSeekTimer = setTimeout(() => { if (!draft && !busy && !engine.dragging && !document.activeElement?.closest('#inspector-content input,#inspector-content select,#timeline-curves')) renderInspector(); }, 80);
}
function setView(value: string) { if (!['stage', 'split', 'shot'].includes(value)) return; mode = value; $('#viewports').className = 'viewports ' + value; document.querySelectorAll('.view-modes button[data-view]').forEach(el => el.classList.toggle('active', (el as HTMLElement).dataset.view === value)); engine.requestResize(); }
async function saveProject() {
    if (busy || history.pending || draft) { toast('请先完成当前操作'); return false; }
    if (!options.onSave) { toast('请使用影策工程保存入口'); return false; }
    const savingRevision = revision;
    const saved = await options.onSave();
    if (saved && !disposed && revision === savingRevision) { dirty = false; $('#save-status').textContent = '工程已保存'; }
    return saved;
}
function applyDocument(document: SceneDocument, context: SceneContext, label: string, resetViews = false) {
    if (disposed) throw new DOMException('导演台已关闭', 'AbortError');
    if (draft || history.pending || engine.exporting) throw Error('请先完成当前编辑或导出');
    for (const scene of document.scenes) engine.externalModels.assertReady(projectForScene(document, scene.id));
    project = history.replace(document, context, label, resetViews);
    restoreSceneView();
}
function switchScene(id: string, context: SceneContext) {
    if (disposed || busy) throw Error('请先完成当前编辑或导出');
    if (draft || history.pending || engine.exporting) throw Error('请先完成当前编辑或导出');
    engine.externalModels.assertReady(history.projectFor(id));
    project = history.switchScene(id, context);
    viewOnly = true;
    try { restoreSceneView(); } finally { viewOnly = false; }
    options.onSceneChange?.(id);
}
function restoreSceneView() {
    const view = history.restoredView!; time = view.time; selected = view.selected; preview = view.preview;
    playing = false; selectClip(null); engine.selectedPoint = -1; inspectorTab = 'base';
    changed(); extendTimelineView(uiContext, time); $('#timeline-center').click();
}
function createNew(template: SceneTemplate = 'bedroom') {
    if (draft) cancelPath();
    closeModal();
    try {
        applyDocument(readSceneDocument(createScene(template)), history.context, '新建工程', true);
        sidebarTab = 'scene'; query = ''; engine.viewHome(); setView('split'); renderPanels();
        toast('已新建' + project.name + '；可撤销返回上个项目');
    } catch (error) { toast((error as Error).message, true); }
}
let previousFrame = performance.now(), lastUI = 0;
function frame(now: number) { const delta = Math.min((now - previousFrame) / 1000, .1); previousFrame = now; if (!busy && !engine.exporting) {
    if (playing) {
        const range = playbackRange(project);
        time += delta;
        if (time >= range.end) {
            if (loop)
                time = range.start + (time - range.start) % (range.end - range.start);
            else {
                time = range.end;
                playing = false;
            }
        }
    }
    navigation.update(delta);
    if (playing || time !== engine.time || history.pending || draft || engine.dragging) engine.sample(time);
    engine.render(false);
    if (now - lastUI > 50) {
        updateTimeUI();
        lastUI = now;
    }
} frameId = requestAnimationFrame(frame); }
const uiContext: AppContext = {
    get closed() { return disposed; }, outputStart: options.onOutputStart,
    beforeDeleteScene: options.onBeforeDeleteScene,
    publishOutput: options.onOutput, importDocument: options.onImport,
    get project() { return project; }, set project(value) { project = value; },
    get selected() { return selected; }, set selected(value) { selected = value; },
    get inspectorTab() { return inspectorTab; }, set inspectorTab(value) { inspectorTab = value; },
    get sidebarTab() { return sidebarTab; }, set sidebarTab(value) { sidebarTab = value; },
    get assetFilter() { return assetFilter; }, set assetFilter(value) { assetFilter = value; },
    get query() { return query; }, set query(value) { query = value; },
    get time() { return time; }, set time(value) { time = value; },
    get playing() { return playing; }, set playing(value) { playing = value; },
    get loop() { return loop; }, set loop(value) { loop = value; },
    get mode() { return mode; }, set mode(value) { mode = value; },
    get preview() { return preview; }, set preview(value) { preview = value; },
    get dirty() { return dirty; }, set dirty(value) { dirty = value; },
    get revision() { return revision; },
    get busy() { return busy; }, set busy(value) { busy = value; },
    get draft() { return draft; }, set draft(value) { draft = value; },
    get aborter() { return aborter; }, set aborter(value) { aborter = value; },
    get engine() { return engine; }, history, scenes: history, applyDocument, switchScene, current, toast, change, changed, extendDuration, selectEntity, renderPanels, renderSidebar, renderInspector, renderTimeline, renderCameras, updateTimeUI, seek, saveProject, showModal, closeModal, projectDialog, roomDialog, sceneDialog, createNew, makeCamera, startPath, finishPath, cancelPath, replaceAction, deleteDialog, deleteEntity, seatDialog, seatApply, snapshot, exportDialog, startExport, helpDialog, updateExportSummary, setView, addAsset, addGroundPoint, retimePath, applyField, applyMotion, applyFraming, act
};
const editingTools = createEditingTools(uiContext);
window.addEventListener('blur', () => { if (draft) cancelPath(); });
bindEvents(uiContext);
const navigation = bindNavigation(uiContext);
mountModelControl(uiContext);
bindResizableLayout();
const sidebarUI = createSidebar(uiContext);
const inspectorUI = createInspector(uiContext);
const timelineUI = createTimeline(uiContext);
const dialogsUI = createDialogs(uiContext);
const videopanelUI = createVideoPanel(uiContext);
const commandsUI = createCommands(uiContext, inspectorUI);
mountSettings(uiContext);
bindLiveFields(uiContext, editingTools.mutateField);
mountApplicationMenu();
renderPanels();
await prepareDocumentModels(engine.externalModels, options.document);
options.signal?.throwIfAborted();
engine.rebuild(project);
engine.select(selected);
frameId = requestAnimationFrame(frame);
function renderSidebar() { sidebarUI.renderSidebar(); }
function renderInspector() { clearTimeout(inspectorSeekTimer); const key = selected + ':' + inspectorTab; const scroll = key === inspectorRenderedFor ? $('#inspector-content').scrollTop : 0; inspectorUI.renderInspector(); inspectorRenderedFor = key; $('#inspector-content').scrollTop = scroll; }
function renderTimeline() { timelineUI.renderTimeline(); }
function showModal(title: string, body: string, footer = '') { if (!disposed) dialogsUI.showModal(title, body, footer); }
function closeModal() { if (!disposed) dialogsUI.closeModal(); }
function sceneDialog() { dialogsUI.sceneDialog(); }
function projectDialog() { dialogsUI.projectDialog(); }
function roomDialog() { dialogsUI.roomDialog(); }
function deleteDialog(e: Entity) { dialogsUI.deleteDialog(e); }
function seatDialog() { dialogsUI.seatDialog(); }
function helpDialog() { dialogsUI.helpDialog(); }
async function snapshot() { await videopanelUI.snapshot(); }
function exportDialog() { videopanelUI.exportDialog(); }
function updateExportSummary() { videopanelUI.updateExportSummary(); }
async function startExport(retry?: 'failed' | 'remaining') { await videopanelUI.startExport(retry); }
async function act(action: string, el: HTMLElement) { if (disposed) return; try { await commandsUI.act(action, el); } catch (error) { toast((error as Error).message, true); } }
function addAsset(id: string, position?: Vec3) { editingTools.addAsset(id, position); }
function makeCamera(fromView = false) { editingTools.makeCamera(fromView); }
function startPath() { editingTools.startPath(); }
function addGroundPoint(position: Vec3) { editingTools.addGroundPoint(position); }
function finishPath() { editingTools.finishPath(); }
function cancelPath() { editingTools.cancelPath(); }
function replaceAction(e: Entity, action: Action, start: number, end: number) { editingTools.replaceAction(e, action, start, end); }
function retimePath(e: Entity, start: number, end: number) { editingTools.retimePath(e, start, end); }
function applyField(key: string, value: string) { editingTools.applyField(key, value); }
function deleteEntity(id: string, replacement?: string) { editingTools.deleteEntity(id, replacement); }
function seatApply() { editingTools.seatApply(); }
function applyMotion(name: string) { editingTools.applyMotion(name); }
function applyFraming(name: string) { editingTools.applyFraming(name); }
return {
    getDocument: () => history.document(), getEngine: () => engine,
    getSceneId: () => history.context.sceneId,
    hasPendingEdit: () => Boolean(history.pending || draft || busy || engine.exporting),
    snapshot,
    switchScene: id => switchScene(id, history.context),
    async exportVideo(settings, signal, progress = () => {}) {
        if (disposed || busy || history.pending || draft) throw Error('请先完成当前编辑或导出');
        const sessionToken = options.onOutputStart?.();
        const sceneId = history.context.sceneId;
        const prompt = project.production?.promptText;
        const controller = new AbortController();
        const cancel = () => controller.abort(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) cancel();
        aborter = controller; busy = true; playing = false;
        try {
        const { exportVideo } = await import('./export');
        controller.signal.throwIfAborted();
        const blob = await exportVideo(engine, settings, controller.signal, progress);
        if (!blob) throw Error('视频输出为空');
        if (disposed) throw new DOMException('导演台已关闭', 'AbortError');
        await options.onOutput?.({ blob, kind: 'video', sceneId, ...settings, duration: settings.end - settings.start, mimeType: blob.type, prompt, sessionToken });
        return blob;
        } finally { signal.removeEventListener('abort', cancel); if (aborter === controller) aborter = null; busy = false; }
    },
    dispose() {
        if (disposed) return;
        disposed = true; playing = false; aborter?.abort();
        cancelAnimationFrame(frameId); clearTimeout(inspectorSeekTimer);
        if (history.pending) history.rollback();
        engine.dispose(); themeObserver.disconnect(); leave(); shadow.replaceChildren();
    },
};
    } catch (error) {
        disposed = true; cancelAnimationFrame(frameId); mountedEngine?.dispose(); themeObserver.disconnect(); leave(); shadow.replaceChildren();
        throw error;
    }
}
