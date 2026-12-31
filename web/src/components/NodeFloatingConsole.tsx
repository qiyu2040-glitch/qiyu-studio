import {taskPercent} from './RenderDetails';
import {storyVram} from '../data/storyVram';
import {storyboardInput} from '../data/storyRefs';
import {Gallery} from './Gallery'
import { generationSettings, composeStudioPrompt } from '../data/presets';
import { WorkflowPicker } from './WorkflowPicker';
import { PlazaPreview } from './PlazaPreview';
import {shotTags} from '../data/shotTags';
import { qutuNotice, qutuVideo, qutuKling, klingReferenceNotice, videoMinimum, modelInfo, videoPolicy, videoSeconds, durationChoices, isCompatVideoPreset } from '../data/videoDuration';
import {ExpressionPicker} from './StudioExtras';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  Layers,
  Tag,
  Users,
  BookOpen,
  MoreHorizontal,
  Clapperboard,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronRight,
  Search,
  Play,
  AudioLines,
  FileText,
  FolderClosed,
  Sparkles,
  Languages,
  SlidersHorizontal,
  ArrowUp,
  Volume2,
  VolumeX,
  Loader2,
  X,
  Film,
  Image as ImageIcon,
  Lock,
  Unlock,
  Code2,
  Cpu,
  Square,
  GripVertical,
  LocateFixed,
  Zap,
  Download,
  AlertTriangle,
} from 'lucide-react';
import type { CanvasNode, ImageGenMode, MissingModelItem, PresetSelection, VideoGenMode } from '../types/canvas';
import {
  VIDEO_PRESET_CATEGORIES,
  IMAGE_PRESET_CATEGORIES,
  PROMPT_TEMPLATES,
  resolvePresetPromptTokens,
  stripPresetTokenFromPrompt,
} from '../data/presets';
import { useStudioStore, beginSubmission, canSubmitFrom, assertSameNode } from '../store/studioStore';
import {modelItems} from '../data/modelDefaults';
import { api } from '../services/api';
import { formatBytesShort, hub, openHub, queueMissingModelDownloads } from '../services/workflowHub';
import { formatElapsedClock } from '../utils/timeFormat';
import { PromptRichEditor, type PromptRichEditorHandle } from './PromptRichEditor';

interface Props {
  node: CanvasNode;
  screenX: number;
  screenBottomY: number;
}

function alignFramesLocal(sec: number) {
  const clamped = Math.max(1, Math.min(15, Number(sec || 5)));
  const raw = Math.round(clamped * 24);
  const k = Math.max(1, Math.round((raw - 5) / 17));
  return k * 17 + 5;
}

function estimateLocalVram(node: CanvasNode) {
  const mode = node.kind === 'video' ? node.videoMode : node.imageMode;
  if (mode === 'upscale_seedvr2') return node.kind === 'video' ? '10.2' : '6.8';
  if (mode === 'upscale_kandinsky') return node.kind === 'video' ? '10.5' : '7.2';
  if (mode === 'upscale_relayvsr') return '9.4';
  if (node.kind === 'image') {
    if (node.modelPreset === 'moss-sft-int8') return node.resolutionTier === '4K' ? '16.8' : node.resolutionTier === '2K' ? '10.6' : '8.8';
    if (node.modelPreset === 'moss-sft-bf16' || node.modelPreset === 'moss-sft-bf16-hq') return node.resolutionTier === '4K' ? '21.4' : node.resolutionTier === '2K' ? '14.2' : '12.6';
    if (node.modelPreset === 'qwen-image') return node.resolutionTier === '4K' ? '22.0' : node.resolutionTier === '2K' ? '16.5' : '13.8';
    if (node.modelPreset === 'z-image') return node.resolutionTier === '4K' ? '18.8' : node.resolutionTier === '2K' ? '13.6' : '10.4';
    if (node.modelPreset === 'anima') return node.resolutionTier === '4K' ? '14.5' : node.resolutionTier === '2K' ? '9.2' : '6.8';
    return node.resolutionTier === '4K' ? '21.8' : node.resolutionTier === '2K' ? '14.2' : '11.8';
  }
  return storyVram(node);
}

const CONSOLE_POS_STORAGE_KEY = 'libtv_console_manual_pos_v1';

