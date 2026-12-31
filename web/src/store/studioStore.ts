import {allowH3,hardCutPrompt,planStoryRefs,storyKey,shotInputMode,storyboardInput,type StoryAnchor} from '../data/storyRefs';
import {clearFixed} from '../geometry'
import { handleCanvasCommand } from './canvasControl';
import { create } from 'zustand';
import type {
  AssetItem,
  AutosaveSettings,
  AutosaveSnapshotItem,
  CanvasEdge,
  CanvasNode,
  CanvasTabPage,
  CharacterItem,
  ComfyStatus,
  CustomWorkflowItem,
  HardwareInfo,
  LlmConfig,
  MediaApiConfig,
  MediaApiPreset,
  MediaApiProtocolMeta,
  MediaApiProvider,
  NodeGroup,
  NodeKind,
  PromptSkillItem,
  QueueConcurrencyStatus,
  QueueJobItem,
  ScriptBible,
  ScriptShot,
  SkillTemplate,
} from '../types/canvas';
import {shotTags} from '../data/shotTags';
import { modelInfo,videoPolicy,videoLimit, videoSeconds, qutuNotice, qutuVideo, qutuKling, klingReferenceNotice, videoMinimum, isCompatVideoPreset } from '../data/videoDuration';
import { NODE_DEFAULTS, generationSettings, VIDEO_MODEL_PRESETS, IMAGE_MODEL_PRESETS, DEFAULT_IMAGE_MODEL, composeStudioPrompt } from '../data/presets';
import {modelDefault,modelItems} from '../data/modelDefaults';
import { api, bindMediaContext } from '../services/api';
import { openHub, queueMissingModelDownloads } from '../services/workflowHub';
import { formatElapsedZh } from '../utils/timeFormat';

import { readDeletedPage, refreshCanvasBin, deletedCanvases, forgetDeletedCanvas, putDeletedCanvas, type DeletedCanvas } from './canvasTrash';

