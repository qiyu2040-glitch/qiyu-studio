import {Gallery} from './Gallery'
import { generationSettings, composeStudioPrompt } from '../data/presets';
import { WorkflowPicker } from './WorkflowPicker';
import { PlazaPreview } from './PlazaPreview';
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
} from 'lucide-react';
import type { CanvasNode, ImageGenMode, PresetSelection, VideoGenMode } from '../types/canvas';
import {
  VIDEO_PRESET_CATEGORIES,
  IMAGE_PRESET_CATEGORIES,
  VIDEO_MODEL_PRESETS,
  IMAGE_MODEL_PRESETS,
  PROMPT_TEMPLATES,
  resolvePresetPromptTokens,
  stripPresetTokenFromPrompt,
} from '../data/presets';
import { useStudioStore, setNodesSubmitting } from '../store/studioStore';
import { api } from '../services/api';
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
    return node.resolutionTier === '4K' ? '21.8' : node.resolutionTier === '2K' ? '14.2' : '11.8';
  }
  let base = 11.4;
  if (node.resolutionTier === '384P') base = 10.6;
  else if (node.resolutionTier === '480P') base = 12.1;
  else if (node.resolutionTier === '544P') base = 13.0;
  else if (node.resolutionTier === '768P') base = 14.9;
  else if (node.resolutionTier === '1080P') base = 21.5;
  if (node.modelPreset === 'h3-cinema-pro' || node.modelPreset === 'h3-fl2va-quality20') base += 0.4;
  if ((node.clipDuration || 5) >= 10) base += 0.7;
  if (node.videoMode === 'ref2va') base += 0.4;
  if (node.advanced?.latentUpscale) base += 0.6;
  return (node.resolutionTier === '1080P' ? Math.min(28.0, base) : Math.min(15.6, base)).toFixed(1);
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

  const matchingActiveJob = useMemo(
    () =>
      queueJobs.find(
        (j) =>
          (node.activeJobId && j.id === node.activeJobId) ||
          (j.nodeId === node.id && (j.status === 'running' || j.status === 'queued'))
      ) || null,
    [queueJobs, node.activeJobId, node.id]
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
  const categories = isVideo ? VIDEO_PRESET_CATEGORIES : IMAGE_PRESET_CATEGORIES;
  const builtinModelList = isVideo ? VIDEO_MODEL_PRESETS : IMAGE_MODEL_PRESETS;
  const customModelList = useMemo(
    () =>
      customWorkflows
        .filter((w) => w.kind === (isVideo ? 'video' : 'image'))
        .map((w) => ({
          id: w.presetId,
          label: w.label,
          tag: w.tag || '自定义',
          steps: w.defaultSteps || 20,
          desc: w.desc || `自定义 ComfyUI 工作流（${w.nodeCount} 节点）`,
          isCustom: true,
        })),
    [customWorkflows, isVideo]
  );
  const modelList = useMemo(
    () => [...builtinModelList.map((m) => ({ ...m, isCustom: false })), ...customModelList],
    [builtinModelList, customModelList]
  );
  const activeModel = modelList.find((m) => m.id === node.modelPreset) ||
    (node.modelPreset?.startsWith('custom:') ? {...modelList[0],id:node.modelPreset,label:'工作流缺失 · 请重新选择'} : modelList[0]);

  // Strictly preserve incoming edge connection order (never node creation order!)
  const upstreamNodes = useMemo(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const seen = new Set<string>();
    const ordered: CanvasNode[] = [];
    for (const e of edges) {
      if (e.targetId !== node.id || seen.has(e.sourceId)) continue;
      const src = nodeMap.get(e.sourceId);
      if (src) {
        seen.add(e.sourceId);
        const pin=node.fixedInputs?.[src.id];ordered.push(pin?{...src,mediaUrl:pin.url,lastFrameUrl:pin.frame}:src);
      }
    }
    return ordered;
  }, [edges, nodes, node.id,node.fixedInputs]);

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
    let picCounter = 0;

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
          badgeText: !up.mediaUrl ? '待出图' : undefined,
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
        const picIdx = ++picCounter;
        const incomingEdge = edges.find((e) => e.sourceId === up.id && e.targetId === node.id);
        refs.push({
          key: `up-${up.id}`,
          group: 'edge',
          edgeId: incomingEdge?.id,
          picIdx,
          picTag: `<Picture ${picIdx}>`,
          title: up.title,
          thumbUrl: up.lastFrameUrl || up.mediaUrl,
          isVideoThumb: !up.lastFrameUrl && Boolean(up.mediaUrl),
          badgeText: up.lastFrameUrl ? '尾帧' : '视频',
          sourceNodeId: up.id,
          onRemove: incomingEdge ? () => deleteEdge(incomingEdge.id) : undefined,
        });
      } else {
        others.push(up);
      }
    }

    const upVisCount = refs.length;
    const pinnedList = node.pinnedRefUrls || [];

    pinnedList.forEach((pin, idx) => {
      const picIdx = ++picCounter;
      refs.push({
        key: `pin-${pin.url}-${idx}`,
        group: 'pin',
        pinIndex: idx,
        picIdx,
        picTag: `<Picture ${picIdx}>`,
        title: pin.label,
        thumbUrl: pin.url,
        badgeText: pin.role === 'first' ? '首帧' : pin.role === 'last' ? '尾帧' : undefined,
        onRemove: () =>
          updateNode(node.id, {
            pinnedRefUrls: pinnedList.filter((_, i) => i !== idx),
          }),
      });
    });

    return { visualRefs: refs, otherUpstream: others, upstreamVisualCount: upVisCount };
  }, [upstreamNodes, edges, node.id, node.pinnedRefUrls, deleteEdge, updateNode]);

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
      const nextIdx = upstreamVisualCount + 1;
      const thumbUrl =
        target.kind === 'director'
          ? target.directorData?.snapshotUrl
          : target.lastFrameUrl || target.mediaUrl;
      insertTagAtCursor(`<Picture ${nextIdx}>`, target.title, {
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
    const nextIdx = visualRefs.length + 1;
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
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.uploadFile(file);
      const existing = node.pinnedRefUrls || [];
      const role = node.videoMode === 'flf2v' && existing.length === 1 ? 'last' : node.videoMode === 'ref2va' ? 'ref' : 'first';
      updateNode(node.id, {
        pinnedRefUrls: [...existing, { label: file.name.slice(0, 14), url: res.asset.url, role }],
      });
      pushToast(`已附加参考素材「${file.name}」`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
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
        nativeAudio:node.nativeAudio!==false,aspect:node.aspect,referenceCount:visualRefs.length,
        presets:node.presets as Record<string,string|undefined>,duration:node.clipDuration||5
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

    const combinedPrompt = composeStudioPrompt(node,textParts);

    // Source media for upscale modes (current node media, upstream media, or pinned uploaded file)
    let sourceMediaUrl: string | undefined = node.mediaUrl || undefined;
    if (!sourceMediaUrl) {
      const upMatch = upstreamNodes.find((u) => (isVideo ? u.kind === 'video' : u.kind === 'image') && u.mediaUrl);
      sourceMediaUrl = upMatch?.mediaUrl || firstFrameUrl || refImageUrls[0];
    }

    if(!isVideo && node.imageMode?.startsWith('upscale_')){
      sourceMediaUrl=upstreamNodes.find(n=>n.kind==='image'&&n.mediaUrl)?.mediaUrl || refImageUrls[0] || node.sourceMediaUrl || node.mediaUrl || undefined;
    }
    return {
      nodeId: node.id,
      projectName: useStudioStore.getState().projectName,
      kind: isVideo ? 'video' : 'image',
      title: node.title,
      prompt: combinedPrompt,
      refVideoUrl:upstreamNodes.find(n=>n.kind==='video'&&n.mediaUrl)?.mediaUrl,
      mode: isVideo ? node.videoMode || 't2v' : node.imageMode || 't2i',
      ...generationSettings(node,activeModel.id,activeModel.steps),
      sourceMediaUrl,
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
    if(node.lockedGeneration)return pushToast('生成已锁定，请在创作台解锁','info');
    // Always run live pre-flight ComfyUI reachability check before spawning cards or enqueueing
    const ready = await ensureComfyConnected();
    if (!ready) return;

    const basePayload = collectGenPayload();
    const batchCount = !isVideo&&isUpscaleMode ? 1 : Math.max(1, Math.min(4, Number(node.batchCount || 1)));
    if(isUpscaleMode&&!basePayload.sourceMediaUrl){pushToast('请先连入或上传超分源素材','error');return}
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
          clipDuration: node.clipDuration,
          nativeAudio: node.nativeAudio,
          batchCount: 1,
          presets: node.presets ? { ...node.presets } : undefined,
          pinnedRefUrls: node.pinnedRefUrls ? [...node.pinnedRefUrls] : undefined,
          depthMapUrl: node.depthMapUrl,
          controlImageUrl: node.controlImageUrl,
          advanced: node.advanced ? { ...node.advanced, seed: itemSeed, seedLocked: false } : undefined,
          status: 'queued',
          progress: 5,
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
    setNodesSubmitting(targetIds, true);
    try {
      updateNode(node.id, {
        status: 'queued',
        progress: 5,
        statusMessage: batchCount > 1 ? `排队抽卡 #1/${batchCount}…` : '正在加入本地渲染队列…',
        activeJobId: null,
      });

      const items = targets.map((t, i) => ({
        ...basePayload,
        nodeId: t.nodeId,
        title: t.title,
        seed: t.seed,
        // Keep model warm in RTX 4080S VRAM across #1..#(N-1), then flush cleanly on final card #N!
        autoFreeVram: i === targets.length - 1 ? basePayload.autoFreeVram : false,
      }));

      if (items.length > 1) {
        const res = await api.generateBatch(items);
        for (const j of res.jobs || []) {
          if (j?.nodeId && j?.id) {
            updateNode(j.nodeId, { activeJobId: j.id });
          }
        }
      } else {
        const res = await api.generate(items[0]);
        if (res.job?.id) {
          updateNode(node.id, { activeJobId: res.job.id });
        }
      }

      setNodesSubmitting(targetIds, false);
      useStudioStore.getState().refreshQueue();

      const liveComfy = useStudioStore.getState().comfy;
      pushToast(
        batchCount > 1
          ? `已提交 ${batchCount}${unitLabel}批量抽卡队列（自动铺开卡片，共用显存热缓存加速生成）`
          : isVideo && basePayload.resolution === '768P' && (basePayload.duration || 5) >= 10
            ? `已提交 768P × ${basePayload.duration}s 渲染；长镜头可先用 384P 小样确认构图与动作`
            : `已提交至${liveComfy.mode === 'cloud' ? '云端' : '本地'} ComfyUI (${liveComfy.baseUrl}) 队列`,
        'success'
      );
    } catch (err) {
      setNodesSubmitting(targetIds, false);
      const errMsg = (err as Error).message;
      for (const tid of targetIds) {
        updateNode(tid, { status: 'failed', progress: 0, statusMessage: errMsg, activeJobId: null });
      }
      pushToast(errMsg, 'error');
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

  const leftSafe = activeSidebarTab ? 392 : 74;
  const maxConsoleW = Math.max(520, viewport.w - leftSafe - 24);
  const consoleWidth = Math.min(expanded ? 800 : 768, maxConsoleW);
  const autoLeft = Math.max(leftSafe, Math.min(screenX - consoleWidth / 2, viewport.w - consoleWidth - 20));
  const autoTop = expanded
    ? Math.max(60, viewport.h / 2 - 220)
    : Math.max(60, Math.min(screenBottomY + 14, viewport.h - 280));

  // Manual dragged position strictly takes higher priority than auto-follow, while remaining safely clamped inside viewport
  const clampedLeft = manualPos
    ? Math.max(16, Math.min(manualPos.left, viewport.w - consoleWidth - 16))
    : autoLeft;
  const clampedTop = manualPos
    ? Math.max(56, Math.min(manualPos.top, viewport.h - 140))
    : autoTop;

  // Smart popover vertical direction: if user drags console near the top of the screen, flip popups downward so nothing clips off-screen
  const topPopDir = clampedTop < 320 ? 'top-[calc(100%+8px)]' : 'bottom-[calc(100%+8px)]';
  const bottomPopDir = clampedTop < 180 ? 'top-[calc(100%+8px)]' : 'bottom-[calc(100%+8px)]';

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
    flf2v: '首尾帧',
    ref2va: '多图参考 Ref2VA',
    controlnet_union: 'ControlNet 2.0 控骨',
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
  const isUpscaleMode = activeMode === 'upscale_relayvsr' || activeMode === 'upscale_seedvr2' || activeMode === 'upscale_kandinsky';
  const isBusy = node.status === 'running' || node.status === 'queued';

  const vramEstimate = estimateLocalVram(node);
  const historyTimes=queueJobs.filter(j=>j.modelPreset===activeModel.id&&j.renderMode===(isVideo?node.videoMode||'t2v':node.imageMode||'t2i')&&j.status==='completed'&&j.elapsedSec).map(j=>j.elapsedSec!).sort((a,b)=>a-b)
  const median=historyTimes[Math.floor(historyTimes.length/2)]
  const tight=comfy.mode!=='cloud'&&hardware?.gpu.vramTotalMB&&hardware.gpu.vramFreeMB<Number(vramEstimate)*1024;

  const alignedFrames = alignFramesLocal(node.clipDuration || 5);

  return (
    <div
      ref={consoleRef}
      style={{ left: clampedLeft, top: clampedTop, width: consoleWidth }}
      className={`fixed z-[39] flex flex-col gap-2 ${isDragging ? 'select-none' : 'transition-[left,top,width] duration-150'}`}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <input ref={fileInputRef} type="file" accept="image/*,video/*,audio/*" className="hidden" onChange={handleUploadRef} />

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
          className={`flex items-center justify-between border-b border-white/[0.06] px-2.5 py-2 text-[11.5px] text-zinc-400 ${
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
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-zinc-300 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" /> 上传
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
          <div className="flex items-center gap-1">
            <button
              type="button"
              title="注入 MiniMax H3 官方三段式正向分镜语法"
              onClick={() => {
                const snippet = `integrated_multimodal_description:\n[Shot 1] 35mm live-action cinema shot, sharp focus on faces and natural lighting. Camera tracks smoothly laterally.\n[Shot 2] At 00:02.500, the camera cuts to a tight eye-level medium close-up capturing crisp expressions and motion.\noverall_soundscape: Natural spatial ambience, footsteps, and crisp tactile Foley.\nnon_diegetic_music: N/A`;
                updateNode(node.id, { prompt: node.prompt ? `${node.prompt}\n\n${snippet}` : snippet });
                pushToast('已注入 MiniMax H3 官方三段式正向语法', 'info');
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
                          +图{ref.picIdx}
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

        {/* Layer 2C: Rich Inline-Chip Prompt Editor + Grouped Visual @ Mention Popover */}
        <div className="relative px-3.5 py-2.5" data-prompt-editor="true">
          {!isVideo&&isUpscaleMode&&<div className="mb-2 flex items-center gap-2 text-xs text-zinc-300">
            <span>放大倍率</span>{([2,4] as const).map(sc=><button key={sc} className={(node.advanced?.upscaleScale||2)===sc?'rounded bg-sky-500/25 px-3 py-1 text-sky-200':'px-3 py-1'} onClick={()=>updateNode(node.id,{advanced:{...node.advanced!,upscaleScale:sc}})}>{sc}×</button>)}
            <span className="truncate">{upstreamNodes.find(n=>n.kind==='image'&&n.mediaUrl)?.title||'当前素材'}</span>
          </div>}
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
            <Gallery node={node} count={visualRefs.length} insert={(text,ref)=>insertTagAtCursor(text,undefined,ref?{thumbOverride:ref}:undefined)}/>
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
                    .filter((r) => r.title.toLowerCase().includes(q) || `图片 ${r.picIdx}`.includes(q) || `图${r.picIdx}`.includes(q))
                    .map((r) => ({
                      key: `m-ref-${r.key}`,
                      label: r.title,
                      sub: `已引用 · 图片 ${r.picIdx}`,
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
                              <span className="shrink-0 text-[10px] text-zinc-500">图{ref.picIdx}</span>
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
        <div className="flex flex-nowrap items-center justify-between gap-2 border-t border-white/[0.06] bg-black/20 px-3 py-2 rounded-b-[18px]">
          {/* Left: Model Dropdown + Mode Dropdown + Aggregated Param Capsule */}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Model selector */}
            <div hidden={!isVideo&&isUpscaleMode} className="relative" data-console-pop="model">
              <button
                type="button"
                onClick={() => toggleMenu('model')}
                className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 text-[12px] text-zinc-100 hover:bg-white/[0.09]"
              >
                <span className="h-2 w-2 rounded-full bg-sky-400 shrink-0" />
                <span className="max-w-[186px] truncate">{activeModel.label}</span>{node.modelPreset?.startsWith("custom:")&&<span title="尺寸、时长、音轨及提示词以工作流实际映射为准，右键检查和绑定" className="text-[10px] text-sky-300">右键查映射</span>}
                <ChevronDown className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
              </button>
              {openMenu === 'model' && (
                <WorkflowPicker key={node.id} video={isVideo} items={modelList} active={activeModel.id} direction={bottomPopDir} node={node} spec={collectGenPayload}
                  manage={()=>{
                    setOpenMenu(null);
                    if (activeSidebarTab !== 'workflows') setSidebarTab('workflows');
                  }}
                  pick={(m,values)=>{
                    useStudioStore.getState().pushHistory();
                    const hq=isVideo && (m.id==='h3-cinema-pro'||m.id==='h3-fl2va-quality20');
                    updateNode(node.id,{
                      modelPreset:m.id,
                      videoMode:!m.isCustom&&isVideo&&m.id.includes('ref2va')?'ref2va':node.videoMode,
                      advanced:{...node.advanced!,steps:activeModel.id===m.id?node.advanced?.steps||m.steps:m.steps,
                        ...(values?{experiment:undefined,workflowValues:{...node.advanced?.workflowValues,[m.id]:values}}:{}),
                        ...(!m.isCustom&&activeModel.id!==m.id?{cfg:m.id.startsWith('moss')?3:1}:{}),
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
                <span>{isVideo ? videoModeLabels[node.videoMode || 't2v'] : imageModeLabels[node.imageMode || 't2i']}</span>
                <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
              </button>
              {openMenu === 'mode' && (
                <div className={`absolute ${bottomPopDir} left-0 z-50 w-[180px] rounded-[14px] libtv-glass p-1.5 text-[12px]`}>
                  {isVideo
                    ? (Object.entries(videoModeLabels) as Array<[VideoGenMode, string]>).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => {
                            updateNode(node.id, {
                              videoMode: k,
                              modelPreset:
                                k === 'ref2va' &&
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
                          {k === 'ref2va' && <span className="text-[10px] text-sky-300">多图</span>}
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
            <div hidden={!isVideo&&isUpscaleMode} className="relative" data-console-pop="params">
              <button
                type="button"
                onClick={() => toggleMenu('params')}
                className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.09]"
              >
                <span>{node.aspect || '16:9'}</span>
                <span className="text-zinc-600">·</span>
                <span>{node.resolutionTier || (isVideo ? '544P' : '1K')}</span>
                {isVideo && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span>{node.clipDuration || 5}s</span>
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
                <div className={`absolute ${bottomPopDir} left-0 z-50 w-[300px] rounded-[16px] libtv-glass p-3.5 text-[12px] space-y-3`}>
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
                      {(isVideo ? (['384P', '480P', '544P', '768P', '1080P'] as const) : (['384P', '1K', '2K', '4K'] as const)).map((tier) => (
                        <button
                          key={tier}
                          type="button"
                          onClick={() => updateNode(node.id, { resolutionTier: tier })}
                          className={`rounded-lg py-1 text-[11px] ${
                            (node.resolutionTier || (isVideo ? '544P' : '1K')) === tier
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
                        <span>单镜头时长 (1–15s 自由调节)</span>
                        <span className="text-zinc-300 tabular-nums">{alignedFrames} 帧 / 24fps</span>
                      </div>

                      {/* 1–15s Interactive Slider + Stepper & Direct Numeric Input */}
                      <div className="mb-2 flex items-center gap-2">
                        <input
                          type="range"
                          min={1}
                          max={15}
                          step={1}
                          value={Math.max(1, Math.min(15, Math.round(node.clipDuration || 5)))}
                          onChange={(e) => updateNode(node.id, { clipDuration: Math.max(1, Math.min(15, Number(e.target.value))) })}
                          className="h-1.5 flex-1 cursor-pointer accent-sky-400"
                        />
                        <div className="flex shrink-0 items-center rounded-lg border border-white/[0.1] bg-black/40">
                          <button
                            type="button"
                            onClick={() => updateNode(node.id, { clipDuration: Math.max(1, Math.round((node.clipDuration || 5) - 1)) })}
                            className="px-1.5 py-0.5 text-[12px] text-zinc-300 hover:text-white"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={15}
                            step={1}
                            value={Math.max(1, Math.min(15, Math.round(node.clipDuration || 5)))}
                            onChange={(e) => {
                              const v = Math.round(Number(e.target.value));
                              if (Number.isFinite(v)) {
                                updateNode(node.id, { clipDuration: Math.max(1, Math.min(15, v)) });
                              }
                            }}
                            className="w-8 bg-transparent py-0.5 text-center font-mono text-[11.5px] text-sky-200 outline-none select-text [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          />
                          <span className="pr-1 text-[10.5px] text-zinc-400">s</span>
                          <button
                            type="button"
                            onClick={() => updateNode(node.id, { clipDuration: Math.min(15, Math.round((node.clipDuration || 5) + 1)) })}
                            className="px-1.5 py-0.5 text-[12px] text-zinc-300 hover:text-white"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      {/* Quick-Jump Common Presets */}
                      <div className="grid grid-cols-6 gap-1">
                        {[1, 3, 5, 8, 10, 15].map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => updateNode(node.id, { clipDuration: sec })}
                            className={`rounded-lg py-1 text-[10.5px] transition-colors ${
                              Math.round(node.clipDuration || 5) === sec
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
                      <span className="text-zinc-300">原生 32kHz 立体声音频</span>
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

          <button onClick={()=>window.dispatchEvent(new CustomEvent('desk',{detail:'节点'}))} title="版本、锁定、参数预设和测试" className="shrink-0 rounded-xl bg-white/5 px-2 py-2 text-xs text-zinc-300 hover:text-sky-300">{node.lockedGeneration?'生成锁':node.lockedContent?'内容锁':node.versions?.length?'V · '+node.versions.length:'版本'}</button>
          {/* Right: Magic Polish + Translate + Advanced Settings + Generate Button */}
          <div className="flex shrink-0 items-center gap-1.5">
            {(polishing || translating) && <button type="button" className="whitespace-nowrap text-xs text-sky-300" onClick={() => refine(translating)}>{translating ? "翻译" : "润色"} {elapsed}s · 取消</button>}
            <button
              type="button"
              onClick={()=>refine(false)}
              disabled={translating}
              title={polishing ? '正在润色提示词…（再次点击可取消）' : '提示词魔法润色（按当前模型、画幅和生成模式优化，支持离线规则及大模型 API）'}
              className={`flex h-8 w-8 items-center justify-center rounded-xl border transition-colors ${
                polishing
                  ? 'border-sky-400/45 bg-sky-500/15 text-sky-300'
                  : 'border-white/[0.07] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1] hover:text-sky-300'
              }`}
            >
              {polishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={()=>refine(true)}
              disabled={polishing}
              title={translating ? '正在翻译提示词…（再次点击可取消）' : '中英双语提示词互译（需配置大模型 API 或本机 Ollama）'}
              className={`flex h-8 w-8 items-center justify-center rounded-xl border transition-colors ${
                translating
                  ? 'border-sky-400/45 bg-sky-500/15 text-sky-300'
                  : 'border-white/[0.07] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1] hover:text-white'
              }`}
            >
              {translating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}
            </button>

            {/* Advanced Settings */}
            <div className="relative" data-console-pop="advanced">
              <button
                type="button"
                onClick={() => toggleMenu('advanced')}
                title="高级参数（步数 / Seed / LoRA权重 / 3D超分 / 防OOM显存清理）"
                className={`flex h-8 w-8 items-center justify-center rounded-xl border transition-colors ${
                  openMenu === 'advanced'
                    ? 'border-sky-400/50 bg-sky-500/20 text-sky-300'
                    : 'border-white/[0.07] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1] hover:text-white'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>

              {openMenu === 'advanced' && (
                <div className={`absolute ${bottomPopDir} right-0 z-50 w-[310px] rounded-[16px] libtv-glass p-3.5 text-[12px] space-y-3`}>
                  <div className="flex items-center justify-between text-[11.5px] font-medium text-zinc-200">
                    <span>高级采样与显存策略</span>
                    <span className="text-[10.5px] text-sky-400">
                      {comfy.mode === 'cloud' && comfy.remoteGpu
                        ? `${comfy.remoteGpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')} ${Math.round(comfy.remoteGpu.vramTotalMB / 1024)}G`
                        : hardware?.gpu?.name && !/unknown/i.test(hardware.gpu.name)
                          ? `${hardware.gpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')} ${Math.round(hardware.gpu.vramTotalMB / 1024)}G`
                          : '当前显卡'}
                    </span>
                  </div>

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
                        <>
                          <label className="block">
                            <span className="text-[10.5px] text-zinc-400">MOSS 风格 / 控制 LoRA（本机已探测）</span>
                            <select
                              value={node.advanced?.loraName || ''}
                              onChange={(e) => updateNode(node.id, { advanced: { ...(node.advanced!), loraName: e.target.value } })}
                              className="mt-1 w-full rounded-lg bg-[#252528] px-2 py-1.5 text-[11px] text-zinc-100 outline-none"
                            >
                              <option value="">不使用 LoRA（原生 SFT）</option>
                              <option value="MOSS-IMAGE\KOOK-MOSS-SFT-观澜.safetensors">KOOK-MOSS-SFT-观澜 (0.14G)</option>
                              <option value="moss_image_color_depth_control.safetensors">MOSS Color/Depth Control (0.29G)</option>
                            </select>
                          </label>
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] text-zinc-400">CFG 引导强度: {(node.advanced?.cfg ?? 3.0).toFixed(1)}</span>
                            <input
                              type="range"
                              min={1.0}
                              max={7.0}
                              step={0.5}
                              value={node.advanced?.cfg ?? 3.0}
                              onChange={(e) => updateNode(node.id, { advanced: { ...(node.advanced!), cfg: Number(e.target.value) } })}
                              className="w-36 accent-sky-400"
                            />
                          </div>
                        </>
                      )}
                      <div className="rounded-xl bg-white/[0.04] px-2.5 py-2 text-[11px] text-zinc-400">
                        {activeModel.id === 'h3-image-int8'
                          ? 'MiniMax H3 Image 同时支持文生图 (T2I) 与多图参考图生图 (<Picture 1..N>)'
                          : 'MOSS Image 支持超快中文文生图 (T2I) 与潜空间图生图重绘 (I2I)'}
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
                        <span className="text-[11.5px] text-zinc-300">镜头间自动清理显存 (防OOM)</span>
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
                  {isUpscaleMode && (
                    <div className="space-y-2.5 border-t border-white/[0.07] pt-2.5">
                      <div className="flex items-center justify-between text-[11.5px] font-medium text-sky-300">
                        <span>{activeMode === 'upscale_seedvr2' ? 'SeedVR2 3B INT8 放大参数' : 'Kandinsky SR 2.0 放大参数'}</span>
                        <span>{node.advanced?.upscaleScale || 2}x</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-zinc-400">放大倍率</span>
                        <div className="flex gap-1.5">
                          {([2, 4] as const).map((sc) => (
                            <button
                              key={sc}
                              type="button"
                              onClick={() => updateNode(node.id, { advanced: { ...(node.advanced!), upscaleScale: sc } })}
                              className={`rounded-lg px-3 py-1 text-[11px] ${
                                (node.advanced?.upscaleScale || 2) === sc ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50' : 'bg-white/[0.06] text-zinc-300'
                              }`}
                            >
                              {sc}x 超清
                            </button>
                          ))}
                        </div>
                      </div>
                      {activeMode === 'upscale_kandinsky' && !isVideo && (
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-zinc-400">细节创造力 (0-8): {node.advanced?.kandinskyCreativity ?? 4}</span>
                          <input
                            type="range"
                            min={0}
                            max={8}
                            step={1}
                            value={node.advanced?.kandinskyCreativity ?? 4}
                            onChange={(e) => updateNode(node.id, { advanced: { ...(node.advanced!), kandinskyCreativity: Number(e.target.value) } })}
                            className="w-32 accent-sky-400"
                          />
                        </div>
                      )}
                      {activeMode === 'upscale_seedvr2' && (
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-zinc-400">色彩校正</span>
                          <select
                            value={node.advanced?.seedvrColorCorrection || 'none'}
                            onChange={(e) => updateNode(node.id, { advanced: { ...(node.advanced!), seedvrColorCorrection: e.target.value as 'none' | 'lab' | 'adain' | 'wavelet' } })}
                            className="rounded-lg bg-[#252528] px-2 py-1 text-[11px] text-zinc-100 outline-none"
                          >
                            <option value="none">原色保持 (none)</option>
                            <option value="lab">CIELAB 色彩对齐 (lab)</option>
                            <option value="adain">AdaIN 色彩对齐</option>
                            <option value="wavelet">Wavelet 小波校色</option>
                          </select>
                        </div>
                      )}
                    </div>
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
                    {node.progress || 0}%
                    {node.status === 'running' ? ` · ${formatElapsedClock(elapsedSec)}` : ' · 排队中'}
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
                  comfy.connected
                    ? (tight?'当前空闲显存低于估算值，已加载模型可能复用。':'')+'等待 '+queueJobs.filter(j=>j.status==='queued').length+' 项 · '+(median?'同工作流与模式历史中位耗时 '+Math.round(median)+' 秒':'正在收集耗时数据')
                    : comfy.mode === 'cloud'
                      ? '云端 ComfyUI 未连通，点击重新检测或前往配置'
                      : '本地 ComfyUI 未启动，点击重新检测或启动 ComfyUI'
                }
                className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full pl-3 pr-2 text-[12px] font-semibold shadow-md transition-all ${
                  comfy.connected
                    ? 'bg-zinc-100 text-zinc-950 hover:bg-white'
                    : 'border border-amber-400/50 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30'
                }`}
              >
                {comfy.connected ? (
                  <>
                    <span className="flex items-center gap-1 text-[10.5px] font-medium text-zinc-600 whitespace-nowrap">
                      <Cpu className="h-3 w-3 shrink-0" /><span className={tight?"text-amber-700":""}>~{vramEstimate}G{median?" · "+Math.round(median)+"s":""}</span>
                    </span>
                    <span className="whitespace-nowrap">
                      {isUpscaleMode ? '开始超分' : (node.batchCount || 1) > 1 ? `生成×${node.batchCount}` : '生成'}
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