function loadSavedConsolePos(): { left: number; top: number } | null {
  try {
    const raw = window.localStorage.getItem(CONSOLE_POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.left === 'number' && typeof parsed?.top === 'number' && Number.isFinite(parsed.left) && Number.isFinite(parsed.top)) {
      return { left: parsed.left, top: parsed.top };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveConsolePos(pos: { left: number; top: number } | null) {
  try {
    if (pos) window.localStorage.setItem(CONSOLE_POS_STORAGE_KEY, JSON.stringify(pos));
    else window.localStorage.removeItem(CONSOLE_POS_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export const NodeFloatingConsole: React.FC<Props> = ({ node, screenX, screenBottomY }) => {
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const characters = useStudioStore((s) => s.characters);
  const assets = useStudioStore((s) => s.assets);
  const hardware = useStudioStore((s) => s.hardware);
  const comfy = useStudioStore((s) => s.comfy);
  const ensureComfyConnected = useStudioStore((s) => s.ensureComfyConnected);
  const forceStopJobs = useStudioStore((s) => s.forceStopJobs);
  const updateNode = useStudioStore((s) => s.updateNode);
  const addNode = useStudioStore((s) => s.addNode);
  const selectNodes = useStudioStore((s) => s.selectNodes);
  const addEdge = useStudioStore((s) => s.addEdge);
  const deleteEdge = useStudioStore((s) => s.deleteEdge);
  const moveIncomingEdge = useStudioStore((s) => s.moveIncomingEdge);
  const openAssetModal = useStudioStore((s) => s.openAssetModal);
  const pushToast = useStudioStore((s) => s.pushToast);
  const activeSidebarTab = useStudioStore((s) => s.activeSidebarTab);
  const setSidebarTab = useStudioStore((s) => s.setSidebarTab);
  const customWorkflows = useStudioStore((s) => s.customWorkflows);
  const mediaApiConfig = useStudioStore((s) => s.mediaApiConfig);
  const queueConcurrency = useStudioStore((s) => s.queueConcurrency);
  const queueJobs = useStudioStore((s) => s.queueJobs);
  const setHardwareModalOpen = useStudioStore((s) => s.setHardwareModalOpen);

  const [openPresetCat, setOpenPresetCat] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<null | 'model' | 'mode' | 'params' | 'advanced' | 'templates' | 'canvasRef' | 'tags' | 'more'>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionSearch, setMentionSearch] = useState('');
  const [mentionCategory, setMentionCategory] = useState<null | 'image' | 'video' | 'audio' | 'text' | 'asset'>(null);
  const [expanded, setExpanded] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [graphPreviewJson, setGraphPreviewJson] = useState<string | null>(null);
  const [manualPos, setManualPos] = useState<{ left: number; top: number } | null>(() => loadSavedConsolePos());
  const [isDragging, setIsDragging] = useState(false);
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [elapsedSec, setElapsedSec] = useState(0);
  const localRunStartRef = useRef<number | null>(null);
  const [dragRefGhost, setDragRefGhost] = useState<{
    key: string;
    group: 'edge' | 'pin';
    thumbUrl?: string;
    isVideoThumb?: boolean;
    picIdx: number;
    x: number;
    y: number;
  } | null>(null);
  const [dragOverRefKey, setDragOverRefKey] = useState<string | null>(null);
  const suppressRefClickRef = useRef(false);
  const refStripContainerRef = useRef<HTMLDivElement>(null);

  const consoleRef = useRef<HTMLDivElement>(null);

  const projectId = useStudioStore(s=>s.projectId);
  const canvasId = useStudioStore(s=>s.activeCanvasId);
  const matchingActiveJob = useMemo(
    () => node.activeJobId && queueJobs.find(j=>j.id===node.activeJobId &&
      (!j.projectId||j.projectId===projectId) && (!j.canvasId||j.canvasId===canvasId) && (!j.nodeId||j.nodeId===node.id)) || null,
    [queueJobs, node.activeJobId, node.id, projectId, canvasId]
  );
  const effectiveStartedAt = node.renderStartedAt || matchingActiveJob?.startedAt || null;

  useEffect(() => {
    if (node.status !== 'running') {
      localRunStartRef.current = null;
      setElapsedSec(0);
      return;
    }
    const parsedStart = effectiveStartedAt ? Date.parse(effectiveStartedAt) : NaN;
    if (Number.isFinite(parsedStart)) {
      localRunStartRef.current = parsedStart;
    } else if (!localRunStartRef.current) {
      localRunStartRef.current = Date.now();
    }
    const tick = () => {
      const base = localRunStartRef.current || Date.now();
      setElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [node.id, node.status, effectiveStartedAt]);

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const toggleMenu = (name: NonNullable<typeof openMenu>) => {
    setOpenPresetCat(null);
    setOpenMenu((prev) => (prev === name ? null : name));
  };

  // Capture-phase click-outside & Escape auto-dismiss for ALL console popups (画幅比例, 模型, 模式, 高级参数, 风格/配色/构图, 预设提示词, 画布参考, 标记, 更多, @提及)
  useEffect(() => {
    if (!openMenu && !openPresetCat && !graphPreviewJson && mentionQuery === null) return;
    const onPointerOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const activeKey = openMenu || (openPresetCat ? `preset-${openPresetCat}` : null);
      if (activeKey && !target?.closest(`[data-console-pop="${activeKey}"]`)) {
        setOpenMenu(null);
        setOpenPresetCat(null);
      }
      if (
        mentionQuery !== null &&
        !target?.closest('[data-console-pop="mention"]') &&
        !target?.closest('[data-prompt-editor]')
      ) {
        setMentionQuery(null);
        setMentionSearch('');
        setMentionCategory(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (graphPreviewJson) setGraphPreviewJson(null);
      else if (openMenu || openPresetCat || mentionQuery !== null) {
        setOpenMenu(null);
        setOpenPresetCat(null);
        setMentionQuery(null);
        setMentionSearch('');
        setMentionCategory(null);
      }
    };
    window.addEventListener('mousedown', onPointerOutside, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerOutside, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu, openPresetCat, graphPreviewJson, mentionQuery]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const promptEditorRef = useRef<PromptRichEditorHandle>(null);

  const insertTagAtCursor = (
    tag: string,
    sourceLabel?: string,
    opts?: { replaceMention?: boolean; thumbOverride?: { thumbUrl?: string; title?: string; picIdx?: number } }
  ) => {
    promptEditorRef.current?.insertTokenAtCursor(tag, opts);
    if (sourceLabel) {
      pushToast(`已插入 ${tag}（${sourceLabel}）`, 'info');
    }
  };

  const isVideo = node.kind === 'video';
  const durationPolicy = videoPolicy(node.modelPreset, mediaApiConfig, node.resolutionTier);
  const isUpscaleMode=!!(isVideo?node.videoMode:node.imageMode)?.startsWith('upscale_');
  const caps=isUpscaleMode?undefined:modelInfo(node.modelPreset,mediaApiConfig);
  const displayResolution = isVideo && caps?.resolutions?.length && !caps.resolutions.includes(node.resolutionTier || '')
    ? caps.resolutions[0] : node.resolutionTier || (isVideo ? '544P' : '1K');
  const directKling = !isUpscaleMode && isVideo && qutuKling(node.modelPreset, mediaApiConfig);
  const isQutu=!isUpscaleMode&&isVideo&&qutuVideo(node.modelPreset,mediaApiConfig);
  const minSeconds=isVideo?videoMinimum(node.modelPreset,mediaApiConfig):1;
  const maxSeconds = durationPolicy.limit;
  const clipSeconds = Math.max(minSeconds,videoSeconds(node.clipDuration, maxSeconds));
  const linkedShot=node.shotLink&&isVideo&&!node.lockedContent&&!isUpscaleMode
    ?nodes.find(n=>n.id===node.shotLink?.script)?.scriptData?.shots.find(s=>s.id===node.shotLink?.shot):undefined;
  const durationConflict=linkedShot&&linkedShot.duration!==clipSeconds;
  const setSeconds = (value: number) => updateNode(node.id, { clipDuration: Math.max(minSeconds,videoSeconds(value, maxSeconds)) });
  const categories = isVideo ? VIDEO_PRESET_CATEGORIES : IMAGE_PRESET_CATEGORIES;
  const modelList=useMemo(()=>modelItems(isVideo?'video':'image',customWorkflows,mediaApiConfig),
    [isVideo,customWorkflows,mediaApiConfig]);
  const activeModel = modelList.find((m) => m.id === node.modelPreset) ||
    (node.modelPreset?.startsWith('api:')
      ? { ...modelList[0], id: node.modelPreset, label: '商业 API 未启用 · 请检查', isCustom: false, isApi: true }
      : node.modelPreset?.startsWith('custom:')
        ? { ...modelList[0], id: node.modelPreset, label: '工作流缺失 · 请重新选择', isCustom: true, isApi: false }
        : modelList[0]);
  const isApiModel = !isUpscaleMode && Boolean(activeModel?.isApi || node.modelPreset?.startsWith('api:'));

  // Missing local weights detection (built-in official engines via live ComfyUI presetReadiness,
  // or custom workflows via latest failed preflight job)
  const latestFailedJobForNode = useMemo(() => {
    for (let i = queueJobs.length - 1; i >= 0; i--) {
      const j = queueJobs[i];
      if (j.nodeId === node.id && (!j.projectId || j.projectId === projectId)) {
        return j.status === 'failed' ? j : null;
      }
    }
    return null;
  }, [queueJobs, node.id, projectId]);

  const missingWeightsForNode: MissingModelItem[] = useMemo(() => {
    if (isApiModel || isUpscaleMode || !comfy.connected || comfy.mode === 'cloud') return [];
    if (!activeModel?.isCustom && node.modelPreset) {
      const rd = comfy.presetReadiness?.[node.modelPreset];
      if (rd && !rd.ready && rd.missing.length > 0) return rd.missing;
    }
    if (node.status === 'failed' && latestFailedJobForNode?.missingModels?.length) {
      return latestFailedJobForNode.missingModels;
    }
    return [];
  }, [
    isApiModel,
    isUpscaleMode,
    comfy.connected,
    comfy.mode,
    comfy.presetReadiness,
    activeModel?.isCustom,
    node.modelPreset,
    node.status,
    latestFailedJobForNode,
  ]);

  const [dlPreferMirror, setDlPreferMirror] = useState(true);
  const [dlSubmitting, setDlSubmitting] = useState(false);
  const [modelDlJobs, setModelDlJobs] = useState<any[]>([]);
  const [trackingDl, setTrackingDl] = useState(false);

  const missingNamesKey = useMemo(
    () => missingWeightsForNode.map((m) => m.filename.toLowerCase()).sort().join('|'),
    [missingWeightsForNode],
  );

  useEffect(() => {
    if (!missingNamesKey) {
      setTrackingDl(false);
      setModelDlJobs([]);
      return;
    }
    let alive = true;
    const missingSet = new Set(missingNamesKey.split('|').filter(Boolean));
    const syncDownloads = async () => {
      try {
        const res = await hub<{ jobs: any[] }>('downloads');
        if (!alive) return;
        const matched = (res.jobs || []).filter((j) => missingSet.has(String(j.filename || '').toLowerCase()));
        setModelDlJobs(matched);
        const anyActive = matched.some((j) => ['running', 'waiting', 'pausing'].includes(j.status));
        if (anyActive) {
          setTrackingDl(true);
        } else if (trackingDl) {
          setTrackingDl(false);
          if (matched.some((j) => j.status === 'done')) {
            await useStudioStore.getState().refreshComfy();
          }
        }
      } catch {
        // ignore transient poll errors
      }
    };
    void syncDownloads();
    if (!trackingDl) return () => { alive = false; };
    const timer = window.setInterval(() => { void syncDownloads(); }, 1300);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [missingNamesKey, trackingDl]);

  const activeMissingDlJob = useMemo(
    () => modelDlJobs.find((j) => ['running', 'waiting', 'pausing'].includes(j.status)) || null,
    [modelDlJobs],
  );

  const handleDownloadMissingWeights = async () => {
    if (!missingWeightsForNode.length || dlSubmitting) return;
    setDlSubmitting(true);
    try {
      const res = await queueMissingModelDownloads(missingWeightsForNode, { preferMirror: dlPreferMirror });
      const addedCount = res.queued.length + res.alreadyQueued.length;
      if (addedCount > 0) {
        setTrackingDl(true);
        setModelDlJobs(
          (res.jobs || []).filter((j) =>
            missingWeightsForNode.some((m) => m.filename.toLowerCase() === String(j.filename || '').toLowerCase()),
          ),
        );
        pushToast(
          `已将 ${addedCount} 个缺失权重加入后台下载队列（${dlPreferMirror ? '魔搭国内极速' : 'HuggingFace'} · 完成后自动生效）`,
          'success',
        );
      } else if (res.alreadyInstalled.length > 0 && res.unresolved.length === 0) {
        await useStudioStore.getState().refreshComfy();
        pushToast('本地已找到对应权重，已自动刷新 ComfyUI 模型列表', 'success');
      } else if (res.unresolved.length > 0) {
        pushToast(`部分权重暂无官方直链（${res.unresolved.map((u) => u.filename).join('、')}），请在模型下载中心搜索`, 'info');
        openHub({ page: 'models' });
      }
    } catch (e) {
      pushToast(`加入权重下载失败：${(e as Error).message}`, 'error');
    } finally {
      setDlSubmitting(false);
    }
  };

  // Strictly preserve incoming edge connection order (never node creation order!)
  const upstreamNodes = useMemo(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const seen = new Set<string>();
    const ordered: CanvasNode[] = [];
    for (const e of edges) {
      if (e.targetId !== node.id || e.storyLink==='h3_context' || seen.has(e.sourceId) || !storyboardInput(e,node)) continue;
      const src = nodeMap.get(e.sourceId);
      if (src) {
        seen.add(e.sourceId);
        const pin=node.fixedInputs?.[src.id];ordered.push(pin?{...src,mediaUrl:pin.url,lastFrameUrl:pin.frame}:src);
      }
    }
    return ordered;
  }, [edges, nodes, node.id,node.fixedInputs,node.videoMode]);
  const contextId=edges.find(e=>e.targetId===node.id&&e.storyLink==='h3_context'&&storyboardInput(e,node))?.sourceId;
  const contextUrl=contextId?(node.fixedInputs?.[contextId]?.url||nodes.find(n=>n.id===contextId)?.mediaUrl):undefined;
  const hasGuides=!!node.shotLink&&node.videoMode!=='ref2va'&&edges.some(e=>e.targetId===node.id&&e.storyLink==='guide');

  const sourceNode=upstreamNodes.find(n=>n.kind===node.kind&&n.mediaUrl);
  // Legacy image-to-video jobs store the reference still in sourceMediaUrl.
  const validSource=isVideo&&/\.(png|webp|jpe?g|gif)(\?|$)/i.test(node.sourceMediaUrl||'')?undefined:node.sourceMediaUrl;
  const upscaleSource=isUpscaleMode?(sourceNode?.mediaUrl || validSource ||
    node.pinnedRefUrls?.find(pin=>isVideo?/\.(mp4|mov|webm|mkv)(\?|$)/i.test(pin.url):/\.(png|webp|jpe?g)(\?|$)/i.test(pin.url))?.url ||
    node.mediaUrl || undefined):undefined;
  const [uploading,setUploading]=useState(false);
  type SourceInfo=Awaited<ReturnType<typeof api.videoSourceInfo>>;
  const [sourceInfo,setSourceInfo]=useState<{url:string;meta?:SourceInfo;error?:string}>();
  useEffect(()=>{
    if(!upscaleSource)return;
    let live=true;
    const finish=(meta:SourceInfo)=>{if(live)setSourceInfo({url:upscaleSource,meta})};
    const fail=()=>{if(live)setSourceInfo({url:upscaleSource,error:isVideo?'无法读取原片，请检查视频与 FFprobe':'无法读取原图'})};
    if(isVideo)api.videoSourceInfo(upscaleSource).then(finish,fail);
    else{
      const img=new window.Image();
      img.onload=()=>finish({width:img.naturalWidth,height:img.naturalHeight,duration:0,fps:0,hasAudio:false});
      img.onerror=fail;
      img.src=upscaleSource;
    }
    return ()=>{live=false};
  },[upscaleSource,isVideo]);

  type RefVisualItem = {
    key: string;
    group: 'edge' | 'pin';
    edgeId?: string;
    pinIndex?: number;
    picIdx: number;
    picTag: string;
    title: string;
    thumbUrl?: string;
    isVideoThumb?: boolean;
    badgeText?: string;
    sourceNodeId?: string;
    onRemove?: () => void;
  };

  const { visualRefs, otherUpstream, upstreamVisualCount } = useMemo(() => {
    const refs: RefVisualItem[] = [];
    const others: CanvasNode[] = [];
    let picCounter = 0, audioCount=0, videoCount=0;

    for (const up of upstreamNodes) {
      if (up.kind === 'image') {
        const picIdx = ++picCounter;
        const incomingEdge = edges.find((e) => e.sourceId === up.id && e.targetId === node.id);
        refs.push({
          key: `up-${up.id}`,
          group: 'edge',
          edgeId: incomingEdge?.id,
          picIdx,
          picTag: `<Picture ${picIdx}>`,
          title: up.title,
          thumbUrl: up.mediaUrl,
          badgeText: !up.mediaUrl ? '待出图' : isQutu?'@图'+picIdx:undefined,
          sourceNodeId: up.id,
          onRemove: incomingEdge ? () => deleteEdge(incomingEdge.id) : undefined,
        });
      } else if (up.kind === 'director' && up.directorData?.snapshotUrl) {
        const picIdx = ++picCounter;
        const incomingEdge = edges.find((e) => e.sourceId === up.id && e.targetId === node.id);
        refs.push({
          key: `up-${up.id}`,
          group: 'edge',
          edgeId: incomingEdge?.id,
          picIdx,
          picTag: `<Picture ${picIdx}>`,
          title: up.title,
          thumbUrl: up.directorData.snapshotUrl,
          badgeText: '导演图',
          sourceNodeId: up.id,
          onRemove: incomingEdge ? () => deleteEdge(incomingEdge.id) : undefined,
        });
      } else if (up.kind === 'video' && (up.lastFrameUrl || up.mediaUrl)) {
        const fullVideo=isQutu && !up.lastFrameUrl;
        const picIdx = fullVideo ? ++videoCount : ++picCounter;
        const incomingEdge = edges.find((e) => e.sourceId === up.id && e.targetId === node.id);
        refs.push({
          key: `up-${up.id}`,
          group: 'edge',
          edgeId: incomingEdge?.id,
          picIdx,
          picTag: fullVideo?'参考视频'+picIdx:`<Picture ${picIdx}>`,
          title: up.title,
          thumbUrl: up.lastFrameUrl || up.mediaUrl,
          isVideoThumb: !up.lastFrameUrl && Boolean(up.mediaUrl),
          badgeText: up.lastFrameUrl ? '尾帧' : '视频',
          sourceNodeId: up.id,
          onRemove: incomingEdge ? () => deleteEdge(incomingEdge.id) : undefined,
        });
      } else if(isQutu&&up.kind==='audio'&&up.audioData?.url){
        const edge=edges.find(e=>e.sourceId===up.id&&e.targetId===node.id);
        const picIdx=++audioCount;
        refs.push({key:'up-'+up.id,group:'edge',edgeId:edge?.id,picIdx,picTag:'参考音频'+picIdx,
          title:up.title,badgeText:'音频 '+picIdx,sourceNodeId:up.id,onRemove:edge?()=>deleteEdge(edge.id):undefined});
      } else {
        others.push(up);
      }
    }

    const upVisCount = isQutu?picCounter:refs.length;
    const pinnedList = node.pinnedRefUrls || [];

    pinnedList.forEach((pin, idx) => {
      const video=isQutu&&/\.(mp4|webm|mov|mkv)($|\?)/i.test(pin.url);
      const audio=isQutu&&/\.(wav|mp3|flac|ogg|m4a|aac)($|\?)/i.test(pin.url);
      const picIdx = video?++videoCount:audio?++audioCount:++picCounter;
      refs.push({
        key: `pin-${pin.url}-${idx}`,
        group: 'pin',
        pinIndex: idx,
        picIdx,
        picTag: video?'参考视频'+picIdx:audio?'参考音频'+picIdx:`<Picture ${picIdx}>`,
        title: pin.label,
        thumbUrl: audio?undefined:pin.url,
        isVideoThumb:video,
        badgeText: video?'视频 '+picIdx:audio?'音频 '+picIdx:isQutu&&node.videoMode!=='flf2v'?'@图'+picIdx:pin.role === 'first' ? '首帧' : pin.role === 'last' ? '尾帧' : undefined,
        onRemove: () =>
          updateNode(node.id, {
            pinnedRefUrls: pinnedList.filter((_, i) => i !== idx),
          }),
      });
    });

    return { visualRefs: refs, otherUpstream: others, upstreamVisualCount: upVisCount };
  }, [upstreamNodes, edges, node.id, node.pinnedRefUrls, deleteEdge, updateNode,isQutu,node.videoMode]);

  const imageRefCount=isQutu?visualRefs.filter(r=>r.picTag.startsWith('<Picture')).length:visualRefs.length;
  const refCaption=(r:RefVisualItem)=>r.picTag.startsWith('参考')?r.picTag.slice(2):'图'+r.picIdx;

  const startRefThumbDrag = (e: React.PointerEvent, srcRef: RefVisualItem) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const sameGroupCount = visualRefs.filter((r) => r.group === srcRef.group).length;
    if (sameGroupCount < 2) return;

    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    let currentOverKey: string | null = null;

    const findTargetKey = (cx: number, cy: number): string | null => {
      const strip = refStripContainerRef.current;
      if (!strip) return null;
      const els = strip.querySelectorAll<HTMLElement>('[data-ref-thumb-key]');
      let bestKey: string | null = null;
      let bestDist = Infinity;
      els.forEach((el) => {
        const key = el.dataset.refThumbKey || '';
        const grp = el.dataset.refThumbGroup || '';
        if (grp !== srcRef.group) return;
        const rect = el.getBoundingClientRect();
        if (cy < rect.top - 28 || cy > rect.bottom + 28) return;
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const d = Math.hypot(cx - centerX, cy - centerY);
        if (cx >= rect.left - 14 && cx <= rect.right + 14 && d < bestDist) {
          bestDist = d;
          bestKey = key;
        }
      });
      return bestKey;
    };

    const onMove = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 5) {
        dragging = true;
      }
      if (!dragging) return;
      setDragRefGhost({
        key: srcRef.key,
        group: srcRef.group,
        thumbUrl: srcRef.thumbUrl,
        isVideoThumb: srcRef.isVideoThumb,
        picIdx: srcRef.picIdx,
        x: ev.clientX,
        y: ev.clientY,
      });
      const hitKey = findTargetKey(ev.clientX, ev.clientY);
      currentOverKey = hitKey && hitKey !== srcRef.key ? hitKey : null;
      setDragOverRefKey(currentOverKey);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDragRefGhost(null);
      setDragOverRefKey(null);
    };

    const onUp = () => {
      cleanup();
      if (!dragging) return;
      suppressRefClickRef.current = true;
      window.setTimeout(() => {
        suppressRefClickRef.current = false;
      }, 120);

      if (!currentOverKey) return;
      const targetRef = visualRefs.find((r) => r.key === currentOverKey);
      if (!targetRef || targetRef.group !== srcRef.group) return;

      if (srcRef.group === 'edge' && srcRef.edgeId && targetRef.edgeId) {
        moveIncomingEdge(node.id, srcRef.edgeId, targetRef.edgeId);
      } else if (
        srcRef.group === 'pin' &&
        srcRef.pinIndex !== undefined &&
        targetRef.pinIndex !== undefined
      ) {
        const nextPinned = [...(node.pinnedRefUrls || [])];
        const [moved] = nextPinned.splice(srcRef.pinIndex, 1);
        if (moved) {
          nextPinned.splice(targetRef.pinIndex, 0, moved);
          updateNode(node.id, { pinnedRefUrls: nextPinned });
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const closeMentionMenu = () => {
    setMentionQuery(null);
    setMentionSearch('');
    setMentionCategory(null);
  };

  const attachAndInsertCanvasNode = (target: CanvasNode, replaceMention = false) => {
    const existing = visualRefs.find((r) => r.sourceNodeId === target.id);
    if (existing) {
      insertTagAtCursor(existing.picTag, existing.title, {
        replaceMention,
        thumbOverride: { thumbUrl: existing.thumbUrl, title: existing.title, picIdx: existing.picIdx },
      });
      closeMentionMenu();
      return;
    }

    if (target.kind === 'image' || target.kind === 'director' || target.kind === 'video') {
      addEdge(
        target.id,
        node.id,
        target.kind === 'image' ? 'ref_image' : target.kind === 'video' ? 'first_frame' : 'context',
        target.kind === 'image' ? '<Picture>' : undefined
      );
      const wholeVideo=isQutu&&target.kind==='video'&&!target.lastFrameUrl;
      const nextIdx = wholeVideo?visualRefs.filter(r=>r.group==='edge'&&r.isVideoThumb).length+1:upstreamVisualCount+1;
      const thumbUrl =
        target.kind === 'director'
          ? target.directorData?.snapshotUrl
          : target.lastFrameUrl || target.mediaUrl;
      insertTagAtCursor(wholeVideo?'参考视频'+nextIdx:`<Picture ${nextIdx}>`, target.title, {
        replaceMention,
        thumbOverride: { thumbUrl, title: target.title, picIdx: nextIdx },
      });
      closeMentionMenu();
      return;
    }

    if (target.kind === 'audio') {
      addEdge(target.id, node.id, 'audio', '32kHz');
      if (replaceMention) {
        promptEditorRef.current?.insertTokenAtCursor('', { replaceMention: true });
      }
      pushToast(`已关联音轨节点「${target.title}」`, 'success');
      closeMentionMenu();
      return;
    }

    if (target.kind === 'text') {
      addEdge(target.id, node.id, 'context', '提示词');
      const snippet = (target.text || target.title).trim();
      promptEditorRef.current?.insertTokenAtCursor(snippet, { replaceMention });
      pushToast(`已引用文本节点「${target.title}」`, 'success');
      closeMentionMenu();
    }
  };

  const attachAndInsertImageUrl = (url: string, label: string, replaceMention = false) => {
    const existing = visualRefs.find((r) => r.thumbUrl === url);
    if (existing) {
      insertTagAtCursor(existing.picTag, existing.title, {
        replaceMention,
        thumbOverride: { thumbUrl: existing.thumbUrl, title: existing.title, picIdx: existing.picIdx },
      });
      closeMentionMenu();
      return;
    }
    const nextPinned = [...(node.pinnedRefUrls || []), { label, url, role: 'ref' as const }];
    const nextIdx = imageRefCount + 1;
    updateNode(node.id, { pinnedRefUrls: nextPinned });
    insertTagAtCursor(`<Picture ${nextIdx}>`, label, {
      replaceMention,
      thumbOverride: { thumbUrl: url, title: label, picIdx: nextIdx },
    });
    closeMentionMenu();
  };

  const localLoras = hardware?.localModels?.loras || [];

  const handlePromptChange = (val: string) => {
    updateNode(node.id, { prompt: val });
  };

  const resolvedPresets = useMemo(
    () => resolvePresetPromptTokens(node.presets),
    [node.presets]
  );

  const handlePresetPick = (catKey: keyof PresetSelection, label: string, _token?: string) => {
    const nextPresets: PresetSelection = { ...(node.presets || {}) };
    if (nextPresets[catKey] === label) {
      delete nextPresets[catKey];
    } else {
      nextPresets[catKey] = label;
    }
    // Keep main prompt clean: gently strip any legacy auto-appended token for this category
    const cleanedPrompt = stripPresetTokenFromPrompt(node.prompt || '', catKey);
    updateNode(node.id, {
      presets: nextPresets,
      ...(cleanedPrompt !== (node.prompt || '') ? { prompt: cleanedPrompt } : {}),
    });
    setOpenPresetCat(null);
  };

  const clearPresetKey = (catKey: keyof PresetSelection) => {
    const nextPresets: PresetSelection = { ...(node.presets || {}) };
    delete nextPresets[catKey];
    const cleanedPrompt = stripPresetTokenFromPrompt(node.prompt || '', catKey);
    updateNode(node.id, {
      presets: nextPresets,
      ...(cleanedPrompt !== (node.prompt || '') ? { prompt: cleanedPrompt } : {}),
    });
  };

  const clearAllPresets = () => {
    let cleanedPrompt = node.prompt || '';
    for (const entry of resolvedPresets.entries) {
      cleanedPrompt = stripPresetTokenFromPrompt(cleanedPrompt, entry.key);
    }
    updateNode(node.id, {
      presets: {},
      ...(cleanedPrompt !== (node.prompt || '') ? { prompt: cleanedPrompt } : {}),
    });
  };

  const handleUploadRef = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files=Array.from(e.target.files||[]);
    if(!files.length)return;
    if(isUpscaleMode){
      e.target.value='';
      if(!files[0].type.startsWith(isVideo?'video/':'image/'))return pushToast(isVideo?'请选择视频':'请选择图片','error');
      setUploading(true);
      try{
        const {asset}=await api.uploadFile(files[0]);
        assertSameNode(node);
        updateNode(node.id,{sourceMediaUrl:asset.url});
      }catch(err){pushToast((err as Error).message,'error')}
      finally{setUploading(false)}
      return;
    }
    for(const file of files){
      try {
        const res=await api.uploadFile(file);
        const current=useStudioStore.getState().nodes.find(n=>n.id===node.id);
        if(!current)throw Error('目标节点已删除，请在资产库核对上传素材');
        const existing=current.pinnedRefUrls||[];
        const role=current.videoMode==='flf2v'&&existing.length===1?'last':current.videoMode==='ref2va'||(isQutu&&current.videoMode!=='flf2v')?'ref':'first';
        updateNode(node.id,{pinnedRefUrls:[...existing,{label:file.name.slice(0,14),url:res.asset.url,role}]});
      } catch(err){
        pushToast((err as Error).message,'error');
        e.target.value='';
        return;
      }
    }
    pushToast('已添加 '+files.length+' 份素材'+(isQutu?'，点击生成后确认临时托管':''),'success');
    e.target.value = '';
  };

  const [proposal, setProposal] = useState<{id:string; original:string; text:string; label:string}|null>(null);
  const refineAbortRef = useRef<{ ctrl: AbortController; translate: boolean } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!polishing && !translating) return;
    const timer = window.setInterval(() => setElapsed(t => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, [polishing, translating]);
  useEffect(() => { setPolishing(false); setTranslating(false); return () => { refineAbortRef.current?.ctrl.abort(); refineAbortRef.current = null; }; }, [node.id]);
  const refine = async (translate:boolean) => {
    // Allow clicking the spinning icon again to cancel immediately
    if (refineAbortRef.current) {
      const sameAction = refineAbortRef.current.translate === translate;
      refineAbortRef.current.ctrl.abort('user_cancel');
      refineAbortRef.current = null;
      setPolishing(false);
      setTranslating(false);
      if (sameAction) {
        pushToast(translate ? '已取消翻译请求' : '已取消润色请求', 'info');
        return;
      }
    }
    const original=node.prompt || '';
    if (!original.trim()) return pushToast('请先输入提示词','info');
    const busy = translate ? setTranslating : setPolishing;
    const ctrl = new AbortController();
    refineAbortRef.current = { ctrl, translate };
    const timeoutId = window.setTimeout(() => ctrl.abort('timeout'), 25000);
    setElapsed(0);
    busy(true);
    setProposal(null);
    pushToast(translate ? '正在翻译提示词…（再点一次图标可取消）' : '正在润色提示词…（再点一次图标可取消）', 'info');
    try {
      const context = {
        studioContext:translate?undefined:[localStorage.getItem('brief:'+useStudioStore.getState().projectId)?.slice(0,3000),localStorage.getItem('context:'+useStudioStore.getState().projectId)==='yes'?[...upstreamNodes.filter(x=>x.kind==='video').slice(-1).map(x=>'上游镜头 '+x.prompt?.slice(0,480)),...nodes.filter(x=>x.kind==='video'&&edges.some(e=>e.sourceId===node.id&&e.targetId===x.id)).slice(0,1).map(x=>'下游镜头 '+x.prompt?.slice(0,480))].join(' '):''].filter(Boolean).join('\n')||undefined,
        treatment:translate?undefined:node.brief,
        prompt:original,kind:isVideo?'video' as const:'image' as const,
        modelPreset:node.modelPreset,mode:isVideo?node.videoMode:node.imageMode,
        nativeAudio:node.nativeAudio!==false,aspect:node.aspect,referenceCount:imageRefCount,
        presets:node.presets as Record<string,string|undefined>,duration:clipSeconds
      };
      const res=translate?await api.translatePrompt(original,context,ctrl.signal):await api.enhancePrompt(context,ctrl.signal);
      if (ctrl.signal.aborted) return;
      const text='translated' in res?res.translated:res.enhanced;
      if(text.trim()===original.trim())return pushToast('未获得有效改写，请点右下角「创作 Agent」→ 齿轮配置大模型 API','info');
      setProposal({id:node.id,original,text,label:('direction' in res?res.direction+' · ':'')+res.provider});
    } catch(err){
      if (ctrl.signal.aborted) {
        if (ctrl.signal.reason === 'timeout') {
          pushToast('大模型响应超时（25秒），请检查右下角「创作 Agent」大模型 API 配置或本机 Ollama 状态', 'error');
        }
        return;
      }
      pushToast((err as Error).message,'error');
    }
    finally{
      window.clearTimeout(timeoutId);
      if (refineAbortRef.current?.ctrl === ctrl) { refineAbortRef.current = null; busy(false); }
    }
  };

  const collectGenPayload = () => {
    // Gather upstream images / videos / text / director snapshots
    const textParts: string[] = [];
    let firstFrameUrl: string | undefined;
    let lastFrameUrl: string | undefined;
    const refImageUrls: string[] = [];
    let refAudioUrl: string | undefined;
    const skillRefs: Array<{
      skillId?: string;
      filename?: string;
      name: string;
      rawContent?: string;
      strength?: number;
      enabled?: boolean;
      useLlmRewrite?: boolean;
    }> = [];
    const extraLoras: Array<{ name: string; strength: number; triggerWord?: string; enabled: boolean }> = [];

    for (const up of upstreamNodes) {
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
        if (up.skillData.skillId || up.skillData.rawContent) {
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
      }
      if (up.kind === 'image' && up.mediaUrl) {
        if (!firstFrameUrl) firstFrameUrl = up.mediaUrl;
        else if (!lastFrameUrl) lastFrameUrl = up.mediaUrl;
        refImageUrls.push(up.mediaUrl);
      }
      if (up.kind === 'director' && up.directorData?.snapshotUrl) {
        if (!firstFrameUrl) firstFrameUrl = up.directorData.snapshotUrl;
        refImageUrls.push(up.directorData.snapshotUrl);
        textParts.push(`Camera motion: ${up.directorData.cameraMotion}, focal length ${up.directorData.fov}mm`);
      }
      if (up.kind === 'video' && up.lastFrameUrl) {
        if (isApiModel || isQutu || directKling) refImageUrls.push(up.lastFrameUrl);
        if (!firstFrameUrl) firstFrameUrl = up.lastFrameUrl;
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

    const combinedPrompt = isUpscaleMode?'':composeStudioPrompt(node,textParts,upstreamNodes.filter(n=>n.kind!=='image'||n.mediaUrl));

    // Source media for upscale modes (current node media, upstream media, or pinned uploaded file)
    let sourceMediaUrl: string | undefined = node.mediaUrl || undefined;
    if (!sourceMediaUrl) {
      const upMatch = upstreamNodes.find((u) => (isVideo ? u.kind === 'video' : u.kind === 'image') && u.mediaUrl);
      sourceMediaUrl = upMatch?.mediaUrl || firstFrameUrl || refImageUrls[0];
    }

    return {
      nodeId: node.id,
      projectId,
      canvasId,
      projectName: useStudioStore.getState().projectName,
      kind: isVideo ? 'video' : 'image',
      title: node.title,
      h3ContextUrl:contextUrl,
      prompt: combinedPrompt,shotTags:shotTags(node,nodes),
      refVideoUrl:upstreamNodes.find(n=>n.kind==='video'&&n.mediaUrl)?.mediaUrl,
      ...(!isUpscaleMode && isVideo && isCompatVideoPreset(node.modelPreset, mediaApiConfig) ? {
        refVideoUrls:upstreamNodes.flatMap(n=>n.kind==='video'&&n.mediaUrl&&!n.lastFrameUrl?[n.mediaUrl]:[]),
        refAudioUrls:upstreamNodes.flatMap(n=>n.kind==='audio'&&n.audioData?.url?[n.audioData.url]:[]),
      }:{}),
      mode: isVideo ? node.videoMode || 't2v' : node.imageMode || 't2i',
      ...generationSettings(node,activeModel.id,activeModel.steps,mediaApiConfig),
      sourceMediaUrl:isUpscaleMode?upscaleSource:sourceMediaUrl,
      firstFrameUrl,
      lastFrameUrl,
      refImageUrls,
      refAudioUrl,
      depthMapUrl: node.depthMapUrl,
      controlImageUrl: node.controlImageUrl,
      skillRefs,
      extraLoras,
    };
  };

  const handleStopRender = async () => {
    await forceStopJobs({ nodeId: node.id });
  };

  const handleGenerate = async () => {
    const origin=useStudioStore.getState();
    if(durationConflict){
      pushToast('当前模型时长与剧本不一致，已打开剧本。可自动拆镜或选择其他模型','info');
      useStudioStore.getState().setExpandedPanelNode(node.shotLink!.script);
      return;
    }
    if(node.lockedGeneration)return pushToast('生成已锁定，请在创作台解锁','info');
    if (isApiModel && !modelList.some(m=>m.isApi && m.id===node.modelPreset)) {
      return pushToast('该渠道已停用或模型列表已更新，请重新选择模型','error');
    }
    if(contextId&&!contextUrl)return pushToast('请先生成上一段视频，或在分镜预演中勾选试渲','info');
    if(node.shotLink&&!isUpscaleMode){
      const missing=upstreamNodes.find(n=>n.kind==='image'&&n.scriptOwner===node.shotLink?.script&&!n.mediaUrl);
      if(missing)return pushToast('请先生成「'+missing.title+'」，或在分镜预演中选择试渲','info');
      if(!isApiModel&&!node.modelPreset?.startsWith('custom:')&&imageRefCount>6)
        return pushToast('本地 H3 最多使用 6 张参考图，请减少连线','info');
    }
    // Skip local ComfyUI reachability guard completely when using External Commercial APIs!
    if (!isApiModel) {
      const ready = await ensureComfyConnected();
      if (!ready) return;
    }

    if((isQutu||directKling)&&upstreamNodes.some(n=>n.kind==='image'&&!n.mediaUrl))return pushToast('请先生成或移除空白参考图，避免图片编号错位','error');
    if(origin.projectId!==projectId||origin.activeCanvasId!==canvasId||!canSubmitFrom(origin,[node])){
      pushToast('节点正在生成或设置已变化，未提交新任务。请核对画布与队列','info');return;
    }
    const basePayload = collectGenPayload();
    if (isVideo && (isApiModel || isQutu || directKling)) basePayload.duration = clipSeconds;
    const batchCount = isUpscaleMode ? 1 : Math.max(1, Math.min(4, Number(node.batchCount || 1)));
    if(isUpscaleMode&&!basePayload.sourceMediaUrl){pushToast('请先连入或上传超分源素材','error');return}
    if(caps?.modes?.length&&!caps.modes.includes(node.videoMode||'t2v'))return pushToast('请切换到模型支持的生成模式','error');
    if(!isQutu&&caps?.maxReferences!=null&&(basePayload.refImageUrls?.length||0)>caps.maxReferences)return pushToast('最多支持 '+caps.maxReferences+' 张参考图','error');
    const hostImages=isQutu&&[...basePayload.refImageUrls,basePayload.firstFrameUrl,basePayload.lastFrameUrl].some(u=>u&&!/^https?:\/\//i.test(u));
    const batchMessage=isApiModel&&!durationPolicy.local&&batchCount>1?'提交 '+batchCount+' 项商业任务'+(isVideo?'，合计 '+clipSeconds*batchCount+' 秒':'')+(caps?.pricePerSecond?'，预估 ¥'+(caps.pricePerSecond*batchCount*clipSeconds).toFixed(2):'，费用按渠道计费')+'？':'';
    const klingNotice = directKling ? klingReferenceNotice(
      basePayload.mode==='flf2v',
      basePayload.refImageUrls.filter(url=>!/^https?:\/\//i.test(url)).length > 1
    ) : '';
    const notice = [batchMessage, hostImages ? qutuNotice : '', klingNotice].filter(Boolean).join('\n');
    if(notice && !confirm(notice + (hostImages||klingNotice ? '\n是否继续生成？' : '')))return;
    const baseSeed = Number(basePayload.seed);
    const unitLabel = isVideo ? '个' : '张';

    // Build target slots: slot 0 = current node; slots 1..N-1 = neatly gridded sibling cards on canvas
    const targets: Array<{ nodeId: string; title: string; seed: number }> = [
      { nodeId: node.id, title: batchCount > 1 ? `${node.title} · #1/${batchCount}` : node.title, seed: baseSeed },
    ];

    if (batchCount > 1) {
      const incomingEdges = edges.filter((e) => e.targetId === node.id);
      const occupied = nodes.map((n) => ({ x: n.x, y: n.y }));
      const colGap = node.width + 36;
      const rowGap = node.height + 56;
      const offsets =
        batchCount === 2
          ? [{ dx: colGap, dy: 0 }]
          : [
              { dx: colGap, dy: 0 },
              { dx: 0, dy: rowGap },
              { dx: colGap, dy: rowGap },
            ];

      for (let i = 1; i < batchCount; i++) {
        const off = offsets[i - 1] || { dx: colGap * i, dy: 0 };
        let tx = node.x + off.dx;
        const ty = node.y + off.dy;
        for (let tries = 0; tries < 24; tries++) {
          if (!occupied.some((o) => Math.abs(o.x - tx) < 40 && Math.abs(o.y - ty) < 40)) break;
          tx += colGap;
        }
        occupied.push({ x: tx, y: ty });

        const itemSeed = (baseSeed + i * 1009 + Math.floor(Math.random() * 97)) % 99999999;
        const sibTitle = `${node.title} · #${i + 1}/${batchCount}`;
        const created = addNode(node.kind, tx, ty, {
          title: sibTitle,
          width: node.width,
          height: node.height,
          prompt: node.prompt,
          modelPreset: node.modelPreset,
          videoMode: node.videoMode,
          imageMode: node.imageMode,
          aspect: node.aspect,
          resolutionTier: node.resolutionTier,
          clipDuration: isVideo ? clipSeconds : node.clipDuration,
          nativeAudio: node.nativeAudio,
          batchCount: 1,
          presets: node.presets ? { ...node.presets } : undefined,
          pinnedRefUrls: node.pinnedRefUrls ? [...node.pinnedRefUrls] : undefined,
          depthMapUrl: node.depthMapUrl,
          controlImageUrl: node.controlImageUrl,
          advanced: node.advanced ? { ...node.advanced, seed: itemSeed, seedLocked: false } : undefined,
          status: 'queued',
          progress: 0,
          indeterminate:true,
          statusMessage: `排队抽卡 #${i + 1}/${batchCount}…`,
        });
        for (const edge of incomingEdges) {
          addEdge(edge.sourceId, created.id, edge.role, edge.label);
        }
        targets.push({ nodeId: created.id, title: sibTitle, seed: itemSeed });
      }
      // Keep selection anchored on the primary card so console stays steady while all cards render in grid
      selectNodes([node.id]);
    }

    const targetIds = targets.map((t) => t.nodeId);
    const finish=beginSubmission(basePayload,targetIds);
    if(!finish)return;
    try {
      updateNode(node.id, {
        status: 'queued',
        progress: 0,
        indeterminate:true,
        statusMessage: batchCount > 1 ? `排队抽卡 #1/${batchCount}…` : '正在提交生成任务…',
        activeJobId: null,
      });

      const items = targets.map((t, i) => ({
        ...basePayload,
        ...(hostImages?{qutuImageHost:'tmp0.cc'}:{}),
        ...(klingNotice ? {qutuKlingOrderedRefs:true} : {}),
        nodeId: t.nodeId,
        title: t.title,
        seed: t.seed,
        // Keep model warm in RTX 4080S VRAM across #1..#(N-1), then flush cleanly on final card #N!
        autoFreeVram: i === targets.length - 1 ? basePayload.autoFreeVram : false,
      }));

      const confirmed=items.length>1 ? finish((await api.generateBatch(items)).jobs||[]) : finish([(await api.generate(items[0])).job]);
      void useStudioStore.getState().refreshQueue();
      if(!confirmed)return pushToast('部分任务未返回编号，请先核对队列与订单','error');

      const liveComfy = useStudioStore.getState().comfy;
      pushToast(
        isUpscaleMode ? (isVideo?'已加入分段超分队列':'已加入图片超分队列') : isApiModel
          ? batchCount > 1
            ? `已提交 ${batchCount}${unitLabel}商业 API 并发任务（最高 ${queueConcurrency.apiMax} 并发 · 不占本地显存）`
            : `已提交至商业 API「${activeModel.label}」（0 本地显存）`
          : batchCount > 1
            ? `已提交 ${batchCount}${unitLabel}批量抽卡队列（自动铺开卡片，共用显存热缓存加速生成）`
            : isVideo && basePayload.resolution === '768P' && (basePayload.duration || 5) >= 10
              ? `已提交 768P × ${basePayload.duration}s 渲染；长镜头可先用 384P 小样确认构图与动作`
              : `已提交至${liveComfy.mode === 'cloud' ? '云端' : '本地'} ComfyUI (${liveComfy.baseUrl}) 队列`,
        'success'
      );
    } catch (err) {
      const typedErr = err as Error & { missingModels?: MissingModelItem[] };
      const errMsg = typedErr.message;
      if(finish([],errMsg))return pushToast('已在队列中确认任务，请查看队列进度','info');
      if (Array.isArray(typedErr.missingModels) && typedErr.missingModels.length > 0) {
        const list = typedErr.missingModels;
        pushToast(errMsg, 'error', {
          durationMs: 14000,
          action: {
            label: `一键下载缺失权重 (${list.length})`,
            onClick: () => {
              void queueMissingModelDownloads(list, { preferMirror: true })
                .then((res) => {
                  const cnt = res.queued.length + res.alreadyQueued.length;
                  if (cnt > 0) {
                    pushToast(`已加入 ${cnt} 个缺失权重到下载队列`, 'success');
                    setTrackingDl(true);
                  }
                  openHub({ page: 'models' });
                })
                .catch((e) => pushToast(`加入下载失败：${(e as Error).message}`, 'error'));
            },
          },
          secondaryAction: {
            label: '打开下载中心',
            onClick: () => openHub({ page: 'models' }),
          },
        });
      } else {
        pushToast(errMsg, 'error');
      }
    }
  };

  const handlePreviewApiJson = async () => {
    try {
      const res = await api.previewGraph(collectGenPayload());
      setGraphPreviewJson(JSON.stringify(res.prompt, null, 2));
      setOpenMenu(null);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  // The prompt and reference rows grow independently. Keep the action row reachable.
  const [consoleHeight, setConsoleHeight] = useState(0);
  React.useLayoutEffect(() => {
    const el = consoleRef.current;
    if (!el) return;
    const measure = () => setConsoleHeight(el.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [node.id, isUpscaleMode]);
  const leftSafe = activeSidebarTab ? 392 : 74;
  const maxConsoleW = Math.max(520, viewport.w - leftSafe - 24);
  const consoleWidth = Math.min(expanded ? 852 : 804, maxConsoleW);
  const autoLeft = Math.max(leftSafe, Math.min(screenX - consoleWidth / 2, viewport.w - consoleWidth - 20));
  const autoTop = expanded
    ? Math.max(60, viewport.h / 2 - 220)
    : Math.max(60, Math.min(screenBottomY + 14, viewport.h - 280));

  // Manual dragged position strictly takes higher priority than auto-follow, while remaining safely clamped inside viewport
  const clampedLeft = manualPos
    ? Math.max(16, Math.min(manualPos.left, viewport.w - consoleWidth - 16))
    : autoLeft;
  const preferredTop = manualPos
    ? Math.max(56, Math.min(manualPos.top, viewport.h - 140))
    : autoTop;
  const clampedTop = Math.min(preferredTop, Math.max(56, viewport.h - (consoleHeight || 140) - 12));

  // Smart popover vertical direction: if user drags console near the top of the screen, flip popups downward so nothing clips off-screen
  const topPopDir = clampedTop < 320 ? 'top-[calc(100%+8px)]' : 'bottom-[calc(100%+8px)]';
  const anchorBottom = clampedTop + (consoleHeight || 260) - 8;
  const spaceAbove = anchorBottom - 32 - 72;
  const spaceBelow = viewport.h - anchorBottom - 18;
  const bottomPopDir = spaceBelow > spaceAbove ? 'top-[calc(100%+8px)]' : 'bottom-[calc(100%+8px)]';
  const popBounds = { maxHeight: Math.max(112, spaceAbove, spaceBelow), overflowY: 'auto' as const, overscrollBehavior: 'contain' as const };

  const resetToAutoFollow = () => {
    setManualPos(null);
    saveConsolePos(null);
    pushToast('控制台已恢复自动跟随选中节点', 'info');
  };

  const handleStartDrag = (e: React.MouseEvent, forceHandle = false) => {
    if (e.button !== 0) return;
    if (!forceHandle) {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, textarea, select, a, [data-console-pop], [data-no-drag]')) {
        return;
      }
    }
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const originLeft = clampedLeft;
    const originTop = clampedTop;
    const panelHeight = Math.min(consoleRef.current?.offsetHeight || 260, viewport.h - 100);
    let moved = false;
    let latestPos: { left: number; top: number } | null = null;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) {
        moved = true;
        setIsDragging(true);
        setOpenMenu(null);
        setOpenPresetCat(null);
        setMentionQuery(null);
      }
      const nextLeft = Math.max(16, Math.min(originLeft + dx, window.innerWidth - consoleWidth - 16));
      const nextTop = Math.max(56, Math.min(originTop + dy, window.innerHeight - Math.max(140, Math.min(panelHeight, 220))));
      latestPos = { left: Math.round(nextLeft), top: Math.round(nextTop) };
      setManualPos(latestPos);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (moved) {
        setIsDragging(false);
        if (latestPos) saveConsolePos(latestPos);
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const videoModeLabels: Record<VideoGenMode, string> = {
    t2v: '文生视频',
    i2v: '图生视频',
    flf2v: directKling ? '首尾帧（未确认支持）' : '首尾帧',
    ref2va: '多图参考',
    controlnet_union: '骨骼控制',
    upscale_relayvsr: 'RelayVSR 2× 极速超分',
    upscale_seedvr2: 'SeedVR2 超分',
    upscale_kandinsky: 'Kandinsky VSR',
  };
  const imageModeLabels: Record<ImageGenMode, string> = {
    t2i: '文生图',
    edit: '图生图 / 多图编辑',
    upscale_seedvr2: 'SeedVR2 超分',
    upscale_kandinsky: 'Kandinsky SR 2.0',
  };

  const activeMode = isVideo ? (node.videoMode || 't2v') : (node.imageMode || 't2i');
  const isBusy = node.status === 'running' || node.status === 'queued';

  const vramEstimate = estimateLocalVram(node);
  const historyTimes=queueJobs.filter(j=>j.modelPreset===activeModel.id&&j.renderMode===(isVideo?node.videoMode||'t2v':node.imageMode||'t2i')&&j.status==='completed'&&j.elapsedSec).map(j=>j.elapsedSec!).sort((a,b)=>a-b)
  const median=historyTimes[Math.floor(historyTimes.length/2)]
  const tight=comfy.mode!=='cloud'&&hardware?.gpu.vramTotalMB&&hardware.gpu.vramFreeMB<Number(vramEstimate)*1024;

  const alignedFrames = alignFramesLocal(clipSeconds);
  if(isUpscaleMode){
    const scale=activeMode==='upscale_relayvsr'?2:node.advanced?.upscaleScale||2;
    const info=sourceInfo?.url===upscaleSource?sourceInfo?.meta:undefined;
    const error=sourceInfo?.url===upscaleSource?sourceInfo?.error:undefined;
    const field='h-8 rounded-lg border border-white/10 bg-[#262629] px-2 text-xs text-zinc-100 hover:border-white/25';
    const busy=isBusy||uploading;
    return <div ref={consoleRef} style={{left:clampedLeft,top:Math.min(clampedTop,viewport.h-204),width:consoleWidth}}
      className="fixed z-[39] rounded-[18px] libtv-glass p-3 text-xs text-zinc-200 shadow-2xl"
      onMouseDown={e=>{e.stopPropagation();handleStartDrag(e)}} onDoubleClick={e=>e.stopPropagation()}>
      <div className="flex items-center gap-3 pb-3 cursor-grab">
        <GripVertical size={15} className="text-zinc-500"/>
        <div className="relative flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-black/30">
          {!upscaleSource?<Plus size={18}/>:isVideo
            ?<video key={upscaleSource} src={upscaleSource} className="h-full w-full object-contain" muted playsInline preload="metadata"/>
            :<img src={upscaleSource} alt="超分原图" className="h-full w-full object-contain"/>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
            {info?<><span>{info.width} × {info.height}</span><span className="text-zinc-500">→</span>
              <span className="text-sky-300">{info.width*scale} × {info.height*scale}</span></>:error?
              <span className="text-rose-300">{error}</span>:upscaleSource?'正在读取原片…':isVideo?'连接或上传完整视频':'连接或上传原图'}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-zinc-400">
            {info && isVideo && <><span>原片 {Number(info.duration.toFixed(1))} 秒</span>
              <span>{info.fps>0?'平均 '+Number(info.fps.toFixed(2))+' fps · ':''}保留原帧率</span>
              <span>{info.hasAudio?'保留原声':'无音轨'}</span></>}
            {isVideo&&<span className="text-sky-300">自动分段合并</span>}
            {isVideo&&activeMode==='upscale_kandinsky'&&info&&info.width*info.height*scale*scale>1920*1080&&<span className="text-sky-300">分块解码</span>}
            {!isVideo&&<span>原图比例 · {scale} 倍放大</span>}
          </div>
        </div>
        {manualPos&&<button onClick={resetToAutoFollow} title="恢复跟随" className="text-sky-300"><LocateFixed size={16}/></button>}
        {sourceNode?<span className="max-w-28 truncate text-zinc-400" title={sourceNode.title}>已连接 · {sourceNode.title}</span>:
          <button className={field} disabled={busy} onClick={()=>fileInputRef.current?.click()}>{uploading?'上传中…':upscaleSource?'更换原片':isVideo?'上传视频':'上传图片'}</button>}
        <input type="file" hidden ref={fileInputRef} accept={isVideo?'video/*':'image/*'} onChange={handleUploadRef}/>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-white/[.07] pt-3">
        <select aria-label="工作模式" className={field} disabled={busy} value={activeMode} onChange={e=>{
          const k=e.target.value;
          updateNode(node.id,isVideo?{videoMode:k as VideoGenMode,...(k==='ref2va'&&!node.modelPreset?.startsWith('api:')&&!node.modelPreset?.startsWith('custom:')?{modelPreset:'h3-cinema-pro'}:{})}:{imageMode:k as ImageGenMode});
        }}>
          {Object.entries(isVideo?videoModeLabels:imageModeLabels).map(([k,label])=><option key={k} value={k}>{label}</option>)}
        </select>
        {activeMode!=='upscale_relayvsr'&&<div className="flex rounded-lg bg-black/25 p-0.5">
          {([2,4] as const).map(x=><button key={x} disabled={busy} aria-pressed={scale===x}
            onClick={()=>updateNode(node.id,{advanced:{...node.advanced!,upscaleScale:x}})}
            className={'h-7 rounded-md px-3 '+(scale===x?'bg-sky-500/20 text-sky-200':'text-zinc-400 hover:text-white')}>{x}×</button>)}
        </div>}
        {activeMode==='upscale_seedvr2'&&<select aria-label="色彩校正" className={field} disabled={busy}
          value={node.advanced?.seedvrColorCorrection||'none'}
          onChange={e=>updateNode(node.id,{advanced:{...node.advanced!,seedvrColorCorrection:e.target.value as 'none'|'lab'|'wavelet'|'adain'}})}>
          <option value="none">保持原色</option><option value="lab">LAB 校色</option><option value="adain">AdaIN 校色</option><option value="wavelet">小波校色</option>
        </select>}
        {!isVideo&&activeMode==='upscale_kandinsky'&&<label>细节 {node.advanced?.kandinskyCreativity??4}
          <input type="range" className="ml-1 w-20" min={0} max={8} disabled={busy} value={node.advanced?.kandinskyCreativity??4}
            onChange={e=>updateNode(node.id,{advanced:{...node.advanced!,kandinskyCreativity:Number(e.target.value)}})}/></label>}
        <span className="ml-auto text-[11px] text-zinc-400">{comfy.mode==='cloud'?'云端':'本地'} ComfyUI</span>
        {isBusy?<button className="rounded-full bg-rose-500/15 px-4 py-2 text-rose-300" onClick={handleStopRender}>停止超分</button>:
          <button className="flex items-center gap-1 rounded-full bg-zinc-100 px-4 py-2 font-semibold text-zinc-950 disabled:opacity-40"
            disabled={!info||uploading} onClick={handleGenerate}>开始超分 <ArrowUp size={14}/></button>}
      </div>
      {isBusy&&<div className="mt-2 flex gap-3 text-sky-300" role="status">
        {isVideo&&node.status==='running'&&<span className="shrink-0 tabular-nums">{taskPercent(matchingActiveJob,node.progress,node.indeterminate)}</span>}
        <span>{node.statusMessage||'正在准备超分…'}</span>
      </div>}
      {!isBusy&&node.status==='failed'&&node.statusMessage&&<div role="alert" className="mt-2 max-h-16 overflow-auto break-words text-xs text-rose-300">{node.statusMessage}</div>}
    </div>;
  }


  return (
    <div
      ref={consoleRef}
      style={{ left: clampedLeft, top: clampedTop, width: consoleWidth }}
      className={`fixed z-[39] flex flex-col gap-2 ${isDragging ? 'select-none' : 'transition-[left,top,width] duration-150'}`}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <input ref={fileInputRef} multiple={isQutu || directKling} type="file" accept={isQutu || directKling ?"image/png,image/jpeg,image/webp":"image/*,video/*,audio/*"} className="hidden" onChange={handleUploadRef} />

      {/* ===== LAYER 1: Top Visual Preset Capsule Bar (风格 / 配色 / 构图 / 节奏 / 相机 / H3特效) ===== */}
      <div
        onMouseDown={(e) => handleStartDrag(e, false)}
        title="空白处按住可自由拖动控制台位置"
        className={`relative flex items-center gap-1.5 px-1 ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      >
        {categories.map((cat) => {
          const picked = node.presets?.[cat.key];
          const isOpen = openPresetCat === cat.key;
          return (
            <div key={cat.key} className="relative" data-console-pop={`preset-${cat.key}`}>
              <div
                className={`flex items-center rounded-full border text-[12px] backdrop-blur-xl transition-all ${
                  picked || isOpen
                    ? 'border-sky-400/50 bg-[#232730]/95 text-white'
                    : 'border-white/[0.08] bg-[#1E1E1F]/90 text-zinc-300 hover:border-white/[0.18] hover:text-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    setOpenPresetCat(isOpen ? null : cat.key);
                  }}
                  className={`flex items-center gap-1.5 py-1 ${picked ? 'pl-2.5 pr-1.5' : 'px-2.5'}`}
                >
                  <span
                    style={{ background: cat.swatch }}
                    className="h-4 w-4 rounded-full border border-white/20 shrink-0 shadow-inner"
                  />
                  <span>{picked || cat.label}</span>
                </button>
                {picked && (
                  <button
                    type="button"
                    title={`取消${cat.label}预设（不影响主提示词）`}
                    onClick={(e) => {
                      e.stopPropagation();
                      clearPresetKey(cat.key);
                    }}
                    className="mr-1.5 flex h-4 w-4 items-center justify-center rounded-full text-zinc-400 hover:bg-white/15 hover:text-white"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>

              {isOpen && (
                <div className={`absolute ${topPopDir} left-0 z-50 w-[268px] rounded-[16px] libtv-glass p-2.5`}>
                  <div className="mb-2 flex items-center justify-between px-1 text-[11.5px] text-zinc-400">
                    <span>选择{cat.label}预设（独立生效）</span>
                    {picked && (
                      <button
                        type="button"
                        onClick={() => {
                          clearPresetKey(cat.key);
                          setOpenPresetCat(null);
                        }}
                        className="text-sky-400 hover:underline"
                      >
                        清除
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {cat.options.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handlePresetPick(cat.key, opt.label, opt.promptToken)}
                        className={`flex items-center gap-2 rounded-xl border p-1.5 text-left text-[12px] transition-all ${
                          picked === opt.label
                            ? 'border-sky-400/70 bg-sky-500/15 text-white'
                            : 'border-white/[0.06] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'
                        }`}
                      >
                        <PlazaPreview small id={opt.id} palette={cat.key==="palette"?opt.swatch:undefined}/>
                        <span className="truncate">{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {manualPos && (
          <button
            type="button"
            data-no-drag
            onClick={resetToAutoFollow}
            title="当前已手动固定位置（优先级高于自动跟随），点击恢复自动跟随节点"
            className="ml-auto flex items-center gap-1 rounded-full border border-sky-400/45 bg-sky-500/20 px-2.5 py-1 text-[11.5px] font-medium text-sky-200 backdrop-blur-xl transition-colors hover:bg-sky-500/30 hover:text-white"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            <span>恢复跟随</span>
          </button>
        )}
      </div>

      {/* ===== LAYER 2 + LAYER 3: Dual-Layer Dark Floating Panel ===== */}
      <div
        className={`rounded-[18px] libtv-glass overflow-visible transition-shadow ${
          isDragging ? 'ring-1 ring-sky-400/60 shadow-[0_24px_64px_rgba(0,0,0,0.82)]' : ''
        }`}
      >
        {/* Layer 2A: Mini Reference Toolbar (blank area & left grip handle support dragging) */}
        <div
          onMouseDown={(e) => handleStartDrag(e, false)}
          className={`flex flex-wrap items-center justify-between gap-y-1 border-b border-white/[0.06] px-2.5 py-2 text-[11.5px] text-zinc-400 ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex flex-wrap items-center gap-1">
            <div
              role="button"
              tabIndex={0}
              onMouseDown={(e) => handleStartDrag(e, true)}
              onDoubleClick={resetToAutoFollow}
              title={manualPos ? '按住拖动控制台位置（已手动固定，双击恢复自动跟随）' : '按住拖动控制台位置（手动位置优先于自动跟随）'}
              className={`mr-0.5 flex h-6 w-5 items-center justify-center rounded-md transition-colors ${
                manualPos
                  ? 'bg-sky-500/20 text-sky-300 hover:bg-sky-500/30'
                  : 'text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200'
              } ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
            >
              <GripVertical className="h-3.5 w-3.5" />
            </div>
            <button
              type="button"
              title={isQutu?'可多选图片。生成前确认使用 tmp0.cc 临时链接，任务结束后自动请求删除。':undefined}
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-zinc-300 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" /> {isQutu?'上传参考图':'上传'}
            </button>

            <div className="relative" data-console-pop="canvasRef">
              <button
                type="button"
                onClick={() => toggleMenu('canvasRef')}
                className="flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <Layers className="h-3.5 w-3.5" /> 画布参考
              </button>
              {openMenu === 'canvasRef' && (
                <div className={`absolute ${topPopDir} left-0 z-50 w-[230px] rounded-[14px] libtv-glass p-2`}>
                  <div className="mb-1 px-1.5 text-[11px] text-zinc-500">引用画布节点并自动连线</div>
                  {nodes.filter((n) => n.id !== node.id && ['image', 'video', 'audio', 'director', 'text'].includes(n.kind)).length === 0 ? (
                    <div className="px-2 py-3 text-center text-[11.5px] text-zinc-500">画布暂无其他可引用节点</div>
                  ) : (
                    nodes
                      .filter((n) => n.id !== node.id && ['image', 'video', 'audio', 'director', 'text'].includes(n.kind))
                      .map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            attachAndInsertCanvasNode(n, false);
                            setOpenMenu(null);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-zinc-200 hover:bg-white/[0.08]"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {(n.mediaUrl || n.lastFrameUrl || n.directorData?.snapshotUrl) && n.kind !== 'audio' ? (
                              <img
                                src={n.lastFrameUrl || n.directorData?.snapshotUrl || n.mediaUrl}
                                alt=""
                                className="h-5 w-5 shrink-0 rounded object-cover"
                              />
                            ) : (
                              <Layers className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            )}
                            <span className="truncate">{n.title}</span>
                          </div>
                          <span className="shrink-0 text-[10px] text-sky-400">+ 引用</span>
                        </button>
                      ))
                  )}
                </div>
              )}
            </div>

            <div className="relative" data-console-pop="tags">
              <button
                type="button"
                onClick={() => toggleMenu('tags')}
                className="flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <Tag className="h-3.5 w-3.5" /> 标记
              </button>
              {openMenu === 'tags' && (
                <div className={`absolute ${topPopDir} left-0 z-50 w-[220px] rounded-[14px] libtv-glass p-2.5`}>
                  <div className="mb-1.5 text-[11px] text-zinc-400">添加镜头/构图标记</div>
                  <div className="flex gap-1">
                    <input
                      value={tagDraft}
                      onChange={(e) => setTagDraft(e.target.value)}
                      placeholder="如：主体锁定 / 慢推"
                      className="w-full rounded-lg bg-white/[0.06] px-2 py-1 text-[11.5px] text-white outline-none select-text"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!tagDraft.trim()) return;
                        updateNode(node.id, { annotations: [...(node.annotations || []), tagDraft.trim()] });
                        setTagDraft('');
                      }}
                      className="rounded-lg bg-sky-500/25 px-2 text-[11px] text-sky-300"
                    >
                      加
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => openAssetModal('characters', node.id)}
              className="flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <Users className="h-3.5 w-3.5" /> 角色库
            </button>

            <div className="relative" data-console-pop="templates">
              <button
                type="button"
                onClick={() => toggleMenu('templates')}
                className="flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <BookOpen className="h-3.5 w-3.5" /> 预设提示词
              </button>
              {openMenu === 'templates' && (
                <div className={`absolute ${topPopDir} left-0 z-50 w-[320px] rounded-[14px] libtv-glass p-2`}>
                  <div className="mb-1 px-2 text-[11px] text-zinc-500">MiniMax H3 电影级提示词模板</div>
                  {PROMPT_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.title}
                      type="button"
                      onClick={() => {
                        updateNode(node.id, { prompt: tpl.prompt });
                        setOpenMenu(null);
                      }}
                      className="mb-1 w-full rounded-xl p-2 text-left transition-colors hover:bg-white/[0.08]"
                    >
                      <div className="text-[12px] font-medium text-zinc-100">{tpl.title}</div>
                      <div className="mt-0.5 line-clamp-2 text-[11px] text-zinc-500">{tpl.prompt}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="relative" data-console-pop="more">
              <button
                type="button"
                onClick={() => toggleMenu('more')}
                className="flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <MoreHorizontal className="h-3.5 w-3.5" /> 更多
              </button>
              {openMenu === 'more' && (
                <div className={`absolute ${topPopDir} left-0 z-50 w-[210px] rounded-[14px] libtv-glass p-1.5 text-[12px]`}>
                  <button
                    type="button"
                    onClick={handlePreviewApiJson}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-zinc-200 hover:bg-white/[0.08]"
                  >
                    <Code2 className="h-3.5 w-3.5 text-sky-400" />
                    <span>查看 ComfyUI API JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      openAssetModal('history', node.id);
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-zinc-200 hover:bg-white/[0.08]"
                  >
                    <Film className="h-3.5 w-3.5 text-zinc-400" />
                    <span>从历史库填充预览</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right: Clapperboard Director Preset + Fullscreen Expand */}
          <div className="ml-auto flex flex-wrap items-center gap-1">
            {(polishing || translating) && <button type="button" className="whitespace-nowrap text-xs text-sky-300" onClick={() => refine(translating)}>{translating ? "翻译" : "润色"} {elapsed}s · 取消</button>}
            <button
              type="button"
              onClick={()=>refine(false)}
              disabled={translating}
              title={polishing ? '正在润色提示词…（再次点击可取消）' : '提示词魔法润色（按当前模型、画幅和生成模式优化，支持离线规则及大模型 API）'}
              className={`flex h-7 gap-1 px-1.5 whitespace-nowrap items-center justify-center rounded-xl border transition-colors ${
                polishing
                  ? 'border-sky-400/45 bg-sky-500/15 text-sky-300'
                  : 'border-white/[0.07] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1] hover:text-sky-300'
              }`}
            >
              {polishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}润色
            </button>

            <button
              type="button"
              onClick={()=>refine(true)}
              disabled={polishing}
              title={translating ? '正在翻译提示词…（再次点击可取消）' : '中英双语提示词互译（需配置大模型 API 或本机 Ollama）'}
              className={`flex h-7 gap-1 px-1.5 whitespace-nowrap items-center justify-center rounded-xl border transition-colors ${
                translating
                  ? 'border-sky-400/45 bg-sky-500/15 text-sky-300'
                  : 'border-white/[0.07] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1] hover:text-white'
              }`}
            >
              {translating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}翻译
            </button>
            <button
              type="button"
              title="在提示词末尾加入 H3 分镜示例"
              onClick={() => {
                const snippet = `integrated_multimodal_description:\n[Shot 1] 35mm live-action cinema shot, sharp focus on faces and natural lighting. Camera tracks smoothly laterally.\n[Shot 2] At 00:02.500, the camera cuts to a tight eye-level medium close-up capturing crisp expressions and motion.\noverall_soundscape: Natural spatial ambience, footsteps, and crisp tactile Foley.\nnon_diegetic_music: N/A`;
                updateNode(node.id, { prompt: node.prompt ? `${node.prompt}\n\n${snippet}` : snippet });
                pushToast('已在提示词末尾加入 H3 分镜示例', 'info');
              }}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100"
            >
              <Clapperboard className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title={expanded ? '收起输入框' : '展开输入框'}
              onClick={() => setExpanded((v) => !v)}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100"
            >
              {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {contextId&&<div className="px-4 pt-2 text-xs text-sky-300">H3 续接 · {contextUrl?'沿用上段末尾 22 帧，输出自动去重':'等待上一段视频'}</div>}
        {hasGuides&&<div className="px-4 pt-2 text-xs text-sky-300">
          当前使用首帧或上镜尾帧。切换到「多图参考」可使用已关联的角色和场景图。
        </div>}
        {/* Layer 2B: Linked Visual Thumbnails (Strict connection order + Smooth Drag-to-Reorder!) & Non-image Chips */}
        {(visualRefs.length > 0 || otherUpstream.length > 0 || (node.annotations?.length || 0) > 0) && (
            <div className="space-y-2 px-3.5 pt-2.5">
              {/* Visual Reference Thumbnail Cards (click to insert [图片 N] at cursor; drag left/right to reorder!) */}
              {visualRefs.length > 0 && (
                <div ref={refStripContainerRef} className="flex flex-wrap items-center gap-2">
                  {visualRefs.map((ref) => {
                    const isDragged = dragRefGhost?.key === ref.key;
                    const isDropTarget = dragOverRefKey === ref.key && !isDragged;
                    const canDrag = visualRefs.filter((r) => r.group === ref.group).length > 1;
                    return (
                    <div
                      key={ref.key}
                      data-ref-thumb-key={ref.key}
                      data-ref-thumb-group={ref.group}
                      role="button"
                      title={
                        canDrag
                          ? `点击插入 ${ref.picTag} · 按住左右拖动可自由调整前后顺序`
                          : `点击在光标处插入 ${ref.picTag}`
                      }
                      onPointerDown={(e) => startRefThumbDrag(e, ref)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (suppressRefClickRef.current) return;
                        insertTagAtCursor(ref.picTag, ref.title, {
                          thumbOverride: { thumbUrl: ref.thumbUrl, title: ref.title, picIdx: ref.picIdx },
                        });
                      }}
                      className={`group relative h-[54px] w-[54px] shrink-0 overflow-hidden rounded-[10px] border bg-black/50 shadow-md transition-all select-none ${
                        canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                      } ${
                        isDragged
                          ? 'opacity-35 scale-95 border-sky-400/60'
                          : isDropTarget
                            ? 'scale-105 border-sky-400 ring-2 ring-sky-400/80 shadow-[0_0_16px_rgba(56,189,248,0.55)]'
                            : 'border-white/15 hover:scale-[1.03] hover:border-sky-400/75 hover:shadow-[0_0_0_1px_rgba(56,189,248,0.45)]'
                      }`}
                    >
                      {ref.thumbUrl ? (
                        ref.isVideoThumb ? (
                          <video preload="metadata"
                            src={ref.thumbUrl}
                            muted
                            playsInline
                            className="pointer-events-none h-full w-full object-cover"
                          />
                        ) : (
                          <img
                            src={ref.thumbUrl}
                            alt={ref.title}
                            draggable={false}
                            className="pointer-events-none h-full w-full object-cover"
                          />
                        )
                      ) : ref.picTag.startsWith('参考音频') ? (
                        <AudioLines className="mx-auto h-full w-5 text-sky-300" />
                      ) : (
                        <div className="pointer-events-none flex h-full w-full flex-col items-center justify-center gap-0.5 text-zinc-500">
                          <ImageIcon className="h-3.5 w-3.5" />
                          <span className="text-[8.5px]">待出图</span>
                        </div>
                      )}

                      {/* Top-left numbered index badge (1, 2, 3...) */}
                      <span className="pointer-events-none absolute left-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-black/80 px-1 text-[9.5px] font-semibold leading-none text-white ring-1 ring-white/25">
                        {ref.picIdx}
                      </span>

                      {/* Clean centered bottom hover tag */}
                      <div
                        className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-1 pb-0.5 pt-2 text-center text-[9px] font-medium transition-opacity ${
                          ref.badgeText ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        {ref.badgeText && (
                          <span className="text-zinc-100 group-hover:hidden">{ref.badgeText}</span>
                        )}
                        <span className="hidden text-sky-300 group-hover:inline">
                          +{refCaption(ref)}
                        </span>
                      </div>

                      {/* Top-right hover disconnect / remove button */}
                      {ref.onRemove && (
                        <button
                          type="button"
                          title="移除该参考连接"
                          onPointerDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            ref.onRemove?.();
                          }}
                          className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/80 text-zinc-300 opacity-0 transition-opacity hover:bg-rose-500 hover:text-white group-hover:opacity-100"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                  );
                  })}
                </div>
              )}

              {/* Floating drag ghost preview under pointer (rendered in portal so backdrop-filter never offsets fixed coords) */}
              {dragRefGhost &&
                createPortal(
                  <div
                    style={{ left: dragRefGhost.x - 27, top: dragRefGhost.y - 27 }}
                    className="pointer-events-none fixed z-[120] h-[54px] w-[54px] overflow-hidden rounded-[10px] border-2 border-sky-400 bg-black/80 shadow-[0_14px_34px_rgba(0,0,0,0.75)] ring-2 ring-sky-400/40 scale-105"
                  >
                    {dragRefGhost.thumbUrl && !dragRefGhost.isVideoThumb ? (
                      <img src={dragRefGhost.thumbUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-sky-300">
                        <ImageIcon className="h-4 w-4" />
                      </div>
                    )}
                    <span className="absolute left-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500 px-1 text-[9.5px] font-bold leading-none text-zinc-950">
                      {dragRefGhost.picIdx}
                    </span>
                  </div>,
                  document.body
                )}

              {/* Non-image connected chips (LoRA / Skill / Text / Audio) + Annotations */}
              {(otherUpstream.length > 0 || (node.annotations?.length || 0) > 0) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {otherUpstream.map((up) => (
                    <span
                      key={up.id}
                      title={up.title}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] ${
                        up.kind === 'lora'
                          ? up.loraData?.enabled === false
                            ? 'border-white/10 bg-white/[0.04] text-zinc-500 line-through'
                            : 'border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-200'
                          : up.kind === 'skill'
                            ? up.skillData?.enabled === false
                              ? 'border-white/10 bg-white/[0.04] text-zinc-500 line-through'
                              : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                            : 'border-sky-400/25 bg-sky-500/10 text-sky-200'
                      }`}
                    >
                      {up.kind === 'lora' ? (
                        <SlidersHorizontal className="h-3 w-3 text-fuchsia-300" />
                      ) : up.kind === 'skill' ? (
                        <Sparkles className="h-3 w-3 text-emerald-300" />
                      ) : (
                        <Layers className="h-3 w-3 text-sky-300" />
                      )}
                      <span>
                        {up.kind === 'lora'
                          ? `LoRA: ${(up.loraData?.loraName || '未选权重').replace(/\\/g, '/').split('/').pop()?.replace(/\.safetensors$/i, '')} (${(up.loraData?.strength ?? 0.85).toFixed(2)}x)`
                          : up.kind === 'skill'
                            ? `Skill 注入: ${up.skillData?.name || up.title}`
                            : up.title}
                      </span>
                    </span>
                  ))}

                  {(node.annotations || []).map((tag, idx) => (
                    <span
                      key={`${tag}-${idx}`}
                      className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] text-amber-200"
                    >
                      #{tag}
                      <button
                        type="button"
                        onClick={() => updateNode(node.id, { annotations: (node.annotations || []).filter((_, i) => i !== idx) })}
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
        )}

        {/* Missing Local Model Weights Quick-Download Banner */}
        {missingWeightsForNode.length > 0 && (() => {
          const totalBytes = missingWeightsForNode.reduce((acc, m) => acc + (m.sizeBytes || 0), 0);
          const downloadableCount = missingWeightsForNode.filter((m) => m.url || m.mirrorUrl).length;
          const hasMirror = missingWeightsForNode.some((m) => Boolean(m.mirrorUrl));
          const dlPct =
            activeMissingDlJob && activeMissingDlJob.total > 0
              ? Math.min(100, Math.round((activeMissingDlJob.loaded / activeMissingDlJob.total) * 100))
              : 0;
          const dlSpeedMb =
            activeMissingDlJob && activeMissingDlJob.speed > 0
              ? (activeMissingDlJob.speed / (1024 * 1024)).toFixed(1)
              : '';
          return (
            <div className="border-b border-amber-400/20 bg-amber-500/[0.09] px-3.5 py-2 text-[11.5px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2 text-amber-200">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 font-medium">
                      <span>
                        当前模型缺少 {missingWeightsForNode.length} 个本地权重
                        {totalBytes > 0 ? `（共 ${formatBytesShort(totalBytes)}）` : ''}
                      </span>
                      {activeMissingDlJob && (
                        <span className="rounded bg-sky-400/20 px-1.5 py-0.5 text-[10px] font-mono text-sky-200 tabular-nums">
                          下载中 {dlPct}%{dlSpeedMb ? ` · ${dlSpeedMb} MB/s` : ''}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[10.5px] text-amber-200/75" title={missingWeightsForNode.map((m) => `${m.targetDir}/${m.filename}`).join('；')}>
                      {missingWeightsForNode.map((m) => `${m.filename}${m.sizeLabel ? ` (${m.sizeLabel})` : ''}`).join(' · ')}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {hasMirror && !activeMissingDlJob && (
                    <button
                      type="button"
                      onClick={() => setDlPreferMirror((v) => !v)}
                      title="点击切换下载线路：魔搭国内直连（推荐，高速）或 Hugging Face 官方源"
                      className="rounded-lg border border-white/15 bg-black/25 px-2 py-1 text-[10.5px] text-zinc-200 hover:bg-white/10"
                    >
                      {dlPreferMirror ? '魔搭极速' : 'HF官方'}
                    </button>
                  )}
                  {activeMissingDlJob ? (
                    <button
                      type="button"
                      onClick={() => openHub({ page: 'models' })}
                      className="flex items-center gap-1 rounded-lg bg-sky-400/90 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-sky-300"
                    >
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>查看下载进度</span>
                    </button>
                  ) : downloadableCount > 0 ? (
                    <button
                      type="button"
                      disabled={dlSubmitting}
                      onClick={handleDownloadMissingWeights}
                      className="flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 shadow-sm transition-colors hover:bg-amber-300 disabled:opacity-60"
                    >
                      {dlSubmitting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                      <span>一键下载权重</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => openHub({ page: 'models' })}
                    className="rounded-lg border border-amber-300/25 bg-white/[0.05] px-2 py-1 text-[10.5px] text-amber-100/90 hover:bg-white/10"
                  >
                    下载中心
                  </button>
                </div>
              </div>
              {activeMissingDlJob && (
                <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-black/40">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-300"
                    style={{ width: `${Math.max(4, dlPct)}%` }}
                  />
                </div>
              )}
            </div>
          );
        })()}

        {/* Layer 2C: Rich Inline-Chip Prompt Editor + Grouped Visual @ Mention Popover */}
        <div className="relative px-3.5 py-2.5" data-prompt-editor="true">
          {proposal?.id===node.id && createPortal(<div className="fixed inset-0 z-[220] grid place-items-center bg-black/70" onMouseDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()}>
            <div className="w-[min(800px,94vw)] rounded-2xl border border-white/10 bg-[#19191d] p-6 text-sm text-zinc-200">
              <h3 className="mb-4 text-sky-300">{activeModel.label} · {proposal.label}</h3>
              <div className="grid grid-cols-2 gap-4"><div className="max-h-[50vh] overflow-auto whitespace-pre-wrap text-zinc-400">{proposal.original}</div>
              <textarea className="h-[42vh] rounded-lg bg-black/25 p-3 leading-6" value={proposal.text} onChange={e=>setProposal({...proposal,text:e.target.value})}/></div>
              <div className="mt-4 flex justify-end gap-4"><button onClick={()=>setProposal(null)}>保留原文</button>
              <button className="rounded-lg bg-sky-600 px-4 py-2 disabled:opacity-40" disabled={!proposal.text.trim()||proposal.original!==node.prompt} onClick={()=>{
                useStudioStore.getState().pushHistory();updateNode(node.id,{prompt:proposal.text});setProposal(null);
              }}>{proposal.original===node.prompt?'应用到节点':'原文已更新，请重新润色'}</button></div>
            </div></div>,document.body)}
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <ExpressionPicker insert={word=>{useStudioStore.getState().pushHistory();requestAnimationFrame(()=>insertTagAtCursor(word))}}/>
            <Gallery node={node} count={imageRefCount} insert={(text,ref)=>insertTagAtCursor(text,undefined,ref?{thumbOverride:ref}:undefined)}/>
            {node.depthMapUrl&&<button type="button" className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-1 text-[11.5px] font-medium leading-none text-emerald-200 transition-colors hover:border-emerald-400/45 hover:bg-emerald-500/20 hover:text-white" disabled={node.lockedContent} title="移除深度图" onClick={()=>{useStudioStore.getState().pushHistory();updateNode(node.id,{depthMapUrl:undefined})}}>深度图 ×</button>}
          </div>
          <PromptRichEditor
            ref={promptEditorRef}
            value={node.prompt || ''}
            onChange={handlePromptChange}
            visualRefs={visualRefs}
            minHeightPx={expanded ? 156 : 64}
            maxHeightPx={expanded ? 300 : 148}
            placeholder="描述你想要生成的画面，@ 引用素材"
            onFocus={() => {
              setOpenMenu(null);
              setOpenPresetCat(null);
            }}
            onMentionStateChange={(q) => {
              setMentionQuery(q);
              if (q !== null) setMentionSearch(q);
              else {
                setMentionSearch('');
                setMentionCategory(null);
              }
            }}
          />

          {mentionQuery !== null && (() => {
            const q = (mentionSearch || '').trim().toLowerCase();
            const imageCanvasNodes = nodes.filter((n) => n.id !== node.id && (n.kind === 'image' || n.kind === 'director'));
            const videoCanvasNodes = nodes.filter((n) => n.id !== node.id && n.kind === 'video');
            const audioCanvasNodes = nodes.filter((n) => n.id !== node.id && n.kind === 'audio');
            const textCanvasNodes = nodes.filter((n) => n.id !== node.id && n.kind === 'text');
            const libraryImageAssets = assets.filter((a) => a.type === 'image').slice(0, 12);

            const categoriesList: Array<{
              key: 'image' | 'video' | 'audio' | 'text' | 'asset';
              label: string;
              Icon: React.ComponentType<{ className?: string }>;
              hasSub: boolean;
              count: number;
            }> = [
              { key: 'image', label: '图片', Icon: ImageIcon, hasSub: true, count: imageCanvasNodes.length },
              { key: 'video', label: '视频', Icon: Play, hasSub: true, count: videoCanvasNodes.length },
              { key: 'audio', label: '音频', Icon: AudioLines, hasSub: true, count: audioCanvasNodes.length },
              { key: 'text', label: '文本', Icon: FileText, hasSub: true, count: textCanvasNodes.length },
              { key: 'asset', label: '资产', Icon: FolderClosed, hasSub: libraryImageAssets.length > 0 || characters.length > 0, count: libraryImageAssets.length + characters.length },
            ];

            const flatMatches = q
              ? [
                  ...visualRefs
                    .filter((r) => r.title.toLowerCase().includes(q) || refCaption(r).includes(q) || (r.picTag.startsWith('<Picture') && `图片 ${r.picIdx}`.includes(q)))
                    .map((r) => ({
                      key: `m-ref-${r.key}`,
                      label: r.title,
                      sub: `已引用 · ${refCaption(r)}`,
                      thumbUrl: r.thumbUrl,
                      onPick: () => {
                        insertTagAtCursor(r.picTag, r.title, {
                          replaceMention: true,
                          thumbOverride: { thumbUrl: r.thumbUrl, title: r.title, picIdx: r.picIdx },
                        });
                        closeMentionMenu();
                      },
                    })),
                  ...nodes
                    .filter(
                      (n) =>
                        n.id !== node.id &&
                        ['image', 'video', 'audio', 'text', 'director'].includes(n.kind) &&
                        !visualRefs.some((r) => r.sourceNodeId === n.id) &&
                        n.title.toLowerCase().includes(q)
                    )
                    .map((n) => ({
                      key: `m-node-${n.id}`,
                      label: n.title,
                      sub: n.kind === 'image' ? '画布图片' : n.kind === 'video' ? '画布视频' : n.kind === 'audio' ? '画布音频' : '画布文本',
                      thumbUrl: n.kind === 'director' ? n.directorData?.snapshotUrl : (n.lastFrameUrl || n.mediaUrl),
                      onPick: () => attachAndInsertCanvasNode(n, true),
                    })),
                  ...characters
                    .filter((c) => c.name.toLowerCase().includes(q))
                    .map((c) => ({
                      key: `m-char-${c.id}`,
                      label: c.name,
                      sub: '角色库',
                      thumbUrl: c.imageUrl,
                      onPick: () => {
                        if (c.imageUrl) {
                          attachAndInsertImageUrl(c.imageUrl, c.name, true);
                        } else {
                          promptEditorRef.current?.insertTokenAtCursor(c.prompt || c.name, { replaceMention: true });
                          closeMentionMenu();
                        }
                      },
                    })),
                  ...libraryImageAssets
                    .filter((a) => a.name.toLowerCase().includes(q))
                    .map((a) => ({
                      key: `m-asset-${a.id}`,
                      label: a.name,
                      sub: '资产库',
                      thumbUrl: a.url,
                      onPick: () => attachAndInsertImageUrl(a.url, a.name, true),
                    })),
                ]
              : [];

            return (
              <div
                data-console-pop="mention"
                ref={(menu) => {
                  if (!menu) return;
                  menu.style.translate = '';
                  const box = menu.getBoundingClientRect();
                  const shift = Math.max(56 - box.top, Math.min(0, window.innerHeight - box.bottom - 12));
                  menu.style.translate = '0 ' + shift + 'px';
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
                }}
                className={`absolute left-3.5 z-[60] w-[228px] rounded-[16px] border border-white/[0.1] bg-[#1E1E20]/[0.92] p-2 shadow-[0_20px_56px_rgba(0,0,0,0.78)] backdrop-blur-2xl ${
                  topPopDir
                }`}
              >
                {/* Search bar */}
                <div className="mb-2 flex items-center gap-1.5 rounded-[10px] border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5">
                  <Search className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <input
                    value={mentionSearch}
                    onChange={(e) => setMentionSearch(e.target.value)}
                    placeholder="搜索"
                    className="w-full bg-transparent text-[12px] text-zinc-100 placeholder-zinc-500 outline-none select-text"
                  />
                </div>

                {q ? (
                  <div className="max-h-[220px] space-y-0.5 overflow-y-auto">
                    {flatMatches.length === 0 ? (
                      <div className="py-4 text-center text-[11.5px] text-zinc-500">未找到匹配素材</div>
                    ) : (
                      flatMatches.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            item.onPick();
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-zinc-200 hover:bg-white/[0.08]"
                        >
                          {item.thumbUrl ? (
                            <img src={item.thumbUrl} alt="" className="h-5 w-5 shrink-0 rounded object-cover" />
                          ) : (
                            <ImageIcon className="h-4 w-4 shrink-0 text-zinc-400" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12px] text-zinc-100">{item.label}</div>
                            <div className="text-[10px] text-zinc-500">{item.sub}</div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {/* 已引用 section (matches Screenshot 2) */}
                    {visualRefs.length > 0 && (
                      <div>
                        <div className="px-2 pb-1 text-[11px] font-medium text-zinc-500">已引用</div>
                        <div className="max-h-[120px] space-y-0.5 overflow-y-auto">
                          {visualRefs.map((ref) => (
                            <button
                              key={`cited-${ref.key}`}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                insertTagAtCursor(ref.picTag, ref.title, {
                                  replaceMention: true,
                                  thumbOverride: { thumbUrl: ref.thumbUrl, title: ref.title, picIdx: ref.picIdx },
                                });
                                closeMentionMenu();
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] text-zinc-100 transition-colors hover:bg-white/[0.08]"
                            >
                              {ref.thumbUrl && !ref.isVideoThumb ? (
                                <img
                                  src={ref.thumbUrl}
                                  alt=""
                                  className="h-5 w-5 shrink-0 rounded-[5px] object-cover ring-1 ring-white/15"
                                />
                              ) : (
                                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-sky-500/20 text-[10px] font-semibold text-sky-300">
                                  {ref.picIdx}
                                </span>
                              )}
                              <span className="truncate flex-1">{ref.title}</span>
                              <span className="shrink-0 text-[10px] text-zinc-500">{refCaption(ref)}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 素材引用 section (matches Screenshot 2: 图片 / 视频 / 音频 / 文本 / 资产) */}
                    <div>
                      <div className="px-2 pb-1 text-[11px] font-medium text-zinc-500">素材引用</div>
                      <div className="space-y-0.5">
                        {categoriesList.map(({ key, label, Icon, hasSub }) => {
                          const isOpenSub = mentionCategory === key;
                          const subNodes =
                            key === 'image'
                              ? imageCanvasNodes
                              : key === 'video'
                                ? videoCanvasNodes
                                : key === 'audio'
                                  ? audioCanvasNodes
                                  : key === 'text'
                                    ? textCanvasNodes
                                    : [];
                          return (
                            <div
                              key={key}
                              className="relative"
                              onMouseEnter={() => setMentionCategory(key)}
                            >
                              <button
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  if (key === 'asset' && !hasSub) {
                                    closeMentionMenu();
                                    openAssetModal('history', node.id);
                                  } else {
                                    setMentionCategory(isOpenSub ? null : key);
                                  }
                                }}
                                className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[12.5px] transition-colors ${
                                  isOpenSub ? 'bg-white/[0.09] text-white' : 'text-zinc-200 hover:bg-white/[0.07]'
                                }`}
                              >
                                <span className="flex items-center gap-2.5">
                                  <Icon className="h-4 w-4 text-zinc-300 stroke-[1.7]" />
                                  <span>{label}</span>
                                </span>
                                {key !== 'asset' && <ChevronRight className="h-3.5 w-3.5 text-zinc-500" />}
                              </button>

                              {/* Side flyout submenu */}
                              {isOpenSub && (
                                <div className="absolute left-[calc(100%+8px)] top-0 z-[65] max-h-[240px] w-[224px] overflow-y-auto rounded-[14px] border border-white/[0.1] bg-[#1E1E20]/[0.92] p-1.5 shadow-[0_18px_46px_rgba(0,0,0,0.78)] backdrop-blur-2xl">
                                  {key === 'asset' ? (
                                    <>
                                      {characters.slice(0, 6).map((c) => (
                                        <button
                                          key={`sub-char-${c.id}`}
                                          type="button"
                                          onMouseDown={(e) => {
                                            e.preventDefault();
                                            if (c.imageUrl) {
                                              attachAndInsertImageUrl(c.imageUrl, c.name, true);
                                            } else {
                                              promptEditorRef.current?.insertTokenAtCursor(c.prompt || c.name, { replaceMention: true });
                                              closeMentionMenu();
                                            }
                                          }}
                                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-zinc-200 hover:bg-white/[0.08]"
                                        >
                                          {c.imageUrl ? (
                                            <img src={c.imageUrl} alt="" className="h-5 w-5 shrink-0 rounded object-cover" />
                                          ) : (
                                            <Users className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                                          )}
                                          <span className="truncate">{c.name}</span>
                                        </button>
                                      ))}
                                      {libraryImageAssets.map((a) => (
                                        <button
                                          key={`sub-asset-${a.id}`}
                                          type="button"
                                          onMouseDown={(e) => {
                                            e.preventDefault();
                                            attachAndInsertImageUrl(a.url, a.name, true);
                                          }}
                                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-zinc-200 hover:bg-white/[0.08]"
                                        >
                                          <img src={a.url} alt="" className="h-5 w-5 shrink-0 rounded object-cover" />
                                          <span className="truncate">{a.name}</span>
                                        </button>
                                      ))}
                                      <button
                                        type="button"
                                        onMouseDown={(e) => {
                                          e.preventDefault();
                                          closeMentionMenu();
                                          openAssetModal('history', node.id);
                                        }}
                                        className="mt-1 flex w-full items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] py-1.5 text-[11px] text-sky-300 hover:bg-white/[0.1]"
                                      >
                                        打开完整资产库…
                                      </button>
                                    </>
                                  ) : subNodes.length === 0 ? (
                                    <div className="px-2 py-3 text-center text-[11px] text-zinc-500">
                                      画布暂无可引用的{label}节点
                                    </div>
                                  ) : (
                                    subNodes.map((n) => {
                                      const tUrl =
                                        n.kind === 'director'
                                          ? n.directorData?.snapshotUrl
                                          : n.lastFrameUrl || (n.kind === 'image' ? n.mediaUrl : undefined);
                                      return (
                                        <button
                                          key={`sub-n-${n.id}`}
                                          type="button"
                                          onMouseDown={(e) => {
                                            e.preventDefault();
                                            attachAndInsertCanvasNode(n, true);
                                          }}
                                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-zinc-200 hover:bg-white/[0.08]"
                                        >
                                          {tUrl ? (
                                            <img src={tUrl} alt="" className="h-5 w-5 shrink-0 rounded-[4px] object-cover" />
                                          ) : (
                                            <Icon className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                                          )}
                                          <span className="truncate flex-1">{n.title}</span>
                                        </button>
                                      );
                                    })
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Layer 2D: Dedicated Decoupled Preset Bar (风格 / 配色 / 构图 / 节奏 / 相机 / 特效 — never pollutes main prompt!) */}
        {resolvedPresets.entries.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.05] bg-white/[0.015] px-3.5 py-1.5">
            <span className="text-[10.5px] text-zinc-500 select-none">独立预设栏</span>
            {resolvedPresets.entries.map((entry) => (
              <span
                key={entry.key}
                title={`生成时自动附加（不改动主提示词）：${entry.promptToken}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-500/[0.12] pl-1.5 pr-1 py-0.5 text-[11px] text-sky-100"
              >
                <span
                  style={{ background: entry.swatch }}
                  className="h-3 w-3 shrink-0 rounded-full border border-white/25"
                />
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    setOpenPresetCat(openPresetCat === entry.key ? null : entry.key);
                  }}
                  className="hover:text-white"
                >
                  <span className="text-sky-300/75">{entry.categoryLabel}·</span>
                  <span>{entry.label}</span>
                </button>
                <button
                  type="button"
                  title={`移除「${entry.label}」`}
                  onClick={() => clearPresetKey(entry.key)}
                  className="flex h-3.5 w-3.5 items-center justify-center rounded-full text-sky-200/70 hover:bg-white/15 hover:text-white"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
            {resolvedPresets.entries.length > 1 && (
              <button
                type="button"
                onClick={clearAllPresets}
                className="ml-auto text-[10.5px] text-zinc-500 hover:text-zinc-200"
              >
                全部清空
              </button>
            )}
          </div>
        )}

        {/* ===== LAYER 3: Single-Row Compact Params & Generate Trigger Bar ===== */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] bg-black/20 px-3 py-2 rounded-b-[18px]">
          {/* Left: Model Dropdown + Mode Dropdown + Aggregated Param Capsule */}
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            {/* Model selector */}
            <div className="relative" data-console-pop="model">
              <button
                type="button"
                onClick={() => toggleMenu('model')}
                    title={activeModel.label}
                className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 text-[12px] text-zinc-100 hover:bg-white/[0.09] ${
                  isApiModel ? 'border-amber-400/35 bg-amber-500/[0.1]' : 'border-white/[0.08] bg-white/[0.04]'
                }`}
              >
                <span className={`h-2 w-2 rounded-full shrink-0 ${isApiModel ? 'bg-amber-400' : 'bg-sky-400'}`} />
                <span className="max-w-[150px] truncate">{activeModel.label}</span>
                {isApiModel && <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[9.5px] font-medium text-amber-200">API</span>}
                {node.modelPreset?.startsWith("custom:")&&<span title="尺寸、时长、音轨及提示词以工作流实际映射为准，右键检查和绑定" className="text-[10px] text-sky-300">查映射</span>}
                <ChevronDown className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
              </button>
              {openMenu === 'model' && (
                <WorkflowPicker key={node.id} video={isVideo} items={modelList} active={activeModel.id} direction={bottomPopDir} node={node} spec={collectGenPayload}
                  manage={()=>{
                    setOpenMenu(null);
                    if (activeSidebarTab !== 'workflows') setSidebarTab('workflows');
                  }}
                  manageApis={()=>{
                    setOpenMenu(null);
                    if (activeSidebarTab !== 'apis') setSidebarTab('apis');
                  }}
                  pick={(m,values)=>{
                    useStudioStore.getState().pushHistory();
                    const hq=isVideo && (m.id==='h3-cinema-pro'||m.id==='h3-fl2va-quality20');
                    updateNode(node.id,{
                      modelPreset:m.id,
                      ...(modelInfo(m.id,mediaApiConfig)?.resolutions?.length?{resolutionTier:modelInfo(m.id,mediaApiConfig)?.resolutions?.[0] as CanvasNode['resolutionTier']}:{}),
                      videoMode:!m.isCustom&&!m.isApi&&isVideo&&m.id.includes('ref2va')?'ref2va':node.videoMode,
                      advanced:{...node.advanced!,steps:activeModel.id===m.id?node.advanced?.steps||m.steps:m.steps,
                        ...(values?{experiment:undefined,workflowValues:{...node.advanced?.workflowValues,[m.id]:values}}:{}),
                        ...(!m.isCustom&&!m.isApi&&activeModel.id!==m.id?{cfg:m.id.startsWith('moss')?2.5:(m.id==='qwen-image'||m.id==='anima')?4.0:1.0}:{}),
                        ...(hq?{loraName:''}:{})}
                    });
                    setOpenMenu(null);
                  }}/>
              )}
            </div>

            {/* Mode selector */}
            <div className="relative" data-console-pop="mode">
              <button
                type="button"
                onClick={() => toggleMenu('mode')}
                className="flex h-8 items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 text-[12px] text-zinc-200 hover:bg-white/[0.09]"
              >
                <span className="whitespace-nowrap">{isVideo ? videoModeLabels[node.videoMode || 't2v'] : imageModeLabels[node.imageMode || 't2i']}</span>
                <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
              </button>
              {openMenu === 'mode' && (
                <div style={popBounds} className={`absolute ${bottomPopDir} left-0 z-50 w-[180px] rounded-[14px] libtv-glass p-1.5 text-[12px]`}>
                  {isVideo
                    ? (Object.entries(videoModeLabels) as Array<[VideoGenMode, string]>).filter(([k])=>k.startsWith('upscale_')||!caps?.modes?.length||caps.modes.includes(k)).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => {
                            updateNode(node.id, {
                              videoMode: k,
                              modelPreset:
                                k === 'ref2va' && !isApiModel &&
                                !(node.modelPreset || '').startsWith('custom:') &&
                                !['h3-cinema-pro', 'h3-fl2va-quality20', 'h3-singularity', 'h3-singularity-pika', 'h3-ref2va-turbo4', 'h3-hybrid'].includes(node.modelPreset || '')
                                  ? 'h3-cinema-pro'
                                  : node.modelPreset,
                            });
                            setOpenMenu(null);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left ${
                            (node.videoMode || 't2v') === k ? 'bg-sky-500/20 text-white' : 'text-zinc-300 hover:bg-white/[0.07]'
                          }`}
                        >
                          <span>{lbl}</span>
                            {k === 'controlnet_union' && <span className="text-[10px] text-zinc-400">ControlNet 2.0</span>}
                          {k === 'ref2va' && <span className="text-[10px] text-sky-300">Ref2VA</span>}
                        </button>
                      ))
                    : (Object.entries(imageModeLabels) as Array<[ImageGenMode, string]>).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => {
                            updateNode(node.id, { imageMode: k });
                            setOpenMenu(null);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left ${
                            (node.imageMode || 't2i') === k ? 'bg-sky-500/20 text-white' : 'text-zinc-300 hover:bg-white/[0.07]'
                          }`}
                        >
                          <span>{lbl}</span>
                        </button>
                      ))}
                </div>
              )}
            </div>

            {/* Aggregated Parameter Capsule */}
            <div className="relative" data-console-pop="params">
              <button
                type="button"
                onClick={() => toggleMenu('params')}
                    title="画幅、分辨率、生成数量和视频时长" aria-expanded={openMenu === 'params'}
                className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.09]"
              >
                <span>{node.aspect || '16:9'}</span>
                <span className="text-zinc-600">·</span>
                <span>{displayResolution}</span>
                {isVideo && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span className={durationConflict?'text-amber-300':''}
                      title={durationConflict?'时长不一致，生成前需拆镜或切换模型':undefined}>
                      {durationConflict?'剧本 '+linkedShot.duration+'s / 节点 ':''}{clipSeconds}s
                    </span>
                  </>
                )}
                <span className="text-zinc-600">·</span>
                <span>{node.batchCount || 1}{isVideo ? '个' : '张'}</span>
                {isVideo && (
                  <span className="ml-0.5 inline-flex items-center gap-0.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                    {node.nativeAudio !== false ? (
                      <Volume2 className="h-3 w-3" />
                    ) : (
                      <VolumeX className="h-3 w-3 text-zinc-500" />
                    )}
                  </span>
                )}
              </button>

              {openMenu === 'params' && (
                <div style={popBounds} className={`absolute ${bottomPopDir} left-0 z-50 w-[300px] rounded-[16px] libtv-glass p-3.5 text-[12px] space-y-3`}>
                  <div>
                    <div className="mb-1.5 text-[11px] text-zinc-400">画幅比例</div>
                    <div className="grid grid-cols-5 gap-1">
                      {(['Auto', '16:9', '9:16', '1:1', '21:9'] as const).map((ar) => (
                        <button
                          key={ar}
                          type="button"
                          onClick={() => updateNode(node.id, { aspect: ar })}
                          className={`rounded-lg py-1 text-[11px] ${
                            (node.aspect || '16:9') === ar ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50' : 'bg-white/[0.05] text-zinc-300'
                          }`}
                        >
                          {ar}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                      <span>
                        分辨率档位 (
                        {comfy.mode === 'cloud' && comfy.remoteGpu
                          ? `${comfy.remoteGpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')} ${Math.round(comfy.remoteGpu.vramTotalMB / 1024)}G`
                          : hardware?.gpu?.name && !/unknown/i.test(hardware.gpu.name)
                            ? `${hardware.gpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')} ${Math.round(hardware.gpu.vramTotalMB / 1024)}G`
                            : '当前显卡'}
                        )
                      </span>
                      <span className="text-sky-400">~{vramEstimate} GB</span>
                    </div>
                    <div className={`grid gap-1 ${isVideo ? 'grid-cols-5' : 'grid-cols-4'}`}>
                      {(isVideo ? (caps?.resolutions?.length?caps.resolutions as NonNullable<CanvasNode['resolutionTier']>[]:['384P', '480P', '544P', '768P', '1080P'] as const) : (['384P', '1K', '2K', '4K'] as const)).map((tier) => (
                        <button
                          key={tier}
                          type="button"
                          onClick={() => updateNode(node.id, { resolutionTier: tier })}
                          className={`rounded-lg py-1 text-[11px] ${
                            displayResolution === tier
                              ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                              : 'bg-white/[0.05] text-zinc-300'
                          }`}
                        >
                          {!isVideo&&tier==='384P'?'小样 384P':tier}
                        </button>
                      ))}
                    </div>
                  </div>

                  {isVideo && (
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                        <span>单镜头时长 · {minSeconds}–{maxSeconds} 秒</span>
                        {!durationPolicy.local
                          ? <span className="text-amber-300">{durationPolicy.detected ? '模型上限' : '未识别 · 默认上限'}</span>
                          : <span className="text-zinc-300 tabular-nums">{alignedFrames} 帧 / 24fps</span>}
                      </div>

                      <div className="mb-2 flex items-center gap-2">
                        <input
                          type="range"
                          min={minSeconds}
                          max={maxSeconds}
                          step={1}
                          value={clipSeconds}
                          aria-label="单镜头时长滑块"
                          onChange={(e) => setSeconds(Number(e.target.value))}
                          className="h-1.5 flex-1 cursor-pointer accent-sky-400"
                        />
                        <div className="flex shrink-0 items-center rounded-lg border border-white/[0.1] bg-black/40">
                          <button
                            type="button"
                            disabled={clipSeconds <= minSeconds}
                            onClick={() => setSeconds(clipSeconds - 1)}
                            className="px-1.5 py-0.5 text-[12px] text-zinc-300 hover:text-white"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            min={minSeconds}
                            max={maxSeconds}
                            step={1}
                            value={clipSeconds}
                            aria-label="单镜头秒数"
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => setSeconds(Number(e.target.value))}
                            className="w-8 bg-transparent py-0.5 text-center font-mono text-[11.5px] text-sky-200 outline-none select-text [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          />
                          <span className="pr-1 text-[10.5px] text-zinc-400">s</span>
                          <button
                            type="button"
                            disabled={clipSeconds >= maxSeconds}
                            onClick={() => setSeconds(clipSeconds + 1)}
                            className="px-1.5 py-0.5 text-[12px] text-zinc-300 hover:text-white"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      {/* Quick-Jump Common Presets */}
                      <div className="grid grid-cols-6 gap-1">
                        {durationChoices(maxSeconds).map(s=>Math.max(s,minSeconds)).filter((s,i,a)=>a.indexOf(s)===i).map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => updateNode(node.id, { clipDuration: sec })}
                            className={`rounded-lg py-1 text-[10.5px] transition-colors ${
                              clipSeconds === sec
                                ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                                : 'bg-white/[0.05] text-zinc-400 hover:bg-white/[0.09] hover:text-zinc-200'
                            }`}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-white/[0.07] pt-2.5">
                    <span className="text-zinc-300">生成数量</span>
                    <div className="flex gap-1">
                      {[1, 2, 4].map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => updateNode(node.id, { batchCount: cnt })}
                          className={`h-6 w-8 rounded-md text-[11px] ${
                            (node.batchCount || 1) === cnt ? 'bg-white/20 text-white' : 'bg-white/[0.05] text-zinc-400'
                          }`}
                        >
                          {cnt}
                        </button>
                      ))}
                    </div>
                  </div>

                  {isVideo && (
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-300">{isApiModel || activeModel.isCustom ? "生成声音（取决于模型支持）" : "生成声音 · 32kHz"}</span>
                      <button
                        type="button"
                        onClick={() => updateNode(node.id, { nativeAudio: node.nativeAudio === false })}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                          node.nativeAudio !== false ? 'bg-sky-500/25 text-sky-300' : 'bg-white/10 text-zinc-500'
                        }`}
                      >
                        {node.nativeAudio !== false ? '已开启' : '静音'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <button onClick={()=>window.dispatchEvent(new CustomEvent('desk',{detail:'节点'}))} title="版本、锁定、参数预设和测试" className="shrink-0 rounded-xl bg-white/5 px-2 py-2 text-xs text-zinc-300 hover:text-sky-300">{node.lockedGeneration?'生成锁':node.lockedContent?'内容锁':node.versions?.length?'V · '+node.versions.length:'版本'}</button>

            {/* Advanced Settings */}
            <div className="relative" data-console-pop="advanced">
              <button
                type="button"
                onClick={() => toggleMenu('advanced')}
                  aria-label="生成高级选项" aria-expanded={openMenu === 'advanced'}
                title="高级选项 · 采样步数、随机种子与模型参数"
                className={`flex h-8 gap-1 px-2 text-xs whitespace-nowrap items-center justify-center rounded-xl border transition-colors ${
                  openMenu === 'advanced'
                    ? 'border-sky-400/50 bg-sky-500/20 text-sky-300'
                    : 'border-white/[0.07] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1] hover:text-white'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                  高级选项
              </button>

              {openMenu === 'advanced' && (
                <div style={popBounds} className={`absolute ${bottomPopDir} right-0 z-50 w-[310px] rounded-[16px] libtv-glass p-3.5 text-[12px] space-y-3`}>
                  <div className="flex items-center justify-between text-[11.5px] font-medium text-zinc-200">
                    <span>生成高级选项</span>
                    <span className="text-[10.5px] text-sky-400">
                      {comfy.mode === 'cloud' && comfy.remoteGpu
                        ? `${comfy.remoteGpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')} ${Math.round(comfy.remoteGpu.vramTotalMB / 1024)}G`
                        : hardware?.gpu?.name && !/unknown/i.test(hardware.gpu.name)
                          ? `${hardware.gpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')} ${Math.round(hardware.gpu.vramTotalMB / 1024)}G`
                          : '当前显卡'}
                    </span>
                  </div>

                  <p className="text-[11px] leading-4 text-zinc-400">
                    {isApiModel ? '商业渠道只会使用接口支持的参数。' : activeModel.isCustom ? '实际生效的参数取决于工作流映射。' : '初次使用可保留当前设置。锁定随机种子有助于对比不同参数的效果。'}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-[10.5px] text-zinc-400">采样步数 (Steps)</span>
                      <input
                        type="number"
                        min={2}
                        max={40}
                        value={node.advanced?.steps ?? 8}
                        onChange={(e) => updateNode(node.id, { advanced: { ...(node.advanced!), steps: Number(e.target.value) } })}
                        className="mt-1 w-full rounded-lg bg-white/[0.06] px-2 py-1 text-zinc-100 outline-none select-text"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[10.5px] text-zinc-400">随机种子 (Seed)</span>
                      <div className="mt-1 flex items-center gap-1">
                        <input
                          type="number"
                          value={node.advanced?.seed ?? 42}
                          onChange={(e) => updateNode(node.id, { advanced: { ...(node.advanced!), seed: Number(e.target.value) } })}
                          className="w-full rounded-lg bg-white/[0.06] px-2 py-1 text-zinc-100 outline-none select-text"
                        />
                        <button
                          type="button"
                          aria-label="锁定随机种子" aria-pressed={!!node.advanced?.seedLocked} title={node.advanced?.seedLocked ? '取消锁定随机种子' : '锁定随机种子'}
                          onClick={() => updateNode(node.id, { advanced: { ...(node.advanced!), seedLocked: !node.advanced?.seedLocked } })}
                          className="rounded-lg bg-white/[0.06] p-1.5 text-zinc-300"
                        >
                          {node.advanced?.seedLocked ? <Lock className="h-3 w-3 text-sky-400" /> : <Unlock className="h-3 w-3" />}
                        </button>
                      </div>
                    </label>
                  </div>

                  {!isVideo && (
                    <>
                      {activeModel.id.startsWith('moss') && (
                        <label className="block">
                          <span className="text-[10.5px] text-zinc-400">MOSS 官方控制 LoRA</span>
                          <select
                            value={node.advanced?.loraName || ''}
                            onChange={(e) => updateNode(node.id, { advanced: { ...(node.advanced!), loraName: e.target.value } })}
                            className="mt-1 w-full rounded-lg bg-[#252528] px-2 py-1.5 text-[11px] text-zinc-100 outline-none"
                          >
                            <option value="">不使用 LoRA（原生 SFT）</option>
                            <option value="moss_image_color_depth_control.safetensors">MOSS Color/Depth Control (0.29G)</option>
                          </select>
                        </label>
                      )}
                      {!isApiModel && !activeModel.isCustom && activeModel.id !== 'h3-image-int8' && (
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-zinc-400">CFG 引导强度: {(node.advanced?.cfg ?? 2.5).toFixed(1)}</span>
                          <input
                            type="range"
                            min={1.0}
                            max={7.0}
                            step={0.5}
                            value={node.advanced?.cfg ?? 2.5}
                            onChange={(e) => updateNode(node.id, { advanced: { ...(node.advanced!), cfg: Number(e.target.value) } })}
                            className="w-36 accent-sky-400"
                          />
                        </div>
                      )}
                      <div className="rounded-xl bg-white/[0.04] px-2.5 py-2 text-[11px] text-zinc-400">
                        {isApiModel || activeModel.isCustom
                          ? activeModel.label
                          : activeModel.id === 'h3-image-int8'
                            ? 'MiniMax H3 Image 同时支持文生图 (T2I) 与多图参考图生图 (<Picture 1..N>)'
                            : activeModel.id === 'qwen-image'
                              ? 'Qwen-Image 官方工作流 · AuraFlow 3.1 + Qwen2.5-VL 7B，擅长中文文字排版与写实生图'
                              : activeModel.id === 'z-image'
                                ? 'Z-Image 官方工作流 · Lumina2 + Qwen3-4B，Turbo 8 步极速高画质出图'
                                : activeModel.id === 'anima'
                                  ? 'Anima 官方工作流 · Qwen3-0.6B + Qwen VAE，专注二次元动漫与概念插画'
                                  : 'MOSS Image 官方工作流 · 支持超快中文文生图 (T2I) 与潜空间图生图重绘 (I2I)'}
                      </div>
                    </>
                  )}

                  {isVideo && (
                    <>
                      <label className="block">
                        <span className="text-[10.5px] text-zinc-400">本地 LoRA 加速/风格权重</span>
                        <select
                          value={node.advanced?.loraName || ''}
                          onChange={(e) => updateNode(node.id, { advanced: { ...(node.advanced!), loraName: e.target.value } })}
                          className="mt-1 w-full rounded-lg bg-[#252528] px-2 py-1.5 text-[11px] text-zinc-100 outline-none"
                        >
                          <option value="MiniMax-H3\minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors">
                            FL2V Turbo 8步加速 (推荐)
                          </option>
                          <option value="MiniMax-H3\minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors">
                            FL2V Turbo 4步极速
                          </option>
                          <option value="MiniMax-H3\minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors">
                            Ref2V Turbo 4步多图加速
                          </option>
                          {localLoras.slice(0, 8).map((l) => (
                            <option key={l.name} value={l.name}>
                              {l.basename} ({l.sizeGB}G)
                            </option>
                          ))}
                        </select>
                      </label>

                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-zinc-400">LoRA 强度: {node.advanced?.loraStrength ?? 1.0}</span>
                        <input
                          type="range"
                          min={0}
                          max={1.5}
                          step={0.05}
                          value={node.advanced?.loraStrength ?? 1.0}
                          onChange={(e) => updateNode(node.id, { advanced: { ...(node.advanced!), loraStrength: Number(e.target.value) } })}
                          className="w-36 accent-sky-400"
                        />
                      </div>

                      <div className="flex items-center justify-between border-t border-white/[0.06] pt-2">
                        <span className="text-[11.5px] text-zinc-300">本地 3D Latent 超分 (→768P)</span>
                        <button
                          type="button"
                          onClick={() => updateNode(node.id, { advanced: { ...(node.advanced!), latentUpscale: !node.advanced?.latentUpscale } })}
                          className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                            node.advanced?.latentUpscale ? 'bg-sky-500/25 text-sky-300' : 'bg-white/10 text-zinc-500'
                          }`}
                        >
                          {node.advanced?.latentUpscale ? '开启' : '关闭'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="text-[11.5px] text-zinc-300">镜头间自动清理显存</span>
                        <button
                          type="button"
                          onClick={() => updateNode(node.id, { advanced: { ...(node.advanced!), autoFreeVram: node.advanced?.autoFreeVram === false } })}
                          className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                            node.advanced?.autoFreeVram !== false ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-zinc-500'
                          }`}
                        >
                          {node.advanced?.autoFreeVram !== false ? '已启用' : '关闭'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Primary Generate / Live Clickable STOP Render Button */}
            {isBusy ? (
              <button
                type="button"
                onClick={handleStopRender}
                title="点击立即停止当前 ComfyUI 渲染并清空队列"
                className="group flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-rose-400/50 bg-rose-500/20 pl-3 pr-2 text-[12px] font-semibold text-rose-100 shadow-md transition-all hover:border-rose-400 hover:bg-rose-500 hover:text-white"
              >
                <span className="flex items-center gap-1 text-[11px] font-medium text-rose-200 group-hover:text-white whitespace-nowrap tabular-nums">
                  <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                  <span>
                    {node.status === 'running' ? taskPercent(matchingActiveJob,node.progress,node.indeterminate)+' · '+formatElapsedClock(elapsedSec) : '排队中'}
                  </span>
                </span>
                <span className="whitespace-nowrap">停止渲染</span>
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white group-hover:bg-white group-hover:text-rose-600">
                  <Square className="h-2.5 w-2.5 fill-current" />
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleGenerate}
                title={
                  isApiModel
                    ? `商业 API 并发执行（${queueConcurrency.apiRunning}/${queueConcurrency.apiMax} 并发 · 不占用本地显存 · 无需启动 ComfyUI）`
                    : comfy.connected
                      ? (tight?'当前空闲显存低于估算值，已加载模型可能复用。':'')+'等待 '+queueJobs.filter(j=>j.status==='queued').length+' 项 · '+(median?'同工作流与模式历史中位耗时 '+Math.round(median)+' 秒':'正在收集耗时数据')
                      : comfy.mode === 'cloud'
                        ? '云端 ComfyUI 未连通，点击重新检测或前往配置'
                        : '本地 ComfyUI 未启动，点击重新检测或启动 ComfyUI'
                }
                className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full pl-3 pr-2 text-[12px] font-semibold shadow-md transition-all ${
                  isApiModel
                    ? 'bg-amber-400 text-zinc-950 hover:bg-amber-300'
                    : comfy.connected
                      ? 'bg-zinc-100 text-zinc-950 hover:bg-white'
                      : 'border border-amber-400/50 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30'
                }`}
              >
                {isApiModel ? (
                  <>
                    <span className="flex items-center gap-1 text-[10.5px] font-medium text-zinc-800 whitespace-nowrap">
                      <Zap className="h-3 w-3 shrink-0" />
                      <span>{(activeModel as { protocol?: string }).protocol === 'tela' ? 'Tela · H3' : 'API · 可能计费'}</span>
                    </span>
                    <span className="whitespace-nowrap">
                      {(node.batchCount || 1) > 1 ? `并发×${node.batchCount}` : '生成'}
                    </span>
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-amber-300">
                      <ArrowUp className="h-3 w-3" />
                    </span>
                  </>
                ) : comfy.connected ? (
                  <>
                    <span className="flex items-center gap-1 text-[10.5px] font-medium text-zinc-600 whitespace-nowrap">
                      <Cpu className="h-3 w-3 shrink-0" /><span className={tight?"text-amber-700":""}>~{vramEstimate}G{median?" · "+Math.round(median)+"s":""}</span>
                    </span>
                    <span className="whitespace-nowrap">
                      {(node.batchCount || 1) > 1 ? `生成×${node.batchCount}` : '生成'}
                    </span>
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-white">
                      <ArrowUp className="h-3 w-3 stroke-[2.4]" />
                    </span>
                  </>
                ) : (
                  <>
                    <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                    <span className="whitespace-nowrap">未连 ComfyUI</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Optional API JSON Inspection Modal */}
      {graphPreviewJson && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm">
          <div className="flex max-h-[80vh] w-full max-w-[680px] flex-col rounded-2xl libtv-glass">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
              <span className="text-[13px] font-medium text-zinc-100">实时编译的 ComfyUI API Prompt JSON</span>
              <button type="button" onClick={() => setGraphPreviewJson(null)} className="text-zinc-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="overflow-auto p-4 text-[11px] leading-relaxed text-sky-200 select-text">{graphPreviewJson}</pre>
          </div>
        </div>
      )}
    </div>
  );
};