let idSeq = 1;
const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${idSeq++}`;

export function findOpenCanvasSpot(
  nodes: Array<{ x: number; y: number; width: number; height: number }>,
  baseX: number,
  baseY: number,
  width = 340,
  height = 250,
  gap = 42,
): [number, number] {
  const overlaps = (x: number, y: number) =>
    nodes.some(
      (n) =>
        x < n.x + (n.width || 320) + gap &&
        x + width + gap > n.x &&
        y < n.y + (n.height || 230) + gap &&
        y + height + gap > n.y,
    );
  if (!overlaps(baseX, baseY)) return [Math.round(baseX), Math.round(baseY)];
  const stepX = width + gap;
  const stepY = height + gap;
  for (let ring = 1; ring <= 8; ring++) {
    const candidates: Array<[number, number]> = [
      [baseX + ring * stepX, baseY],
      [baseX, baseY + ring * stepY],
      [baseX + ring * stepX, baseY + stepY],
      [baseX - ring * stepX, baseY],
      [baseX, baseY - ring * stepY],
    ];
    for (const [cx, cy] of candidates) {
      if (!overlaps(cx, cy)) return [Math.round(cx), Math.round(cy)];
    }
  }
  return [Math.round(baseX + nodes.length * 48), Math.round(baseY + (nodes.length % 4) * 48)];
}

export type ToolMode = 'select' | 'connect';
export type SidebarTab = null | 'nodes' | 'plaza' | 'assets' | 'add' | 'tools' | 'workflows' | 'cloud' | 'apis';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastMsg {
  id: string;
  text: string;
  tone?: 'info' | 'success' | 'error';
  action?: ToastAction;
  secondaryAction?: ToastAction;
}

export interface HistorySnapshot {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: NodeGroup[];
}

export interface StudioState {
  projectId: string;
  saveRevision: string;
  projectName: string;
  canvases: CanvasTabPage[];
  activeCanvasId: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: NodeGroup[];
  selectedNodeIds: string[];
  selectedEdgeIds: string[];
  historyPast: HistorySnapshot[];
  historyFuture: HistorySnapshot[];
  canvasHistories: Record<string, { past: HistorySnapshot[]; future: HistorySnapshot[] }>;
  saveStatus: 'saved' | 'saving' | 'unsaved';
  autosaveSettings: AutosaveSettings;
  autosaveSnapshots: AutosaveSnapshotItem[];
  autosavesDir: string;
  lastAutosaveAt: string | null;

  // Viewport transform
  panX: number;
  panY: number;
  zoom: number;
  toolMode: ToolMode;
  snapToGrid: boolean;
  showGrid: boolean;

  // Sidebar, Editor Dock, Overlays & modals
  activeSidebarTab: SidebarTab;
  sidebarExpanded: boolean;
  editorDockOpen: boolean;
  editorTargetId?:string;
  editorTransfer?:{ids:string[];canvas:string;open:boolean;target?:string};
  queueDrawerOpen: boolean;
  minimapOpen: boolean;
  videoToolsModal: { open: boolean; initialTab: 'keyframes' | 'trim' | 'crop'; videoUrl?: string };
  compareModal: { beforeUrl: string; afterUrl: string; title: string; mediaType?: 'image' | 'video' } | null;
  imagePreviewModal: { url: string; title: string; resolution?: string } | null;
  agentAttachedNodeIds: string[];
  agentAttachedAssets: AssetItem[];
  agentPickMode: boolean;
  expandedPanelNodeId: string | null;
  agentOpen: boolean;
  agentRunning: boolean;
  assetModalOpen: boolean;
  assetModalMode: 'history' | 'characters';
  assetModalCallbackNodeId: string | null;
  hardwareModalOpen: boolean;

  // Server data
  hardware: HardwareInfo | null;
  comfy: ComfyStatus;
  assets: AssetItem[];
  characters: CharacterItem[];
  skills: SkillTemplate[];
  promptSkills: PromptSkillItem[];
  customWorkflows: CustomWorkflowItem[];
  skillsDir: string;
  llmConfig: LlmConfig | null;
  mediaApiConfig: MediaApiConfig;
  mediaApiPresets: MediaApiPreset[];
  mediaApiProtocols: MediaApiProtocolMeta[];
  queueConcurrency: QueueConcurrencyStatus;
  queueJobs: QueueJobItem[];
  toasts: ToastMsg[];

  // Actions
  pushToast: (
    text: string,
    tone?: 'info' | 'success' | 'error',
    opts?: { action?: ToastAction; secondaryAction?: ToastAction; durationMs?: number },
  ) => void;
  dismissToast: (id: string) => void;
  bootstrap: (replaceProject?: boolean) => Promise<void>;
  refreshHardware: () => Promise<void>;
  refreshComfy: () => Promise<void>;
  refreshAssets: () => Promise<void>;
  refreshCharacters: () => Promise<void>;
  refreshSkills: () => Promise<void>;
  refreshPromptSkills: () => Promise<void>;
  refreshCustomWorkflows: () => Promise<void>;
  refreshQueue: () => Promise<void>;
  saveLlmConfig: (patch: Partial<LlmConfig>) => Promise<void>;
  refreshMediaApiConfig: () => Promise<void>;
  setMediaApiConcurrency: (concurrency: number) => Promise<void>;
  saveMediaApiProvider: (provider: Partial<MediaApiProvider>) => Promise<MediaApiProvider>;
  deleteMediaApiProvider: (id: string) => Promise<void>;

  setProjectName: (name: string) => void;
  acceptProjectName: (name: string, saveRevision: string) => void;
  switchCanvas: (canvasId: string) => void;
  createCanvas: () => void;
  deleteCanvas: (canvasId: string) => void;
  restoreCanvas: (projectId: string, item: DeletedCanvas) => Promise<string>;
  pushHistory: () => void;
  batchEdit: (edit: () => void) => void;
  undo: () => void;
  redo: () => void;
  setSidebarTab: (tab: SidebarTab) => void;
  setSidebarExpanded: (expanded: boolean) => void;
  setEditorDockOpen: (open: boolean) => void;
  setQueueDrawerOpen: (open: boolean) => void;
  toggleMinimap: () => void;
  openVideoToolsModal: (tab?: 'keyframes' | 'trim' | 'crop', videoUrl?: string) => void;
  closeVideoToolsModal: () => void;
  openCompareModal: (payload: { beforeUrl: string; afterUrl: string; title: string; mediaType?: 'image' | 'video' }) => void;
  closeCompareModal: () => void;
  openImagePreviewModal: (payload: { url: string; title: string; resolution?: string }) => void;
  closeImagePreviewModal: () => void;
  runSelectedChain: (ids: string[]) => Promise<void>;
  setViewport: (panX: number, panY: number, zoom: number) => void;
  setZoom: (zoom: number, centerX?: number, centerY?: number) => void;
  fitView: (vw: number, vh: number) => void;
  focusNode: (id: string) => void;
  setToolMode: (mode: ToolMode) => void;
  toggleSnapGrid: () => void;

  addNode: (kind: NodeKind, x: number, y: number, overrides?: Partial<CanvasNode>) => CanvasNode;
  updateNode: (id: string, patch: Partial<CanvasNode>) => void;
  moveNodes: (ids: string[], dx: number, dy: number) => void;
  duplicateNodes: (ids: string[], options?: { source?: HistorySnapshot; offset?: {x:number; y:number}; drag?: boolean }) => void;
  alignSelected: (mode: 'left' | 'top' | 'centerX' | 'row' | 'grid') => void;
  deleteSelected: () => void;
  deleteNodeById: (id: string) => void;
  selectNodes: (ids: string[]) => void;
  selectEdges: (ids: string[]) => void;
  addEdge: (sourceId: string, targetId: string, role?: CanvasEdge['role'], label?: string) => void;
  deleteEdge: (id: string) => void;
  deleteEdges: (ids: string[]) => void;
  reorderIncomingEdge: (targetId: string, edgeId: string, direction: -1 | 1) => void;
  moveIncomingEdge: (targetId: string, fromEdgeId: string, toEdgeId: string) => void;
  groupSelected: (promptForName?: boolean) => void;
  groupNameEdit: { id: string; fresh: boolean } | null;
  renameGroup: (id: string, title: string) => void;
  ungroupSelected: () => void;
  autoLayout: () => void;

  attachNodesToAgent: (ids: string[]) => void;
  toggleAttachedNodeForAgent: (id: string) => void;
  setAgentPickMode: (active: boolean) => void;
  attachAssetToAgent: (asset: AssetItem) => void;
  removeAttachedAsset: (id: string) => void;
  clearAgentAttachments: () => void;
  sendSelectedToEditor: (ids: string[], openFull?: boolean,targetId?:string,policy?:'replace'|'keep'|'append') => void;
  saveSelectionAsSkill: (name: string, ids: string[]) => Promise<void>;
  instantiateSkill: (skill: SkillTemplate) => void;

  spawnStoryboardPipeline: (story: string, shots: ScriptShot[], originNodeId?: string, bible?: ScriptBible | null, settings?:CanvasNode['scriptData']) => string | undefined;
  setExpandedPanelNode: (id: string | null) => void;
  setAgentOpen: (open: boolean) => void;
  setAgentRunning: (running: boolean) => void;
  openAssetModal: (mode: 'history' | 'characters', targetNodeId?: string | null) => void;
  closeAssetModal: () => void;
  setHardwareModalOpen: (open: boolean) => void;
  ensureComfyConnected: () => Promise<boolean>;
  forceStopJobs: (opts?: { jobId?: string; nodeId?: string; cancelAll?: boolean }) => Promise<void>;
  clearCanvas: () => void;
  saveToServer: (quiet?: boolean) => Promise<boolean>;
  refreshAutosave: () => Promise<void>;
  updateAutosaveSettings: (patch: Partial<AutosaveSettings>) => Promise<void>;
  triggerAutosaveSnapshot: (reason?: 'auto' | 'manual') => Promise<void>;
  restoreAutosaveSnapshot: (filename: string) => Promise<void>;
  deleteAutosaveSnapshot: (filename: string) => Promise<void>;
}

function createInitialNode(
  kind: NodeKind,
  x: number,
  y: number,
  existingNodes: CanvasNode[],
  overrides?: Partial<CanvasNode>,
  vramTotalMB = 0,
  defaults?: ReturnType<typeof modelDefault>
): CanvasNode {
  const def = NODE_DEFAULTS[kind];
  const sameCount = existingNodes.filter((n) => n.kind === kind).length + 1;
  const base: CanvasNode = {
    id: uid(kind),
    kind,
    title: `${def.title} ${sameCount}`,
    x: Math.round(x),
    y: Math.round(y),
    width: def.width,
    height: def.height,
    status: 'idle',
    progress: 0,
    presets: {},
    advanced: {
      steps: 8,
      cfg: 1.0,
      seed: Math.floor(Math.random() * 99999999),
      seedLocked: false,
      shiftVideo: 12.0,
      shiftAudio: 3.0,
      loraName: '',
      loraStrength: 1.0,
      latentUpscale: false,
      upscaleTarget: '768P',
      upscaleScale: 2,
      kandinskyCreativity: 4,
      seedvrColorCorrection: 'none',
      autoFreeVram: true,
    },
  };

  const smallGpu=vramTotalMB>0&&vramTotalMB<=8192;
  if (kind === 'video') {
    const lowVramOrUnknown = vramTotalMB <= 0 || vramTotalMB < 12000;
    base.modelPreset = 'h3-fl2va-turbo8';
    base.videoMode = 't2v';
    base.aspect = '16:9';
    base.resolutionTier = smallGpu?'384P':lowVramOrUnknown ? '480P' : '544P';
    base.clipDuration = smallGpu?3:5;
    base.batchCount = 1;
    base.nativeAudio = true;
    base.prompt = '';
    base.advanced!.steps = 8;
  } else if (kind === 'image') {
    base.modelPreset = overrides?.modelPreset || DEFAULT_IMAGE_MODEL.id;
    const matchedImagePreset = IMAGE_MODEL_PRESETS.find((m) => m.id === base.modelPreset);
    base.imageMode = 't2i';
    base.aspect = '16:9';
    base.resolutionTier = smallGpu?'384P':'1K';
    base.batchCount = 1;
    base.prompt = '';
    base.advanced!.steps = matchedImagePreset?.steps ?? DEFAULT_IMAGE_MODEL.steps;
    base.advanced!.cfg = base.modelPreset === 'qwen-image' || base.modelPreset === 'anima' ? 4.0 : base.modelPreset === 'z-image' || base.modelPreset === 'h3-image-int8' ? 1.0 : 2.5;
    base.advanced!.loraName = '';
  } else if (kind === 'text') {
    base.text = '';
  } else if (kind === 'skill') {
    base.skillData = {
      name: '未选择 Skill（点击上传或选择）',
      description: '上传 .md/.txt/.json 技能文件并连线到文生图/图生图/视频节点，直接增强最终生成效果',
      rawContent: '',
      strength: 1.0,
      enabled: true,
      useLlmRewrite: true,
    };
  } else if (kind === 'lora') {
    base.loraData = {
      loraName: '',
      strength: 0.85,
      triggerWord: '',
      enabled: true,
    };
  } else if (kind === 'script') {
    base.scriptData = {
      story: '',
      targetDurationSec: 30,
      shotCount: 6,
      shots: [],
    };
  } else if (kind === 'script_legacy') {
    base.text = '场景 1 · 雨夜旧城天台\n主角林夏站在霓虹广告牌前，收起胶片盒，回身望向远方来车。\n[声音] 细雨敲打铁皮棚，远处低沉雷声与电子合成器铺底。';
  } else if (kind === 'director') {
    base.directorData = {
      cameraAzimuth: 28,
      cameraElevation: 16,
      cameraDistance: 5.2,
      targetX: 0,
      targetY: 1.05,
      targetZ: 0,
      fov: 38,
      cameraMotion: 'push_in',
      lightingPreset: 'noir_cyan',
      renderStyle: 'studio',
      actors: [
        { id: 'a1', name: '骨骼角色 A (林夏)', color: '#38bdf8', x: -0.75, y: 0, z: 0.15, rotationY: 18, scale: 1.0, posePreset: 'hero_stand', boneRotations: {} },
        { id: 'a2', name: '骨骼角色 B (陈默)', color: '#f59e0b', x: 0.85, y: 0, z: -0.35, rotationY: -28, scale: 1.02, posePreset: 'a_pose', boneRotations: {} },
      ],
    };
  } else if (kind === 'editor') {
    base.editorData = {
      projectTitle: 'MiniMax_H3_长视频成片',
      exportResolution: '1280x720',
      fps: 24,
      clips: [],
      audioTracks: [],
    };
  } else if (kind === 'audio') {
    base.audioData = {
      url: '',
      name: '未加载音轨',
      duration: 0,
      sampleRate: 0,
      channels: 0,
      peaks: [],
      trimStart: 0,
      trimEnd: 0,
      volumeDb: 0,
    };
  }

  if(defaults){
    const {model,preset}=defaults;
    base.modelPreset=model.id;
    base.advanced!.steps=model.steps;
    if(!model.isApi&&!model.isCustom)base.advanced!.cfg=model.id.startsWith('moss')?3:1;
    if(model.resolution)base.resolutionTier=model.resolution;
    if(kind==='video'){
      if(!model.isApi&&!model.isCustom&&model.id.includes('ref2va'))base.videoMode='ref2va';
      if(model.modes?.length&&!model.modes.includes('t2v')){
        const supported=model.modes.find(m=>['i2v','ref2va','flf2v','controlnet_union'].includes(m));
        if(supported)base.videoMode=supported as CanvasNode['videoMode'];
      }
    }
    if(preset)return {...base,...preset,...overrides};
  }
  if(overrides?.modelPreset && !overrides.advanced && (kind==='video'||kind==='image')){
    const preset=(kind==='video'?VIDEO_MODEL_PRESETS:IMAGE_MODEL_PRESETS).find(m=>m.id===overrides.modelPreset);
    if(preset)base.advanced!.steps=preset.steps;
  }
  return { ...base, ...overrides };
}

function isVisualUpstreamNode(n: CanvasNode | undefined): boolean {
  if (!n) return false;
  if (n.kind === 'image') return true;
  if (n.kind === 'director' && Boolean(n.directorData?.snapshotUrl)) return true;
  if (n.kind === 'video' && Boolean(n.lastFrameUrl || n.mediaUrl)) return true;
  return false;
}

/**
 * Keeps incoming visual edges (<Picture 1>, <Picture 2>, <Picture 3>...) strictly
 * numbered in exact connection order (edges array order), never node creation order.
 */
function relabelIncomingVisualEdges(edges: CanvasEdge[], nodes: CanvasNode[], targetId: string): CanvasEdge[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const dstNode = nodeMap.get(targetId);
  if (!dstNode || (dstNode.kind !== 'video' && dstNode.kind !== 'image')) return edges;

  const visualIncoming = edges.filter((e) => e.targetId === targetId && e.storyLink!=='h3_context' && storyboardInput(e,nodeMap.get(targetId)) && isVisualUpstreamNode(nodeMap.get(e.sourceId)));
  if (visualIncoming.length === 0) return edges;

  // Preserve explicit first/last frame labels in flf2v mode
  if (
    dstNode.kind === 'video' &&
    dstNode.videoMode === 'flf2v' &&
    visualIncoming.some((e) => e.role === 'last_frame' || e.label === '首帧' || e.label === '尾帧')
  ) {
    return edges;
  }

  const indexByEdgeId = new Map<string, number>();
  visualIncoming.forEach((e, i) => indexByEdgeId.set(e.id, i + 1));

  return edges.map((e) => {
    const idx = indexByEdgeId.get(e.id);
    if (!idx) return e;
    const isPicLabel = !e.label || /^<Picture(\s+\d+)?>$/i.test(e.label);
    if (visualIncoming.length >= 2 || e.role === 'ref_image' || isPicLabel) {
      return {
        ...e,
        role: visualIncoming.length >= 2 ? ('ref_image' as const) : e.role,
        label: `<Picture ${idx}>`,
      };
    }
    return e;
  });
}

let wsRef: WebSocket | null = null;
let autoSaveIntervalId: number | null = null;
let isBootstrapped = false;
let snapshotDirty = false;
let applyingProject = false;
let revision = 0;
let saveConflict = false;
let loadSequence = 0;
let queueReadSequence = 0;
// Missing entries count only on successful full polls. A transient disconnect is not a cancellation.
const missingSince = new WeakMap<CanvasNode,number>();
const resetCanvasBindings = ():Partial<StudioState> => ({
  agentAttachedNodeIds:[], agentPickMode:false, expandedPanelNodeId:null,
  editorTransfer:undefined,editorTargetId:undefined,groupNameEdit:null,
  assetModalOpen:false,assetModalCallbackNodeId:null,
  videoToolsModal:{open:false,initialTab:'keyframes'},compareModal:null,imagePreviewModal:null,
});

export async function requireSavedProject() {
  const s=useStudioStore.getState();
  if (!isBootstrapped || writing || (s.saveStatus!=='saved' && !(await s.saveToServer(true))))
    throw Error('当前项目未保存，操作已取消。请检查保存状态。');
  const current=useStudioStore.getState();
  if (s.projectId!==current.projectId || current.saveStatus!=='saved')
    throw Error('项目已变化，请重新操作。');
  return current;
}

// Check the edit snapshot taken before the server-side switch, not just the later reload.
export async function reloadChangedProject(saved:StudioState) {
  const current=useStudioStore.getState();
  if(current.saveStatus!=='saved'||current.projectId!==saved.projectId||current.saveRevision!==saved.saveRevision||
    current.nodes!==saved.nodes||current.canvases!==saved.canvases||current.edges!==saved.edges||current.groups!==saved.groups)
    throw Error('切换期间画布已变更，本窗口的编辑已保留。请先备份，再刷新核对项目。');
  await current.bootstrap(true);
}

export function isSubmitting(origin:SubmissionOrigin,id:string){
  return pendingSubmitNodeIds.has(submissionKey(origin.projectId,origin.canvasId,id));
}

export function assertSameNode(original:CanvasNode){
  if(useStudioStore.getState().nodes.find(n=>n.id===original.id)!==original)
    throw Error('节点已变化，未覆盖当前内容。请核对原项目与资产库。');
}

// No placeholder siblings or orders if another click won, or payload inputs changed during preflight.
export function canSubmitFrom(origin:StudioState,targets:CanvasNode[]){
  const current=useStudioStore.getState();
  if(current.projectId!==origin.projectId || current.activeCanvasId!==origin.activeCanvasId ||
     current.mediaApiConfig!==origin.mediaApiConfig)return false;
  const scope={projectId:origin.projectId,canvasId:origin.activeCanvasId};
  const byId=new Map(current.nodes.map(n=>[n.id,n]));
  const ids=new Set(targets.map(n=>n.id));
  if(targets.some(n=>byId.get(n.id)!==n||n.lockedGeneration||n.activeJobId||n.status==='queued'||
      n.status==='running'||isSubmitting(scope,n.id)))return false;
  const relevant=(edge:CanvasEdge)=>ids.has(edge.targetId);
  const before=origin.edges.filter(relevant),after=current.edges.filter(relevant);
  if(before.length!==after.length||before.some((e,i)=>e!==after[i]))return false;
  const upstream=new Set(before.map(e=>e.sourceId));
  return !origin.nodes.some(n=>upstream.has(n.id)&&byId.get(n.id)!==n);
}
function protectUnsavedEdits(err:unknown,manual:boolean) {
  if (!/其他窗口保存|项目已切换/.test((err as Error)?.message||'')) return;
  saveConflict=true;
  if(!manual || typeof window==='undefined' || !window.confirm('服务器上的项目已更新，已拦截覆盖。下载本窗口的工程 JSON 留存修改？不包含媒体文件。'))return;
  const {expectedRevision,...project}=buildCurrentProjectPayload(useStudioStore.getState()).payload;
  const url=URL.createObjectURL(new Blob([JSON.stringify({project})],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='弃淤画布-未合并修改-'+Date.now()+'.json';
  link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),30000);
}
let writing = false;
const pendingSubmitNodeIds = new Set<string>();

function buildCurrentProjectPayload(s: StudioState) {
  const syncedCanvases = s.canvases.map((c) =>
    c.id === s.activeCanvasId
      ? { ...c, nodes: s.nodes, edges: s.edges, groups: s.groups, panX: s.panX, panY: s.panY, zoom: s.zoom }
      : c
  );
  return {
    syncedCanvases,
    payload: {
      projectId:s.projectId,
      expectedRevision:s.saveRevision,
      projectName: s.projectName,
      activeCanvasId: s.activeCanvasId,
      canvases: syncedCanvases,
      nodes: s.nodes,
      edges: s.edges,
      groups: s.groups,
    },
  };
}

function scheduleAutosaveInterval() {
  if (autoSaveIntervalId !== null) {
    window.clearInterval(autoSaveIntervalId);
    autoSaveIntervalId = null;
  }
  const { autosaveSettings } = useStudioStore.getState();
  if (!autosaveSettings.enabled) return;
  const intervalMs = Math.max(1, autosaveSettings.intervalMinutes) * 60 * 1000;
  autoSaveIntervalId = window.setInterval(async () => {
    const st = useStudioStore.getState();
    if (!st.autosaveSettings.enabled) return;
    if (!snapshotDirty && st.autosaveSnapshots.length > 0) return;
    await st.triggerAutosaveSnapshot('auto');
  }, intervalMs);
}

type SubmissionOrigin = {projectId:string; canvasId:string};
const submissionKey=(projectId:string,canvasId:string,id:string)=>JSON.stringify([projectId,canvasId,id]);

// Keep the original destination even when the user switches tabs during HTTP submission.
export function beginSubmission(origin:SubmissionOrigin,ids:string[]) {
  const keys=ids.map(id=>submissionKey(origin.projectId,origin.canvasId,id));
  if(keys.some(k=>pendingSubmitNodeIds.has(k))) return null;
  keys.forEach(k=>pendingSubmitNodeIds.add(k));
  const previous=new Set(useStudioStore.getState().queueJobs.map(j=>j.id));
  let settled=false;
  return (jobs:QueueJobItem[],error?:string)=>{
    if(settled)return false;
    settled=true;
    keys.forEach(k=>pendingSubmitNodeIds.delete(k));
    const belongs=(j:QueueJobItem)=>j?.id&&(!j.projectId||j.projectId===origin.projectId)&&(!j.canvasId||j.canvasId===origin.canvasId);
    const byNode=new Map(jobs.filter(belongs).map(j=>[j.nodeId,j]));
    const liveJobs=useStudioStore.getState().queueJobs;
    // A WebSocket acknowledgement can arrive before a lost/rejected POST response.
    for(const id of ids){
      if(byNode.has(id))continue;
      const matches=liveJobs.filter(j=>j.nodeId===id&&j.projectId===origin.projectId&&j.canvasId===origin.canvasId&&!previous.has(j.id));
      if(matches.length===1)byNode.set(id,matches[0]);
    }
    const targets=new Set(ids);
    const apply=(list:CanvasNode[])=>list.map((n):CanvasNode=>{
      if(!targets.has(n.id))return n;
      const job=byNode.get(n.id);
      if(job?.id){
        const latest=liveJobs.find(j=>j.id===job.id && j.nodeId===n.id && belongs(j));
        const attached={...n,activeJobId:job.id};
        return latest?reconcileNodeList(origin.projectId,origin.canvasId,[attached],[latest]).nodes[0]:attached;
      }
      return {...n,status:'failed',progress:0,indeterminate:false,renderStartedAt:null,statusMessage:error||'未收到任务编号，请先核对队列',activeJobId:null};
    });
    useStudioStore.setState(s=>{
      if(s.projectId!==origin.projectId)return s;
      if(s.activeCanvasId===origin.canvasId)return {nodes:apply(s.nodes)};
      return {canvases:s.canvases.map(c=>c.id===origin.canvasId?{...c,nodes:apply(c.nodes)}:c)};
    });
    return ids.every(id=>byNode.has(id));
  };
}

function applyCompletedJobToNode(n: CanvasNode, job: QueueJobItem): CanvasNode {
  const elapsedSec =
    typeof job.elapsedSec === 'number' && job.elapsedSec > 0
      ? job.elapsedSec
      : n.renderStartedAt
        ? Math.max(1, Math.round((Date.now() - Date.parse(n.renderStartedAt)) / 1000))
        : n.lastElapsedSec || null;
  const doneMsg =
    job.message && job.message.includes('耗时')
      ? job.message
      : elapsedSec
        ? `生成完成 · 耗时 ${formatElapsedZh(elapsedSec)}`
        : '生成完成';
  return {
    ...n,
    status: 'completed',
    progress: 100,
    statusMessage: doneMsg,
    indeterminate:false,
    activeJobId: null,
    renderStartedAt: null,
    lastElapsedSec: elapsedSec,
    versions: [...(n.versions||[]),
      ...(n.mediaUrl&&!n.versions?.some(v=>v.url===n.mediaUrl)?[{url:n.mediaUrl,frame:n.lastFrameUrl,resolution:n.resolution,duration:n.duration}]:[]),
      ...(job.result?.url&&!n.versions?.some(v=>v.url===job.result?.url)?[{url:job.result.url,job:job.id,at:job.finishedAt||job.createdAt,frame:job.result.lastFrameUrl,duration:job.result.mediaMeta?.duration||job.result.meta?.durationSec,resolution:job.result.mediaMeta?.width?job.result.mediaMeta.width+'×'+job.result.mediaMeta.height:undefined}]:[])],

    mediaUrl: job.result?.url || n.mediaUrl,
    sourceMediaUrl: job.result?.sourceMediaUrl || n.sourceMediaUrl,
    lastFrameUrl: job.result?.lastFrameUrl || undefined,
    duration: job.result?.mediaMeta?.duration || job.result?.meta?.durationSec || n.duration,
    resolution: job.result?.mediaMeta?.width
      ? `${job.result.mediaMeta.width}×${job.result.mediaMeta.height}`
      : job.result?.meta?.width && job.result?.meta?.height
        ? `${job.result.meta.width}×${job.result.meta.height}`
        : n.resolution,
  };
}

function reconcileNodeList(
  projectId:string, canvasId:string,
  nodes: CanvasNode[],
  jobs: QueueJobItem[],
  forceJob?: QueueJobItem | null,
  authoritative = false
): { nodes: CanvasNode[]; changed: boolean; newlyCompleted: number } {
  if (!nodes.length || (!jobs.length && !forceJob && !authoritative)) {
    return { nodes, changed: false, newlyCompleted: 0 };
  }

  const jobById = new Map<string, QueueJobItem>();
  const latestJobByNodeId = new Map<string, QueueJobItem>();

  const registerJob = (j: QueueJobItem) => {
    if (!j || !j.id) return;
    jobById.set(j.id, j);
    if (!j.nodeId) return;
    const prev = latestJobByNodeId.get(j.nodeId);
    if (!prev || (j.createdAt || '') >= (prev.createdAt || '')) {
      latestJobByNodeId.set(j.nodeId, j);
    }
  };

  for (const j of jobs) registerJob(j);
  if (forceJob) registerJob(forceJob);

  let changed = false;
  let newlyCompleted = 0;

  const nextNodes: CanvasNode[] = nodes.map((n): CanvasNode => {
    if (pendingSubmitNodeIds.has(submissionKey(projectId,canvasId,n.id))) return n;

    const isPendingOnCanvas = n.status === 'queued' || n.status === 'running' || Boolean(n.activeJobId);
    const newest = latestJobByNodeId.get(n.id);
    const isForcedTarget = !!forceJob && forceJob.nodeId===n.id &&
      (forceJob.id===n.activeJobId || (newest?.id===forceJob.id && (!n.activeJobId || !jobById.has(n.activeJobId))));
    const canResume = newest?.projectId === projectId && newest.canvasId === canvasId &&
      (newest.status==='running' || newest.status==='queued' || newest.status==='paused_recovery');
    if (!isPendingOnCanvas && !isForcedTarget && !canResume) return n;

    let job: QueueJobItem | undefined;
    if (isForcedTarget && forceJob) {
      job = forceJob;
    } else if (n.activeJobId) {
      job = jobById.get(n.activeJobId);
      if(job?.nodeId && job.nodeId!==n.id)job=undefined;
      if (!job && newest && (newest.status==='running'||newest.status==='queued')) job=newest;
    } else {
      job = latestJobByNodeId.get(n.id);
    }

    if (!job) {
      if (!authoritative || !isPendingOnCanvas) return n;
      const missing = missingSince.get(n);
      if (missing===undefined) missingSince.set(n,Date.now());
      else if (Date.now()-missing>=5000) {
        changed=true;
        return {...n,status:'failed',activeJobId:null,renderStartedAt:null,progress:0,indeterminate:false,
          statusMessage:'队列中未找到该任务，执行结果未知。请先核对引擎、订单和资产，避免重复提交。'};
      }
      return n;
    }
    missingSince.delete(n);

    if (job.status === 'completed') {
      const updated = applyCompletedJobToNode(n, job);
      if (
        n.status !== 'completed' ||
        n.mediaUrl !== updated.mediaUrl ||
        n.lastFrameUrl !== updated.lastFrameUrl ||
        n.activeJobId
      ) {
        changed = true;
        if (n.status !== 'completed') newlyCompleted += 1;
        return updated;
      }
      return n;
    }

    if (job.status === 'failed') {
      const errMsg = job.error || job.message || '生成失败';
      if (n.status !== 'failed' || n.statusMessage !== errMsg || n.activeJobId || n.renderStartedAt) {
        changed = true;
        return { ...n, status: 'failed', progress: 0, indeterminate:false, statusMessage: errMsg, activeJobId: null, renderStartedAt: null };
      }
      return n;
    }

    if (job.status === 'cancelled') {
      const nextStatus: CanvasNode['status'] = n.mediaUrl ? 'completed' : 'idle';
      const nextProgress = n.mediaUrl ? 100 : 0;
      if (n.status !== nextStatus || n.progress !== nextProgress || n.indeterminate || n.statusMessage !== '' || n.activeJobId || n.renderStartedAt) {
        changed = true;
        return { ...n, status: nextStatus, progress: nextProgress, indeterminate:false, statusMessage: '', activeJobId: null, renderStartedAt: null };
      }
      return n;
    }

    if (job.status === 'paused_recovery') {
      const msg = job.message || '上次服务重启中断，请在队列顶部恢复';
      if (n.status !== 'idle' || n.statusMessage !== msg || n.activeJobId !== job.id || n.renderStartedAt) {
        changed = true;
        return { ...n, status: 'idle', progress: 0, indeterminate:false, statusMessage: msg, activeJobId: job.id, renderStartedAt: null };
      }
      return n;
    }

    if (job.status === 'running') {
      const nextProgress = Number.isFinite(job.progress)? Math.min(100,Math.max(0,job.progress)) : 0;
      const nextMsg = job.message || n.statusMessage;
      const nextStartedAt = job.startedAt || n.renderStartedAt || new Date().toISOString();
      if (
        n.status !== 'running' ||
        n.indeterminate !== job.indeterminate ||
        n.progress !== nextProgress ||
        n.statusMessage !== nextMsg ||
        n.activeJobId !== job.id ||
        n.renderStartedAt !== nextStartedAt
      ) {
        changed = true;
        return {
          ...n,
          status: 'running',
          progress: nextProgress,indeterminate:job.indeterminate,
          statusMessage: nextMsg,
          activeJobId: job.id,
          renderStartedAt: nextStartedAt,
          lastElapsedSec: null,
        };
      }
      return n;
    }

    if (job.status === 'queued') {
      const nextMsg = job.message || n.statusMessage;
      const nextProgress = job.progress || 0;
      if (n.status !== 'queued' || n.progress !== nextProgress || n.indeterminate !== job.indeterminate || n.statusMessage !== nextMsg || n.activeJobId !== job.id || n.renderStartedAt) {
        changed = true;
        return { ...n, status: 'queued', progress: nextProgress, indeterminate:job.indeterminate, statusMessage: nextMsg, activeJobId: job.id, renderStartedAt: null };
      }
      return n;
    }

    return n;
  });

  return { nodes: changed ? nextNodes : nodes, changed, newlyCompleted };
}

function reconcileAllCanvases(
  projectId: string,
  nodes: CanvasNode[],
  canvases: CanvasTabPage[],
  activeCanvasId: string,
  jobs: QueueJobItem[],
  forceJob?: QueueJobItem | null,
  authoritative = false
): { nodes: CanvasNode[]; canvases: CanvasTabPage[]; changed: boolean; newlyCompleted: number } {
  // Imported project copies can share node ids. Keep the global queue visible
  // but never write another project's output into this copy.
  jobs = jobs.filter(j => !j.projectId || j.projectId === projectId);
  if (forceJob?.projectId && forceJob.projectId !== projectId) forceJob = null;
  // Legacy jobs lack canvasId. Only match an ambiguous ID if one page owns the active job.
  const owners=new Map<string,string|null>();
  const activeOwners=new Map<string,string|null>();
  if(canvases.length>1 && (jobs.some(j=>!j.canvasId) || (forceJob && !forceJob.canvasId))){
    for(const page of canvases) for(const n of page.id===activeCanvasId?nodes:page.nodes||[]){
      owners.set(n.id,owners.has(n.id)?null:page.id);
      if(n.activeJobId) activeOwners.set(n.activeJobId,activeOwners.has(n.activeJobId)?null:page.id);
    }
  }
  const reconcilePage=(id:string,list:CanvasNode[])=>{
    const belongs=(j:QueueJobItem)=>j.canvasId ? j.canvasId===id :
      (!j.nodeId || owners.get(j.nodeId)!==null) || activeOwners.get(j.id)===id;
    return reconcileNodeList(projectId,id,list,jobs.filter(belongs),forceJob && belongs(forceJob)?forceJob:null,authoritative);
  };
  const activeRes = reconcilePage(activeCanvasId,nodes);
  let anyChanged = activeRes.changed;
  let totalCompleted = activeRes.newlyCompleted;

  let canvasesChanged = false;
  const nextCanvases = canvases.map((c) => {
    if (c.id === activeCanvasId) {
      if (activeRes.changed) {
        canvasesChanged = true;
        return { ...c, nodes: activeRes.nodes };
      }
      return c;
    }
    const r = reconcilePage(c.id,c.nodes || []);
    if (r.changed) {
      canvasesChanged = true;
      anyChanged = true;
      totalCompleted += r.newlyCompleted;
      return { ...c, nodes: r.nodes };
    }
    return c;
  });

  return {
    nodes: activeRes.nodes,
    canvases: canvasesChanged ? nextCanvases : canvases,
    changed: anyChanged,
    newlyCompleted: totalCompleted,
  };
}

function hasAnyPendingNodes(nodes: CanvasNode[], canvases: CanvasTabPage[], activeCanvasId: string): boolean {
  if (nodes.some((n) => n.status === 'queued' || n.status === 'running')) return true;
  for (const c of canvases) {
    if (c.id === activeCanvasId) continue;
    if ((c.nodes || []).some((n) => n.status === 'queued' || n.status === 'running')) return true;
  }
  return false;
}

// Graph edits cannot rewind asynchronous job state or a newer rendered version.
function restoreEdits(snapshot:CanvasNode[],live:CanvasNode[],jobs:QueueJobItem[]){
  const current=new Map(live.map(n=>[n.id,n]));
  return snapshot.map(old=>{
    if(old.kind!=='video'&&old.kind!=='image')return old;
    const n=current.get(old.id);
    if(!n){
      const job=old.activeJobId&&jobs.find(j=>j.id===old.activeJobId&&j.nodeId===old.id);
      return job&&job.status==='completed'?applyCompletedJobToNode(old,job):old;
    }
    const active=!!(old.activeJobId||n.activeJobId||['running','queued'].includes(old.status||'')||['running','queued'].includes(n.status||''));
    const changed=(n.versions||[]).some(v=>v.job&&!old.versions?.some(o=>o.job===v.job));
    if(!active&&!changed)return old;
    const result={...old,status:n.status,activeJobId:n.activeJobId,progress:n.progress,indeterminate:n.indeterminate,
      statusMessage:n.statusMessage,renderStartedAt:n.renderStartedAt,lastElapsedSec:n.lastElapsedSec};
    return {...result,versions:n.versions,mediaUrl:n.mediaUrl,
      sourceMediaUrl:n.sourceMediaUrl,lastFrameUrl:n.lastFrameUrl,resolution:n.resolution,duration:n.duration};
  });
}

function applyQueueSnapshot(jobs:QueueJobItem[],concurrency?:QueueConcurrencyStatus,authoritative=false) {
  let completedNow=0;
  useStudioStore.setState(s=>{
    const rec=reconcileAllCanvases(s.projectId,s.nodes,s.canvases,s.activeCanvasId,jobs,null,authoritative);
    completedNow=rec.newlyCompleted;
    return {queueJobs:jobs,...(concurrency?{queueConcurrency:concurrency}:{}),
      ...(rec.changed?{nodes:rec.nodes,canvases:rec.canvases}:{})};
  });
  if(completedNow>0)void useStudioStore.getState().refreshAssets();
}

function stopNotice(job:QueueJobItem){
  const title=job.title?'「'+job.title+'」':'';
  if(job.engineType==='external_api' && (job.startedAt||job.resumeOnly||job.uncertainOrder))
    return title+(/云端可能|扣费|订单/.test(job.message||'')?job.message:'已停止本地等待，远端执行结果请核对渠道记录');
  if(job.stopState==='released')return title+'已离开引擎队列';
  if(job.promptId||job.stopState)return title+'已取消画布任务，等待确认引擎是否退出';
  return title+'已取消画布任务';
}

const deletingPages=new Set<string>();
let batchingHistory=false;
export const useStudioStore = create<StudioState>((set, get) => ({
  projectId:'legacy',
  saveRevision:'',
  projectName: '未命名项目',
  canvases: [{ id: 'canvas-1', name: '画布 1', nodes: [], edges: [], groups: [], panX: 0, panY: 0, zoom: 1 }],
  activeCanvasId: 'canvas-1',
  nodes: [],
  edges: [],
  groups: [],
  selectedNodeIds: [],
  selectedEdgeIds: [],
  historyPast: [],
  historyFuture: [],
  canvasHistories: {},
  saveStatus: 'saved',
  autosaveSettings: { enabled: true, intervalMinutes: 5, maxFiles: 5 },
  autosaveSnapshots: [],
  autosavesDir: '',
  lastAutosaveAt: null,

  panX: 0,
  panY: 0,
  zoom: 1,
  toolMode: 'select',
  snapToGrid: true,
  showGrid: true,

  activeSidebarTab: null,
  sidebarExpanded: false,
  editorDockOpen: false,
  queueDrawerOpen: false,
  minimapOpen: false,
  videoToolsModal: { open: false, initialTab: 'keyframes' },
  compareModal: null,
  imagePreviewModal: null,
  agentAttachedNodeIds: [],
  agentAttachedAssets: [],
  agentPickMode: false,
  expandedPanelNodeId: null,
  agentOpen: (() => {
    try {
      return typeof sessionStorage !== 'undefined' && sessionStorage.getItem('qiyu_creation_agent_open_v1') === '1';
    } catch {
      return false;
    }
  })(),
  agentRunning: false,
  assetModalOpen: false,
  assetModalMode: 'history',
  assetModalCallbackNodeId: null,
  hardwareModalOpen: false,

  hardware: null,
  comfy: { connected: false, baseUrl: 'http://127.0.0.1:8189' },
  assets: [],
  characters: [],
  skills: [],
  promptSkills: [],
  customWorkflows: [],
  skillsDir: '',
  llmConfig: null,
  mediaApiConfig: { concurrency: 3, providers: [] },
  mediaApiPresets: [],
  mediaApiProtocols: [],
  queueConcurrency: { apiMax: 3, apiRunning: 0, comfyRunning: false },
  queueJobs: [],
  toasts: [],

  pushToast: (text, tone = 'info', opts) => {
    const id = uid('toast');
    const hasAction = Boolean(opts?.action || opts?.secondaryAction);
    const durationMs = opts?.durationMs ?? (hasAction ? 12000 : 3600);
    set((s) => ({
      toasts: [
        ...s.toasts.slice(-3),
        { id, text, tone, action: opts?.action, secondaryAction: opts?.secondaryAction },
      ],
    }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, durationMs);
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  bootstrap: async (replaceProject = false) => {
    const ticket=++loadSequence, before=revision;
    const queueAtStart=get().queueJobs;
    try {
      const [hw, comfy, assetRes, charRes, skillRes, pSkillRes, customWfRes, llmRes, mediaApiRes, projRes, queueRes, autosaveRes] = await Promise.all([
        api.getHardware().catch(() => null),
        api.getComfyStatus().catch(() => ({ connected: false, baseUrl: 'http://127.0.0.1:8189' })),
        api.getAssets().catch(() => ({ assets: [] })),
        api.getCharacters().catch(() => ({ characters: [] })),
        api.getSkills().catch(() => ({ skills: [] })),
        api.getPromptSkills().catch(() => ({ skillsDir: '', skills: [] })),
        api.getCustomWorkflows().catch(() => ({ workflows: [] })),
        api.getLlmConfig().catch(() => ({ config: null })),
        api.getMediaApiConfig().catch(() => null),
        api.getProject(),
        api.getQueue().catch(() => ({ jobs: [] as QueueJobItem[], concurrency: undefined })),
        api.getAutosaveSettings().catch(() => null),
        refreshCanvasBin().catch(()=>null),
      ]);

      if(ticket!==loadSequence){
        if(replaceProject)throw Error('已有较新的项目加载请求，已忽略旧结果。');
        return;
      }
      if(isBootstrapped && before!==revision)throw Error('加载期间画布已变化，本窗口的修改已保留。请保存或备份后重试。');
      // A newer queue push can overtake a slow project or hardware response.
      const latestJobs=get().queueJobs!==queueAtStart?get().queueJobs:(queueRes.jobs || []);
      const patch: Partial<StudioState> = {
        hardware: hw,
        comfy,
        assets: assetRes.assets || [],
        characters: charRes.characters || [],
        skills: skillRes.skills || [],
        promptSkills: pSkillRes.skills || [],
        customWorkflows: customWfRes.workflows || [],
        skillsDir: pSkillRes.skillsDir || '',
        llmConfig: llmRes.config || null,
        ...(mediaApiRes?.config ? { mediaApiConfig: mediaApiRes.config } : {}),
        ...(mediaApiRes?.presets ? { mediaApiPresets: mediaApiRes.presets } : {}),
        ...(mediaApiRes?.protocols ? { mediaApiProtocols: mediaApiRes.protocols } : {}),
        ...(queueRes.concurrency
          ? { queueConcurrency: queueRes.concurrency }
          : mediaApiRes?.concurrency
            ? { queueConcurrency: mediaApiRes.concurrency }
            : {}),
        queueJobs: latestJobs,
        ...(autosaveRes?.settings ? { autosaveSettings: autosaveRes.settings } : {}),
        ...(autosaveRes?.snapshots ? { autosaveSnapshots: autosaveRes.snapshots } : {}),
        ...(autosaveRes?.autosavesDir ? { autosavesDir: autosaveRes.autosavesDir } : {}),
        ...(autosaveRes?.snapshots?.[0]?.createdAt ? { lastAutosaveAt: autosaveRes.snapshots[0].createdAt } : {}),
      };

      // Restore auto-saved canvases & project cleanly on reload
      const savedProj = projRes?.project as Record<string, unknown> | null;
      if (savedProj && (replaceProject || get().nodes.length === 0)) {
        patch.projectId=String(savedProj.projectId||'legacy');
        patch.saveRevision=String(savedProj.saveRevision||'');
        saveConflict=false;
        patch.projectName=String(savedProj.projectName||'未命名项目');
        if (replaceProject) Object.assign(patch, {...resetCanvasBindings(),agentAttachedAssets:[],assetModalOpen:false,assetModalCallbackNodeId:null,activeSidebarTab:null,editorDockOpen:false,selectedNodeIds:[],selectedEdgeIds:[],historyPast:[],historyFuture:[],canvasHistories:{},expandedPanelNodeId:null});
        if (typeof savedProj.projectName === 'string' && savedProj.projectName) {
          patch.projectName = savedProj.projectName;
        }
        if (Array.isArray(savedProj.canvases) && savedProj.canvases.length > 0) {
          const canvases = savedProj.canvases as CanvasTabPage[];
          const activeId = (savedProj.activeCanvasId as string) || canvases[0].id;
          const active = canvases.find((c) => c.id === activeId) || canvases[0];
          patch.canvases = canvases;
          patch.activeCanvasId = active.id;
          patch.nodes = Array.isArray(active.nodes) ? active.nodes : [];
          patch.edges = Array.isArray(active.edges) ? active.edges : [];
          patch.groups = Array.isArray(active.groups) ? active.groups : [];
          patch.panX = active.panX || 0;
          patch.panY = active.panY || 0;
          patch.zoom = active.zoom || 1;
        } else if (Array.isArray(savedProj.nodes)) {
          const restoredNodes = savedProj.nodes as CanvasNode[];
          const restoredEdges = (savedProj.edges as CanvasEdge[]) || [];
          const restoredGroups = (savedProj.groups as NodeGroup[]) || [];
          patch.nodes = restoredNodes;
          patch.edges = restoredEdges;
          patch.groups = restoredGroups;
          patch.canvases = [{ id: 'canvas-1', name: '画布 1', nodes: restoredNodes, edges: restoredEdges, groups: restoredGroups, panX: 0, panY: 0, zoom: 1 }];
          patch.activeCanvasId = 'canvas-1';
          Object.assign(patch,{panX:0,panY:0,zoom:1});
        }
      }

      // Reconcile restored nodes & canvases immediately with latest server queue results
      const restoredJobs = latestJobs;
      const targetNodes = patch.nodes ?? get().nodes;
      const targetCanvases = patch.canvases ?? get().canvases;
      const targetActiveId = patch.activeCanvasId ?? get().activeCanvasId;
      const rec = reconcileAllCanvases(patch.projectId || get().projectId, targetNodes, targetCanvases, targetActiveId, restoredJobs);
      if (rec.changed) {
        patch.nodes = rec.nodes;
        patch.canvases = rec.canvases;
      }

      applyingProject = true;
      try { set({ ...patch, saveStatus: rec.changed ? 'unsaved' : 'saved' }); }
      finally { applyingProject = false; }
      isBootstrapped = true;
      snapshotDirty = rec.changed;
      scheduleAutosaveInterval();
    } catch (err) {
      if (replaceProject) throw err;
      get().pushToast("工程读取失败，已暂停自动保存，请刷新重试","error");
    }

    const connectWs = () => {
      if (wsRef && (wsRef.readyState === WebSocket.OPEN || wsRef.readyState === WebSocket.CONNECTING)) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef = ws;
      ws.onopen = () => ws.send(JSON.stringify({type:'canvas_ready'}));
      ws.onclose = () => {
        wsRef = null;
        window.setTimeout(() => {
          connectWs();
          get().refreshComfy();
          get().refreshQueue();
        }, 3000);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'canvas_command') {
            void handleCanvasCommand(ws, msg, get, !isBootstrapped || applyingProject || writing);
            return;
          }
          if (msg.type === 'hello' && Array.isArray(msg.jobs)) {
            let completedNow = 0;
            set((s) => {
              const rec = reconcileAllCanvases(s.projectId, s.nodes, s.canvases, s.activeCanvasId, msg.jobs);
              completedNow = rec.newlyCompleted;
              return {
                queueJobs: msg.jobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            if (completedNow > 0) get().refreshAssets();
          } else if ((msg.type === 'comfy_progress'||msg.type==='comfy_executing') && !msg.live) {
            // Older backends sent display percentages and numeric-node labels. Only trust observed counts.
            const counts=msg.type==='comfy_progress';
            if(counts && (!Number.isFinite(msg.value)||!Number.isFinite(msg.max)||msg.max<=0||msg.value<0||msg.value>msg.max))return;
            set(s=>{
              const job=msg.promptId && s.queueJobs.find(j=>j.promptId===msg.promptId && j.status==='running');
              if(!job||job.live||job.engineType==='external_api'||!job.nodeId||
                (job.projectId&&job.projectId!==s.projectId)||(job.kind==='video'&&job.renderMode?.startsWith('upscale_')))return s;
              const patch:QueueJobItem={...job,indeterminate:!counts,
                progress:counts?100*msg.value/msg.max:0,
                message:counts?'引擎进度 '+msg.value+'/'+msg.max:'引擎执行中 · 等待进度回报'};
              const jobs=s.queueJobs.map(j=>j.id===patch.id?patch:j);
              const rec=reconcileAllCanvases(s.projectId,s.nodes,s.canvases,s.activeCanvasId,jobs);
              return {queueJobs:jobs,...(rec.changed?{nodes:rec.nodes,canvases:rec.canvases}:{})};
            });
          } else if (msg.type === 'queue_update') {
            let completedNow = 0;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.projectId, s.nodes, s.canvases, s.activeCanvasId, nextJobs, msg.activeJob || null);
              completedNow = rec.newlyCompleted;
              return {
                queueJobs: nextJobs,
                ...(msg.concurrency ? { queueConcurrency: msg.concurrency } : {}),
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            if (completedNow > 0) get().refreshAssets();
          } else if (msg.type === 'job_cancelled' && msg.job) {
            const job = msg.job as QueueJobItem;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.projectId, s.nodes, s.canvases, s.activeCanvasId, nextJobs, job);
              return {
                queueJobs: nextJobs,
                ...(msg.concurrency ? { queueConcurrency: msg.concurrency } : {}),
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            get().pushToast(stopNotice(job), 'info');
          } else if (msg.type === 'job_completed' && msg.job) {
            if(localStorage.getItem('desk.notify')==='yes'&&typeof Notification!=='undefined'&&Notification.permission==='granted'&&Array.isArray(msg.jobs)&&!msg.jobs.some((j:QueueJobItem)=>['queued','running','paused_recovery'].includes(j.status))){
              try{new Notification('弃淤画布',{body:'生成队列已结束，请查看结果',tag:'studio-done'})}catch{}
            }
            const job = msg.job as QueueJobItem;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.projectId, s.nodes, s.canvases, s.activeCanvasId, nextJobs, job);
              return {
                queueJobs: nextJobs,
                ...(msg.concurrency ? { queueConcurrency: msg.concurrency } : {}),
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            get().refreshAssets();
            get().pushToast(`「${job.title}」${job.message || '生成完成'}`, 'success');
          } else if (msg.type === 'job_failed' && msg.job) {
            const job = msg.job as QueueJobItem;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.projectId, s.nodes, s.canvases, s.activeCanvasId, nextJobs, job);
              return {
                queueJobs: nextJobs,
                ...(msg.concurrency ? { queueConcurrency: msg.concurrency } : {}),
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            const missingList = Array.isArray(job.missingModels) ? job.missingModels : [];
            if (missingList.length > 0) {
              const downloadable = missingList.filter((m) => m.url || m.mirrorUrl);
              get().pushToast(job.error || '缺少本地模型权重，预检未通过', 'error', {
                durationMs: 14000,
                action:
                  downloadable.length > 0
                    ? {
                        label: `一键下载缺失权重 (${downloadable.length})`,
                        onClick: () => {
                          void queueMissingModelDownloads(missingList, { preferMirror: true })
                            .then((res) => {
                              const cnt = res.queued.length + res.alreadyQueued.length;
                              if (cnt > 0) {
                                get().pushToast(
                                  `已加入 ${cnt} 个缺失权重到后台下载队列（完成后自动生效，无需重启 ComfyUI）`,
                                  'success',
                                );
                              } else if (res.alreadyInstalled.length > 0) {
                                void get().refreshComfy();
                                get().pushToast('对应权重文件已在本地目录，已刷新 ComfyUI 模型列表', 'info');
                              }
                              openHub({ page: 'models' });
                            })
                            .catch((e) => get().pushToast(`添加下载失败：${(e as Error).message}`, 'error'));
                        },
                      }
                    : {
                        label: '去模型下载中心查找',
                        onClick: () => openHub({ page: 'models' }),
                      },
                secondaryAction:
                  downloadable.length > 0
                    ? {
                        label: '打开下载中心',
                        onClick: () => openHub({ page: 'models' }),
                      }
                    : undefined,
              });
            } else if (/模型未匹配/.test(job.error || '')) {
              get().pushToast(job.error || '生成失败', 'error', {
                durationMs: 9000,
                action: {
                  label: '打开模型下载中心',
                  onClick: () => openHub({ page: 'models' }),
                },
              });
            } else {
              get().pushToast(job.error || '生成失败', 'error');
            }
          } else if (msg.type === 'comfy_status' && msg.status) {
            set({ comfy: msg.status });
          }
        } catch {
          // ignore
        }
      };
    };
    connectWs();

    // Adaptive VRAM & VLM telemetry poller (5s while rendering or hardware modal open, 20s when idle; paused when hidden)
    if (!(window as unknown as { __qiyuHwTimer?: number }).__qiyuHwTimer) {
      let lastHwPollAt = Date.now();
      (window as unknown as { __qiyuHwTimer?: number }).__qiyuHwTimer = window.setInterval(() => {
        if (document.hidden) return;
        const s = get();
        const isActive = s.hardwareModalOpen || hasAnyPendingNodes(s.nodes, s.canvases, s.activeCanvasId);
        const intervalMs = isActive ? 5000 : 20000;
        if (Date.now() - lastHwPollAt >= intervalMs) {
          lastHwPollAt = Date.now();
          s.refreshHardware();
        }
      }, 5000);
    }

    // Safety-net 2.5s queue reconciliation poller (active ONLY while any canvas node is queued/running)
    if (!(window as unknown as { __qiyuQueueSyncTimer?: number }).__qiyuQueueSyncTimer) {
      (window as unknown as { __qiyuQueueSyncTimer?: number }).__qiyuQueueSyncTimer = window.setInterval(() => {
        const s = get();
        if (!document.hidden && hasAnyPendingNodes(s.nodes, s.canvases, s.activeCanvasId)) {
          s.refreshQueue();
        }
      }, 2500);
    }

    // Re-sync immediately when returning to the tab if any node is still showing loading
    if (!(window as unknown as { __qiyuVisBound?: boolean }).__qiyuVisBound) {
      (window as unknown as { __qiyuVisBound?: boolean }).__qiyuVisBound = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
          const s = get();
          if (hasAnyPendingNodes(s.nodes, s.canvases, s.activeCanvasId)) {
            s.refreshQueue();
          }
        }
      });
    }
  },

  refreshHardware: async () => {
    const hw = await api.getHardware().catch(() => null);
    if (hw) set({ hardware: hw });
  },

  refreshComfy: async () => {
    const comfy = await api.getComfyStatus().catch(() => ({ connected: false, baseUrl: 'http://127.0.0.1:8189' }));
    set({ comfy });
  },

  refreshAssets: async () => {
    const before=get();
    const res=await api.getAssets().catch(()=>null);
    if(Array.isArray(res?.assets)&&get().projectId===before.projectId&&get().assets===before.assets)set({assets:res.assets});
  },

  refreshCharacters: async () => {
    const before=get();
    const res=await api.getCharacters().catch(()=>null);
    if(Array.isArray(res?.characters)&&get().projectId===before.projectId&&get().characters===before.characters)set({characters:res.characters});
  },

  refreshSkills: async () => {
    const res=await api.getSkills().catch(()=>null);
    if(Array.isArray(res?.skills))set({skills:res.skills});
  },

  refreshPromptSkills: async () => {
    const res=await api.getPromptSkills().catch(()=>null);
    if(Array.isArray(res?.skills))set({promptSkills:res.skills,skillsDir:res.skillsDir||''});
  },

  refreshCustomWorkflows: async () => {
    const res=await api.getCustomWorkflows().catch(()=>null);
    if(Array.isArray(res?.workflows))set({customWorkflows:res.workflows});
  },

  refreshQueue: async () => {
    const ticket=++queueReadSequence;
    const before=get().queueJobs;
    const res=await api.getQueue().catch(()=>null);
    if(!Array.isArray(res?.jobs)||ticket!==queueReadSequence||before!==get().queueJobs)return;
    applyQueueSnapshot(res.jobs,res.concurrency,true);
  },

  saveLlmConfig: async (patch) => {
    const res = await api.saveLlmConfig(patch);
    set({ llmConfig: res.config });
  },

  refreshMediaApiConfig: async () => {
    const res = await api.getMediaApiConfig().catch(() => null);
    if (!res) return;
    set({
      mediaApiConfig: res.config,
      mediaApiPresets: res.presets,
      mediaApiProtocols: res.protocols,
      queueConcurrency: res.concurrency,
    });
  },

  setMediaApiConcurrency: async (concurrency) => {
    const res = await api.setMediaApiConcurrency(concurrency);
    set({ mediaApiConfig: res.config, queueConcurrency: res.concurrency });
  },

  saveMediaApiProvider: async (provider) => {
    const res = await api.saveMediaApiProvider(provider);
    set({ mediaApiConfig: res.config, queueConcurrency: res.concurrency });
    return res.provider;
  },

  deleteMediaApiProvider: async (id) => {
    const res = await api.deleteMediaApiProvider(id);
    set({ mediaApiConfig: res.config });
  },

  setProjectName: (projectName) => set({ projectName }),
  // A rename from the overview has already been committed by the server.
  acceptProjectName: (projectName, saveRevision) => {
    applyingProject = true;
    try { set({projectName,saveRevision}); } finally { applyingProject = false; }
  },

  // Synchronous compound edits occupy one undo slot, even with many incoming edges.
  batchEdit: (edit) => {
    if (batchingHistory) return edit();
    const before=get();
    before.pushHistory();
    batchingHistory=true;
    try { edit(); }
    catch(error) {
      set({ nodes:before.nodes, edges:before.edges, groups:before.groups,
        selectedNodeIds:before.selectedNodeIds, selectedEdgeIds:before.selectedEdgeIds,
        historyPast:before.historyPast, historyFuture:before.historyFuture });
      throw error;
    } finally { batchingHistory=false; }
  },
  pushHistory: () => {
    if(batchingHistory)return;
    const { nodes, edges, groups, historyPast } = get();
    const snap: HistorySnapshot = {
      nodes: JSON.parse(JSON.stringify(nodes)),
      edges: JSON.parse(JSON.stringify(edges)),
      groups: JSON.parse(JSON.stringify(groups)),
    };
    set({ historyPast: [...historyPast.slice(-39), snap], historyFuture: [] });
  },

  undo: () => {
    const { historyPast, historyFuture, nodes, edges, groups } = get();
    if (!historyPast.length) return;
    const prev = historyPast[historyPast.length - 1];
    const currentSnap: HistorySnapshot = {
      nodes: JSON.parse(JSON.stringify(nodes)),
      edges: JSON.parse(JSON.stringify(edges)),
      groups: JSON.parse(JSON.stringify(groups)),
    };
    set({
      nodes: restoreEdits(prev.nodes,nodes,get().queueJobs),
      edges: prev.edges,
      groups: prev.groups,
      historyPast: historyPast.slice(0, -1),
      historyFuture: [currentSnap, ...historyFuture.slice(0, 39)],
      selectedNodeIds: [],
      selectedEdgeIds: [],
    });
    get().pushToast('已撤销上一步操作 (Ctrl+Z)', 'info');
  },

  redo: () => {
    const { historyPast, historyFuture, nodes, edges, groups } = get();
    if (!historyFuture.length) return;
    const next = historyFuture[0];
    const currentSnap: HistorySnapshot = {
      nodes: JSON.parse(JSON.stringify(nodes)),
      edges: JSON.parse(JSON.stringify(edges)),
      groups: JSON.parse(JSON.stringify(groups)),
    };
    set({
      nodes: restoreEdits(next.nodes,nodes,get().queueJobs),
      edges: next.edges,
      groups: next.groups,
      historyPast: [...historyPast.slice(-39), currentSnap],
      historyFuture: historyFuture.slice(1),
      selectedNodeIds: [],
      selectedEdgeIds: [],
    });
    get().pushToast('已重做操作 (Ctrl+Y)', 'info');
  },

  switchCanvas: (canvasId) => {
    const s = get();
    if (canvasId === s.activeCanvasId) return;
    const updatedCanvases = s.canvases.map((c) =>
      c.id === s.activeCanvasId
        ? { ...c, nodes: s.nodes, edges: s.edges, groups: s.groups, panX: s.panX, panY: s.panY, zoom: s.zoom }
        : c
    );
    const target = updatedCanvases.find((c) => c.id === canvasId);
    if (!target) return;
    const nextHistories = {
      ...s.canvasHistories,
      [s.activeCanvasId]: { past: s.historyPast, future: s.historyFuture },
    };
    const restored = nextHistories[target.id] || { past: [], future: [] };
    set({
      ...resetCanvasBindings(),
      canvases: updatedCanvases,
      activeCanvasId: target.id,
      nodes: target.nodes,
      edges: target.edges,
      groups: target.groups,
      panX: target.panX,
      panY: target.panY,
      zoom: target.zoom,
      selectedNodeIds: [],
      selectedEdgeIds: [],
      canvasHistories: nextHistories,
      historyPast: restored.past,
      historyFuture: restored.future,
      ...(target.nodes.length === 0 ? { editorDockOpen: false } : {}),
    });
  },

  createCanvas: () => {
    const s = get();
    const updatedCanvases = s.canvases.map((c) =>
      c.id === s.activeCanvasId
        ? { ...c, nodes: s.nodes, edges: s.edges, groups: s.groups, panX: s.panX, panY: s.panY, zoom: s.zoom }
        : c
    );
    const newId = uid('canvas');
    const names = new Set(updatedCanvases.map(c => c.name));
    let number = updatedCanvases.length + 1;
    while (names.has('画布 ' + number)) number++;
    const newPage: CanvasTabPage = {
      id: newId,
      name: `画布 ${number}`,
      nodes: [],
      edges: [],
      groups: [],
      panX: 0,
      panY: 0,
      zoom: 1,
    };
    const nextHistories = {
      ...s.canvasHistories,
      [s.activeCanvasId]: { past: s.historyPast, future: s.historyFuture },
    };
    set({
      ...resetCanvasBindings(),
      canvases: [...updatedCanvases, newPage],
      activeCanvasId: newId,
      nodes: [],
      edges: [],
      groups: [],
      panX: 0,
      panY: 0,
      zoom: 1,
      selectedNodeIds: [],
      selectedEdgeIds: [],
      canvasHistories: nextHistories,
      historyPast: [],
      historyFuture: [],
      editorDockOpen: false,
    });
    get().pushToast(`已新建「${newPage.name}」`, 'success');
  },

  deleteCanvas: async (canvasId) => {
    if(deletingPages.has(canvasId))return;
    const s = get();
    if (s.canvases.length <= 1) {
      get().pushToast('至少保留一个画布', 'info');
      return;
    }
    const removed = buildCurrentProjectPayload(s).syncedCanvases.find(c => c.id === canvasId);
    if (!removed) return;
    try {
      deletingPages.add(canvasId);
      const archived=await putDeletedCanvas(s.projectId, removed);
      const live=get();
      const current=buildCurrentProjectPayload(live).syncedCanvases.find(c=>c.id===canvasId);
      if(live.projectId!==s.projectId||live.canvases!==s.canvases||live.activeCanvasId!==s.activeCanvasId||
         JSON.stringify(current)!==JSON.stringify(removed)){
        await forgetDeletedCanvas(s.projectId,archived);
        return get().pushToast('画布内容已变化，已取消删除，请重试','info');
      }
    } catch {
      get().pushToast('回收站写入失败，原画布已保留。请检查磁盘或重启新版后台','error');
      return;
    } finally {deletingPages.delete(canvasId)}
    const remaining = s.canvases.filter((c) => c.id !== canvasId);
    const nextHistories = { ...s.canvasHistories };
    delete nextHistories[canvasId];
    if (canvasId === s.activeCanvasId) {
      const next = remaining[0];
      const restored = nextHistories[next.id] || { past: [], future: [] };
      set({
        ...resetCanvasBindings(),
        canvases: remaining,
        activeCanvasId: next.id,
        nodes: next.nodes,
        edges: next.edges,
        groups: next.groups,
        panX: next.panX,
        panY: next.panY,
        zoom: next.zoom,
        selectedNodeIds: [],
        selectedEdgeIds: [],
        canvasHistories: nextHistories,
        historyPast: restored.past,
        historyFuture: restored.future,
        ...(next.nodes.length === 0 ? { editorDockOpen: false } : {}),
      });
    } else {
      set({ canvases: remaining, canvasHistories: nextHistories });
    }
    get().pushToast('已移入首页回收站，可恢复「' + removed.name + '」', 'success');
  },

  restoreCanvas: async (projectId, item) => {
    const s = get();
    if (!isBootstrapped || writing || s.projectId !== projectId) throw Error('项目正在切换或保存，请稍后重试');
    const entry = deletedCanvases(projectId).find(c => c.binId === item.binId && c.id === item.id && c.deletedAt === item.deletedAt);
    if (!entry) throw Error('画布回收站已更新，请重新打开');
    const { deletedAt, ...page } = await readDeletedPage(projectId,entry);
    const current=get();
    if(writing||current.projectId!==projectId||current.nodes!==s.nodes||current.edges!==s.edges||current.groups!==s.groups||current.canvases!==s.canvases||current.projectName!==s.projectName||current.activeCanvasId!==s.activeCanvasId)
      throw Error('项目已变化，请重新恢复');
    if (s.canvases.some(c => c.id === page.id)) page.id = uid('canvas');
    let suffix = 1;
    while (s.canvases.some(c => c.name === page.name)) page.name = entry.name + ' · 恢复 ' + suffix++;
    const { payload } = buildCurrentProjectPayload(s);
    const started = revision;
    writing = true;
    try {
      const saved=await api.saveProject({ ...payload, canvases: [...payload.canvases, page] });
      if (get().projectId !== projectId) throw Error('项目已切换，请刷新后查看恢复结果');
      const clean = started === revision;
      set({ canvases: [...get().canvases, page], saveRevision:String(saved.project.saveRevision||'') });
      if (clean) set({saveStatus:'saved'});
      await forgetDeletedCanvas(projectId, entry).catch(()=>get().pushToast('画布已恢复，回收站副本未能移除','info'));
      return page.name;
    } finally {
      writing = false;
    }
  },

  setSidebarTab: (tab) =>
    set((s) => ({
      activeSidebarTab: s.activeSidebarTab === tab ? null : tab,
      sidebarExpanded: s.activeSidebarTab === tab || tab !== 'assets' ? false : s.sidebarExpanded,
    })),
  setSidebarExpanded: (sidebarExpanded) => set({ sidebarExpanded }),
  setEditorDockOpen: (editorDockOpen) => set({ editorDockOpen }),
  setQueueDrawerOpen: (queueDrawerOpen) => set({ queueDrawerOpen }),
  toggleMinimap: () => set((s) => ({ minimapOpen: !s.minimapOpen })),
  openVideoToolsModal: (initialTab = 'keyframes', videoUrl) =>
    set({ videoToolsModal: { open: true, initialTab, videoUrl } }),
  closeVideoToolsModal: () => set((s) => ({ videoToolsModal: { ...s.videoToolsModal, open: false } })),
  openCompareModal: (compareModal) => set({ compareModal }),
  closeCompareModal: () => set({ compareModal: null }),
  openImagePreviewModal: (imagePreviewModal) => set({ imagePreviewModal }),
  closeImagePreviewModal: () => set({ imagePreviewModal: null }),

  runSelectedChain: async (ids) => {
    const s = get();
    const targetSet = new Set(ids);
    const renderNodes = s.nodes.filter((n) => targetSet.has(n.id) && !n.lockedGeneration && !n.activeJobId && (n.kind === 'image' || n.kind === 'video'));
    if (!renderNodes.length) {
      get().pushToast('请框选至少 1 个图片或视频节点以启动一键串行渲染', 'info');
      return;
    }

    // Strict live ComfyUI pre-flight guard ONLY when at least one selected node uses local/remote ComfyUI
    const needsComfy = renderNodes.some((n) => !String(n.modelPreset || '').startsWith('api:'));
    if (needsComfy) {
      const comfyReady = await get().ensureComfyConnected();
      if (!comfyReady) return;
    }

    // Topological sort respecting directed edges among selected render nodes (tie-break left-to-right)
    const idSet = new Set(renderNodes.map((n) => n.id));
    const nodeMap = new Map(s.nodes.map((n) => [n.id,n]));
    const incoming = new Map<string,typeof s.edges>();
    const dependents = new Map<string,string[]>();
    const inDeg = new Map<string, number>();
    renderNodes.forEach((n) => inDeg.set(n.id, 0));
    s.edges.forEach((e) => {
      if(!idSet.has(e.targetId)||!storyboardInput(e,nodeMap.get(e.targetId)))return;
      if(!incoming.has(e.targetId))incoming.set(e.targetId,[]);
      incoming.get(e.targetId)!.push(e);
      if (idSet.has(e.sourceId) && !nodeMap.get(e.targetId)?.fixedInputs?.[e.sourceId]) {
        if(!dependents.has(e.sourceId))dependents.set(e.sourceId,[]);
        dependents.get(e.sourceId)!.push(e.targetId);
        inDeg.set(e.targetId, (inDeg.get(e.targetId) || 0) + 1);
      }
    });
    for(const n of renderNodes){
      const context=(incoming.get(n.id)||[]).find(e=>e.storyLink==='h3_context');
      if(context&&!idSet.has(context.sourceId)&&!n.fixedInputs?.[context.sourceId]&&!nodeMap.get(context.sourceId)?.mediaUrl)
        return get().pushToast(n.title+' 需要上一段视频，请一起选中上一段或使用分镜试渲','info');
      const required=(incoming.get(n.id)||[]).filter(e=>e.storyLink==='reference'||e.storyLink==='guide');
      const empty=required.find(e=>!idSet.has(e.sourceId)&&!n.fixedInputs?.[e.sourceId]&&!nodeMap.get(e.sourceId)?.mediaUrl);
      if(empty)return get().pushToast('请先生成或一同选中「'+nodeMap.get(empty.sourceId)?.title+'」','info');
      if(required.length&&!n.modelPreset?.startsWith('api:')&&!n.modelPreset?.startsWith('custom:')&&
        (incoming.get(n.id)||[]).filter(e=>e.storyLink!=='h3_context'&&isVisualUpstreamNode(nodeMap.get(e.sourceId))).length+(n.pinnedRefUrls?.length||0)>6)
        return get().pushToast(n.title+' 超过本地 H3 的 6 张参考图上限，请减少参考图','error');
    }
    const ordered: CanvasNode[] = [];
    const ready = renderNodes.filter((n) => (inDeg.get(n.id) || 0) === 0).sort((a, b) => a.x - b.x || a.y - b.y);
    const visited = new Set<string>();
    while (ready.length > 0) {
      const cur = ready.shift()!;
      if (visited.has(cur.id)) continue;
      visited.add(cur.id);
      ordered.push(cur);
      for (const target of dependents.get(cur.id) || []) {
        const degree = (inDeg.get(target) || 1) - 1;
        inDeg.set(target,degree);
        if(!degree)ready.push(nodeMap.get(target)!);
      }
      ready.sort((a, b) => a.x - b.x || a.y - b.y);
    }
    if (ordered.length !== renderNodes.length) {
      get().pushToast('选中的渲染节点存在循环连线，请先断开回路','error');
      return;
    }

    const steps = ordered.map((node) => {
      const isVideo = node.kind === 'video';
      const h3ContextSourceId=incoming.get(node.id)?.find(e=>e.storyLink==='h3_context')?.sourceId;
      const upIds: string[] = [];
      const upNodes: CanvasNode[] = [];
      const seenUp = new Set<string>();
      for (const e of incoming.get(node.id) || []) {
        if (seenUp.has(e.sourceId)) continue;
        seenUp.add(e.sourceId);
        const pin=node.fixedInputs?.[e.sourceId]
        if(!pin)upIds.push(e.sourceId)
        const src=nodeMap.get(e.sourceId)
        if(src)upNodes.push(pin?{...src,mediaUrl:pin.url,lastFrameUrl:pin.frame}:src)
      }
      const dependsOnNodeIds = upIds.filter((uidVal) => idSet.has(uidVal));

      const textParts: string[] = [];
      let firstFrameUrl: string | undefined;
      let lastFrameUrl: string | undefined;
      const refImageUrls: string[] = [];
      let refAudioUrl: string | undefined;
      const skillRefs: Array<Record<string, unknown>> = [];
      const extraLoras: Array<{ name: string; strength: number; triggerWord?: string; enabled: boolean }> = [];

      for (const up of upNodes) {
        if(up.id===h3ContextSourceId)continue;
        if (up.kind === 'text' && up.text) textParts.push(up.text);
        if (up.kind === 'lora' && up.loraData && up.loraData.enabled !== false && up.loraData.loraName) {
          extraLoras.push({
            name: up.loraData.loraName,
            strength: up.loraData.strength ?? 0.85,
            triggerWord: up.loraData.triggerWord || '',
            enabled: true,
          });
        }
        if (up.kind === 'skill' && up.skillData && up.skillData.enabled !== false) {
          skillRefs.push({
            skillId: up.skillData.skillId,
            filename: up.skillData.filename,
            name: up.skillData.name || up.title,
            rawContent: up.skillData.rawContent,
            strength: up.skillData.strength ?? 1.0,
            enabled: true,
            useLlmRewrite: up.skillData.useLlmRewrite !== false,
          });
        }
        if (up.kind === 'image' && up.mediaUrl && (!idSet.has(up.id)||!!node.fixedInputs?.[up.id])) {
          if (!firstFrameUrl) firstFrameUrl = up.mediaUrl;
          else if (!lastFrameUrl) lastFrameUrl = up.mediaUrl;
          refImageUrls.push(up.mediaUrl);
        }
        if (up.kind === 'director' && up.directorData?.snapshotUrl) {
          if (!firstFrameUrl) firstFrameUrl = up.directorData.snapshotUrl;
          refImageUrls.push(up.directorData.snapshotUrl);
        }
        if (up.kind === 'video' && up.lastFrameUrl && !firstFrameUrl && (!idSet.has(up.id)||!!node.fixedInputs?.[up.id])) {
          firstFrameUrl = up.lastFrameUrl;
        }
        if (up.kind === 'audio' && up.audioData?.url) {
          refAudioUrl = up.audioData.url;
        }
      }
      for (const pin of node.pinnedRefUrls || []) {
        if (pin.role === 'first') firstFrameUrl = pin.url;
        else if (pin.role === 'last') lastFrameUrl = pin.url;
        refImageUrls.push(pin.url);
      }
      const prompt=composeStudioPrompt(node,textParts,upNodes.filter(n=>n.kind!=='image'||n.mediaUrl||idSet.has(n.id)));
      const presets=isVideo?VIDEO_MODEL_PRESETS:IMAGE_MODEL_PRESETS;
      const preset=node.modelPreset||presets[0].id;
      const defaultSteps=presets.find(p=>p.id===preset)?.steps||s.customWorkflows.find(w=>w.presetId===preset)?.defaultSteps||20;

      return {
        nodeId: node.id,
        projectId: s.projectId,
        canvasId: s.activeCanvasId,
        projectName: s.projectName,shotTags:shotTags(node,s.nodes),
        kind: isVideo ? 'video' : 'image',
        title: node.title,
        prompt,
        mode: isVideo ? node.videoMode || 't2v' : node.imageMode || 't2i',
        ...(isVideo && !node.videoMode?.startsWith('upscale_') && isCompatVideoPreset(preset,s.mediaApiConfig) ? {
          refAudioUrls:upNodes.flatMap(n=>n.kind==='audio'&&n.audioData?.url?[n.audioData.url]:[]),
          refVideoUrls:upNodes.flatMap(n=>n.kind==='video'&&n.mediaUrl&&!n.lastFrameUrl?[n.mediaUrl]:[]),
        }:{}),
        h3ContextSourceId,
        refVideoUrl:upNodes.find(n=>n.id!==h3ContextSourceId&&n.kind==='video'&&n.mediaUrl)?.mediaUrl,
        ...generationSettings(node,preset,defaultSteps,s.mediaApiConfig),
        sourceMediaUrl: isVideo && node.videoMode?.startsWith('upscale_')
          ? upNodes.find(n=>n.kind==='video'&&n.mediaUrl)?.mediaUrl || (/\.(png|webp|jpe?g|gif)(\?|$)/i.test(node.sourceMediaUrl||'')?undefined:node.sourceMediaUrl) || node.mediaUrl || undefined
          : !isVideo && node.imageMode?.startsWith('upscale_')
          ? refImageUrls[0] || firstFrameUrl || node.sourceMediaUrl || node.mediaUrl || undefined
          : node.mediaUrl || firstFrameUrl,
        depthMapUrl: node.depthMapUrl,
        controlImageUrl: node.controlImageUrl,
        firstFrameUrl,
        lastFrameUrl,
        refImageUrls,
        refAudioUrl,
        skillRefs,
        extraLoras,
        dependsOnNodeIds,
        chainInputs: upNodes.flatMap<{id:string;kind:string;url?:string;lastFrameUrl?:string|null}>(up=>{
          if(dependsOnNodeIds.includes(up.id))return [{id:up.id,kind:up.kind,url:undefined,lastFrameUrl:undefined}];
          const url=up.kind==='director'?up.directorData?.snapshotUrl:up.mediaUrl;
          return url && ['image','video','director'].includes(up.kind)
            ? [{id:up.id,kind:up.kind,url,lastFrameUrl:up.lastFrameUrl}] : [];
        }),
        framePins: node.pinnedRefUrls || [],
      };
    });

    for(const step of steps){
      const n=s.nodes.find(n=>n.id===step.nodeId);
      const shot=n?.shotLink&&s.nodes.find(x=>x.id===n.shotLink?.script)?.scriptData?.shots.find(v=>v.id===n.shotLink?.shot);
      if(shot&&step.duration!=null&&shot.duration!==step.duration&&!step.mode.startsWith('upscale_')&&!n?.lockedContent)
        return get().pushToast(step.title+' 剧本 '+shot.duration+' 秒与节点 '+step.duration+' 秒不一致，请回剧本拆镜或调整节点时长','error');
    }
    const commercial=steps.filter(t=>t.modelPreset.startsWith('api:')&&!videoPolicy(t.modelPreset,s.mediaApiConfig).local);
    const klingSteps=commercial.filter(t=>t.kind==='video' && qutuKling(t.modelPreset,s.mediaApiConfig));
    const frameSteps=klingSteps.filter(t=>t.mode==='flf2v');
    const dualFiles=klingSteps.filter(t=>[
      ...t.chainInputs.map(input=>input.kind==='video'?input.lastFrameUrl:input.url),
      ...t.framePins.map(pin=>pin.url)
    ].filter(url=>!url || !/^https?:\/\//i.test(url)).length>1);
    const orderedRefs=new Set([...frameSteps,...dualFiles]);
    const klingNotice=klingReferenceNotice(frameSteps.length>0,dualFiles.length>0);
    const qutuSteps=commercial.filter(t=>t.kind==='video'&&qutuVideo(t.modelPreset,s.mediaApiConfig));
    const hostedSteps=new Set(qutuSteps.filter(t=>t.chainInputs.length||t.refImageUrls.some(u=>!/^https?:\/\//i.test(u))));
    const short=commercial.filter(t=>t.kind==='video').find(t=>(t.duration??0)<videoMinimum(t.modelPreset,s.mediaApiConfig));
    if(short)return get().pushToast(short.title+' 低于模型最短时长，请先调整至 '+videoMinimum(short.modelPreset,s.mediaApiConfig)+' 秒以上','error');
    const missing=steps.filter(t=>t.kind==='video'&&['i2v','flf2v','ref2va'].includes(t.mode)&&!t.refImageUrls.length&&!t.firstFrameUrl&&!t.chainInputs.some(x=>['image','video','director'].includes(x.kind)));
    if(missing.length)return get().pushToast('缺少画面参考，请先生成角色图或上镜尾帧：'+missing.map(t=>t.title).join('、'),'error');
    if(steps.length>1||commercial.length){
      const timings=steps.map(t=>s.queueJobs.filter(j=>j.modelPreset===t.modelPreset&&j.renderMode===t.mode&&j.status==='completed'&&j.elapsedSec).map(j=>j.elapsedSec!).sort((a,b)=>a-b));
      const duration=steps.reduce((a,t)=>a+(t.kind==='video'?(t.duration??0):0),0);
      const fullVideos=steps.filter(t=>t.kind==='video'&&t.mode.startsWith('upscale_')).length;
      const videoHint=[duration?'生成 '+duration+' 秒':'',fullVideos?'整片超分 '+fullVideos+' 项':''].filter(Boolean).join(' · ');
      const prices=commercial.map(t=>modelInfo(t.modelPreset,s.mediaApiConfig)?.pricePerSecond);
      const cost=prices.length&&prices.every(Boolean)?'预计 ¥'+prices.reduce<number>((sum,p,i)=>sum+p!*(commercial[i].duration??0),0).toFixed(2):commercial.length?'单价未知，按渠道结算':'';
      const eta=timings.every(a=>a.length)?'按历史串行约 '+Math.ceil(timings.reduce((n,a)=>n+a[Math.floor(a.length/2)],0))+' 秒':'缺少历史耗时';
      const previous=commercial.filter(t=>s.nodes.find(n=>n.id===t.nodeId)?.mediaUrl).length;
      if(!window.confirm('提交 '+steps.length+' 项生成任务？\n本地 / ComfyUI '+(steps.length-commercial.length)+' 项 · 商业 API '+commercial.length+' 项'+(videoHint?' · '+videoHint:'')+'\n'+eta+'　'+cost+(hostedSteps.size?'\n'+qutuNotice:'')+(klingNotice?'\n'+klingNotice:'')+(previous?'\n其中 '+previous+' 项已有成片，重新生成可能再次收费。':'')))return;
    }
    const targetNodeIds = Array.from(idSet);
    if(get().projectId!==s.projectId||get().activeCanvasId!==s.activeCanvasId){
      get().pushToast('画布已切换，未提交串行任务','info');return;
    }
    if(!canSubmitFrom(s,renderNodes))return get().pushToast('所选节点已变化或正在生成，未重复提交','info');
    const finish=beginSubmission({projectId:s.projectId,canvasId:s.activeCanvasId},targetNodeIds);
    if(!finish)return;
    try {
      set((st) => ({
        queueDrawerOpen: true,
        nodes: st.nodes.map((n) =>
          idSet.has(n.id) ? { ...n, status: 'queued', progress: 0, indeterminate:true, statusMessage: '正在提交串行接力任务…', activeJobId: null } : n
        ),
      }));
      const res = await api.generateChain(steps.map(t=>({
        ...t,
        ...(hostedSteps.has(t)?{qutuImageHost:'tmp0.cc'}:{}),
        ...(orderedRefs.has(t)?{qutuKlingOrderedRefs:true}:{}),
      })));
      const confirmed=finish(res.jobs||[]);
      await get().refreshQueue();
      if(!confirmed)return get().pushToast('部分任务未返回编号，请先核对队列','error');
      get().pushToast(`已启动 ${res.count} 个节点的拓扑串行渲染（自动尾帧接力 + 显存清理）`, 'success');
    } catch (err) {
      if(finish([],(err as Error).message))return get().pushToast('已在队列中确认任务，请查看队列进度','info');
      get().pushToast((err as Error).message, 'error');
    }
  },

  setViewport: (panX, panY, zoom) => set({ panX, panY, zoom: Math.max(0.2, Math.min(2.2, zoom)) }),

  setZoom: (nextZoom, centerX, centerY) => {
    const clamped = Math.max(0.2, Math.min(2.2, Number(nextZoom.toFixed(2))));
    const { panX, panY, zoom } = get();
    if (centerX !== undefined && centerY !== undefined) {
      const wx = (centerX - panX) / zoom;
      const wy = (centerY - panY) / zoom;
      set({ zoom: clamped, panX: centerX - wx * clamped, panY: centerY - wy * clamped });
    } else {
      set({ zoom: clamped });
    }
  },

  fitView: (vw, vh) => {
    const { nodes } = get();
    if (!nodes.length) {
      set({ panX: 0, panY: 0, zoom: 1 });
      return;
    }
    const minX = Math.min(...nodes.map((n) => n.x)) - 56;
    const minY = Math.min(...nodes.map((n) => n.y)) - 64;
    const maxX = Math.max(...nodes.map((n) => n.x + n.width)) + 56;
    const maxY = Math.max(...nodes.map((n) => n.y + n.height)) + 84;
    const bw = Math.max(300, maxX - minX);
    const bh = Math.max(240, maxY - minY);
    const z = Math.max(0.18, Math.min(1.15, Math.min((vw - 140) / bw, (vh - 150) / bh)));
    const panX = (vw - bw * z) / 2 - minX * z + 30;
    const panY = (vh - bh * z) / 2 - minY * z;
    set({ panX, panY, zoom: Number(z.toFixed(2)) });
  },

  focusNode: (id) => {
    const { nodes, zoom } = get();
    const target = nodes.find((n) => n.id === id);
    if (!target) return;
    const cx = window.innerWidth / 2 + 120;
    const cy = window.innerHeight / 2 - 40;
    const targetZoom = Math.max(0.75, Math.min(1.1, zoom));
    set({
      groups:get().groups.map(g=>g.collapsed&&g.nodeIds.includes(id)?{...g,collapsed:false}:g),
      selectedNodeIds: [id],
      selectedEdgeIds: [],
      zoom: targetZoom,
      panX: cx - (target.x + target.width / 2) * targetZoom,
      panY: cy - (target.y + target.height / 2) * targetZoom,
    });
  },

  setToolMode: (toolMode) => set({ toolMode }),
  toggleSnapGrid: () => set((s) => ({ snapToGrid: !s.snapToGrid, showGrid: true })),

  addNode: (kind, x, y, overrides) => {
    const state = get();
    state.pushHistory();
    const snappedX = state.snapToGrid ? Math.round(x / 16) * 16 : x;
    const snappedY = state.snapToGrid ? Math.round(y / 16) * 16 : y;
    const effectiveVramMB =
      state.comfy.mode === 'cloud'
        ? state.comfy.remoteGpu?.vramTotalMB || 24000
        : state.comfy.remoteGpu?.vramTotalMB || state.hardware?.gpu?.vramTotalMB || 0;
    const upscale=(kind==='video'?overrides?.videoMode:overrides?.imageMode)?.startsWith('upscale_');
    const defaults=(kind==='image'||kind==='video')&&!upscale&&!overrides?.modelPreset&&!overrides?.mediaUrl
      ? modelDefault(kind,modelItems(kind,state.customWorkflows,state.mediaApiConfig)) : undefined;
    const node = createInitialNode(kind, snappedX, snappedY, state.nodes, overrides, effectiveVramMB, defaults);
    if(kind==='script'&&node.scriptData&&!overrides?.scriptData){
      const choice=modelDefault('video',modelItems('video',state.customWorkflows,state.mediaApiConfig));
      if(choice.hasOverride) Object.assign(node.scriptData,{followVideoDefault:true,videoPreset:choice.model.id,tier:choice.model.resolution||'480P'});
    }
    if(defaults&&!defaults.preset&&state.comfy.mode!=='cloud'&&!defaults.model.isApi&&!defaults.model.isCustom&&kind==='video'&&
      !overrides?.resolutionTier&&localStorage.getItem('qiyu.lowSpecVideo')==='1'){
      node.resolutionTier=effectiveVramMB>8192?'480P':'384P';
      if(!overrides?.clipDuration)node.clipDuration=3;
    }
    if (kind === 'video') {
      const minimum=defaults?videoMinimum(node.modelPreset,state.mediaApiConfig):1;
      node.clipDuration=videoSeconds(Math.max(minimum,node.clipDuration??5),videoLimit(node.modelPreset,state.mediaApiConfig,node.resolutionTier));
    }
    set((s) => ({
      nodes: [...s.nodes, node],
      selectedNodeIds: [node.id],
      selectedEdgeIds: [],
    }));
    return node;
  },

  updateNode: (id, patch) =>
    set((s) => {
      const src=s.nodes.find(x=>x.id===id);
      // Only a duration edit may overwrite the screenplay, never a model's automatic clamp.
      const requestedSeconds = patch.shotLink ? undefined : patch.clipDuration;
      if(src?.boardAuto&&patch.modelPreset&&src.modelPreset!==patch.modelPreset&&!('boardAuto' in patch))patch={...patch,boardAuto:false};
      if (src?.kind === 'video' && ('modelPreset' in patch || 'clipDuration' in patch || 'resolutionTier' in patch)) {
        const preset = 'modelPreset' in patch ? patch.modelPreset : src.modelPreset;
        const seconds = videoSeconds(patch.clipDuration ?? src.clipDuration, videoLimit(preset, s.mediaApiConfig, patch.resolutionTier ?? src.resolutionTier));
        if ('clipDuration' in patch || seconds !== src.clipDuration) patch = { ...patch, clipDuration: seconds };
      }
      const explicitSeconds = requestedSeconds === patch.clipDuration ? requestedSeconds : undefined;
      const nextShots=patch.scriptData && new Map(patch.scriptData.shots?.map(t=>[t.id,t]));
      const priorShots=nextShots && new Map(src?.scriptData?.shots?.map(t=>[t.id,t]));
      return {
      nodes: s.nodes.map(n=>{
        if(n.id!==id){
          if(n.shotLink?.script===id&&nextShots&&!n.lockedContent&&!n.activeJobId&&!src?.lockedContent){
            const t=nextShots.get(n.shotLink.shot)
            const prev=priorShots?.get(n.shotLink.shot)
            if(t&&(!prev||prev.h3Prompt!==t.h3Prompt||prev.arc!==t.arc||prev.shotNumber!==t.shotNumber||prev.duration!==t.duration))
              return {...n,prompt:t.h3Prompt??n.prompt,title:'镜头 '+t.shotNumber+' · '+t.arc,clipDuration:videoSeconds(t.duration,videoLimit(n.modelPreset,s.mediaApiConfig,n.resolutionTier))}
          }
          if(n.scriptData&&!n.lockedContent&&!patch.shotLink&&(patch.prompt!==undefined||explicitSeconds!==undefined)){
            if(src?.shotLink?.script===n.id&&!src.lockedContent)return {...n,scriptData:{...n.scriptData,shots:n.scriptData.shots.map(t=>t.id===src.shotLink?.shot?{...t,h3Prompt:patch.prompt??t.h3Prompt,manualPrompt:patch.prompt!==undefined&&patch.prompt!==t.h3Prompt?true:t.manualPrompt,duration:explicitSeconds??t.duration}:t)}}
          }
          return n
        }
        if(!n.lockedContent||patch.lockedContent===false)return {...n,...patch};
        const keep=new Set(['depthMapUrl','controlImageUrl','fixedInputs','scriptData','prompt','advanced','presets','text','modelPreset','videoMode','imageMode','nativeAudio','clipDuration','resolutionTier','aspect','brief','batchCount','pinnedRefUrls']);
        return {...n,...Object.fromEntries(Object.entries(patch).filter(([k])=>!keep.has(k)))};
      }),
      };
    }),

  moveNodes: (ids, dx, dy) =>
    set((s) => ({
      nodes: s.nodes.map((n) => (ids.includes(n.id) && !n.lockedPosition ? { ...n, x: n.x + dx, y: n.y + dy } : n)),
    })),

  duplicateNodes: (ids, { source, offset, drag } = {}) => {
    const { nodes, edges, groups } = source ?? get();
    const wanted = new Set(ids);
    const picked = nodes.filter((n) => wanted.has(n.id));
    if (!picked.length) return;
    get().pushHistory();
    const idMap = new Map<string, string>();
    const clones: CanvasNode[] = picked.map((n) => {
      const nextId = uid(n.kind);
      idMap.set(n.id, nextId);
      return {
        ...JSON.parse(JSON.stringify(n)),
        id: nextId,
        title: `${n.title} 副本`,
        x: n.x + (offset?.x ?? 48),
        y: n.y + (offset?.y ?? 48),
        groupId: null,
        status: n.mediaUrl ? 'completed' : 'idle',
        progress: n.mediaUrl ? 100 : 0,
      };
    });
    for(const n of clones){
      n.activeJobId=null
      n.renderStartedAt=null
      n.indeterminate=false
      n.statusMessage=undefined
      n.lastElapsedSec=null
      n.trial=undefined
      if(drag)n.lockedPosition=false
      if(n.linkSource && idMap.has(n.linkSource))n.linkSource=idMap.get(n.linkSource)
      if(n.scriptOwner)n.scriptOwner=idMap.get(n.scriptOwner);
      if(n.shotLink)n.shotLink=idMap.has(n.shotLink.script)?{...n.shotLink,script:idMap.get(n.shotLink.script)!}:undefined
      if(n.fixedInputs)n.fixedInputs=Object.fromEntries(Object.entries(n.fixedInputs).filter(([key])=>idMap.has(key)).map(([key,value])=>[idMap.get(key)!,value]))
    }
    const clonedGroups=groups.filter(g=>g.nodeIds.length&&g.nodeIds.every(id=>idMap.has(id))).map(g=>({
      ...g,id:uid('group'),title:g.title+' 副本',nodeIds:g.nodeIds.map(id=>idMap.get(id)!)
    }));
    for(const n of clones){
      n.groupId=clonedGroups.find(g=>g.nodeIds.includes(n.id))?.id||null;
      if(n.editorData)for(const clip of n.editorData.clips){
        if(clip.sourceNodeId && (source || idMap.has(clip.sourceNodeId))) clip.sourceNodeId=idMap.get(clip.sourceNodeId);
      }
    }
    const clonedEdges: CanvasEdge[] = edges
      .filter((e) => idMap.has(e.sourceId) && idMap.has(e.targetId))
      .map((e) => ({
        ...e,
        id: uid('edge'),
        sourceId: idMap.get(e.sourceId)!,
        targetId: idMap.get(e.targetId)!,
      }));
    // Compact numbered picture labels when copying only some inputs. Keep frame roles intact.
    if (source || drag) {
      const counters = new Map<string,number>();
      for (const e of clonedEdges) {
        if (!/^<Picture \d+>$/i.test(e.label || '')) continue;
        const index = (counters.get(e.targetId) || 0) + 1;
        counters.set(e.targetId,index);
        e.label = '<Picture '+index+'>';
      }
    }
    set((s) => ({
      nodes: [...s.nodes, ...clones],
      groups: [...s.groups,...clonedGroups],
      edges: [...s.edges, ...clonedEdges],
      selectedNodeIds: clones.map((c) => c.id),
      selectedEdgeIds: [],
    }));
    get().pushToast(`${source ? "已粘贴" : "已创建"} ${clones.length} 个节点${source ? "" : "副本"}`, 'success');
  },

  alignSelected: (mode) => {
    const { nodes, selectedNodeIds } = get();
    const picked = nodes.filter((n) => selectedNodeIds.includes(n.id));
    if (picked.length < 2) return;
    get().pushHistory();
    const pos = new Map<string, { x: number; y: number }>();
    if (mode === 'left') {
      const minX = Math.min(...picked.map((n) => n.x));
      picked.forEach((n) => pos.set(n.id, { x: minX, y: n.y }));
    } else if (mode === 'top') {
      const minY = Math.min(...picked.map((n) => n.y));
      picked.forEach((n) => pos.set(n.id, { x: n.x, y: minY }));
    } else if (mode === 'centerX') {
      const avgCx = picked.reduce((acc, n) => acc + n.x + n.width / 2, 0) / picked.length;
      picked.forEach((n) => pos.set(n.id, { x: Math.round(avgCx - n.width / 2), y: n.y }));
    } else if (mode === 'row') {
      const sorted = [...picked].sort((a, b) => a.x - b.x);
      let cx = sorted[0].x;
      const baseY = Math.min(...sorted.map((n) => n.y));
      sorted.forEach((n) => {
        pos.set(n.id, { x: cx, y: baseY });
        cx += n.width + 64;
      });
    } else if (mode === 'grid') {
      const cols = Math.max(2, Math.ceil(Math.sqrt(picked.length)));
      const baseX = Math.min(...picked.map((n) => n.x));
      const baseY = Math.min(...picked.map((n) => n.y));
      let y=baseY
      const widths=Array.from({length:cols},(_,col)=>Math.max(...picked.filter((_,i)=>i%cols===col).map(n=>n.width)))
      for(let i=0;i<picked.length;i+=cols){
        const row=picked.slice(i,i+cols)
        let x=baseX
        row.forEach((n,j)=>{pos.set(n.id,{x,y});x+=widths[j]+64})
        y+=Math.max(...row.map(n=>n.height))+90
      }
    }
    if(mode==='grid'||mode==='row')clearFixed(nodes,pos)
    set((s) => ({
      nodes: s.nodes.map((n) => (pos.has(n.id) && !n.lockedPosition ? { ...n, ...pos.get(n.id)! } : n)),
    }));
    get().pushToast('已完成选中节点对齐排版', 'success');
  },

  deleteNodeById: (id) => {
    get().pushHistory();
    set((s) => ({
      nodes: s.nodes.filter((n) => n.id !== id),
      edges: s.edges.filter((e) => e.sourceId !== id && e.targetId !== id),
      groups: s.groups
        .map((g) => ({ ...g, nodeIds: g.nodeIds.filter((nid) => nid !== id) }))
        .filter((g) => g.nodeIds.length > 1),
      selectedNodeIds: s.selectedNodeIds.filter((nid) => nid !== id),
      selectedEdgeIds: [],
      expandedPanelNodeId: s.expandedPanelNodeId === id ? null : s.expandedPanelNodeId,
    }));
  },

  deleteSelected: () => {
    const cur = get();
    if (cur.selectedEdgeIds.length) return cur.deleteEdges(cur.selectedEdgeIds);
    if (!cur.selectedNodeIds.length) return;
    cur.pushHistory();
    set((s) => {
      if (!s.selectedNodeIds.length) return s;
      const drop = new Set(s.selectedNodeIds);
      return {
        nodes: s.nodes.filter((n) => !drop.has(n.id)),
        edges: s.edges.filter((e) => !drop.has(e.sourceId) && !drop.has(e.targetId)),
        groups: s.groups
          .map((g) => ({ ...g, nodeIds: g.nodeIds.filter((nid) => !drop.has(nid)) }))
          .filter((g) => g.nodeIds.length > 1),
        selectedNodeIds: [],
        expandedPanelNodeId: drop.has(s.expandedPanelNodeId || '') ? null : s.expandedPanelNodeId,
      };
    });
  },

  selectNodes: (selectedNodeIds) => set({ selectedNodeIds, selectedEdgeIds: [] }),
  selectEdges: (ids) => set((s) => ({
    selectedEdgeIds: [...new Set(ids)],
    selectedNodeIds: ids.length ? [] : s.selectedNodeIds,
  })),

  addEdge: (sourceId, targetId, role = 'context', label) => {
    if (sourceId === targetId) return;
    if (get().edges.some((e) => e.sourceId === sourceId && e.targetId === targetId)) return;
    get().pushHistory();

    const state = get();
    const srcNode = state.nodes.find((n) => n.id === sourceId);
    const dstNode = state.nodes.find((n) => n.id === targetId);
    const newEdge: CanvasEdge = { id: uid('edge'), sourceId, targetId, role, label };
    const nextEdges = relabelIncomingVisualEdges([...state.edges, newEdge], state.nodes, targetId);

    // Smart Multi-Reference Auto-Upgrade: when 2+ image nodes connect into a Video node still in t2v/i2v,
    // automatically upgrade to Ref2VA while strictly preserving edge connection order (<Picture 1>, <Picture 2>, ...)!
    if (srcNode?.kind === 'image' && dstNode?.kind === 'video') {
      const imgEdges = nextEdges.filter((e) => {
        if (e.targetId !== targetId || !storyboardInput(e,dstNode)) return false;
        const n = state.nodes.find((x) => x.id === e.sourceId);
        return n?.kind === 'image';
      });
      if (imgEdges.length >= 2 && (dstNode.videoMode === 't2v' || dstNode.videoMode === 'i2v' || !dstNode.videoMode)) {
        const shouldUpgradePreset = !dstNode.modelPreset || dstNode.modelPreset.startsWith('h3-fl2va') || dstNode.modelPreset === 'h3-singularity-pika';
        set((s) => ({
          edges: nextEdges,
          nodes: s.nodes.map((n) =>
            n.id === targetId
              ? {
                  ...n,
                  videoMode: 'ref2va',
                  modelPreset: shouldUpgradePreset ? 'h3-cinema-pro' : n.modelPreset,
                  advanced: n.advanced
                    ? { ...n.advanced, steps: shouldUpgradePreset ? 20 : n.advanced.steps, loraName: '' }
                    : n.advanced,
                }
              : n
          ),
        }));
        get().pushToast(
          `已连入 ${imgEdges.length} 张参考图，已按连线顺序编号并切换为「多图参考 Ref2VA」`,
          'success'
        );
        return;
      }
    }

    set({ edges: nextEdges });
  },

  deleteEdge: (id) => get().deleteEdges([id]),

  deleteEdges: (ids) => {
    const { edges, nodes, pushHistory } = get();
    const drop = new Set(ids);
    const targets = new Set<string>();
    let remaining = edges.filter((edge) => {
      if (!drop.has(edge.id)) return true;
      targets.add(edge.targetId);
      return false;
    });
    if (!targets.size) return;
    // One undo restores the entire selection, including original picture numbers.
    pushHistory();
    for (const targetId of targets) {
      remaining = relabelIncomingVisualEdges(remaining, nodes, targetId);
    }
    set({ edges: remaining, selectedEdgeIds: [] });
  },

  reorderIncomingEdge: (targetId, edgeId, direction) => {
    const s = get();
    const nodeMap = new Map(s.nodes.map((n) => [n.id, n]));
    const visualIncoming = s.edges.filter((e) => e.targetId === targetId && e.storyLink!=='h3_context' && storyboardInput(e,nodeMap.get(targetId)) && isVisualUpstreamNode(nodeMap.get(e.sourceId)));
    const curPos = visualIncoming.findIndex((e) => e.id === edgeId);
    const swapPos = curPos + direction;
    if (curPos < 0 || swapPos < 0 || swapPos >= visualIncoming.length) return;

    const edgeA = visualIncoming[curPos];
    const edgeB = visualIncoming[swapPos];
    const idxA = s.edges.findIndex((e) => e.id === edgeA.id);
    const idxB = s.edges.findIndex((e) => e.id === edgeB.id);
    if (idxA < 0 || idxB < 0) return;

    get().pushHistory();
    const swapped = [...s.edges];
    swapped[idxA] = edgeB;
    swapped[idxB] = edgeA;
    const relabeled = relabelIncomingVisualEdges(swapped, s.nodes, targetId);
    set({ edges: relabeled });
  },

  moveIncomingEdge: (targetId, fromEdgeId, toEdgeId) => {
    if (fromEdgeId === toEdgeId) return;
    const s = get();
    const nodeMap = new Map(s.nodes.map((n) => [n.id, n]));
    const visualSlots: number[] = [];
    const visualEdges: CanvasEdge[] = [];
    s.edges.forEach((e, idx) => {
      if (e.targetId === targetId && e.storyLink!=='h3_context' && storyboardInput(e,nodeMap.get(targetId)) && isVisualUpstreamNode(nodeMap.get(e.sourceId))) {
        visualSlots.push(idx);
        visualEdges.push(e);
      }
    });
    const fromPos = visualEdges.findIndex((e) => e.id === fromEdgeId);
    const toPos = visualEdges.findIndex((e) => e.id === toEdgeId);
    if (fromPos < 0 || toPos < 0 || fromPos === toPos) return;

    get().pushHistory();
    const reordered = [...visualEdges];
    const [moved] = reordered.splice(fromPos, 1);
    reordered.splice(toPos, 0, moved);

    const nextEdges = [...s.edges];
    visualSlots.forEach((slotIdx, i) => {
      nextEdges[slotIdx] = reordered[i];
    });
    set({ edges: relabelIncomingVisualEdges(nextEdges, s.nodes, targetId) });
  },

  groupNameEdit: null,
  renameGroup: (id, value) => {
    const title = value.trim();
    const group = get().groups.find(g => g.id === id);
    if (!title || !group || group.title === title) return;
    get().pushHistory();
    set(s => ({ groups: s.groups.map(g => g.id === id ? { ...g, title } : g) }));
  },

  groupSelected: (promptForName = false) => {
    const { selectedNodeIds, groups } = get();
    if (selectedNodeIds.length < 2) {
      get().pushToast('请先框选或 Shift 多选至少 2 个节点再按 Ctrl+G 打组', 'info');
      return;
    }
    if (promptForName) {
      const existing = groups.find(g => g.nodeIds.length === selectedNodeIds.length &&
        selectedNodeIds.every(id => g.nodeIds.includes(id)));
      if (existing) {
        set({ groupNameEdit: { id: existing.id, fresh: false } });
        return;
      }
    }
    get().pushHistory();
    const newGroup: NodeGroup = {
      id: uid('grp'),
      title: `分镜工作流组 ${groups.length + 1}`,
      nodeIds: [...selectedNodeIds],
      color: 'rgba(56, 189, 248, 0.14)',
    };
    set((s) => ({
      groupNameEdit: promptForName ? { id: newGroup.id, fresh: true } : null,
      groups: [...s.groups.map(g=>({...g,nodeIds:g.nodeIds.filter(id=>!selectedNodeIds.includes(id))})).filter(g=>g.nodeIds.length>1), newGroup],
      nodes: s.nodes.map((n) => (selectedNodeIds.includes(n.id) ? { ...n, groupId: newGroup.id } : n)),
    }));
    if (!promptForName) get().pushToast(`已将 ${selectedNodeIds.length} 个节点打组`, 'success');
  },

  ungroupSelected: () => {
    const { selectedNodeIds } = get();
    get().pushHistory();
    const drop = new Set(selectedNodeIds);
    set((s) => ({
      groups: s.groups
        .map((g) => ({ ...g, nodeIds: g.nodeIds.filter((nid) => !drop.has(nid)) }))
        .filter((g) => g.nodeIds.length > 1),
      nodes: s.nodes.map((n) => (drop.has(n.id) ? { ...n, groupId: null } : n)),
    }));
    get().pushToast('已取消选中节点打组', 'info');
  },

  attachNodesToAgent: (ids) => {
    set((s) => ({
      agentAttachedNodeIds: Array.from(new Set([...s.agentAttachedNodeIds, ...ids])),
      agentOpen: true,
    }));
    get().pushToast(`已将 ${ids.length} 个选中节点添加到创作Agent 上下文`, 'success');
  },

  toggleAttachedNodeForAgent: (id) => {
    const s = get();
    const exists = s.agentAttachedNodeIds.includes(id);
    const node = s.nodes.find((n) => n.id === id);
    const next = exists
      ? s.agentAttachedNodeIds.filter((x) => x !== id)
      : [...s.agentAttachedNodeIds, id];
    set({ agentAttachedNodeIds: next, agentOpen: true });
    if (node) {
      get().pushToast(
        exists ? `已从创作Agent 移除「${node.title}」` : `已拾取「${node.title}」到创作Agent 上下文`,
        'info'
      );
    }
  },

  setAgentPickMode: (agentPickMode) => set({ agentPickMode }),

  attachAssetToAgent: (asset) => {
    set((s) => ({
      agentAttachedAssets: s.agentAttachedAssets.some((a) => a.id === asset.id)
        ? s.agentAttachedAssets
        : [...s.agentAttachedAssets, asset],
      agentOpen: true,
    }));
    get().pushToast(`已将资产「${asset.name.slice(0, 18)}」添加到创作Agent Chat`, 'success');
  },

  removeAttachedAsset: (id) =>
    set((s) => ({ agentAttachedAssets: s.agentAttachedAssets.filter((a) => a.id !== id) })),

  clearAgentAttachments: () => set({ agentAttachedNodeIds: [], agentAttachedAssets: [] }),

  sendSelectedToEditor: (ids, openFull = false,targetId,policy) => {
    const state = get();
    const picked = state.nodes.filter((n) => ids.includes(n.id));
    const mediaVideos = picked.filter((n) => n.kind === 'video' && n.mediaUrl);
    const mediaAudios = picked.filter((n) => n.kind === 'audio' && n.audioData?.url);

    const editors=state.nodes.filter(n=>n.kind==='editor');
    const related=editors.filter(ed=>picked.some(v=>ed.scriptOwner&&ed.scriptOwner===v.shotLink?.script ||
      state.edges.some(e=>e.role==='timeline'&&e.targetId===ed.id&&e.sourceId===v.id)));
    let editorNode = targetId?editors.find(e=>e.id===targetId):related.length===1?related[0]:editors.length===1?editors[0]:undefined;
    if(targetId&&!editorNode)return state.pushToast('目标剪辑器已移除，请重新选择','info');
    const conflict=editorNode?.editorData?.clips.some(c=>mediaVideos.some(v=>v.id===c.sourceNodeId&&c.url!==v.mediaUrl));
    if((!editorNode&&editors.length>1)||(conflict&&!policy)){
      set({editorTransfer:{ids,canvas:state.activeCanvasId,open:openFull,target:editorNode?.id}});
      return;
    }
    if(!batchingHistory) return get().batchEdit(()=>get().sendSelectedToEditor(ids,openFull,targetId,policy));
    if (!editorNode) {
      const maxX = picked.length ? Math.max(...picked.map((n) => n.x + n.width)) + 110 : 520;
      const avgY = picked.length ? picked.reduce((a, b) => a + b.y, 0) / picked.length : 180;
      editorNode = state.addNode('editor', maxX, avgY, { title: '剪辑预览' });
    }

    const existingClips = (editorNode.editorData?.clips || []).map(c=>{
      const newer=mediaVideos.find(v=>v.id===c.sourceNodeId);
      if(policy!=='replace'||!newer?.mediaUrl||newer.mediaUrl===c.url)return c;
      const duration=newer.duration||newer.clipDuration||5;
      const trimStart=c.trimStart<duration?c.trimStart:0;
      const trimEnd=c.trimEnd>=c.duration||c.trimEnd<=trimStart?duration:Math.min(duration,c.trimEnd);
      return {...c,url:newer.mediaUrl,title:newer.title,duration,trimStart,trimEnd};
    });
    const newClips = mediaVideos
      .filter((v) => !existingClips.some((c) => c.sourceNodeId === v.id&&(policy!=='append'||c.url===v.mediaUrl)))
      .map((v) => ({
        id: uid('clip'),
        sourceNodeId: v.id,
        title: v.title,
        url: v.mediaUrl!,
        duration: v.duration || v.clipDuration || 5,
        trimStart: 0,
        trimEnd: v.duration || v.clipDuration || 5,
        speed: 1,
        fadeIn: 0.25,
        fadeOut: 0.25,
        nativeVolume: 1,
        muteNative: false,
      }));

    const existingAudios = editorNode.editorData?.audioTracks || [];
    const newAudios = mediaAudios
      .filter((a) => !existingAudios.some((t) => t.url === a.audioData!.url))
      .map((a) => ({
        id: uid('aud'),
        kind: 'bgm' as const,
        title: a.audioData!.name || a.title,
        url: a.audioData!.url,
        startTime: 0,
        duration: a.audioData!.duration || 10,
        volume: 0.85,
        muted: false,
      }));

    picked.forEach((p) => {
      if (p.id !== editorNode!.id && (p.kind === 'video' || p.kind === 'audio')) {
        state.addEdge(p.id, editorNode!.id, 'timeline', '去剪辑');
      }
    });

    state.updateNode(editorNode.id, {
      editorData: {
        ...editorNode.editorData,
        projectTitle: editorNode.editorData?.projectTitle || state.projectName || 'MiniMax_H3_成片',
        exportResolution: editorNode.editorData?.exportResolution || '1280x720',
        fps: editorNode.editorData?.fps || 24,
        clips: [...existingClips, ...newClips],
        audioTracks: [...existingAudios, ...newAudios],
        exportedUrl: editorNode.editorData?.exportedUrl,
        exportedDuration: editorNode.editorData?.exportedDuration,
      },
    });

    set({editorTargetId:editorNode.id,editorTransfer:undefined});
    if (openFull) {
      set({ expandedPanelNodeId: editorNode.id, editorDockOpen: false });
    } else {
      set({ editorDockOpen: true, selectedNodeIds: [editorNode.id], selectedEdgeIds: [] });
    }
    state.pushToast(
      newClips.length > 0
        ? `已将 ${newClips.length} 条镜头送入剪辑器轨道`
        : conflict&&policy==='replace'?'已同步镜头版本，保留剪辑参数':'已打开时间线，没有重复添加镜头',
      'success'
    );
  },

  saveSelectionAsSkill: async (name, ids) => {
    const { nodes, edges } = get();
    const picked = nodes.filter((n) => ids.includes(n.id));
    if (!picked.length) return;
    const minX = Math.min(...picked.map((n) => n.x));
    const minY = Math.min(...picked.map((n) => n.y));
    const relNodes = picked.map((n) => ({
      ...JSON.parse(JSON.stringify(n)),
      x: n.x - minX,
      y: n.y - minY,
    }));
    const idSet = new Set(ids);
    const relEdges = edges.filter((e) => idSet.has(e.sourceId) && idSet.has(e.targetId));
    await api.saveSkill({
      name: name.trim() || `自定义 Skill (${picked.length}节点)`,
      description: `包含 ${picked.map((n) => n.title).slice(0, 4).join(' → ')}`,
      nodes: relNodes,
      edges: relEdges,
    });
    await get().refreshSkills();
    get().pushToast(`已保存为本地 Skill「${name.trim() || '自定义 Skill'}」，可在左侧「素材广场 → 我的Skill」一键复用`, 'success');
  },

  instantiateSkill: (skill) => {
    const state = get();
    const cx = (window.innerWidth / 2 - state.panX) / state.zoom - 180;
    const cy = (window.innerHeight / 2 - state.panY) / state.zoom - 120;
    const idMap = new Map<string, string>();
    const spawned: CanvasNode[] = skill.nodes.map((n) => {
      const nextId = uid(n.kind);
      idMap.set(n.id, nextId);
      return {
        ...JSON.parse(JSON.stringify(n)),
        id: nextId,
        x: Math.round(cx + n.x),
        y: Math.round(cy + n.y),
        status: n.mediaUrl ? 'completed' : 'idle',
      };
    });
    const spawnedEdges: CanvasEdge[] = (skill.edges || [])
      .filter((e) => idMap.has(e.sourceId) && idMap.has(e.targetId))
      .map((e) => ({
        ...e,
        id: uid('edge'),
        sourceId: idMap.get(e.sourceId)!,
        targetId: idMap.get(e.targetId)!,
      }));
    set((s) => ({
      nodes: [...s.nodes, ...spawned],
      edges: [...s.edges, ...spawnedEdges],
      selectedNodeIds: spawned.map((n) => n.id),
      selectedEdgeIds: [],
    }));
    get().pushToast(`已从 Skill「${skill.name}」一键生成 ${spawned.length} 个连线节点`, 'success');
  },

  autoLayout: () => {
    const { nodes, edges } = get();
    if (!nodes.length) return;
    get().pushHistory();
    const inDeg = new Map<string, number>();
    nodes.forEach((n) => inDeg.set(n.id, 0));
    edges.forEach((e) => inDeg.set(e.targetId, (inDeg.get(e.targetId) || 0) + 1));

    const layer = new Map<string, number>();
    const queue = nodes.filter((n) => (inDeg.get(n.id) || 0) === 0).map((n) => n.id);
    queue.forEach((id) => layer.set(id, 0));
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const l = layer.get(cur) || 0;
      for (const e of edges) {
        if (e.sourceId === cur) {
          layer.set(e.targetId, Math.max(layer.get(e.targetId) || 0, l + 1));
          const remaining = (inDeg.get(e.targetId) || 0) - 1;
          inDeg.set(e.targetId, remaining);
          if (remaining === 0) queue.push(e.targetId);
        }
      }
    }
    nodes.forEach((n) => {
      if (!layer.has(n.id)) layer.set(n.id, 0);
    });

    const cols = new Map<number, CanvasNode[]>();
    nodes.forEach((n) => {
      const c = layer.get(n.id) || 0;
      if (!cols.has(c)) cols.set(c, []);
      cols.get(c)!.push(n);
    });

    const positioned = new Map<string, { x: number; y: number }>();
    const sortedCols = [...cols.keys()].sort((a, b) => a - b);
    let cursorX = 110;
    for (const colIdx of sortedCols) {
      const list = cols.get(colIdx)!;
      let cursorY = 148;
      let maxW = 320;
      for (const n of list) {
        positioned.set(n.id, { x: cursorX, y: cursorY });
        cursorY += n.height + 72;
        maxW = Math.max(maxW, n.width);
      }
      cursorX += maxW + 140;
    }

    clearFixed(nodes,positioned,true)
    set((s) => ({
      nodes: s.nodes.map((n) => {
        const pos = positioned.get(n.id);
        return pos ? { ...n, x: pos.x, y: pos.y } : n;
      }),
    }));
    get().pushToast('已按数据流拓扑自动排版', 'success');
  },

  spawnStoryboardPipeline: (story, shots, originNodeId, bible, settings) => {
   let spawnedScriptId: string | undefined;
   get().batchEdit(() => {
    if(!shots.length)return;
    const state = get();
    const baseNode = originNodeId ? state.nodes.find((n) => n.id === originNodeId) : null;
    const maxExistingY = state.nodes.length > 0 && !baseNode
      ? Math.max(...state.nodes.map((n) => n.y + n.height)) + 130
      : 96;
    const baseX = baseNode ? baseNode.x : 110;
    const baseY = baseNode ? Math.max(baseNode.y,...state.nodes.filter(n=>n.id!==baseNode.id && n.x+n.width>baseX+450).map(n=>n.y+n.height+130)) : maxExistingY;

    const cleanTitle = (story || 'MiniMax_H3_长视频')
      .replace(/^(请|帮我|给我)?(写|生成|做)?(一个|一部)?(\d+\s*(分钟|分|秒))?(的)?/g, '')
      .replace(/(长视频|剧本)?(并)?(搭|搭建)?(流水线)?$/g, '')
      .trim()
      .slice(0, 14) || 'MiniMax_H3_长视频';

    const effectiveBible = bible || baseNode?.scriptData?.bible || null;

    let scriptNode = baseNode;
    if (!scriptNode) {
      scriptNode = get().addNode('script', baseX, baseY + 90, {
        title: '脚本 · 剧本分镜总控',
        scriptData: {
          ...settings,story,
          targetDurationSec: shots.reduce((a, b) => a + b.duration, 0),
          shotCount: shots.length,
          shots,
          ...(effectiveBible ? { bible: effectiveBible } : {}),
        },
      });
    }

    const scriptId=scriptNode.id;
    spawnedScriptId = scriptId;
    const videoModels=modelItems('video',state.customWorkflows,state.mediaApiConfig);
    const choice=modelDefault('video',videoModels);
    const autoDefault=!baseNode&&!settings&&choice.hasOverride;
    if(autoDefault&&scriptNode.scriptData){
      get().updateNode(scriptId,{scriptData:{...scriptNode.scriptData,followVideoDefault:true,
        videoPreset:choice.model.id,tier:choice.model.resolution||'480P'}});
    }
    const opts=settings||get().nodes.find(n=>n.id===scriptId)?.scriptData;
    const prior=state.nodes.filter(n=>n.shotLink?.script===scriptId);
    const owned=new Set(prior.map(n=>n.id));
    const oldEditor=state.nodes.find(n=>n.kind==='editor'&&(n.scriptOwner===scriptId||state.edges.some(e=>owned.has(e.sourceId)&&e.targetId===n.id&&e.role==='timeline')));
    const anchors=state.nodes.filter(n=>n.kind==='image'&&!n.storyboardDraft&&(n.scriptOwner===scriptId||state.edges.some(e=>e.sourceId===scriptId&&e.targetId===n.id&&e.label?.startsWith('<Picture '))));
    const reuse=(n:CanvasNode|undefined,kind:CanvasNode['kind'],x:number,y:number,patch:Partial<CanvasNode>)=>{
      if(!n)return get().addNode(kind,x,y,patch);
      if(n.lockedContent||n.activeJobId)return n;
      get().updateNode(n.id,patch);
      return {...n,...patch};
    };
    const plan=planStoryRefs(shots,effectiveBible,state.characters);
    // Previous releases attached scene images to video nodes, without an image node.
    for(const [idx,shot] of shots.entries()){
      const old=prior.find(n=>n.shotLink?.shot===shot.id);
      if(!old||old.storyManaged)continue;
      const scene=plan.byShot[idx].find(ref=>ref.kind==='scene');
      const pin=old.pinnedRefUrls?.find(p=>p.label==='场景参考'&&p.role==='ref');
      const knownPlace=pin&&effectiveBible?.locations?.find(l=>l.referenceUrl===pin.url);
      if(scene&&!scene.url&&pin&&!knownPlace)scene.url=pin.url;
    }
    const existing=new Map(state.nodes.map(n=>[n.id,n]));
    const anchorIds=new Set(anchors.map(n=>n.id));
    const active=new Set(shots.map(s=>s.id));
    const protectedNode=(n?:CanvasNode)=>!!(n?.lockedContent||n?.activeJobId);
    const previousLinks=new Map<string,CanvasEdge>();
    // Replace only script-owned links. Keep the old slot-based format readable.
    const keep=state.edges.filter(e=>{
      const target=existing.get(e.targetId);
      if(protectedNode(target))return true;
      const fromScript=e.sourceId===scriptId&&anchorIds.has(e.targetId);
      const toShot=owned.has(e.targetId);
      const legacy=toShot&&!target?.storyManaged&&(
        (e.label==='接上镜尾帧'&&owned.has(e.sourceId))||
        (anchorIds.has(e.sourceId)&&(e.role==='ref_image'||e.role==='first_frame')));
      const managed=fromScript&&(e.storyLink==='owner'||e.label?.startsWith('<Picture '))||
        toShot&&(!!e.storyLink||legacy)||
        owned.has(e.sourceId)&&e.targetId===oldEditor?.id&&e.role==='timeline';
      if(!managed)return true;
      previousLinks.set(e.sourceId+'>'+e.targetId,e);
      return false;
    });
    set({nodes:get().nodes.map(n=>n.shotLink?.script===scriptId&&!active.has(n.shotLink.shot)&&!protectedNode(n)?
      {...n,shotLink:undefined,title:'已归档 · '+n.title}:n),edges:keep});
    const pairs=new Set(keep.map(e=>e.sourceId+'>'+e.targetId));
    const links:CanvasEdge[]=[];
    function connect(sourceId:string,targetId:string,role:CanvasEdge['role'],label:string,storyLink:CanvasEdge['storyLink']){
      const key=sourceId+'>'+targetId;
      if(pairs.has(key))return;
      pairs.add(key);
      links.push({id:previousLinks.get(key)?.id||uid('edge'),sourceId,targetId,role,label,storyLink});
    }
    const material=new Map<StoryAnchor,CanvasNode>();
    let nextY=baseY;
    for(const entry of [...plan.cast,...plan.places]){
      const scene=entry.kind==='scene';
      const old=anchors.find(n=>(n.anchorKind||'character')===entry.kind&&
        storyKey(n.anchorName||n.title.split('> · ')[1])===storyKey(entry.name));
      const title=scene?'场景参考 · '+entry.name:'角色锚点 <Picture '+entry.slot+'> · '+entry.name;
      // Never reset an edited prompt, generated result or custom layout on a routine sync.
      const replaced=entry.url && entry.url!==old?.storySourceUrl && (!old?.mediaUrl||!!old.anchorKind);
      const image=reuse(old,'image',baseX+490,nextY,{
        scriptOwner:scriptId,anchorKind:entry.kind,anchorSlot:entry.slot,anchorName:entry.name,
        storySourceUrl:entry.url,storyPrompt:entry.prompt,
        title:old&&!old.title.startsWith('角色锚点 <Picture ') ? old.title : title,
        prompt:old?.prompt&&old.prompt!==old.storyPrompt ? old.prompt : entry.prompt,
        mediaUrl:replaced?entry.url:old?.mediaUrl||entry.url,
        aspect:old?.aspect||(scene?opts?.frameAspect as CanvasNode['aspect']:undefined)||'16:9',
      });
      if(!old)nextY+=290;
      material.set(entry,image);
      connect(scriptId,image.id,'context',scene?'场景 · '+entry.name:'<Picture '+entry.slot+'>','owner');
    }

    // Unlimited shot spawning — neatly laid out in multi-row grid (4–6 columns per row)
    const visibleShots = Array.isArray(shots) ? shots : [];
    const perRow = visibleShots.length <= 8 ? Math.max(2, Math.ceil(visibleShots.length / 2)) : visibleShots.length <= 15 ? 5 : 6;
    const chapters:number[][]=[]
    let previous=''
    visibleShots.forEach((shot,i)=>{
      const key=shot.location?.trim()||shot.arc?.split(/[ ·，：]/)[0]||''
      if(!i||chapters[chapters.length-1].length>=perRow||key&&previous!==key&&chapters[chapters.length-1].length>=2)chapters.push([])
      chapters[chapters.length-1].push(i)
      previous=key
    })
    const totalRows=Math.max(1,chapters.length)
    const videoNodes: CanvasNode[] = [];

    visibleShots.forEach((shot, idx) => {
      const row=chapters.findIndex(r=>r.includes(idx));
      const col=chapters[row].indexOf(idx);
      const vx = baseX + 910 + col * 405;
      const vy = baseY + row * (totalRows>1?370:290);
      const old=prior.find(n=>n.shotLink?.shot===shot.id);
      if(old&&protectedNode(old)){videoNodes.push(old);return;}
      const refs=plan.byShot[idx];
      const chosen=shot.render?.model||opts?.videoPreset;
      const local=allowH3(chosen||(!old?.boardAuto?old?.modelPreset:undefined));
      const {mode:resolvedMode,continuing,frameDriven,context}=shotInputMode(shot,visibleShots[idx-1],refs,
        local&&opts?.h3Context&&allowH3(videoNodes[idx-1]?.modelPreset));
      const modelPreset=chosen||(!old?.boardAuto&&old?.modelPreset)||(resolvedMode==='ref2va'?'h3-ref2va-turbo4':'h3-fl2va-turbo8');
      const pins=(old?.pinnedRefUrls||[]).filter(p=>p.label!=='分镜首帧'&&
        (p.label!=='场景参考'||old?.storyManaged||!(
          refs.some(ref=>ref.kind==='scene'&&ref.url===p.url)||effectiveBible?.locations?.some(l=>l.referenceUrl===p.url)
        )));
      if(shot.still)pins.push({label:'分镜首帧',url:shot.still,role:'first'});
      const vNode=reuse(old,'video',vx,vy,{
        title:'镜头 '+shot.shotNumber+' · '+shot.arc,
        shotLink:{script:scriptId,shot:shot.id},boardAuto:!chosen&&(!old||!!old.boardAuto),
        prompt:hardCutPrompt(shot,local&&!!opts?.h3MultiShot),videoMode:resolvedMode,modelPreset,storyManaged:true,
        clipDuration:shot.duration,aspect:(shot.render?.aspect||opts?.frameAspect||old?.aspect||'16:9') as CanvasNode['aspect'],
        resolutionTier:(shot.render?.tier||opts?.tier||old?.resolutionTier||'480P') as CanvasNode['resolutionTier'],
        nativeAudio:old?.nativeAudio??true,pinnedRefUrls:pins,
      });
      if(!old||(!old.lockedContent&&old.modelPreset!==modelPreset)){
        const model=videoModels.find(m=>m.id===modelPreset);
        if(model&&vNode.advanced)get().updateNode(vNode.id,{advanced:{...vNode.advanced,steps:model.steps}});
      }
      videoNodes.push(vNode);
      if(context)connect(videoNodes[idx-1].id,vNode.id,'context','H3 续接 · 22 帧','h3_context');
      if(continuing)connect(videoNodes[idx-1].id,vNode.id,'first_frame','接上镜尾帧','continuation');
      for(const entry of refs){
        const anchor=material.get(entry)!;
        connect(anchor.id,vNode.id,frameDriven?'context':'ref_image',
          frameDriven?'备用 · '+entry.name:'<Picture>',frameDriven?'guide':'reference');
      }
    });

    if(totalRows>1&&!prior.length){
      const rows=Array.from({length:totalRows},(_,r)=>({
        id:uid('group'),title:'第 '+(r+1)+' 组 · '+(visibleShots[chapters[r][0]].location||visibleShots[chapters[r][0]].arc||'镜头'),
        color:'#37c9f2',nodeIds:chapters[r].map(i=>videoNodes[i].id)
      }))
      const map=new Map(rows.flatMap(g=>g.nodeIds.map(id=>[id,g.id] as const)))
      set(s=>({groups:[...s.groups,...rows],nodes:s.nodes.map(n=>map.has(n.id)?{...n,groupId:map.get(n.id)}:n)}))
    }
    const editorX = baseX + 910 + perRow * 405 + 30;
    const editorY = baseY + Math.max(0, Math.round(((totalRows - 1) * (totalRows>1?370:290)) / 2));
    const editorNode = reuse(oldEditor,'editor', editorX, editorY, {
      scriptOwner:scriptId,
      ...(oldEditor?{}:{
      title: '剪辑器 · 长视频合成导出',
      editorData: {
        projectTitle: cleanTitle,
        exportResolution: opts?.frameAspect==='9:16'?'720x1280':'1280x720',
        fps: 24,clips: [],audioTracks: [],
      }}),
    });
    // Wire the tail video node of each row into the Editor node so visual flow is clean
    for (let r = 0; r < totalRows; r++) {
      const lastIdxInRow = chapters[r]?.[chapters[r].length-1]??-1;
      if (videoNodes[lastIdxInRow]) {
        connect(
          videoNodes[lastIdxInRow].id,
          editorNode.id,
          'timeline',
          totalRows === 1 ? '汇入成片' : `汇入第${r + 1}排`, undefined
        );
      }
    }

    // Number references per shot, including pre-existing manual connections.
    const allNodes=get().nodes;
    let wired=[...get().edges,...links];
    for(const v of videoNodes){
      if(!protectedNode(v)&&v.videoMode==='ref2va')wired=relabelIncomingVisualEdges(wired,allNodes,v.id);
    }
    set({edges:wired});

    get().selectNodes([]);
    get().pushToast(
      `已同步 ${plan.cast.length} 个角色、${plan.places.length} 个场景、${videoNodes.length} 个镜头和剪辑器`,
      'success'
    );
   });
   return spawnedScriptId;
  },

  setExpandedPanelNode: (expandedPanelNodeId) => set({ expandedPanelNodeId }),
  setAgentOpen: (agentOpen) => {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('qiyu_creation_agent_open_v1', agentOpen ? '1' : '0');
      }
    } catch {
      // ignore
    }
    set((s) => ({ agentOpen, ...(agentOpen ? {} : { agentPickMode: false }) }));
  },
  setAgentRunning: (agentRunning) => set({ agentRunning }),
  openAssetModal: (assetModalMode, assetModalCallbackNodeId = null) =>
    set({ assetModalOpen: true, assetModalMode, assetModalCallbackNodeId }),
  closeAssetModal: () => set({ assetModalOpen: false, assetModalCallbackNodeId: null }),
  setHardwareModalOpen: (hardwareModalOpen) => set({ hardwareModalOpen }),

  ensureComfyConnected: async () => {
    try {
      const fresh = await api.getComfyStatus();
      set({ comfy: fresh });
      if (fresh.connected) return true;
      const isCloud = fresh.mode === 'cloud';
      get().pushToast(
        isCloud
          ? `云端算力「${fresh.activeProfileName || fresh.baseUrl}」尚未连通，已阻止开始生成，请先检查云端实例`
          : '本地 ComfyUI 尚未启动或已断开连接，已阻止开始生成！请先点击顶部「启动 ComfyUI」或切换「云端算力」',
        'error'
      );
      if (isCloud) {
        set({ activeSidebarTab: 'cloud' });
      } else {
        set({ hardwareModalOpen: true });
      }
      return false;
    } catch {
      set((st) => ({ comfy: { ...st.comfy, connected: false } }));
      get().pushToast('弃淤画布 后端服务未响应，无法连接 ComfyUI，请先确认后台服务已运行', 'error');
      return false;
    }
  },

  forceStopJobs: async ({jobId,nodeId,cancelAll}={}) => {
    const current=get();
    // Imported projects and recovered pages can reuse node IDs. The engine stop must target one job.
    if(!cancelAll && !jobId && nodeId){
      const node=current.nodes.find(n=>n.id===nodeId);
      const origin={projectId:current.projectId,canvasId:current.activeCanvasId};
      if(!node || isSubmitting(origin,nodeId)){
        current.pushToast('正在等待任务编号，请稍后再停止或在队列中核对任务','info');
        return;
      }
      const matches=current.queueJobs.filter(j=>j.nodeId===nodeId &&
        ['running','queued','paused_recovery'].includes(j.status) &&
        (!j.projectId||j.projectId===origin.projectId)&&(!j.canvasId||j.canvasId===origin.canvasId) &&
        (node.activeJobId ? j.id===node.activeJobId : j.projectId===origin.projectId && j.canvasId===origin.canvasId));
      if(matches.length===1)jobId=matches[0].id;
    }
    if(!cancelAll&&!jobId){
      await current.refreshQueue();
      current.pushToast('无法确定目标任务，未发送停止请求。请在队列中核对并停止','info');
      return;
    }
    try {
      const res=await api.interruptComfy(cancelAll?{cancelAll:true}:{jobId});
      if(!res.ok)throw Error('未确认停止');
      // A newer socket snapshot may contain the replacement job already. Never reset by nodeId.
      if(Array.isArray(res.jobs)&&get().queueJobs===current.queueJobs)applyQueueSnapshot(res.jobs);
      else if(!res.jobs||res.stopping)await get().refreshQueue();
      if(res.stopping){
        get().pushToast('停止请求待确认，请核对引擎和队列','info');
        return;
      }
      if(cancelAll){
        get().pushToast('已请求取消队列任务，实际停止状态请查看队列和渠道记录','info');
        return;
      }
      const job=get().queueJobs.find(j=>j.id===jobId);
      if(job?.status==='cancelled'){
        if(!wsRef || get().queueJobs===res.jobs) get().pushToast(stopNotice(job),'info');
      }else get().pushToast('任务状态已变化，请核对队列','info');
    } catch {
      await get().refreshQueue().catch(()=>{});
      get().pushToast('未能确认停止，任务可能仍在运行，请检查队列后重试','error');
    }
  },
  clearCanvas: () => {
    get().pushHistory();
    set({
      nodes: [],
      edges: [],
      groups: [],
      selectedNodeIds: [],
      selectedEdgeIds: [],
      expandedPanelNodeId: null,
      editorDockOpen: false,
    });
  },

  saveToServer: async (quiet = false) => {
    if (!isBootstrapped || writing) {
      get().pushToast('工程正在加载或保存，请稍后重试', 'info');
      return false;
    }
    writing = true;
    const started = revision;
    set({saveStatus:'saving'});
    try {
      const {payload}=buildCurrentProjectPayload(get());
      const saved=await api.saveProject(payload);
      if (get().projectId!==payload.projectId) return false;
      saveConflict=false;
      set({saveRevision:String(saved.project.saveRevision||'')});
      const current = started === revision;
      set({saveStatus: current ? 'saved' : 'unsaved'});
      if (!current) get().pushToast('保存期间发生了新编辑，请再次保存', 'info');
      else if (!quiet) get().pushToast('画布工程已手动保存至本地', 'success');
      return current;
    } catch (err) {
      set({saveStatus:'unsaved'});
      protectUnsavedEdits(err,!quiet);
      get().pushToast('保存失败：'+(err as Error).message,'error');
      return false;
    } finally { writing = false; }
  },

  refreshAutosave: async () => {
    try {
      const res = await api.getAutosaveSettings();
      set({
        autosaveSettings: res.settings,
        autosaveSnapshots: res.snapshots || [],
        autosavesDir: res.autosavesDir || '',
        lastAutosaveAt: res.snapshots?.[0]?.createdAt || get().lastAutosaveAt,
      });
    } catch {
      // ignore transient error
    }
  },

  updateAutosaveSettings: async (patch) => {
    const prevSettings = get().autosaveSettings;
    const optimistic = { ...prevSettings, ...patch };
    set({ autosaveSettings: optimistic });
    try {
      const res = await api.saveAutosaveSettings(patch);
      set({
        autosaveSettings: res.settings,
        autosaveSnapshots: res.snapshots || [],
        autosavesDir: res.autosavesDir || get().autosavesDir,
      });
      scheduleAutosaveInterval();
      if (patch.customDir !== undefined) {
        get().pushToast(
          res.settings.customDir
            ? `自动保存目录已修改为：${res.autosavesDir}`
            : `已恢复默认自动保存目录：${res.autosavesDir}`,
          'success'
        );
      } else if (patch.enabled !== undefined) {
        get().pushToast(
          res.settings.enabled
            ? `已开启自动保存（每 ${res.settings.intervalMinutes} 分钟一次，最多保留 ${res.settings.maxFiles} 份）`
            : '已关闭自动保存（仅在点击保存或 Ctrl+S 时手动保存）',
          'info'
        );
      } else if (patch.intervalMinutes !== undefined) {
        get().pushToast(`自动保存频率已设为每 ${res.settings.intervalMinutes} 分钟一次（超过 ${res.settings.maxFiles} 份自动清理最早文件）`, 'success');
      }
    } catch (err) {
      set({ autosaveSettings: prevSettings });
      get().pushToast((err as Error).message, 'error');
    }
  },

  triggerAutosaveSnapshot: async (reason = 'auto') => {
    if (writing || !isBootstrapped) {
      if (reason==='manual') get().pushToast('工程正在加载或保存，请稍后重试','info');
      return;
    }
    writing = true;
    const started = revision;
    const s = get();
    set({ saveStatus: 'saving' });
    try {
      const { payload } = buildCurrentProjectPayload(s);
      const res = await api.createAutosaveSnapshot(payload, reason);
      if (get().projectId!==payload.projectId) return;
      saveConflict=false;
      set({saveRevision:res.saveRevision});
      snapshotDirty = started !== revision;
      set({
        saveStatus: snapshotDirty ? 'unsaved' : 'saved',
        autosaveSnapshots: res.snapshots || [],
        autosavesDir: res.autosavesDir || s.autosavesDir,
        lastAutosaveAt: res.snapshot?.createdAt || new Date().toISOString(),
      });
      const prunedNote = res.deleted?.length ? `，已自动清理最早的 ${res.deleted.length} 份旧文件` : '';
      get().pushToast(
        reason === 'manual'
          ? `已创建工程备份快照 (${res.snapshots.length}/${res.settings.maxFiles}${prunedNote})`
          : `已定时自动保存工程 (${res.snapshots.length}/${res.settings.maxFiles}${prunedNote})`,
        'success'
      );
    } catch (err) {
      set({ saveStatus: 'unsaved' });
      protectUnsavedEdits(err,reason==='manual');
      get().pushToast(`备份快照失败: ${(err as Error).message}`, 'error');
    } finally { writing = false; }
  },

  restoreAutosaveSnapshot: async (filename) => {
    if(writing) {get().pushToast('请等待当前保存完成','info');return;}
    const snap=get().autosaveSnapshots.find(s=>s.filename===filename);
    if(!window.confirm('确认将「'+get().projectName+'」恢复到「'+(snap?.projectName||filename)+'」的快照？会先为当前内容创建一份可回退的快照。'))return;
    const before=revision;
    writing=true;
    try {
      const {payload}=buildCurrentProjectPayload(get());
      const res = await api.restoreAutosaveSnapshot(filename,payload);
      if (get().projectId!==payload.projectId) return;
      set({saveRevision:String(res.project.saveRevision||'')});
      if(revision!==before){
        set({saveStatus:'unsaved'});
        throw Error('恢复期间画布有新编辑，本地已保留，请保存后重试');
      }
      const restored = res.project as Record<string, unknown>;
      const patch: Partial<StudioState> = {
        autosaveSnapshots: res.snapshots || get().autosaveSnapshots,
        saveStatus: 'saved',
        selectedNodeIds: [],
        selectedEdgeIds: [],
        expandedPanelNodeId: null,
      };
      if (typeof restored.projectName === 'string' && restored.projectName) {
        patch.projectName = restored.projectName;
      }
      if (Array.isArray(restored.canvases) && restored.canvases.length > 0) {
        const canvases = restored.canvases as CanvasTabPage[];
        const activeId = (restored.activeCanvasId as string) || canvases[0].id;
        const active = canvases.find((c) => c.id === activeId) || canvases[0];
        patch.canvases = canvases;
        patch.activeCanvasId = active.id;
        patch.nodes = Array.isArray(active.nodes) ? active.nodes : [];
        patch.edges = Array.isArray(active.edges) ? active.edges : [];
        patch.groups = Array.isArray(active.groups) ? active.groups : [];
        patch.panX = active.panX || 0;
        patch.panY = active.panY || 0;
        patch.zoom = active.zoom || 1;
      } else if (Array.isArray(restored.nodes)) {
        const restoredNodes = restored.nodes as CanvasNode[];
        const restoredEdges = (restored.edges as CanvasEdge[]) || [];
        const restoredGroups = (restored.groups as NodeGroup[]) || [];
        patch.nodes = restoredNodes;
        patch.edges = restoredEdges;
        patch.groups = restoredGroups;
        patch.canvases = [{ id: 'canvas-1', name: '画布 1', nodes: restoredNodes, edges: restoredEdges, groups: restoredGroups, panX: 0, panY: 0, zoom: 1 }];
        patch.activeCanvasId = 'canvas-1';
          Object.assign(patch,{panX:0,panY:0,zoom:1});
      }
      applyingProject = true;
      set({...resetCanvasBindings(),...patch, historyPast:[],historyFuture:[],canvasHistories:{}});
      snapshotDirty = false;
      get().pushToast(`已从自动保存快照恢复工程（${res.snapshot.filename}）`, 'success');
    } catch (err) {
      get().pushToast(`恢复快照失败: ${(err as Error).message}`, 'error');
    } finally { writing=false; applyingProject=false; }
  },

  deleteAutosaveSnapshot: async (filename) => {
    try {
      const res = await api.deleteAutosaveSnapshot(filename);
      set({ autosaveSnapshots: res.snapshots || [] });
      get().pushToast('已删除该份自动保存备份', 'info');
    } catch (err) {
      get().pushToast((err as Error).message, 'error');
    }
  },
}));

bindMediaContext(()=>{
  const {projectId,activeCanvasId}=useStudioStore.getState();
  return {projectId,activeCanvasId};
});

// Track unsaved edits strictly (auto-save runs ONLY on configured 5/10/30 min schedule when enabled!)
useStudioStore.subscribe((state, prev) => {
  if (!isBootstrapped || applyingProject) return;
  const changed =
    state.nodes !== prev.nodes ||
    state.edges !== prev.edges ||
    state.groups !== prev.groups ||
    state.canvases !== prev.canvases ||
    state.panX !== prev.panX || state.panY !== prev.panY || state.zoom !== prev.zoom ||
    state.projectName !== prev.projectName ||
    state.activeCanvasId !== prev.activeCanvasId;
  if (!changed) return;
  revision++;
  snapshotDirty = true;
  if (state.saveStatus !== 'unsaved') {
    useStudioStore.setState({ saveStatus: 'unsaved' });
  }
});

// Graceful flush to main project on tab close ONLY when autosave is enabled
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    const st = useStudioStore.getState();
    if (!isBootstrapped || st.saveStatus === 'saved') return;
    const warn = () => {event.preventDefault(); event.returnValue = true;};
    if (!st.autosaveSettings.enabled || writing || saveConflict) return warn();
    try {
      const { payload } = buildCurrentProjectPayload(st);
      const blob = new Blob([JSON.stringify({...payload,closingWindow:true})], { type: 'application/json' });
      if (!navigator.sendBeacon('/api/project', blob)) warn();
    } catch {
      warn();
    }
  });
}
