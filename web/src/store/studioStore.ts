import {clearFixed} from '../geometry'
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
  NodeGroup,
  NodeKind,
  PromptSkillItem,
  QueueJobItem,
  ScriptBible,
  ScriptShot,
  SkillTemplate,
} from '../types/canvas';
import { NODE_DEFAULTS, generationSettings, VIDEO_MODEL_PRESETS, IMAGE_MODEL_PRESETS, composeStudioPrompt } from '../data/presets';
import { api } from '../services/api';
import { formatElapsedZh } from '../utils/timeFormat';

let idSeq = 1;
const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${idSeq++}`;

export type ToolMode = 'select' | 'connect';
export type SidebarTab = null | 'nodes' | 'plaza' | 'assets' | 'add' | 'tools' | 'workflows' | 'cloud';

interface ToastMsg {
  id: string;
  text: string;
  tone?: 'info' | 'success' | 'error';
}

interface HistorySnapshot {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: NodeGroup[];
}

interface StudioState {
  projectId: string;
  projectName: string;
  canvases: CanvasTabPage[];
  activeCanvasId: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: NodeGroup[];
  selectedNodeIds: string[];
  selectedEdgeId: string | null;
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
  queueJobs: QueueJobItem[];
  toasts: ToastMsg[];

  // Actions
  pushToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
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

  setProjectName: (name: string) => void;
  switchCanvas: (canvasId: string) => void;
  createCanvas: () => void;
  deleteCanvas: (canvasId: string) => void;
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
  duplicateNodes: (ids: string[]) => void;
  alignSelected: (mode: 'left' | 'top' | 'centerX' | 'row' | 'grid') => void;
  deleteSelected: () => void;
  deleteNodeById: (id: string) => void;
  selectNodes: (ids: string[]) => void;
  selectEdge: (id: string | null) => void;
  addEdge: (sourceId: string, targetId: string, role?: CanvasEdge['role'], label?: string) => void;
  deleteEdge: (id: string) => void;
  reorderIncomingEdge: (targetId: string, edgeId: string, direction: -1 | 1) => void;
  moveIncomingEdge: (targetId: string, fromEdgeId: string, toEdgeId: string) => void;
  groupSelected: () => void;
  ungroupSelected: () => void;
  autoLayout: () => void;

  attachNodesToAgent: (ids: string[]) => void;
  toggleAttachedNodeForAgent: (id: string) => void;
  setAgentPickMode: (active: boolean) => void;
  attachAssetToAgent: (asset: AssetItem) => void;
  removeAttachedAsset: (id: string) => void;
  clearAgentAttachments: () => void;
  sendSelectedToEditor: (ids: string[], openFull?: boolean) => void;
  saveSelectionAsSkill: (name: string, ids: string[]) => Promise<void>;
  instantiateSkill: (skill: SkillTemplate) => void;

  spawnStoryboardPipeline: (story: string, shots: ScriptShot[], originNodeId?: string, bible?: ScriptBible | null) => void;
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
  vramTotalMB = 0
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
    base.modelPreset = 'moss-sft-int8';
    base.imageMode = 't2i';
    base.aspect = '16:9';
    base.resolutionTier = smallGpu?'384P':'1K';
    base.batchCount = 1;
    base.prompt = '';
    base.advanced!.steps = 24;
    base.advanced!.cfg = 3.0;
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
      sampleRate: 32000,
      channels: 2,
      peaks: [],
      trimStart: 0,
      trimEnd: 0,
      volumeDb: 0,
    };
  }

  if((kind==='video'||kind==='image')&&!overrides?.modelPreset&&!overrides?.mediaUrl){
    try{
      const key='desk.presets.'+kind
      const chosen=localStorage.getItem(key+'.default')
      const preset=chosen&&JSON.parse(localStorage.getItem(key)||'{}')[chosen]
      if(preset?.modelPreset)return {...base,...preset,...overrides}
    }catch{}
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

  const visualIncoming = edges.filter((e) => e.targetId === targetId && isVisualUpstreamNode(nodeMap.get(e.sourceId)));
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

export function setNodesSubmitting(ids: string[], submitting: boolean) {
  for (const id of ids) {
    if (submitting) pendingSubmitNodeIds.add(id);
    else pendingSubmitNodeIds.delete(id);
  }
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
  nodes: CanvasNode[],
  jobs: QueueJobItem[],
  forceJob?: QueueJobItem | null
): { nodes: CanvasNode[]; changed: boolean; newlyCompleted: number } {
  if (!nodes.length || (!jobs.length && !forceJob)) {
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
    if (pendingSubmitNodeIds.has(n.id)) return n;

    const isPendingOnCanvas = n.status === 'queued' || n.status === 'running' || Boolean(n.activeJobId);
    const isForcedTarget = Boolean(forceJob && forceJob.nodeId === n.id);
    if (!isPendingOnCanvas && !isForcedTarget) return n;

    let job: QueueJobItem | undefined;
    if (isForcedTarget && forceJob) {
      job = forceJob;
    } else if (n.activeJobId) {
      const exact = jobById.get(n.activeJobId);
      const latest = latestJobByNodeId.get(n.id);
      if (exact && latest && latest.id !== exact.id && (latest.createdAt || '') > (exact.createdAt || '')) {
        job = latest;
      } else {
        job = exact || latest;
      }
    } else {
      job = latestJobByNodeId.get(n.id);
    }

    if (!job) return n;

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
        return { ...n, status: 'failed', progress: 0, statusMessage: errMsg, activeJobId: null, renderStartedAt: null };
      }
      return n;
    }

    if (job.status === 'cancelled') {
      const nextStatus: CanvasNode['status'] = n.mediaUrl ? 'completed' : 'idle';
      const nextProgress = n.mediaUrl ? 100 : 0;
      if (n.status !== nextStatus || n.progress !== nextProgress || n.statusMessage !== '' || n.activeJobId || n.renderStartedAt) {
        changed = true;
        return { ...n, status: nextStatus, progress: nextProgress, statusMessage: '', activeJobId: null, renderStartedAt: null };
      }
      return n;
    }

    if (job.status === 'paused_recovery') {
      const msg = job.message || '上次服务重启中断，请在队列顶部恢复';
      if (n.status !== 'idle' || n.statusMessage !== msg || n.activeJobId !== job.id || n.renderStartedAt) {
        changed = true;
        return { ...n, status: 'idle', progress: 0, statusMessage: msg, activeJobId: job.id, renderStartedAt: null };
      }
      return n;
    }

    if (job.status === 'running') {
      const nextProgress =
        n.status === 'running' ? Math.max(n.progress || 0, job.progress || 0) : job.progress || 5;
      const nextMsg = job.message || n.statusMessage;
      const nextStartedAt = job.startedAt || n.renderStartedAt || new Date().toISOString();
      if (
        n.status !== 'running' ||
        n.progress !== nextProgress ||
        n.statusMessage !== nextMsg ||
        n.activeJobId !== job.id ||
        n.renderStartedAt !== nextStartedAt
      ) {
        changed = true;
        return {
          ...n,
          status: 'running',
          progress: nextProgress,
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
      const nextProgress = job.progress || n.progress || 0;
      if (n.status !== 'queued' || n.statusMessage !== nextMsg || n.activeJobId !== job.id || n.renderStartedAt) {
        changed = true;
        return { ...n, status: 'queued', progress: nextProgress, statusMessage: nextMsg, activeJobId: job.id, renderStartedAt: null };
      }
      return n;
    }

    return n;
  });

  return { nodes: changed ? nextNodes : nodes, changed, newlyCompleted };
}

function reconcileAllCanvases(
  nodes: CanvasNode[],
  canvases: CanvasTabPage[],
  activeCanvasId: string,
  jobs: QueueJobItem[],
  forceJob?: QueueJobItem | null
): { nodes: CanvasNode[]; canvases: CanvasTabPage[]; changed: boolean; newlyCompleted: number } {
  const activeRes = reconcileNodeList(nodes, jobs, forceJob);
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
    const r = reconcileNodeList(c.nodes || [], jobs, forceJob);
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

let batchingHistory=false;
export const useStudioStore = create<StudioState>((set, get) => ({
  projectId:'legacy',
  projectName: '未命名项目',
  canvases: [{ id: 'canvas-1', name: '画布 1', nodes: [], edges: [], groups: [], panX: 0, panY: 0, zoom: 1 }],
  activeCanvasId: 'canvas-1',
  nodes: [],
  edges: [],
  groups: [],
  selectedNodeIds: [],
  selectedEdgeId: null,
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
  queueJobs: [],
  toasts: [],

  pushToast: (text, tone = 'info') => {
    const id = uid('toast');
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, tone }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 3600);
  },

  bootstrap: async (replaceProject = false) => {
    try {
      const [hw, comfy, assetRes, charRes, skillRes, pSkillRes, customWfRes, llmRes, projRes, queueRes, autosaveRes] = await Promise.all([
        api.getHardware().catch(() => null),
        api.getComfyStatus().catch(() => ({ connected: false, baseUrl: 'http://127.0.0.1:8189' })),
        api.getAssets().catch(() => ({ assets: [] })),
        api.getCharacters().catch(() => ({ characters: [] })),
        api.getSkills().catch(() => ({ skills: [] })),
        api.getPromptSkills().catch(() => ({ skillsDir: '', skills: [] })),
        api.getCustomWorkflows().catch(() => ({ workflows: [] })),
        api.getLlmConfig().catch(() => ({ config: null })),
        api.getProject(),
        api.getQueue().catch(() => ({ jobs: [] })),
        api.getAutosaveSettings().catch(() => null),
      ]);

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
        queueJobs: queueRes.jobs || [],
        ...(autosaveRes?.settings ? { autosaveSettings: autosaveRes.settings } : {}),
        ...(autosaveRes?.snapshots ? { autosaveSnapshots: autosaveRes.snapshots } : {}),
        ...(autosaveRes?.autosavesDir ? { autosavesDir: autosaveRes.autosavesDir } : {}),
        ...(autosaveRes?.snapshots?.[0]?.createdAt ? { lastAutosaveAt: autosaveRes.snapshots[0].createdAt } : {}),
      };

      // Restore auto-saved canvases & project cleanly on reload
      const savedProj = projRes?.project as Record<string, unknown> | null;
      if (savedProj && (replaceProject || get().nodes.length === 0)) {
        patch.projectId=String(savedProj.projectId||'legacy');
        patch.projectName=String(savedProj.projectName||'未命名项目');
        if (replaceProject) Object.assign(patch, {activeSidebarTab:null,editorDockOpen:false,selectedNodeIds:[],selectedEdgeId:null,historyPast:[],historyFuture:[],canvasHistories:{},expandedPanelNodeId:null});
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
      const restoredJobs = (queueRes.jobs || []) as QueueJobItem[];
      const targetNodes = patch.nodes ?? get().nodes;
      const targetCanvases = patch.canvases ?? get().canvases;
      const targetActiveId = patch.activeCanvasId ?? get().activeCanvasId;
      const rec = reconcileAllCanvases(targetNodes, targetCanvases, targetActiveId, restoredJobs);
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
          if (msg.type === 'hello' && Array.isArray(msg.jobs)) {
            let completedNow = 0;
            set((s) => {
              const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, msg.jobs);
              completedNow = rec.newlyCompleted;
              return {
                queueJobs: msg.jobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            if (completedNow > 0) get().refreshAssets();
          } else if (msg.type === 'comfy_progress') {
            set((s) => {
              const matchedJob = msg.promptId
                ? s.queueJobs.find((j) => j.promptId === msg.promptId && j.status === 'running')
                : null;
              const targetNodeId = matchedJob?.nodeId;
              if(!targetNodeId)return s;
              const applyPatch = (list: CanvasNode[]) =>
                list.map((n) =>
                  n.id === targetNodeId && n.status === 'running'
                    ? {
                        ...n,
                        progress: Math.max(n.progress || 15, Math.min(95, msg.percent || 45)),
                        statusMessage: `扩散采样 ${msg.value}/${msg.max} 步…`,
                        renderStartedAt: n.renderStartedAt || matchedJob?.startedAt || new Date().toISOString(),
                      }
                    : n
                );
              const nextNodes = applyPatch(s.nodes);
              const nextCanvases = s.canvases.map((c) =>
                c.id === s.activeCanvasId ? { ...c, nodes: nextNodes } : { ...c, nodes: applyPatch(c.nodes || []) }
              );
              return { nodes: nextNodes, canvases: nextCanvases };
            });
          } else if (msg.type === 'comfy_executing' && msg.label) {
            set((s) => {
              const matchedJob = msg.promptId
                ? s.queueJobs.find((j) => j.promptId === msg.promptId && j.status === 'running')
                : null;
              const targetNodeId = matchedJob?.nodeId;
              if(!targetNodeId)return s;
              const applyPatch = (list: CanvasNode[]) =>
                list.map((n) =>
                  n.id === targetNodeId && n.status === 'running'
                    ? {
                        ...n,
                        progress: Math.max(n.progress || 12, msg.percent || n.progress || 18),
                        statusMessage: msg.label,
                        renderStartedAt: n.renderStartedAt || matchedJob?.startedAt || new Date().toISOString(),
                      }
                    : n
                );
              const nextNodes = applyPatch(s.nodes);
              const nextCanvases = s.canvases.map((c) =>
                c.id === s.activeCanvasId ? { ...c, nodes: nextNodes } : { ...c, nodes: applyPatch(c.nodes || []) }
              );
              return { nodes: nextNodes, canvases: nextCanvases };
            });
          } else if (msg.type === 'queue_update') {
            let completedNow = 0;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, nextJobs, msg.activeJob || null);
              completedNow = rec.newlyCompleted;
              return {
                queueJobs: nextJobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            if (completedNow > 0) get().refreshAssets();
          } else if (msg.type === 'job_cancelled' && msg.job) {
            const job = msg.job as QueueJobItem;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, nextJobs, job);
              return {
                queueJobs: nextJobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            get().pushToast(`已停止「${job.title}」的本地渲染`, 'info');
          } else if (msg.type === 'job_completed' && msg.job) {
            if(localStorage.getItem('desk.notify')==='yes'&&typeof Notification!=='undefined'&&Notification.permission==='granted'&&Array.isArray(msg.jobs)&&!msg.jobs.some((j:QueueJobItem)=>['queued','running','paused_recovery'].includes(j.status))){
              try{new Notification('弃淤画布',{body:'生成队列已结束，请查看结果',tag:'studio-done'})}catch{}
            }
            const job = msg.job as QueueJobItem;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, nextJobs, job);
              return {
                queueJobs: nextJobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            get().refreshAssets();
            get().pushToast(`「${job.title}」${job.message || '生成完成'}`, 'success');
          } else if (msg.type === 'job_failed' && msg.job) {
            const job = msg.job as QueueJobItem;
            set((s) => {
              const nextJobs: QueueJobItem[] = Array.isArray(msg.jobs) ? msg.jobs : s.queueJobs;
              const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, nextJobs, job);
              return {
                queueJobs: nextJobs,
                ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
              };
            });
            get().pushToast(job.error || '本地生成失败', 'error');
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
    const res = await api.getAssets().catch(() => ({ assets: [] }));
    set({ assets: res.assets || [] });
  },

  refreshCharacters: async () => {
    const res = await api.getCharacters().catch(() => ({ characters: [] }));
    set({ characters: res.characters || [] });
  },

  refreshSkills: async () => {
    const res = await api.getSkills().catch(() => ({ skills: [] }));
    set({ skills: res.skills || [] });
  },

  refreshPromptSkills: async () => {
    const res = await api.getPromptSkills().catch(() => ({ skillsDir: '', skills: [] }));
    set({ promptSkills: res.skills || [], skillsDir: res.skillsDir || '' });
  },

  refreshCustomWorkflows: async () => {
    const res = await api.getCustomWorkflows().catch(() => ({ workflows: [] }));
    set({ customWorkflows: res.workflows || [] });
  },

  refreshQueue: async () => {
    const res = await api.getQueue().catch(() => null);
    if (!res) return;
    const jobs = res.jobs || [];
    let completedNow = 0;
    set((s) => {
      const rec = reconcileAllCanvases(s.nodes, s.canvases, s.activeCanvasId, jobs);
      completedNow = rec.newlyCompleted;
      return {
        queueJobs: jobs,
        ...(rec.changed ? { nodes: rec.nodes, canvases: rec.canvases } : {}),
      };
    });
    if (completedNow > 0) {
      get().refreshAssets();
    }
  },

  saveLlmConfig: async (patch) => {
    const res = await api.saveLlmConfig(patch);
    set({ llmConfig: res.config });
  },

  setProjectName: (projectName) => set({ projectName }),

  // Synchronous compound edits occupy one undo slot, even with many incoming edges.
  batchEdit: (edit) => {
    if (batchingHistory) return edit();
    const before=get();
    before.pushHistory();
    batchingHistory=true;
    try { edit(); }
    catch(error) {
      set({ nodes:before.nodes, edges:before.edges, groups:before.groups,
        selectedNodeIds:before.selectedNodeIds, selectedEdgeId:before.selectedEdgeId,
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
      nodes: prev.nodes,
      edges: prev.edges,
      groups: prev.groups,
      historyPast: historyPast.slice(0, -1),
      historyFuture: [currentSnap, ...historyFuture.slice(0, 39)],
      selectedNodeIds: [],
      selectedEdgeId: null,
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
      nodes: next.nodes,
      edges: next.edges,
      groups: next.groups,
      historyPast: [...historyPast.slice(-39), currentSnap],
      historyFuture: historyFuture.slice(1),
      selectedNodeIds: [],
      selectedEdgeId: null,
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
      canvases: updatedCanvases,
      activeCanvasId: target.id,
      nodes: target.nodes,
      edges: target.edges,
      groups: target.groups,
      panX: target.panX,
      panY: target.panY,
      zoom: target.zoom,
      selectedNodeIds: [],
      selectedEdgeId: null,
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
      canvases: [...updatedCanvases, newPage],
      activeCanvasId: newId,
      nodes: [],
      edges: [],
      groups: [],
      panX: 0,
      panY: 0,
      zoom: 1,
      selectedNodeIds: [],
      selectedEdgeId: null,
      canvasHistories: nextHistories,
      historyPast: [],
      historyFuture: [],
      editorDockOpen: false,
    });
    get().pushToast(`已新建「${newPage.name}」`, 'success');
  },

  deleteCanvas: (canvasId) => {
    const s = get();
    if (s.canvases.length <= 1) {
      get().pushToast('至少保留一个画布', 'info');
      return;
    }
    const removed=s.canvases.find(c=>c.id===canvasId);
    if(removed){
      const key='trash:'+s.projectId;
      try{
        const page=canvasId===s.activeCanvasId?{...removed,nodes:s.nodes,edges:s.edges,groups:s.groups}:removed;
        localStorage.setItem(key,JSON.stringify([page,...JSON.parse(localStorage.getItem(key)||'[]')].slice(0,10)));
      }catch{get().pushToast('回收站空间不足，请先导出项目','error');return}
    }
    const remaining = s.canvases.filter((c) => c.id !== canvasId);
    const nextHistories = { ...s.canvasHistories };
    delete nextHistories[canvasId];
    if (canvasId === s.activeCanvasId) {
      const next = remaining[0];
      const restored = nextHistories[next.id] || { past: [], future: [] };
      set({
        canvases: remaining,
        activeCanvasId: next.id,
        nodes: next.nodes,
        edges: next.edges,
        groups: next.groups,
        panX: next.panX,
        panY: next.panY,
        zoom: next.zoom,
        selectedNodeIds: [],
        selectedEdgeId: null,
        canvasHistories: nextHistories,
        historyPast: restored.past,
        historyFuture: restored.future,
        ...(next.nodes.length === 0 ? { editorDockOpen: false } : {}),
      });
    } else {
      set({ canvases: remaining, canvasHistories: nextHistories });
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

    // Strict live ComfyUI pre-flight guard before creating queued chain jobs!
    const comfyReady = await get().ensureComfyConnected();
    if (!comfyReady) return;

    // Topological sort respecting directed edges among selected render nodes (tie-break left-to-right)
    const idSet = new Set(renderNodes.map((n) => n.id));
    const nodeMap = new Map(s.nodes.map((n) => [n.id,n]));
    const incoming = new Map<string,typeof s.edges>();
    const dependents = new Map<string,string[]>();
    const inDeg = new Map<string, number>();
    renderNodes.forEach((n) => inDeg.set(n.id, 0));
    s.edges.forEach((e) => {
      if(!idSet.has(e.targetId))return;
      if(!incoming.has(e.targetId))incoming.set(e.targetId,[]);
      incoming.get(e.targetId)!.push(e);
      if (idSet.has(e.sourceId) && !nodeMap.get(e.targetId)?.fixedInputs?.[e.sourceId]) {
        if(!dependents.has(e.sourceId))dependents.set(e.sourceId,[]);
        dependents.get(e.sourceId)!.push(e.targetId);
        inDeg.set(e.targetId, (inDeg.get(e.targetId) || 0) + 1);
      }
    });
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
      const prompt=composeStudioPrompt(node,textParts);
      const presets=isVideo?VIDEO_MODEL_PRESETS:IMAGE_MODEL_PRESETS;
      const preset=node.modelPreset||presets[0].id;
      const defaultSteps=presets.find(p=>p.id===preset)?.steps||s.customWorkflows.find(w=>w.presetId===preset)?.defaultSteps||20;

      return {
        nodeId: node.id,
        projectName: s.projectName,
        kind: isVideo ? 'video' : 'image',
        title: node.title,
        prompt,
        mode: isVideo ? node.videoMode || 't2v' : node.imageMode || 't2i',
        refVideoUrl:upNodes.find(n=>n.kind==='video'&&n.mediaUrl)?.mediaUrl,
        ...generationSettings(node,preset,defaultSteps),
        sourceMediaUrl: !isVideo && node.imageMode?.startsWith('upscale_')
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

    const targetNodeIds = Array.from(idSet);
    setNodesSubmitting(targetNodeIds, true);
    try {
      set((st) => ({
        queueDrawerOpen: true,
        nodes: st.nodes.map((n) =>
          idSet.has(n.id) ? { ...n, status: 'queued', progress: 4, statusMessage: '已加入串行接力队列…', activeJobId: null } : n
        ),
      }));
      const res = await api.generateChain(steps);
      const jobByNode = new Map<string, QueueJobItem>();
      for (const j of res.jobs || []) {
        if (j.nodeId) jobByNode.set(j.nodeId, j);
      }
      set((st) => ({
        nodes: st.nodes.map((n) => {
          const j = jobByNode.get(n.id);
          return j ? { ...n, activeJobId: j.id } : n;
        }),
      }));
      setNodesSubmitting(targetNodeIds, false);
      await get().refreshQueue();
      get().pushToast(`已启动 ${res.count} 个节点的拓扑串行渲染（自动尾帧接力 + 显存清理）`, 'success');
    } catch (err) {
      setNodesSubmitting(targetNodeIds, false);
      set((st) => ({
        nodes: st.nodes.map((n) =>
          idSet.has(n.id) ? { ...n, status: 'failed', progress: 0, statusMessage: (err as Error).message, activeJobId: null } : n
        ),
      }));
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
      selectedNodeIds: [id],
      selectedEdgeId: null,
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
    const node = createInitialNode(kind, snappedX, snappedY, state.nodes, overrides, effectiveVramMB);
    set((s) => ({
      nodes: [...s.nodes, node],
      selectedNodeIds: [node.id],
      selectedEdgeId: null,
    }));
    return node;
  },

  updateNode: (id, patch) =>
    set((s) => {
      const src=s.nodes.find(x=>x.id===id);
      const nextShots=patch.scriptData && new Map(patch.scriptData.shots?.map(t=>[t.id,t]));
      const priorShots=nextShots && new Map(src?.scriptData?.shots?.map(t=>[t.id,t]));
      return {
      nodes: s.nodes.map(n=>{
        if(n.id!==id){
          if(n.shotLink?.script===id&&nextShots&&!n.lockedContent&&!src?.lockedContent){
            const t=nextShots.get(n.shotLink.shot)
            const prev=priorShots?.get(n.shotLink.shot)
            if(t&&(!prev||prev.h3Prompt!==t.h3Prompt||prev.arc!==t.arc||prev.shotNumber!==t.shotNumber||prev.duration!==t.duration))
              return {...n,prompt:t.h3Prompt??n.prompt,title:'镜头 '+t.shotNumber+' · '+t.arc,clipDuration:Math.min(15,Math.max(3,t.duration))}
          }
          if(n.scriptData&&!n.lockedContent&&(patch.prompt!==undefined||patch.clipDuration!==undefined)){
            if(src?.shotLink?.script===n.id&&!src.lockedContent)return {...n,scriptData:{...n.scriptData,shots:n.scriptData.shots.map(t=>t.id===src.shotLink?.shot?{...t,h3Prompt:patch.prompt??t.h3Prompt,duration:patch.clipDuration??t.duration}:t)}}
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

  duplicateNodes: (ids) => {
    const { nodes, edges } = get();
    const picked = nodes.filter((n) => ids.includes(n.id));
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
        x: n.x + 48,
        y: n.y + 48,
        groupId: null,
        status: n.mediaUrl ? 'completed' : 'idle',
        progress: n.mediaUrl ? 100 : 0,
      };
    });
    for(const n of clones){
      n.activeJobId=null
      n.renderStartedAt=null
      n.trial=undefined
      if(n.shotLink)n.shotLink=idMap.has(n.shotLink.script)?{...n.shotLink,script:idMap.get(n.shotLink.script)!}:undefined
      if(n.fixedInputs)n.fixedInputs=Object.fromEntries(Object.entries(n.fixedInputs).filter(([key])=>idMap.has(key)).map(([key,value])=>[idMap.get(key)!,value]))
    }
    const clonedEdges: CanvasEdge[] = edges
      .filter((e) => idMap.has(e.sourceId) && idMap.has(e.targetId))
      .map((e) => ({
        ...e,
        id: uid('edge'),
        sourceId: idMap.get(e.sourceId)!,
        targetId: idMap.get(e.targetId)!,
      }));
    set((s) => ({
      nodes: [...s.nodes, ...clones],
      edges: [...s.edges, ...clonedEdges],
      selectedNodeIds: clones.map((c) => c.id),
    }));
    get().pushToast(`已创建 ${clones.length} 个节点副本`, 'success');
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
      expandedPanelNodeId: s.expandedPanelNodeId === id ? null : s.expandedPanelNodeId,
    }));
  },

  deleteSelected: () => {
    const cur = get();
    if (!cur.selectedEdgeId && !cur.selectedNodeIds.length) return;
    cur.pushHistory();
    set((s) => {
      if (s.selectedEdgeId) {
        return { edges: s.edges.filter((e) => e.id !== s.selectedEdgeId), selectedEdgeId: null };
      }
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

  selectNodes: (selectedNodeIds) => set({ selectedNodeIds, selectedEdgeId: null }),
  selectEdge: (selectedEdgeId) => set({ selectedEdgeId, selectedNodeIds: selectedEdgeId ? [] : get().selectedNodeIds }),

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
        if (e.targetId !== targetId) return false;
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

  deleteEdge: (id) => {
    get().pushHistory();
    set((s) => {
      const removed = s.edges.find((e) => e.id === id);
      const remaining = s.edges.filter((e) => e.id !== id);
      const relabeled = removed ? relabelIncomingVisualEdges(remaining, s.nodes, removed.targetId) : remaining;
      return { edges: relabeled, selectedEdgeId: null };
    });
  },

  reorderIncomingEdge: (targetId, edgeId, direction) => {
    const s = get();
    const nodeMap = new Map(s.nodes.map((n) => [n.id, n]));
    const visualIncoming = s.edges.filter((e) => e.targetId === targetId && isVisualUpstreamNode(nodeMap.get(e.sourceId)));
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
      if (e.targetId === targetId && isVisualUpstreamNode(nodeMap.get(e.sourceId))) {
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

  groupSelected: () => {
    const { selectedNodeIds, groups } = get();
    if (selectedNodeIds.length < 2) {
      get().pushToast('请先框选或 Shift 多选至少 2 个节点再按 Ctrl+G 打组', 'info');
      return;
    }
    get().pushHistory();
    const newGroup: NodeGroup = {
      id: uid('grp'),
      title: `分镜工作流组 ${groups.length + 1}`,
      nodeIds: [...selectedNodeIds],
      color: 'rgba(56, 189, 248, 0.14)',
    };
    set((s) => ({
      groups: [...s.groups.map(g=>({...g,nodeIds:g.nodeIds.filter(id=>!selectedNodeIds.includes(id))})).filter(g=>g.nodeIds.length>1), newGroup],
      nodes: s.nodes.map((n) => (selectedNodeIds.includes(n.id) ? { ...n, groupId: newGroup.id } : n)),
    }));
    get().pushToast(`已将 ${selectedNodeIds.length} 个节点打组`, 'success');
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

  sendSelectedToEditor: (ids, openFull = false) => {
    const state = get();
    const picked = state.nodes.filter((n) => ids.includes(n.id));
    const mediaVideos = picked.filter((n) => n.kind === 'video' && n.mediaUrl);
    const mediaAudios = picked.filter((n) => n.kind === 'audio' && n.audioData?.url);

    let editorNode = state.nodes.find((n) => n.kind === 'editor');
    if (!editorNode) {
      const maxX = picked.length ? Math.max(...picked.map((n) => n.x + n.width)) + 110 : 520;
      const avgY = picked.length ? picked.reduce((a, b) => a + b.y, 0) / picked.length : 180;
      editorNode = state.addNode('editor', maxX, avgY, { title: '剪辑预览' });
    }

    const existingClips = editorNode.editorData?.clips || [];
    const newClips = mediaVideos
      .filter((v) => !existingClips.some((c) => c.sourceNodeId === v.id))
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
        projectTitle: editorNode.editorData?.projectTitle || state.projectName || 'MiniMax_H3_成片',
        exportResolution: editorNode.editorData?.exportResolution || '1280x720',
        fps: editorNode.editorData?.fps || 24,
        clips: [...existingClips, ...newClips],
        audioTracks: [...existingAudios, ...newAudios],
        exportedUrl: editorNode.editorData?.exportedUrl,
        exportedDuration: editorNode.editorData?.exportedDuration,
      },
    });

    if (openFull) {
      set({ expandedPanelNodeId: editorNode.id, editorDockOpen: false });
    } else {
      set({ editorDockOpen: true, selectedNodeIds: [editorNode.id] });
    }
    state.pushToast(
      newClips.length > 0
        ? `已将 ${newClips.length} 条镜头送入剪辑器轨道`
        : '已打开剪辑器时间线（支持一键汇总全部已生成镜头）',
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

  spawnStoryboardPipeline: (story, shots, originNodeId, bible) => get().batchEdit(() => {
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
          story,
          targetDurationSec: shots.reduce((a, b) => a + b.duration, 0),
          shotCount: shots.length,
          shots,
          ...(effectiveBible ? { bible: effectiveBible } : {}),
        },
      });
    }

    // Build up to 4 Character Anchor Image nodes from Production Bible (falling back to Character Library / generic anchor)
    const bibleChars = Array.isArray(effectiveBible?.characters) ? effectiveBible.characters.slice(0, 4) : [];
    const anchorEntries: Array<{ slot: number; name: string; prompt: string; imageUrl?: string }> = [];

    if (bibleChars.length > 0) {
      bibleChars.forEach((bc, idx) => {
        const matchedLib = state.characters.find(
          (c) => [c.name,c.name.split(/[ ·]/)[0]].some(name=>name.trim().toLowerCase()===bc.name?.trim().toLowerCase())
        );
        anchorEntries.push({
          slot: Number(bc.slot) || idx + 1,
          name: bc.name || `角色${idx + 1}`,
          prompt:
            bc.anchorPrompt ||
            matchedLib?.prompt ||
            `${bc.name}，${bc.appearanceLock}，${effectiveBible?.visualStyle || '35mm 实拍电影级角色定妆照'}`,
          imageUrl: matchedLib?.imageUrl,
        });
      });
    } else {
      const names = new Set(shots.flatMap(sh=>String(sh.character||"").split(/[、，,]/).map(x=>x.trim())));
      for(const c of state.characters.filter(c=>(names.has(c.name)||names.has(c.name.split(/[ ·]/)[0]))&&c.name!=="主角").slice(0,4)) anchorEntries.push({slot:anchorEntries.length+1,name:c.name,prompt:c.prompt,imageUrl:c.imageUrl});
    }

    const anchorNodeBySlot = new Map<number, CanvasNode>();
    anchorEntries.forEach((entry, idx) => {
      const aNode = get().addNode('image', baseX + 490, baseY + idx * 270, {
        title: `角色锚点 <Picture ${entry.slot}> · ${entry.name}`,
        prompt: entry.prompt,
        mediaUrl: entry.imageUrl || undefined,
        aspect: '16:9',
      });
      anchorNodeBySlot.set(entry.slot, aNode);
      get().addEdge(scriptNode!.id, aNode.id, 'context', `<Picture ${entry.slot}>`);
    });
    const fallbackAnchorNode = anchorNodeBySlot.get(1) || Array.from(anchorNodeBySlot.values())[0];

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
      const requested = shot.recommendedMode || (idx ? 'i2v' : 'ref2va');
      const resolvedMode = !fallbackAnchorNode && (!idx || requested==='ref2va') ? 't2v' : requested;
      const vNode = get().addNode('video', vx, vy, {
        title: `镜头 ${shot.shotNumber} · ${shot.arc}`,
        shotLink:{script:scriptNode!.id,shot:shot.id},
        prompt: shot.h3Prompt,
        videoMode: resolvedMode,
        modelPreset: resolvedMode === 'ref2va' ? 'h3-ref2va-turbo4' : 'h3-fl2va-turbo8',
        clipDuration: Math.min(15, Math.max(3, Number(shot.duration || 5))),
        aspect: '16:9',
        nativeAudio: true,
      });
      videoNodes.push(vNode);

      // Extract explicitly referenced <Picture N> slots from h3Prompt
      const refMatches = Array.from(String(shot.h3Prompt || '').matchAll(/<Picture\s*(\d+)>/gi)).map((m) => Number(m[1]));
      const uniqueRefSlots = Array.from(new Set(refMatches)).filter((slot) => anchorNodeBySlot.has(slot));

      if (resolvedMode === 'ref2va' || (idx === 0 && resolvedMode !== 't2v')) {
        if (uniqueRefSlots.length > 0) {
          uniqueRefSlots.forEach((slot) => {
            const aNode = anchorNodeBySlot.get(slot)!;
            get().addEdge(aNode.id, vNode.id, 'ref_image', `<Picture ${slot}>`);
          });
        } else if (fallbackAnchorNode) {
          get().addEdge(fallbackAnchorNode.id, vNode.id, 'ref_image', '<Picture 1>');
        }
      } else if (resolvedMode === 'flf2v' || resolvedMode === 'i2v') {
        if (idx > 0 && videoNodes[idx - 1]) {
          get().addEdge(videoNodes[idx - 1].id, vNode.id, 'first_frame', '接上镜尾帧');
        } else if (fallbackAnchorNode) {
          get().addEdge(fallbackAnchorNode.id, vNode.id, 'first_frame', '首帧');
        }
      }
    });

    if(totalRows>1){
      const rows=Array.from({length:totalRows},(_,r)=>({
        id:uid('group'),title:'第 '+(r+1)+' 组 · '+(visibleShots[chapters[r][0]].location||visibleShots[chapters[r][0]].arc||'镜头'),
        color:'#37c9f2',nodeIds:chapters[r].map(i=>videoNodes[i].id)
      }))
      const map=new Map(rows.flatMap(g=>g.nodeIds.map(id=>[id,g.id] as const)))
      set(s=>({groups:[...s.groups,...rows],nodes:s.nodes.map(n=>map.has(n.id)?{...n,groupId:map.get(n.id)}:n)}))
    }
    const editorX = baseX + 910 + perRow * 405 + 30;
    const editorY = baseY + Math.max(0, Math.round(((totalRows - 1) * (totalRows>1?370:290)) / 2));
    const editorNode = get().addNode('editor', editorX, editorY, {
      title: '剪辑器 · 长视频合成导出',
      editorData: {
        projectTitle: cleanTitle,
        exportResolution: '1280x720',
        fps: 24,
        clips: [],
        audioTracks: [],
      },
    });
    // Wire the tail video node of each row into the Editor node so visual flow is clean
    for (let r = 0; r < totalRows; r++) {
      const lastIdxInRow = chapters[r]?.[chapters[r].length-1]??-1;
      if (videoNodes[lastIdxInRow]) {
        get().addEdge(
          videoNodes[lastIdxInRow].id,
          editorNode.id,
          'timeline',
          totalRows === 1 ? '汇入成片' : `汇入第${r + 1}排`
        );
      }
    }

    get().selectNodes([]);
    get().pushToast(
      `已自动生成 ${anchorEntries.length} 个角色锚点 + 全部 ${videoNodes.length} 个 MiniMax H3 镜头 + 剪辑器流水线`,
      'success'
    );
  }),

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

  forceStopJobs: async (opts = {}) => {
    const { jobId, nodeId, cancelAll } = opts;
    const resetLocalState = (reasonMsg: string, serverJobs?: QueueJobItem[]) => {
      set((st) => {
        const affectedNodeIds = new Set<string>();
        if (nodeId) affectedNodeIds.add(nodeId);
        const nextJobs = serverJobs
          ? serverJobs
          : st.queueJobs.map((j) => {
              const matched = cancelAll || (!jobId && !nodeId) || (jobId && j.id === jobId) || (nodeId && j.nodeId === nodeId);
              if (!matched) return j;
              if (j.nodeId) affectedNodeIds.add(j.nodeId);
              if (j.status === 'running' || j.status === 'queued' || j.status === 'paused_recovery') {
                return { ...j, status: 'cancelled' as const, progress: 0, message: reasonMsg };
              }
              return j;
            });

        // Also include any job's nodeId that was cancelled on server
        if (serverJobs) {
          for (const j of st.queueJobs) {
            const matched = cancelAll || (!jobId && !nodeId) || (jobId && j.id === jobId) || (nodeId && j.nodeId === nodeId);
            if (matched && j.nodeId) affectedNodeIds.add(j.nodeId);
          }
        }

        const nextNodes = st.nodes.map((n) => {
          const isAffected =
            cancelAll ||
            (!jobId && !nodeId) ||
            affectedNodeIds.has(n.id) ||
            (jobId && n.activeJobId === jobId);
          if (!isAffected) return n;
          if (n.status === 'running' || n.status === 'queued') {
            return { ...n, status: 'idle' as const, progress: 0, statusMessage: '', activeJobId: null };
          }
          return n;
        });

        return { queueJobs: nextJobs, nodes: nextNodes };
      });
    };

    try {
      const res = await api.interruptComfy(opts);
      resetLocalState('已手动停止渲染', res.jobs);
      if (!res.jobs) {
        await get().refreshQueue().catch(() => {});
      }
      get().pushToast(cancelAll ? '已终止当前任务并清空所有排队队列' : '已停止渲染任务', 'info');
    } catch {
      // Backend or ComfyUI unreachable (e.g. Failed to fetch) -> NEVER trap the user! Force-reset UI immediately.
      resetLocalState('后端未响应 · 已本地强制终止');
      set((st) => ({ comfy: { ...st.comfy, connected: false } }));
      get().pushToast('后台服务或 ComfyUI 未响应，已在本地强制终止任务并复位节点状态', 'info');
    }
  },
  clearCanvas: () => {
    get().pushHistory();
    set({
      nodes: [],
      edges: [],
      groups: [],
      selectedNodeIds: [],
      selectedEdgeId: null,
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
      await api.saveProject(buildCurrentProjectPayload(get()).payload);
      const current = started === revision;
      set({saveStatus: current ? 'saved' : 'unsaved'});
      if (!current) get().pushToast('保存期间发生了新编辑，请再次保存', 'info');
      else if (!quiet) get().pushToast('画布工程已手动保存至本地', 'success');
      return current;
    } catch (err) {
      set({saveStatus:'unsaved'});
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
      get().pushToast(`备份快照失败: ${(err as Error).message}`, 'error');
    } finally { writing = false; }
  },

  restoreAutosaveSnapshot: async (filename) => {
    if(writing) {get().pushToast('请等待当前保存完成','info');return;}
    writing=true;
    try {
      const res = await api.restoreAutosaveSnapshot(filename);
      const restored = res.project as Record<string, unknown>;
      const patch: Partial<StudioState> = {
        autosaveSnapshots: res.snapshots || get().autosaveSnapshots,
        saveStatus: 'saved',
        selectedNodeIds: [],
        selectedEdgeId: null,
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
      set({...patch, historyPast:[],historyFuture:[],canvasHistories:{}});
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
    if (!st.autosaveSettings.enabled || writing) return warn();
    try {
      const { payload } = buildCurrentProjectPayload(st);
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      if (!navigator.sendBeacon('/api/project', blob)) warn();
    } catch {
      warn();
    }
  });
}
