import {taskPercent} from './RenderDetails';
import {Gallery} from './Gallery'
import {PreviewTile} from './PreviewTile'
import {Shortcuts} from './Shortcuts';
import {DownloadHistory} from './DownloadHistory';
import {useAssetFilters} from './AssetParameters'
import {RecipeActions} from './LocalStudio';
import { ProjectMenu } from './ProjectMenu';
import { Contributors } from './Contributors';
import { GitHubStar } from './GitHubStar';
import { captions, PlazaPreview } from './PlazaPreview';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Layers,
  Shapes,
  FolderClosed,
  Share2,
  Grid,
  Clapperboard,
  Search,
  PanelLeftClose,
  ArrowUpRight,
  Plus,
  Play,
  Image as ImageIcon,
  Type,
  FileText,
  AudioLines,
  Scissors,
  Sparkles,
  Wand2,
  Cpu,
  Upload,
  Star,
  Trash2,
  Copy,
  ChevronRight,
  Keyboard,
  HelpCircle,
  Save,
  Film,
  Zap,
  Sliders,
  SlidersHorizontal,
  Camera,
  UserPlus,
  ScrollText,
  MoreHorizontal,
  Maximize2,
  Minimize2,
  Undo2,
  Redo2,
  ListChecks,
  Download,
  FolderUp,
  Crop,
  Mic,
  Archive,
  X,
  Workflow,
  Cloud,
  Activity,
  Eraser,
  ChevronDown,
  Loader2,
  Clock,
  RotateCcw,
  FolderOpen,
  Settings,
} from 'lucide-react';
import { useStudioStore, findOpenCanvasSpot, requireSavedProject, reloadChangedProject, type SidebarTab } from '../store/studioStore';
import { openHub } from '../services/workflowHub';
import type { AssetItem, CacheSettings, CanvasNode, NodeKind } from '../types/canvas';
import { VIDEO_PRESET_CATEGORIES, stripPresetTokenFromPrompt } from '../data/presets';
import { NewBadge } from './NewBadge';
import type { SettingsModalTab } from './SettingsModal';
const CustomWorkflowsDrawer = React.lazy(() => import('./CustomWorkflowsDrawer').then(({ CustomWorkflowsDrawer }) => ({ default: CustomWorkflowsDrawer })));
const CloudComputeDrawer = React.lazy(() => import('./CloudComputeDrawer').then(({ CloudComputeDrawer }) => ({ default: CloudComputeDrawer })));
const MediaApiDrawer = React.lazy(() => import('./MediaApiDrawer').then(({ MediaApiDrawer }) => ({ default: MediaApiDrawer })));
const SettingsModal = React.lazy(() => import('./SettingsModal').then(({ SettingsModal }) => ({ default: SettingsModal })));
import { FolderPickerModal } from './FolderPickerModal';
import { api } from '../services/api';

interface Props {
  home?: boolean;
  onTriggerUpload: () => void;
}

const NODE_ICON_MAP: Record<NodeKind, React.ComponentType<{ className?: string }>> = {
  video: Play,
  image: ImageIcon,
  text: Type,
  script: FileText,
  script_legacy: FileText,
  director: Clapperboard,
  editor: Scissors,
  audio: AudioLines,
  skill: ScrollText,
  lora: Sliders,
};

/**
 * Exact LibTV Left Vertical Navigation Rail + Slide-out Glass Drawer + Minimal Top Project Header
 * Faithfully implements all 6 sections shown in the user's LibTV reference screen recording:
 *   1. 节点列表  2. 素材广场 (角色/风格/配色/构图/节奏/相机/我的Skill)  3. 资产库 (生成历史/我保存的/画布上的)
 *   4. 添加节点  5. 全部功能 (SeedVR2 / Kandinsky SR / FFmpeg / H3 / MOSS / 3D骨骼导演台)  6. 剪辑器
 */
export const LeftSidebar: React.FC<Props> = ({ onTriggerUpload, home }) => {
  const assetProjectId=useStudioStore(s=>s.projectId);
  const projectName = useStudioStore((s) => s.projectName);
  const setProjectName = useStudioStore((s) => s.setProjectName);
  const [editingCanvas,editCanvas]=useState('');
  const [batch,setBatch]=useState<string[]|null>(null);
  const canvases = useStudioStore((s) => s.canvases);
  const activeCanvasId = useStudioStore((s) => s.activeCanvasId);
  const switchCanvas = useStudioStore((s) => s.switchCanvas);
  const createCanvas = useStudioStore((s) => s.createCanvas);
  const deleteCanvas = useStudioStore((s) => s.deleteCanvas);
  const historyPast = useStudioStore((s) => s.historyPast);
  const historyFuture = useStudioStore((s) => s.historyFuture);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const saveStatus = useStudioStore((s) => s.saveStatus);
  const queueJobs = useStudioStore((s) => s.queueJobs);
  const queueDrawerOpen = useStudioStore((s) => s.queueDrawerOpen);
  const setQueueDrawerOpen = useStudioStore((s) => s.setQueueDrawerOpen);
  const openVideoToolsModal = useStudioStore((s) => s.openVideoToolsModal);
  const nodes = useStudioStore((s) => s.nodes);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const assets = useStudioStore((s) => s.assets);
  const [removedCast,setRemovedCast]=useState<ReturnType<typeof useStudioStore.getState>['characters']>([])
  const [restoring,setRestoring]=useState(false)
  const [characterMenu,openCharacterMenu]=useState<{id:string;name:string;x:number;y:number}|null>(null)
  useEffect(()=>{
    if(!characterMenu)return
    const dismiss=(e:PointerEvent)=>{if(!(e.target as Element)?.closest('[data-character-menu]'))openCharacterMenu(null)}
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')openCharacterMenu(null)}
    window.addEventListener('pointerdown',dismiss,true);window.addEventListener('keydown',escape)
    return ()=>{window.removeEventListener('pointerdown',dismiss,true);window.removeEventListener('keydown',escape)}
  },[characterMenu])
  const characters = useStudioStore((s) => s.characters);
  const skills = useStudioStore((s) => s.skills);
  const promptSkills = useStudioStore((s) => s.promptSkills);
  const comfy = useStudioStore((s) => s.comfy);
  const hardware = useStudioStore((s) => s.hardware);
  const activeSidebarTab = useStudioStore((s) => s.activeSidebarTab);
  const sidebarExpanded = useStudioStore((s) => s.sidebarExpanded);
  const editorDockOpen = useStudioStore((s) => s.editorDockOpen);
  const panX = useStudioStore((s) => s.panX);
  const panY = useStudioStore((s) => s.panY);
  const zoom = useStudioStore((s) => s.zoom);

  const setSidebarTab = useStudioStore((s) => s.setSidebarTab);
  const setSidebarExpanded = useStudioStore((s) => s.setSidebarExpanded);
  const setEditorDockOpen = useStudioStore((s) => s.setEditorDockOpen);
  const attachAssetToAgent = useStudioStore((s) => s.attachAssetToAgent);
  const focusNode = useStudioStore((s) => s.focusNode);
  const addNode = useStudioStore((s) => s.addNode);
  const addEdge = useStudioStore((s) => s.addEdge);
  const updateNode = useStudioStore((s) => s.updateNode);
  const duplicateNodes = useStudioStore((s) => s.duplicateNodes);
  const deleteNodeById = useStudioStore((s) => s.deleteNodeById);
  const setExpandedPanelNode = useStudioStore((s) => s.setExpandedPanelNode);
  const setHardwareModalOpen = useStudioStore((s) => s.setHardwareModalOpen);
  const openAssetModal = useStudioStore((s) => s.openAssetModal);
  const instantiateSkill = useStudioStore((s) => s.instantiateSkill);
  const refreshSkills = useStudioStore((s) => s.refreshSkills);
  const refreshPromptSkills = useStudioStore((s) => s.refreshPromptSkills);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
  const refreshHardware = useStudioStore((s) => s.refreshHardware);
  const saveToServer = useStudioStore((s) => s.saveToServer);
  const autosaveSettings = useStudioStore((s) => s.autosaveSettings);
  const autosaveSnapshots = useStudioStore((s) => s.autosaveSnapshots);
  const autosavesDir = useStudioStore((s) => s.autosavesDir);
  const refreshAutosave = useStudioStore((s) => s.refreshAutosave);
  const updateAutosaveSettings = useStudioStore((s) => s.updateAutosaveSettings);
  const triggerAutosaveSnapshot = useStudioStore((s) => s.triggerAutosaveSnapshot);
  const restoreAutosaveSnapshot = useStudioStore((s) => s.restoreAutosaveSnapshot);
  const deleteAutosaveSnapshot = useStudioStore((s) => s.deleteAutosaveSnapshot);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [cacheSettings, setCacheSettings] = useState<CacheSettings>({
    autoClearAfterVideo: true,
    unloadModelsOnClear: false,
  });
  const [cacheMenuOpen, setCacheMenuOpen] = useState(false);
  const [autosaveMenuOpen, setAutosaveMenuOpen] = useState(false);
  const [autosaveDirDraft, setAutosaveDirDraft] = useState('');
  useEffect(()=>{
    const open=(e:Event)=>{setSettingsTab((e as CustomEvent).detail==='general'?'autosave':'engine');setSettingsOpen(true)};
    window.addEventListener('studio-api-settings',open);
    return ()=>window.removeEventListener('studio-api-settings',open);
  },[]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsModalTab>('autosave');
  const [folderPicker, setFolderPicker] = useState<{
    open: boolean;
    initialDir: string;
    onPicked: (dir: string) => void;
  } | null>(null);
  const [clearingCache, setClearingCache] = useState(false);

  useEffect(() => {
    setAutosaveDirDraft(autosavesDir || autosaveSettings.customDir || '');
  }, [autosavesDir, autosaveSettings.customDir]);

  useEffect(() => {
    api.getCacheSettings().then((r) => {
      if (r?.settings) setCacheSettings(r.settings);
    }).catch(() => {});
  }, []);

  // Poll real-time local CPU / RAM / GPU telemetry every 4s while tab is visible
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        refreshHardware().catch(() => {});
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [refreshHardware]);

  useEffect(() => {
    if (!cacheMenuOpen && !autosaveMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (cacheMenuOpen && !target?.closest('[data-cache-menu]')) {
        setCacheMenuOpen(false);
      }
      if (autosaveMenuOpen && !target?.closest('[data-autosave-menu]') && !target?.closest('[data-folder-picker]')) {
        setAutosaveMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCacheMenuOpen(false);
        setAutosaveMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [cacheMenuOpen, autosaveMenuOpen]);

  const handleManualClearCache = async (forceUnloadModels?: boolean) => {
    setClearingCache(true);
    try {
      const unload = forceUnloadModels !== undefined ? forceUnloadModels : cacheSettings.unloadModelsOnClear;
      const res = await api.freeVram(unload);
      if (res.comfy) {
        useStudioStore.setState({ comfy: res.comfy });
      }
      await refreshHardware();
      const freeGB = res.vramFreeMB ? (res.vramFreeMB / 1024).toFixed(1) : null;
      const freedGB = res.freedMB && res.freedMB >= 50 ? (res.freedMB / 1024).toFixed(2) : null;
      pushToast(
        `${unload ? '已请求清理显存与模型缓存' : '已请求清理显存临时缓存'}${freedGB ? `（占用减少 ${freedGB} GB` : ''}${freeGB ? `${freedGB ? ' · ' : '（'}当前可用 ${freeGB} GB）` : freedGB ? '）' : ''}`,
        'success'
      );
      setCacheMenuOpen(false);
    } catch (err) {
      pushToast(`清理缓存失败: ${(err as Error).message}`, 'error');
    } finally {
      setClearingCache(false);
    }
  };

  const handleUpdateCacheSettings = async (patch: Partial<CacheSettings>) => {
    const optimistic = { ...cacheSettings, ...patch };
    setCacheSettings(optimistic);
    try {
      const res = await api.saveCacheSettings(patch);
      if (res?.settings) setCacheSettings(res.settings);
      if (patch.autoClearAfterVideo !== undefined) {
        pushToast(
          patch.autoClearAfterVideo
            ? '已开启「生成后自动清缓存」'
            : '已切换为「手动清缓存」（连续出片不重新加载模型）',
          'info'
        );
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const [nodeSearch, setNodeSearch] = useState('');
  const [study,showStudy]=useState(false);
  const [plazaSpawnKind, setPlazaSpawnKind] = useState<'image' | 'video'>(() => {
    try {
      return localStorage.getItem('qiyu.plaza.spawnKind') === 'video' ? 'video' : 'image';
    } catch {
      return 'image';
    }
  });
  const choosePlazaSpawnKind = (k: 'image' | 'video') => {
    setPlazaSpawnKind(k);
    try {
      localStorage.setItem('qiyu.plaza.spawnKind', k);
    } catch {}
  };
  const [plazaTab, setPlazaTab] = useState<'character' | 'style' | 'palette' | 'composition' | 'rhythm' | 'camera' | 'vfx' | 'skill'>('style');
  const [assetTab, setAssetTab] = useState<'all' | 'history' | 'saved' | 'uploaded'>('all');
  const [assetScope, setAssetScope] = useState<'project' | 'all'>('project');
  const [assetTypeFilter, setAssetTypeFilter] = useState<'all' | 'video' | 'image' | 'audio'>('all');
  const [assetSortOrder, setAssetSortOrder] = useState<'desc' | 'asc'>('desc');
  const [assetFilterOpen, setAssetFilterOpen] = useState(false);
  const [assetMenu, setAssetMenu] = useState<{ asset: AssetItem; x: number; y: number } | null>(null);
  const [toolSearch, setToolSearch] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [showHotkeys, setShowHotkeys] = useState(false);
  const quickUploadRef = useRef<HTMLInputElement>(null);
  const backupImportRef = useRef<HTMLInputElement>(null);
  const activeQueueCount = useMemo(
    () => queueJobs.filter((j) => j.status === 'running' || j.status === 'queued').length,
    [queueJobs]
  );

  const exportCurrent = async (event:React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    const href=event.currentTarget.href;
    if(!await saveToServer(true)) return;
    const link=document.createElement('a');
    link.href=href;
    link.download='';
    document.body.append(link);
    link.click();
    link.remove();
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    e.target.value = '';
    try {
      if (saveStatus !== 'saved') {
        if (!confirm('当前画布有未保存内容。先备份当前工程再导入？')) return;
        await useStudioStore.getState().triggerAutosaveSnapshot('manual');
        if(useStudioStore.getState().saveStatus!=='saved') return;
      }
      const saved=await requireSavedProject();
      const {projectId:targetId,saveRevision:expectedRevision}=saved;
      if (f.name.toLowerCase().endsWith('.zip')) {
        const res = await api.importBackupZip(f,targetId,expectedRevision);
        await reloadChangedProject(saved);
        pushToast(`已从完整归档「${f.name}」恢复工程与 ${res.restoredMedia} 个媒体文件！`, 'success');
      } else {
        const text = await f.text();
        const parsed = JSON.parse(text);
        await api.importBackup({...parsed,targetId,expectedRevision});
        await reloadChangedProject(saved);
        pushToast(`已从备份「${f.name}」恢复全部工程、角色库与资产记录`, 'success');
      }
    } catch (err) {
      pushToast(`备份导入失败: ${(err as Error).message}`, 'error');
    }
  };

  useEffect(() => {
    if (!activeSidebarTab && !assetMenu && !assetFilterOpen && !showHotkeys) return;
    const onPointerOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (assetMenu && !target?.closest('[data-asset-menu]')) {
        setAssetMenu(null);
      }
      if (assetFilterOpen && !target?.closest('[data-asset-filter]')) {
        setAssetFilterOpen(false);
      }
      if (showHotkeys && !target?.closest('[data-hotkeys-popover]') && !target?.closest('[data-hotkeys-trigger]')) {
        setShowHotkeys(false);
      }
      if (
        activeSidebarTab && !home &&
        !target?.closest('[data-sidebar-drawer],[data-multi-tools]') &&
        !target?.closest('[data-sidebar-rail]') &&
        !target?.closest('[data-asset-menu]')
      ) {
        setSidebarTab(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (assetMenu || assetFilterOpen || showHotkeys) {
        setAssetMenu(null);
        setAssetFilterOpen(false);
        setShowHotkeys(false);
      } else if (activeSidebarTab) {
        setSidebarTab(null);
      }
    };
    window.addEventListener('mousedown', onPointerOutside, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerOutside, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [activeSidebarTab, assetMenu, assetFilterOpen, showHotkeys, setSidebarTab, home]);

  const selectedNode: CanvasNode | null = useMemo(() => {
    if (selectedNodeIds.length !== 1) return null;
    return nodes.find((n) => n.id === selectedNodeIds[0]) || null;
  }, [nodes, selectedNodeIds]);

  const spawnAtCenter = (kind: NodeKind, overrides?: Partial<CanvasNode>) => {
    const baseX = overrides?.x ?? (window.innerWidth / 2 - panX) / zoom - 140;
    const baseY = overrides?.y ?? (window.innerHeight / 2 - panY) / zoom - 110;
    const [cx, cy] = findOpenCanvasSpot(nodes, baseX, baseY);
    return addNode(kind, cx, cy, overrides);
  };

  // Launch real local tool from "全部功能"
  const launchLocalTool = async (toolId: string) => {
    const srcVideo =
      (selectedNode?.kind === 'video' && selectedNode.mediaUrl ? selectedNode : null) ||
      (nodes.filter(n=>n.kind==='video' && n.mediaUrl).length===1 ? nodes.find(n=>n.kind==='video' && n.mediaUrl) : null) ||
      null;
    const srcImage =
      (selectedNode?.kind === 'image' && selectedNode.mediaUrl ? selectedNode : null) ||
      (nodes.filter(n=>n.kind==='image'&&n.mediaUrl).length===1?nodes.find(n=>n.kind==='image'&&n.mediaUrl):null) ||
      null;

    if (toolId === 'video_upscale_seedvr2' || toolId === 'video_upscale_kandinsky') {
      const mode = toolId === 'video_upscale_seedvr2' ? 'upscale_seedvr2' : 'upscale_kandinsky';
      const label = toolId === 'video_upscale_seedvr2' ? 'SeedVR2 视频超分' : 'Kandinsky VSR 2.0 超分';
      const node = spawnAtCenter('video', {
        title: label,
        videoMode: mode,
        prompt: `${label} (2x 高清增强，保留原音频)`,
        ...(srcVideo ? {x:srcVideo.x+srcVideo.width+110,y:srcVideo.y} : {}),
      });
      if (srcVideo) addEdge(srcVideo.id, node.id, 'context', '超分源');
      useStudioStore.getState().focusNode(node.id);
      pushToast(srcVideo?'已连接源视频，选择倍率后开始超分':'请连接或上传源视频后再开始超分',srcVideo?'success':'info');
      setSidebarTab(null);
      return;
    }

    if (toolId === 'image_upscale_seedvr2' || toolId === 'image_upscale_kandinsky') {
      const mode = toolId === 'image_upscale_seedvr2' ? 'upscale_seedvr2' : 'upscale_kandinsky';
      const label = toolId === 'image_upscale_seedvr2' ? 'SeedVR2 图片超分' : 'Kandinsky ImageSR 2.0';
      const node = spawnAtCenter('image', {
        title: label,
        imageMode: mode,
        prompt: `${label} (2x/4x 超高清修复)`,
        ...(srcImage?{x:srcImage.x+srcImage.width+110,y:srcImage.y}:{}),
      });
      if (srcImage) addEdge(srcImage.id, node.id, 'ref_image', '超分源');
      useStudioStore.getState().focusNode(node.id);
      pushToast(srcImage?`已连接「${srcImage.title}」，选择倍率后开始超分`:'请连接或上传一张源图片', 'success');
      setSidebarTab(null);
      return;
    }

    if (toolId === 'video_last_frame') {
      if (!srcVideo?.mediaUrl) {
        pushToast('请先选中或生成一个包含视频的节点再提取尾帧', 'info');
        return;
      }
      try {
        const res = await api.extractLastFrame(srcVideo.mediaUrl);
        const imgNode = addNode('image', srcVideo.x + srcVideo.width + 100, srcVideo.y, {
          title: `尾帧锚点 · ${srcVideo.title}`,
          mediaUrl: res.asset.url,
          status: 'completed',
        });
        addEdge(srcVideo.id, imgNode.id, 'last_frame', '尾帧');
        await refreshAssets();
        pushToast('已使用 FFmpeg 提取视频尾帧并连线到画布', 'success');
      } catch (err) {
        pushToast((err as Error).message, 'error');
      }
      return;
    }

    if (toolId === 'video_extract_audio') {
      if (!srcVideo?.mediaUrl) {
        pushToast('请先选中或生成一个包含视频的节点再分离音视频', 'info');
        return;
      }
      try {
        const res = await api.extractAudio32k(srcVideo.mediaUrl, `${srcVideo.title} · 32kHz立体声`);
        const aNode = addNode('audio', srcVideo.x + srcVideo.width + 100, srcVideo.y + 80, {
          title: `32kHz 音轨 · ${srcVideo.title}`,
          audioData: {
            url: res.asset.url,
            name: res.asset.name,
            duration: res.meta.duration,
            sampleRate: res.meta?.audioSampleRate || 0,
            channels: res.meta?.audioChannels || 0,
            peaks: res.peaks || [],
            trimStart: 0,
            trimEnd: res.meta.duration,
            volumeDb: 0,
          },
        });
        addEdge(srcVideo.id, aNode.id, 'audio', '32kHz');
        await refreshAssets();
        pushToast('已成功分离 32kHz 立体声音轨到音频节点', 'success');
      } catch (err) {
        pushToast((err as Error).message, 'error');
      }
      return;
    }

    if (toolId === 'video_ref2va') {
      spawnAtCenter('video', { title: '多图参考 Ref2VA', videoMode: 'ref2va', modelPreset: 'h3-ref2va-turbo4' });
      setSidebarTab(null);
    } else if (toolId === 'video_flf2v') {
      spawnAtCenter('video', { title: '首尾帧续写 FLF2V', videoMode: 'flf2v', modelPreset: 'h3-fl2va-turbo8' });
      setSidebarTab(null);
    } else if (toolId === 'image_moss_t2i') {
      spawnAtCenter('image', { title: 'MOSS Image 文生图', imageMode: 't2i', modelPreset: 'moss-sft-int8' });
      setSidebarTab(null);
    } else if (toolId === 'image_h3_edit') {
      spawnAtCenter('image', { title: 'H3 Image 多图重绘', imageMode: 'edit', modelPreset: 'h3-image-int8' });
      setSidebarTab(null);
    } else if (toolId === 'tool_director') {
      const dn = spawnAtCenter('director', { title: '3D 骨骼导演台' });
      setExpandedPanelNode(dn.id);
      setSidebarTab(null);
    } else if (toolId === 'tool_script') {
      const sn = spawnAtCenter('script', { title: 'AI 剧本拆镜头' });
      setExpandedPanelNode(sn.id);
      setSidebarTab(null);
    } else if (toolId === 'tool_characters') {
      openAssetModal('characters');
    } else if (toolId === 'hub_workflow') {
      openHub({ page: 'workflow' });
      setSidebarTab(null);
    } else if (toolId === 'hub_models') {
      openHub({ page: 'models' });
      setSidebarTab(null);
    } else if (toolId === 'hub_snapshots') {
      openHub({ page: 'snapshots' });
      setSidebarTab(null);
    } else if (toolId === 'hub_engine_connect') {
      openHub({ page: 'engine', section: 'connect' });
      setSidebarTab(null);
    } else if (toolId === 'hub_engine_mirrors') {
      openHub({ page: 'engine', section: 'mirrors' });
      setSidebarTab(null);
    } else if (toolId === 'tool_hardware') {
      setHardwareModalOpen(true);
      setSidebarTab(null);
    } else if (toolId === 'video_keyframes') {
      openVideoToolsModal('keyframes', srcVideo?.mediaUrl);
      setSidebarTab(null);
    } else if (toolId === 'video_trim') {
      openVideoToolsModal('trim', srcVideo?.mediaUrl);
      setSidebarTab(null);
    } else if (toolId === 'video_crop') {
      openVideoToolsModal('crop', srcVideo?.mediaUrl);
      setSidebarTab(null);
    } else if (toolId === 'audio_trim' || toolId === 'audio_tts') {
      const audioNodes=nodes.filter(n=>n.kind==='audio');
      if(toolId==='audio_trim' && audioNodes.length>1 && selectedNode?.kind!=='audio'){
        pushToast('请先选中需要剪辑的音频节点','info');
        return;
      }
      const an=selectedNode?.kind==='audio'?selectedNode:
        toolId==='audio_trim' && audioNodes.length===1?audioNodes[0]:
        spawnAtCenter('audio',{title:toolId==='audio_tts'?'AI 神经配音':'音频剪辑'});
      if(toolId==='audio_tts' && selectedNode?.kind==='text')addEdge(selectedNode.id,an.id,'context','配音文本');
      setExpandedPanelNode(an.id);
      setSidebarTab(null);
    }
  };

  const videoOnly = ['rhythm','camera','vfx'].includes(plazaTab);
  const presetTarget = selectedNode?.kind==='video' || (!videoOnly && selectedNode?.kind==='image') ? selectedNode : null;
  const applyPresetFromPlaza = (catKey: 'style' | 'palette' | 'composition' | 'rhythm' | 'camera' | 'vfx', label: string, _token?: string) => {
    const spawnKind: 'image' | 'video' = videoOnly ? 'video' : plazaSpawnKind;
    const target =
      presetTarget ||
      spawnAtCenter(
        spawnKind,
        spawnKind === 'image' ? { title: label + '画面', imageMode: 't2i' } : { title: label + '镜头' },
      );
    const remove = target.presets?.[catKey]===label;
    if(presetTarget)useStudioStore.getState().pushHistory();
    const nextPresets = { ...(target.presets || {}), [catKey]: remove?undefined:label };
    const cleanedPrompt = stripPresetTokenFromPrompt(target.prompt || '', catKey);
    updateNode(target.id, {
      presets: nextPresets,
      ...(cleanedPrompt !== (target.prompt || '') ? { prompt: cleanedPrompt } : {}),
    });
    pushToast((remove?'已移除':'已应用')+'「'+label+'」 · '+target.title, 'success');
  };

  const handleQuickAssetUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      await api.uploadFile(f, projectName);
      await refreshAssets();
      setAssetTab('uploaded');
      pushToast(`已上传资产「${f.name}」至「我上传的」`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
    e.target.value = '';
  };

  const downloadAssetFile = (asset: AssetItem) => {
    const a = document.createElement('a');
    a.href = asset.url;
    const ext = a.pathname.match(/\.[a-z0-9]{1,8}$/i)?.[0] || '';
    const baseName = asset.name.replace(/[^\w\u4e00-\u9fa5.-]+/g, '_');
    a.download = ext && !baseName.endsWith(ext) ? `${baseName}${ext}` : baseName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  function references(urls:Set<string>){
    const s=useStudioStore.getState()
    return s.canvases.reduce((total,c)=>total+(c.id===s.activeCanvasId?s.nodes:c.nodes).filter(n=>[n.mediaUrl,n.audioData?.url,n.sourceMediaUrl,n.controlImageUrl,n.depthMapUrl,...(n.versions||[]).map(v=>v.url),...(n.pinnedRefUrls||[]).map(r=>r.url)].some(url=>url&&urls.has(url))).length,0)
  }
  const handleDeleteAsset = async (asset: AssetItem) => {
    const count=references(new Set([asset.url]))
    if(count&&!confirm('当前项目有 '+count+' 个节点引用此素材。仅移到资产回收站并保留源文件？'))return;
    try {
      await api.deleteAsset(asset.id);
      await refreshAssets();
      pushToast(`已从资产库移除「${asset.name.slice(0, 18)}」，保留源文件`, 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const insertAssetToCanvas = (asset: (typeof assets)[number]) => {
    if (asset.type === 'video') {
      spawnAtCenter('video', { title: asset.name.slice(0, 20), mediaUrl: asset.url, duration: asset.duration, resolution: asset.resolution, status: 'completed' });
    } else if (asset.type === 'audio') {
      spawnAtCenter('audio', {
        title: asset.name.slice(0, 20),
        audioData: {
          url: asset.url,
          name: asset.name,
          duration: asset.duration || 0,
          sampleRate: asset.sampleRate || asset.audioSampleRate || 0,
          channels: asset.channels || asset.audioChannels || 0,
          peaks: asset.peaks || [],
          trimStart: 0,
          trimEnd: asset.duration || 0,
          volumeDb: 0,
        },
      });
    } else {
      spawnAtCenter('image', { title: asset.name.slice(0, 20), mediaUrl: asset.url, resolution: asset.resolution, status: 'completed' });
    }
    pushToast(`已将「${asset.name.slice(0, 18)}」加入画布`, 'success');
  };

  const railItems: Array<{ id: SidebarTab | 'editor_dock'; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'nodes', label: '节点列表', Icon: Layers },
    { id: 'plaza', label: '素材广场', Icon: Shapes },
    { id: 'assets', label: '资产库', Icon: FolderClosed },
    { id: 'add', label: '添加节点', Icon: Share2 },
    { id: 'tools', label: '全部功能', Icon: Grid },
    { id: 'editor_dock', label: '剪辑器', Icon: Clapperboard },
    { id: 'workflows', label: '工作流', Icon: Workflow },
    { id: 'cloud', label: '云端算力', Icon: Cloud },
    { id: 'apis', label: '商业API', Icon: Zap },
  ];

  const chapters=useStudioStore(s=>s.groups);
  const searchText=nodeSearch.trim().toLowerCase();
  const chapterNames=new Map(chapters.flatMap(g=>g.nodeIds.map(id=>[id,g.title] as const)));
  const filteredNodes=nodes.filter(n=>!searchText||[n.title,n.id,n.prompt,n.modelPreset,chapterNames.get(n.id)]
    .some(value=>value?.toLowerCase().includes(searchText)));

  const params=useAssetFilters(assets);
  const displayedAssets = useMemo(() => {
    let list = params.list;
    if (assetTab === 'saved') {
      list = list.filter((a) => Boolean(a.saved));
    } else if (assetTab === 'uploaded') {
      list = list.filter((a) => a.source === 'upload');
    } else if(assetTab==='history') {
      list = list.filter((a) => a.source !== 'upload');
    }
    if (assetScope === 'project') {
      list = list.filter((a) => a.projectId?a.projectId===assetProjectId:!a.projectName || a.projectName === projectName);
    }
    if (assetTypeFilter !== 'all') {
      list = list.filter((a) => a.type === assetTypeFilter);
    }
    const sorted = [...list].sort((a, b) => {
      const ta = new Date(a.createdAt || 0).getTime();
      const tb = new Date(b.createdAt || 0).getTime();
      return assetSortOrder === 'desc' ? tb - ta : ta - tb;
    });
    return sorted;
  }, [params.list, assetTab, assetScope, assetProjectId, projectName, assetTypeFilter, assetSortOrder]);

  useEffect(()=>{setBatch(v=>v?[]:null)},[assetTab,assetScope,assetTypeFilter,projectName]);
  const groupedAssetsByDate = useMemo(() => {
    const groups = new Map<string, AssetItem[]>();
    for (const a of displayedAssets) {
      const d = a.createdAt ? new Date(a.createdAt) : new Date();
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const key = `${yyyy}-${mm}-${dd}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(a);
    }
    return [...groups.entries()];
  }, [displayedAssets]);

  const toolGroups = [
    {
      title: '视频编辑 & 超分',
      items: [
        { id: 'video_upscale_seedvr2', label: 'SeedVR2 视频超分 (2x)', badge: '本地已有', Icon: Sparkles, desc: '3B INT8 高保真单步超分，忠实原片' },
        { id: 'video_upscale_kandinsky', label: 'Kandinsky VSR 2.0 超分', badge: 'NEW', Icon: Zap, desc: '2步蒸馏视频超分，2x/4x 极致细节' },
        { id: 'video_keyframes', label: '逐帧拉片抽锚点', badge: 'NEW', Icon: Film, desc: 'FFmpeg 等距抽取关键帧，一键铺入画布做首尾帧' },
        { id: 'video_trim', label: '片段精确截取', badge: 'NEW', Icon: Scissors, desc: '按入出点无损切出任意精华镜头片段' },
        { id: 'video_crop', label: '画面裁切 (9:16 抖音竖屏)', badge: 'NEW', Icon: Crop, desc: '一键横转竖 9:16 / 16:9 / 1:1 / 21:9 无损重构' },
        { id: 'video_last_frame', label: '片段截图 / 提取尾帧', Icon: Camera, desc: 'FFmpeg 精准抽取尾帧做首尾帧衔接' },
        { id: 'video_extract_audio', label: '分离 32kHz 音视频', Icon: AudioLines, desc: '提取 MiniMax H3 原生立体声音轨' },
        { id: 'video_ref2va', label: '多图参考一致性 Ref2VA', Icon: Film, desc: '锁定多角色外貌与声线' },
        { id: 'video_flf2v', label: '首尾帧智能续写', Icon: Play, desc: '无缝衔接上下镜头形成长视频' },
      ],
    },
    {
      title: '图片编辑 & 超分',
      items: [
        { id: 'image_upscale_seedvr2', label: 'SeedVR2 图片超分 (2x/4x)', badge: '本地已有', Icon: Sparkles, desc: '3B INT8 高清修复，不改原图构图' },
        { id: 'image_upscale_kandinsky', label: 'Kandinsky ImageSR 2.0', badge: 'NEW', Icon: Zap, desc: '极致写实发丝/皮肤/纹理 2x/4x 放大' },
        { id: 'image_moss_t2i', label: 'MOSS Image 极速文生图', Icon: ImageIcon, desc: 'INT8 5.04G 极速中文文生图' },
        { id: 'image_h3_edit', label: 'H3 Image 多图重绘编辑', Icon: Wand2, desc: '支持 <Picture 1..N> 多图一致性编辑' },
      ],
    },
    {
      title: '音频编辑 & AI 配音',
      items: [
        { id: 'audio_tts', label: 'AI 神经旁白配音 (TTS)', badge: 'NEW', Icon: Mic, desc: '零显存微软中英神经语音合成，支持 32kHz 混音' },
        { id: 'audio_trim', label: '音频波形裁剪与增益', Icon: Sliders, desc: 'FFmpeg 实时裁剪与音量调整' },
      ],
    },
    {
      title: '本地工作台 (ComfyUI)',
      items: [
        { id: 'hub_workflow', label: '工作流检查与自动体检', badge: '工作台', Icon: Workflow, desc: '拖入 JSON / PNG 自动体检 · 缺失插件安装 · 候选模型匹配 · 简易节点' },
        { id: 'hub_models', label: '模型下载中心 (HF-Mirror / Civitai)', badge: '工作台', Icon: Download, desc: '公开模型站内搜索 · 可视化断点续传队列 · SHA-256 哈希校验' },
        { id: 'hub_snapshots', label: '环境快照与核心回滚', badge: '工作台', Icon: RotateCcw, desc: '备份恢复 ComfyUI 核心、custom_nodes 插件与独立 Python 目录' },
        { id: 'hub_engine_connect', label: '整合包接入与共享模型目录', Icon: FolderOpen, desc: '自动发现 Kano/秋叶整合包 · 仅连接模式 · 多盘共享模型映射' },
        { id: 'hub_engine_mirrors', label: '国内镜像测速与加速组件', Icon: Activity, desc: 'GitHub / PyPI / HF 线路测速切换 · SageAttention 预编译包匹配' },
        { id: 'tool_hardware', label: '本机硬件监控与重复模型清理', Icon: Cpu, desc: '实时监控 CPU/内存/显存 · 重复权重扫描 · 后台静默日志' },
      ],
    },
    {
      title: '创作小工具',
      items: [
        { id: 'tool_director', label: '3D 骨骼导演台 (3ds Max)', badge: 'NEW', Icon: Clapperboard, desc: '19关节可动骨骼摆姿 + Q/W/E/R 操控' },
        { id: 'tool_characters', label: '角色造型库', Icon: UserPlus, desc: '管理主角定妆照与 Ref2VA 绑定' },
        { id: 'tool_script', label: 'AI 剧本拆镜头', badge: 'NEW', Icon: FileText, desc: '一键拆解长剧本并批量建节点' },
      ],
    },
  ];

  const activePlazaCategory = VIDEO_PRESET_CATEGORIES.find((c) => c.key === plazaTab);

  return (
    <>
      <input ref={quickUploadRef} type="file" accept="image/*,video/*,audio/*" className="hidden" onChange={handleQuickAssetUpload} />
      <input ref={backupImportRef} type="file" accept=".json,.zip,application/json,application/zip" className="hidden" onChange={handleImportBackup} />

      {/* ===== Sleek LibTV Top Bar (Project Name + Multi-Canvas Tabs + Undo/Redo + Queue + Engine Status) ===== */}
      <header
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className="fixed left-0 right-0 top-0 z-[48] flex h-12 items-center justify-between border-b border-white/[0.06] bg-[#141416]/90 px-3 backdrop-blur-xl"
      >
        <div className="flex min-w-0 items-center gap-2">
          <ProjectMenu />
          {editingTitle ? (
            <input
              autoFocus
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              onBlur={() => {setProjectName(projectName.trim() || "未命名项目");setEditingTitle(false)}}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              className="w-36 rounded-md bg-white/10 px-2 py-0.5 text-[12.5px] text-white outline-none select-text"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              className="max-w-[140px] truncate rounded-md px-1.5 py-0.5 text-[12.5px] font-medium text-zinc-200 hover:bg-white/[0.07]"
            >
              {projectName}
            </button>
          )}

          <div className="h-3.5 w-px shrink-0 bg-white/10" />

          {/* Multi-Canvas Tabs */}
          <details className="relative" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open=false}}>
            <summary
              title="切换或管理画布"
              className="flex cursor-pointer list-none items-center gap-2 rounded-lg border border-white/[.10] bg-white/[.04] px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:border-sky-400/45 hover:bg-white/[.08] [&::-webkit-details-marker]:hidden"
            >
              <Layers size={14} className="shrink-0 text-sky-400" />
              <span className="max-w-36 truncate">{canvases.find(c=>c.id===activeCanvasId)?.name}</span>
            </summary>
            <div tabIndex={-1} className="absolute left-0 top-10 z-50 w-72 max-h-[70vh] space-y-1 overflow-auto rounded-2xl border border-white/[.10] bg-[#1b1b1f]/95 p-2 shadow-[0_16px_42px_rgba(0,0,0,0.65)] backdrop-blur-xl">
            <p className="p-2 text-xs text-zinc-500">切换画布 · {canvases.length} 个</p>
            {canvases.map((cv) => {
              const isActive = cv.id === activeCanvasId;
              const cnt = isActive ? nodes.length : cv.nodes.length;
              return (
                <div
                  key={cv.id}
                  tabIndex={0} onClick={e=>{switchCanvas(cv.id);e.currentTarget.closest("details")!.open=false}}
                  className={`group flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-[11.5px] transition-colors ${
                    isActive
                      ? 'border-transparent bg-sky-500/15 text-sky-200'
                      : 'border-white/[0.06] bg-white/[0.02] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
                  }`}
                >
                  <Layers className={`h-3 w-3 ${isActive ? 'text-sky-400' : 'text-zinc-500'}`} />
                  {editingCanvas===cv.id ?
                    <input autoFocus defaultValue={cv.name} maxLength={80}
                      aria-label="画布名称" className="w-0 flex-1 rounded border border-sky-400/50 bg-black/30 px-2 py-1 outline-none"
                      onClick={e=>e.stopPropagation()} onFocus={e=>e.target.select()}
                      onKeyDown={e=>{
                        e.stopPropagation();
                        if(e.nativeEvent.isComposing)return;
                        if(e.key==='Escape')e.currentTarget.value=cv.name;
                        if(e.key==='Enter'||e.key==='Escape')e.currentTarget.blur();
                      }}
                      onBlur={e=>{
                        const name=e.currentTarget.value.trim();
                        if(!name)pushToast('名称不能为空，已保留原名','info')
                        else if(name!==cv.name&&canvases.some(c=>c.id!==cv.id&&c.name.trim().toLowerCase()===name.toLowerCase()))pushToast('画布名称已存在，已保留原名','info')
                        else if(name!==cv.name)useStudioStore.setState(s=>({canvases:s.canvases.map(c=>c.id===cv.id?{...c,name}:c)}));
                        editCanvas('');
                      }}
                    />:<span className="flex-1 truncate" title={cv.name}>{cv.name}</span>}
                  <span className="rounded bg-white/10 px-1 text-[10px] text-zinc-400">{cnt}</span>
                  <button title="重命名画布" className="px-1 hover:text-sky-300" onClick={e=>{
                    e.stopPropagation();
                    editCanvas(cv.id);
                  }}>✎</button>
                  {canvases.length > 1 && (
                    <button
                      type="button"
                      title="删除画布"
                      onClick={(e) => {
                        e.stopPropagation();
                        if(confirm('将「'+cv.name+'」移入回收站？可在首页恢复，保存在本机回收站。')) deleteCanvas(cv.id);
                      }}
                      className="ml-0.5 rounded p-0.5 text-zinc-500 opacity-0 transition group-hover:opacity-100 hover:bg-white/15 hover:text-rose-300"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={e=>{createCanvas();e.currentTarget.closest("details")!.open=false}}
              className="mt-2 flex w-full items-center gap-2 rounded-xl border border-dashed border-white/15 p-3 text-xs text-zinc-300 hover:bg-white/5"><Plus size={14}/>新建画布</button>
          </div></details>

          <div className="h-3.5 w-px shrink-0 bg-white/10" />

          {/* Undo / Redo + Save + Backup */}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => undo()}
              disabled={historyPast.length === 0}
              title="撤销 (Ctrl+Z)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white disabled:opacity-30 disabled:pointer-events-none"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => redo()}
              disabled={historyFuture.length === 0}
              title="重做 (Ctrl+Y)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white disabled:opacity-30 disabled:pointer-events-none"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <div className="relative" data-autosave-menu="true">
              <button
                type="button"
                onClick={() => saveToServer()}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setAutosaveMenuOpen((v) => !v);
                  refreshAutosave();
                }}
                title={
                  autosaveSettings.enabled
                    ? `左键立即保存 (Ctrl+S) · 右键设置自动保存（当前：开启 · 每 ${autosaveSettings.intervalMinutes} 分钟 · 最多 ${autosaveSettings.maxFiles} 份）`
                    : '左键立即保存 (Ctrl+S) · 右键打开自动保存设置（当前已关闭）'
                }
                className={`flex h-7 items-center gap-1.5 rounded-lg px-2 text-[10.5px] transition-colors ${
                  autosaveMenuOpen
                    ? 'bg-white/[0.12] text-white'
                    : saveStatus === 'unsaved'
                      ? 'text-amber-200 hover:bg-white/[0.08]'
                      : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    saveStatus === 'saving'
                      ? 'bg-sky-400 animate-pulse'
                      : saveStatus === 'unsaved'
                        ? 'bg-amber-400'
                        : autosaveSettings.enabled
                          ? 'bg-emerald-400'
                          : 'bg-zinc-500'
                  }`}
                />
                <Save className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden xl:inline whitespace-nowrap">
                  {saveStatus === 'saving'
                    ? '保存中…'
                    : !autosaveSettings.enabled
                      ? saveStatus === 'unsaved'
                        ? '未保存'
                        : '手动保存'
                      : saveStatus === 'unsaved'
                        ? `待保存 · ${autosaveSettings.intervalMinutes}分`
                        : `已保存 · ${autosaveSettings.intervalMinutes}分`}
                </span>
              </button>

              {autosaveMenuOpen && (
                <div
                  onContextMenu={(e) => e.preventDefault()}
                  className="absolute left-0 top-9 z-[60] w-[336px] rounded-2xl border border-white/[0.12] bg-[#18181d]/[0.92] p-3.5 text-[11.5px] shadow-[0_20px_60px_rgba(0,0,0,0.85)] backdrop-blur-2xl space-y-3"
                >
                  <div className="flex items-center justify-between border-b border-white/[0.07] pb-2">
                    <div className="flex items-center gap-1.5 font-medium text-white">
                      <Clock className="h-3.5 w-3.5 text-sky-400" />
                      <span>自动保存设置</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAutosaveMenuOpen(false);
                        setSettingsTab('autosave');
                        setSettingsOpen(true);
                      }}
                      className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-sky-500/15"
                    >
                      <Settings className="h-2.5 w-2.5" />
                      <span>系统设置</span>
                    </button>
                  </div>

                  {/* Master Enable / Disable Switch */}
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-zinc-100 font-medium">定时自动保存</div>
                      <div className="text-[10px] text-zinc-500">
                        {autosaveSettings.enabled ? '已开启：按间隔自动留档备份' : '已关闭：仅手动点击保存 / Ctrl+S'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateAutosaveSettings({ enabled: !autosaveSettings.enabled })}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        autosaveSettings.enabled ? 'bg-emerald-500' : 'bg-white/15'
                      }`}
                      title={autosaveSettings.enabled ? '点击关闭自动保存' : '点击开启自动保存'}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                          autosaveSettings.enabled ? 'translate-x-4' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Interval Options: 5 / 10 / 30 min */}
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] text-zinc-400">自动保存频率</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {([5, 10, 30] as const).map((mins) => {
                        const active = autosaveSettings.enabled && autosaveSettings.intervalMinutes === mins;
                        return (
                          <button
                            key={mins}
                            type="button"
                            onClick={() => updateAutosaveSettings({ enabled: true, intervalMinutes: mins })}
                            className={`rounded-xl border py-1.5 text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-sky-400/60 bg-sky-500/20 text-sky-100'
                                : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09] hover:text-white'
                            }`}
                          >
                            {mins} 分钟一次
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Rolling 5-File Retention Policy + Custom Save Directory */}
                  <div className="rounded-xl border border-white/[0.08] bg-black/35 px-2.5 py-2 text-[10.5px] leading-relaxed text-zinc-300 space-y-2">
                    <div>
                      循环保留最新 <span className="font-semibold text-white">{autosaveSettings.maxFiles}</span> 份自动保存文件，超过 {autosaveSettings.maxFiles} 份时自动清理最早保存的第 1 份。
                    </div>
                    <div className="space-y-1.5 border-t border-white/[0.07] pt-2">
                      <div className="flex items-center justify-between text-[10px] text-zinc-400">
                        <span>自动保存目录（支持自定义修改）</span>
                        {autosaveSettings.customDir && (
                          <button
                            type="button"
                            onClick={() => updateAutosaveSettings({ customDir: '' })}
                            className="text-sky-300 hover:text-sky-200 hover:underline"
                          >
                            恢复默认
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <input
                          value={autosaveDirDraft}
                          onChange={(e) => setAutosaveDirDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && autosaveDirDraft.trim()) {
                              updateAutosaveSettings({ customDir: autosaveDirDraft.trim() });
                            }
                          }}
                          placeholder="输入或选择本地保存目录..."
                          className="min-w-0 flex-1 rounded-lg border border-white/[0.12] bg-black/50 px-2 py-1 font-mono text-[10px] text-zinc-100 placeholder-zinc-500 outline-none focus:border-sky-400/60 select-text"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setFolderPicker({
                              open: true,
                              initialDir: autosaveDirDraft || autosavesDir || '',
                              onPicked: async (pickedPath) => {
                                setAutosaveDirDraft(pickedPath);
                                await updateAutosaveSettings({ customDir: pickedPath });
                              },
                            });
                          }}
                          title="打开本地目录浏览器选择保存位置"
                          className="flex shrink-0 items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.07] px-2 py-1 text-[10px] text-zinc-200 hover:bg-white/[0.15] hover:text-white"
                        >
                          <FolderOpen className="h-3 w-3 text-sky-300" />
                          <span>浏览</span>
                        </button>
                        {autosaveDirDraft.trim() !== (autosavesDir || '').trim() && (
                          <button
                            type="button"
                            onClick={() => updateAutosaveSettings({ customDir: autosaveDirDraft.trim() })}
                            className="shrink-0 rounded-lg bg-sky-500 px-2 py-1 text-[10px] font-semibold text-zinc-950 hover:bg-sky-400"
                          >
                            应用
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Quick Manual Save + Snapshot Actions */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        saveToServer();
                        setAutosaveMenuOpen(false);
                      }}
                      className="flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-white/[0.06] py-1.5 text-[11px] text-zinc-200 hover:bg-white/[0.12] hover:text-white"
                    >
                      <Save className="h-3 w-3" />
                      <span>立即保存</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerAutosaveSnapshot('manual')}
                      className="flex items-center justify-center gap-1 rounded-xl border border-sky-400/35 bg-sky-500/[0.18] py-1.5 text-[11px] font-medium text-sky-100 hover:bg-sky-500/[0.28]"
                    >
                      <Clock className="h-3 w-3" />
                      <span>立即备份快照</span>
                    </button>
                  </div>

                  {/* Rolling Snapshots List (Up to 5 files) */}
                  <div className="border-t border-white/[0.07] pt-2 space-y-1.5">
                    <div className="flex items-center justify-between text-[10.5px] text-zinc-400">
                      <span>自动保存历史 ({autosaveSnapshots.length}/{autosaveSettings.maxFiles})</span>
                      {autosaveSnapshots.length > 0 && <span className="text-[9.5px] text-zinc-500">由新到旧</span>}
                    </div>
                    {autosaveSnapshots.length === 0 ? (
                      <div className="rounded-lg bg-white/[0.02] py-2.5 text-center text-[10.5px] text-zinc-500">
                        暂无备份快照，等待定时触发或点「立即备份快照」
                      </div>
                    ) : (
                      <div className="max-h-[168px] space-y-1 overflow-y-auto pr-0.5">
                        {autosaveSnapshots.map((snap, idx) => {
                          const d = new Date(snap.createdAt);
                          const labelTime = Number.isFinite(d.getTime())
                            ? `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
                            : snap.filename;
                          return (
                            <div
                              key={snap.filename}
                              className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2 py-1.5"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-200">
                                  <span className="font-mono">{labelTime}</span>
                                  {idx === 0 && (
                                    <span className="rounded bg-emerald-500/20 px-1 text-[9px] text-emerald-300">最新</span>
                                  )}
                                </div>
                                <div className="truncate text-[9.5px] text-zinc-500">
                                  {snap.nodeCount} 节点 · {snap.sizeKB} KB · {snap.reason === 'manual' ? '手动快照' : '定时自动'}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    restoreAutosaveSnapshot(snap.filename);
                                    setAutosaveMenuOpen(false);
                                  }}
                                  title="恢复到此份备份"
                                  className="flex items-center gap-0.5 rounded-md bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/35"
                                >
                                  <RotateCcw className="h-2.5 w-2.5" />
                                  恢复
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteAutosaveSnapshot(snap.filename)}
                                  title="删除此备份"
                                  className="rounded p-1 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-300"
                                >
                                  <Trash2 className="h-2.5 w-2.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
            <a
              data-save-first="1" onClick={exportCurrent}
              href="/api/backup/export"
              download
              title="导出轻量工程配置 JSON"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white"
            >
              <Download className="h-3.5 w-3.5" />
            </a>
            <a
              data-save-first="1" onClick={exportCurrent}
              href="/api/backup/export-zip"
              download
              title="打包导出完整工程+媒体文件便携归档 (.zip)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-sky-400/90 hover:bg-white/[0.08] hover:text-sky-300"
            >
              <Archive className="h-3.5 w-3.5" />
            </a>
            <button
              type="button"
              onClick={() => backupImportRef.current?.click()}
              title="导入工程备份 (.json 或完整媒体包 .zip)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white"
            >
              <FolderUp className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Right: Live Local CPU/RAM/GPU Telemetry + Auto/Manual Cache Clear + Queue + Engine Status */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Live Local System Resource Telemetry Pill (CPU / RAM / GPU / VRAM) */}
          {hardware && (
            <button
              type="button"
              onClick={() => setHardwareModalOpen(true)}
              title={`整卡统计，包含桌面及其他程序 · CPU ${hardware.cpu.usagePct ?? 0}% (${hardware.cpu.threads}线程) | 内存 ${hardware.ram.usedGB ?? Number((hardware.ram.totalGB - hardware.ram.freeGB).toFixed(1))}/${hardware.ram.totalGB}GB (${hardware.ram.usagePct ?? 0}%)${hardware.gpu.detected !== false && hardware.gpu.vramTotalMB > 0 ? ` | GPU ${hardware.gpu.utilizationPct}% · 显存 ${(hardware.gpu.vramUsedMB / 1024).toFixed(1)}/${(hardware.gpu.vramTotalMB / 1024).toFixed(1)}GB · ${hardware.gpu.temperatureC}°C` : ''}${comfy.mode==='local' && hardware.gpu.comfyMemory ? ` | ComfyUI 专用 ${(hardware.gpu.comfyMemory.dedicatedMB/1024).toFixed(1)}G · 共享 ${(hardware.gpu.comfyMemory.sharedMB/1024).toFixed(1)}G` : ''}（点击查看详情）`}
              className="hidden md:flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[10.5px] tabular-nums text-zinc-300 transition-colors hover:border-sky-400/40 hover:bg-white/[0.07]"
            >
              <Activity className="h-3 w-3 shrink-0 text-sky-400" />
              <span className="hidden 2xl:contents"><span className={(hardware.cpu.usagePct ?? 0) >= 85 ? 'text-amber-300' : 'text-zinc-300'}>
                CPU {hardware.cpu.usagePct ?? 0}%
              </span>
              <span className="text-white/15">|</span>
              <span className={(hardware.ram.usagePct ?? 0) >= 85 ? 'text-amber-300' : 'text-zinc-300'}>
                内存 {(hardware.ram.usedGB ?? Math.max(0, hardware.ram.totalGB - hardware.ram.freeGB)).toFixed(1)}/{hardware.ram.totalGB}G
              </span>
              </span>{hardware.gpu.detected !== false && hardware.gpu.vramTotalMB > 0 && (
                <>
                  <span className="text-white/15">|</span>
                  <span className={(hardware.gpu.vramUsagePct ?? 0) >= 88 ? 'text-rose-300' : 'text-emerald-300/90'}>
                    GPU {hardware.gpu.utilizationPct}% · 整卡显存 {(hardware.gpu.vramUsedMB / 1024).toFixed(1)}/{(hardware.gpu.vramTotalMB / 1024).toFixed(0)}G
                  </span>
                  {comfy.mode==='local' && hardware.gpu.comfyMemory &&
                    <span className="hidden xl:inline text-sky-200">引擎共享 {(hardware.gpu.comfyMemory.sharedMB/1024).toFixed(1)}G</span>}
                </>
              )}
            </button>
          )}

          {/* Auto / Manual Video Cache Cleanup Control */}
          <div className="relative flex items-center" data-cache-menu="true">
            <div className="flex items-center overflow-hidden rounded-full border border-white/[0.08] bg-white/[0.04]">
              <button
                type="button"
                disabled={clearingCache}
                onClick={() => handleManualClearCache()}
                title={`立即手动清理显存缓存（当前策略：${cacheSettings.autoClearAfterVideo ? '生成后自动清缓存' : '仅手动清缓存'}）`}
                className="flex items-center gap-1 px-2.5 py-1 text-[11px] text-zinc-200 transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
              >
                {clearingCache ? <Loader2 className="h-3 w-3 animate-spin text-sky-300" /> : <Eraser className="h-3 w-3 text-emerald-300" />}
                <span className="hidden sm:inline">清缓存</span>
                <span
                  className={`rounded px-1 text-[9px] font-medium ${
                    cacheSettings.autoClearAfterVideo
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-white/10 text-zinc-400'
                  }`}
                >
                  {cacheSettings.autoClearAfterVideo ? '自动' : '手动'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setCacheMenuOpen((v) => !v)}
                title="设置自动/手动清缓存策略"
                className="border-l border-white/[0.08] px-1.5 py-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
              >
                <ChevronDown className="h-3 w-3" />
              </button>
            </div>

            {cacheMenuOpen && (
              <div className="absolute right-0 top-9 z-50 w-[260px] rounded-2xl border border-white/[0.11] bg-[#18181d]/[0.92] p-3 text-[11.5px] shadow-[0_20px_60px_rgba(0,0,0,0.8)] backdrop-blur-xl space-y-2.5">
                <div className="flex gap-2">{['模型常驻','均衡清理','卸载模型'].map((t,i)=><button key={t} title={['关闭自动清理','清理缓存，保留模型','自动清理并请求卸载模型'][i]} className="rounded-lg bg-white/5 p-2 hover:text-sky-300" onClick={()=>handleUpdateCacheSettings({autoClearAfterVideo:i!==0,unloadModelsOnClear:i===2})}>{t}</button>)}</div>
                <div className="flex items-center justify-between">
                  <span className="font-medium text-white">显存与视频缓存清理</span>
                  <span className="text-[10px] text-zinc-500">自动 / 手动可选</span>
                </div>
                <label className="flex cursor-pointer items-start justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] p-2">
                  <div>
                    <div className="font-medium text-zinc-200">生成后自动清缓存</div>
                    <div className="text-[10px] text-zinc-500">生成后释放缓存。8 GB 及以下显卡在连续使用同一工作流时合并清理。</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={cacheSettings.autoClearAfterVideo}
                    onChange={(e) => handleUpdateCacheSettings({ autoClearAfterVideo: e.target.checked })}
                    className="mt-0.5 accent-emerald-400"
                  />
                </label>
                <label className="flex cursor-pointer items-start justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] p-2">
                  <div>
                    <div className="font-medium text-zinc-200">同步卸载显存模型权重</div>
                    <div className="text-[10px] text-zinc-500">开启释放最彻底；关闭仅清临时显存（下次生成更快）</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={cacheSettings.unloadModelsOnClear}
                    onChange={(e) => handleUpdateCacheSettings({ unloadModelsOnClear: e.target.checked })}
                    className="mt-0.5 accent-sky-400"
                  />
                </label>
                <div className="flex gap-1.5 pt-0.5">
                  <button
                    type="button"
                    disabled={clearingCache}
                    onClick={() => handleManualClearCache(false)}
                    className="flex-1 rounded-lg border border-white/10 bg-white/[0.05] py-1.5 text-[11px] text-zinc-200 hover:bg-white/[0.12] disabled:opacity-50"
                  >
                    轻量清缓存
                  </button>
                  <button
                    type="button"
                    disabled={clearingCache}
                    onClick={() => handleManualClearCache(true)}
                    className="flex-1 rounded-lg bg-emerald-500/20 border border-emerald-400/35 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
                  >
                    彻底清空显存
                  </button>
                </div>
              </div>
            )}
          </div>

          <DownloadHistory/>
          <button
            type="button"
            data-queue-toggle="true"
            onClick={() => setQueueDrawerOpen(!queueDrawerOpen)}
            title="打开本地渲染队列抽屉"
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${
              activeQueueCount > 0 || queueDrawerOpen
                ? 'border-sky-400/45 bg-sky-500/[0.18] text-sky-200'
                : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" />
            <span>队列</span>
            {activeQueueCount > 0 && (
              <span className="rounded-full bg-sky-400 px-1.5 text-[10px] font-bold text-zinc-950">
                {activeQueueCount}
              </span>
            )}
          </button>

          {comfy.mode === 'cloud' && (
            <button type="button" className="flex shrink-0 items-center gap-1.5 rounded-full border border-sky-400/35 bg-sky-500/15 px-3 py-1 text-xs font-medium text-sky-200 hover:bg-sky-400/25"
              onClick={() => openHub({ page: 'workflow' })} title="本地工作台 · 工作流、下载、快照和环境">
              <Cpu size={14} />本地工作台
            </button>
          )}
          <button
            type="button"
            data-testid="topbar-comfy-workbench"
            onClick={() =>
              comfy.mode === 'cloud'
                ? setSidebarTab('cloud')
                : openHub({ page: comfy.connected ? 'workflow' : 'engine', section: comfy.connected ? undefined : 'connect' })
            }
            title={
              comfy.mode === 'cloud' && comfy.connected && comfy.remoteGpu
                ? `云端算力：${comfy.activeProfileName || '云端 ComfyUI'} | ${comfy.remoteGpu.name} | 显存已用 ${(comfy.remoteGpu.vramUsedMB / 1024).toFixed(1)}G / ${(comfy.remoteGpu.vramTotalMB / 1024).toFixed(1)}G · 可用 ${(comfy.remoteGpu.vramFreeMB / 1024).toFixed(1)}G（点击管理云端算力与工作流）`
                : comfy.mode === 'cloud'
                  ? '点击管理云端 ComfyUI 节点'
                  : `本地工作台 · ComfyUI ${comfy.connected ? '已连接' : '未启动，点此启动或连接'} · 工作流、模型与环境`
            }
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${
              comfy.mode === 'cloud'
                ? 'border-violet-400/40 bg-violet-500/15 text-violet-100 hover:bg-violet-500/25'
                : comfy.connected
                  ? 'border-sky-400/40 bg-sky-500/15 text-sky-100 hover:border-sky-400/60 hover:bg-sky-500/25'
                  : 'border-amber-400/35 bg-amber-500/[0.12] text-amber-100 hover:border-amber-400/60 hover:bg-amber-500/[0.2]'
            }`}
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${comfy.connected ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'}`} />
            {comfy.mode === 'cloud' ? (
              <Cloud className="h-3.5 w-3.5 shrink-0 text-violet-300" />
            ) : (
              <Cpu className="h-3.5 w-3.5 shrink-0 text-sky-300" />
            )}
            <span className="max-w-[240px] truncate tabular-nums">
              {comfy.mode === 'cloud'
                ? comfy.connected
                  ? comfy.remoteGpu
                    ? `云端 · ${comfy.remoteGpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')} · 可用 ${(comfy.remoteGpu.vramFreeMB / 1024).toFixed(1)}G`
                    : `云端 · ${comfy.activeProfileName || '已就绪'}`
                  : `云端未连通`
                : <span className="inline-flex items-center gap-2 whitespace-nowrap align-middle">
                    <b className="font-semibold">本地工作台</b>
                    <span className="hidden border-l border-white/15 pl-2 text-[11px] xl:inline">{comfy.connected ? 'ComfyUI' : '启动引擎'}</span>
                  </span>}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              const ed = nodes.find((n) => n.kind === 'editor');
              if (ed) setExpandedPanelNode(ed.id);
              else setEditorDockOpen(true);
            }}
            className="flex h-8 items-center gap-1.5 rounded-full bg-zinc-100 px-3.5 text-[12px] font-semibold text-zinc-950 transition-colors hover:bg-white"
          >
            <span>剪辑导出</span>
          </button>
        </div>
      </header>

      {/* ===== Left Vertical 56px Icon Rail (exact match to user's video) ===== */}
      <aside
        data-sidebar-rail="true"
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className="fixed bottom-0 left-0 top-12 z-[46] flex w-[58px] flex-col items-center justify-between border-r border-white/[0.06] bg-[#141416]/95 py-2.5 backdrop-blur-xl"
      >
        <div className="flex min-h-0 w-full flex-col items-center gap-1 overflow-y-auto overscroll-contain px-1 [@media(max-height:720px)]:gap-0.5">
          {railItems.map(({ id, label, Icon }) => {
            const active = id === 'editor_dock' ? editorDockOpen : activeSidebarTab === id;
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  if (id === 'editor_dock') {
                    setEditorDockOpen(!editorDockOpen);
                  } else {
                    setSidebarTab(id);
                  }
                }}
                className={`group flex w-full shrink-0 flex-col items-center justify-center gap-1 rounded-xl py-2 transition-all [@media(max-height:720px)]:py-1 ${
                  active
                    ? 'bg-sky-500/[0.18] text-sky-300'
                    : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
                }`}
              >
                <Icon className="h-[18px] w-[18px] stroke-[1.7]" />
                <span className="text-[10px] leading-none">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Bottom utility icons */}
        <div className="mt-1 flex shrink-0 flex-col items-center gap-1.5">
          <GitHubStar />
          <Contributors />
          <button
            type="button"
            onClick={() => {
              setSettingsTab('autosave');
              setSettingsOpen(true);
            }}
            title="系统设置（自动保存目录 / 显存缓存 / 画布偏好 / 大模型 API / MCP 与 CLI）"
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              settingsOpen
                ? 'bg-sky-500/20 text-sky-300'
                : 'text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200'
            }`}
          >
            <Settings className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-hotkeys-trigger="true"
            onClick={() => setShowHotkeys((v) => !v)}
            title="快捷键说明"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"
          >
            <Keyboard className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setHardwareModalOpen(true)}
            title="本地引擎与模型状态"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* ===== Slide-Out LibTV Dark Glass Drawer ===== */}
      {activeSidebarTab && (
        <div
          data-sidebar-drawer="true"
          data-home-panel={home ? activeSidebarTab : undefined}
          onDrop={e=>{if(home){e.preventDefault();e.stopPropagation()}}}
          onDragOver={e=>{if(home){e.preventDefault();e.stopPropagation()}}}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className={`fixed bottom-4 left-[66px] top-[56px] z-[45] flex flex-col overflow-hidden rounded-[18px] border border-white/[0.09] bg-[#18181A]/[0.92] shadow-[0_24px_64px_rgba(0,0,0,0.72)] backdrop-blur-2xl transition-all duration-200 ${
            activeSidebarTab === 'assets' && sidebarExpanded
              ? 'w-[660px]'
              : activeSidebarTab === 'workflows' || activeSidebarTab === 'cloud' || activeSidebarTab === 'apis'
                ? 'w-[388px]'
                : 'w-[312px]'
          }`}
        >
          {/* TAB 1: 节点列表 */}
          {activeSidebarTab === 'nodes' && (
            <>
              <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
                <span className="text-[13.5px] font-medium text-white">节点列表 ({nodes.length})</span>
                <button type="button" onClick={() => setSidebarTab(null)} className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              </div>
              <div className="px-3 pt-2.5">
                <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-black/30 px-2.5 py-1.5">
                  <Search className="h-3.5 w-3.5 text-zinc-500" />
                  <input
                    id="canvas-node-search" value={nodeSearch}
                    onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&filteredNodes.length)
                      useStudioStore.getState().focusNode(filteredNodes[0].id)}}
                    onChange={(e) => setNodeSearch(e.target.value)}
                    placeholder="搜节点、提示词、模型或组名 · Ctrl+F"
                    className="w-full bg-transparent text-[12px] text-zinc-100 placeholder-zinc-500 outline-none select-text"
                  />
                </div>
              </div>
              <div className="flex-1 space-y-1 overflow-y-auto p-3">
                {filteredNodes.length === 0 ? (
                  <div className="py-12 text-center text-[12px] text-zinc-500">画布暂无节点，双击画布或点击左侧「添加节点」创建</div>
                ) : (
                  filteredNodes.map((n) => {
                    const Icon = NODE_ICON_MAP[n.kind] || Play;
                    const isSel = selectedNodeIds.includes(n.id);
                    return (
                      <div
                        key={n.id}
                        onClick={() => focusNode(n.id)}
                        className={`group flex cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 transition-colors ${
                          isSel ? 'bg-white/[0.11] text-white' : 'text-zinc-300 hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {n.mediaUrl && n.kind === 'image' ? (
                            <img src={n.mediaUrl} alt="" className="h-7 w-7 rounded-lg object-cover border border-white/10" />
                          ) : (
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04]">
                              <Icon className="h-3.5 w-3.5 text-zinc-300" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="truncate text-[12.5px]">{n.title}</div>
                            <div className="text-[10px] text-zinc-500">
                              {n.status === 'running' ? taskPercent(queueJobs.find(j=>j.id===n.activeJobId),n.progress,n.indeterminate) : n.resolution || n.kind.toUpperCase()}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                          <button
                            type="button"
                            title="复制节点"
                            onClick={(e) => { e.stopPropagation(); duplicateNodes([n.id]); }}
                            className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="删除节点"
                            onClick={(e) => { e.stopPropagation(); deleteNodeById(n.id); }}
                            className="rounded-md p-1 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* TAB 2: 素材广场 (角色 / 风格 / 配色 / 构图 / 节奏 / 相机 / 我的Skill) */}
          {activeSidebarTab === 'plaza' && (
            <>
              <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
                <span className="text-[13.5px] font-medium text-white">素材广场</span>
                <Gallery add={insertAssetToCanvas}/>
                <button type="button" onClick={() => setSidebarTab(null)} className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1 border-b border-white/[0.06] px-3 py-2 text-[12px]">
                {[
                  { k: 'character' as const, lbl: '角色' },
                  { k: 'style' as const, lbl: '风格' },
                  { k: 'palette' as const, lbl: '配色' },
                  { k: 'composition' as const, lbl: '构图' },
                  { k: 'rhythm' as const, lbl: '节奏' },
                  { k: 'camera' as const, lbl: '相机' },
                  { k: 'vfx' as const, lbl: 'H3特效' },
                  { k: 'skill' as const, lbl: 'Skill' },
                ].map((t) => (
                  <button
                    key={t.k}
                    type="button"
                    onClick={() => setPlazaTab(t.k)}
                    className={`rounded-lg px-1 py-1.5 transition-colors ${
                      plazaTab === t.k ? 'bg-white/[0.12] font-medium text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {t.lbl}
                  </button>
                ))}
              </div>
              <div className="flex-1 overflow-y-auto p-3">
                {plazaTab === 'character' && (
                  <div className="plaza-items grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => openAssetModal('characters')}
                      className="flex h-[126px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.14] bg-white/[0.03] text-[12px] text-zinc-300 hover:border-sky-400/50 hover:bg-white/[0.06]"
                    >
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10">
                        <Plus className="h-4 w-4" />
                      </span>
                      <span>创建角色</span>
                    </button>
                    {removedCast.length>0&&<div className="col-span-2 flex items-center gap-2 rounded-lg bg-white/5 p-2 text-xs">
                      <span className="min-w-0 flex-1 truncate" title="当前会话保留最近 20 次删除">已移除 {removedCast[0].name}</span>
                      <button disabled={restoring} className="text-sky-300" onClick={async()=>{
                        const last=removedCast[0]
                        if(characters.some(c=>c.id===last.id))return pushToast('同 ID 角色已存在，未覆盖','info')
                        setRestoring(true)
                        try{
                          await api.saveCharacter(last)
                          setRemovedCast(list=>list.filter(c=>c.id!==last.id))
                          await useStudioStore.getState().refreshCharacters()
                          pushToast('角色已恢复','success')
                        }catch(e){pushToast((e as Error).message,'error')}finally{setRestoring(false)}
                      }}>撤销删除</button>
                      <button title="清除本次会话的撤销列表" onClick={()=>setRemovedCast([])}>关闭</button>
                    </div>}
                    {characters.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        title="点击加入画布 · 右键管理角色"
                        onContextMenu={e=>{e.preventDefault();e.stopPropagation();openCharacterMenu({id:c.id,name:c.name,x:Math.min(innerWidth-166,e.clientX),y:Math.min(innerHeight-64,e.clientY)})}}
                        onClick={() => {
                          spawnAtCenter('image', { title: `角色 · ${c.name}`, prompt: c.prompt, mediaUrl: c.imageUrl || undefined });
                          pushToast(`已将角色「${c.name}」加入画布`, 'success');
                        }}
                        className="relative flex flex-col overflow-hidden rounded-xl border border-white/10 bg-zinc-900 text-left hover:border-sky-400/50"
                      >
                        {c.imageUrl || ['char-lin','char-chen'].includes(c.id) ?
                          <img alt="" className="aspect-square w-full object-cover" src={c.id==='char-lin'?'/plaza/linxia-courier.png':c.imageUrl || '/plaza/'+c.id+'.webp'}/> :
                          <div className="grid aspect-square w-full place-items-center bg-gradient-to-br from-sky-900 to-zinc-800 text-3xl">{c.name.slice(0,1)}</div>}
                        <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">{c.tag}</span>
                        <div className="p-2">
                          <div className="truncate text-[12px] font-medium text-white">{c.name}</div>
                          <div className="mt-0.5 line-clamp-2 text-[10px] text-zinc-400">{c.description}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {plazaTab === 'skill' && (
                  <div className="space-y-3">
                    {/* External Hot-Loaded Prompt/Generation Skills (`skills/*.md`) */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-emerald-300">
                        <span>效果增强 Skill（连线文生图/视频）</span>
                        <label className="cursor-pointer rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-200 hover:bg-emerald-500/25">
                          + 上传 .md
                          <input
                            type="file"
                            accept=".md,.txt,.json"
                            className="hidden"
                            onChange={async (e) => {
                              const f = e.target.files?.[0];
                              if (!f) return;
                              try {
                                const { skill } = await api.uploadPromptSkill(f);
                                await refreshPromptSkills();
                                pushToast(`已热加载 Skill「${skill.name}」`, 'success');
                              } catch (err) {
                                pushToast((err as Error).message, 'error');
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                      <div className="space-y-2">
                        {promptSkills.map((ps) => (
                          <div key={ps.id} className="rounded-2xl border border-emerald-400/20 bg-emerald-500/[0.04] p-2.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate text-[12px] font-medium text-zinc-100">{ps.name}</span>
                              <span className="shrink-0 text-[9.5px] text-zinc-500">{ps.filename}</span>
                            </div>
                            <div className="mt-1 line-clamp-2 text-[10.5px] text-zinc-400">{ps.description}</div>
                            <button
                              type="button"
                              onClick={() => {
                                const skNode = spawnAtCenter('skill', {
                                  title: `Skill · ${ps.name.slice(0, 14)}`,
                                  skillData: {
                                    skillId: ps.id,
                                    filename: ps.filename,
                                    name: ps.name,
                                    description: ps.description,
                                    promptPrefix: ps.promptPrefix,
                                    promptSuffix: ps.promptSuffix,
                                    negativePrompt: ps.negativePrompt,
                                    lora: ps.lora,
                                    loraStrength: ps.loraStrength,
                                    cfg: ps.cfg,
                                    steps: ps.steps,
                                    rawContent: ps.raw,
                                    strength: 1.0,
                                    enabled: true,
                                    useLlmRewrite: true,
                                  },
                                });
                                if (selectedNode && (selectedNode.kind === 'image' || selectedNode.kind === 'video')) {
                                  addEdge(skNode.id, selectedNode.id, 'skill', 'Skill 注入');
                                  pushToast(`已创建并连线「${ps.name}」至「${selectedNode.title}」`, 'success');
                                } else {
                                  pushToast(`已将「${ps.name}」放到画布，连线至图片/视频节点即刻生效`, 'success');
                                }
                              }}
                              className="mt-2 w-full rounded-xl bg-emerald-500/20 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/30"
                            >
                              {selectedNode && (selectedNode.kind === 'image' || selectedNode.kind === 'video')
                                ? `注入到「${selectedNode.title.slice(0, 8)}」`
                                : '放置为画布 Skill 节点'}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Canvas Subgraph Workflow Skills */}
                    <div className="border-t border-white/[0.07] pt-2.5">
                      <div className="mb-1.5 text-[11px] font-medium text-sky-300">画布工作流模板 Skill</div>
                      {skills.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-white/10 p-4 text-center text-[11px] text-zinc-500">
                          在画布上框选多个节点，点击上方「创建为Skill」即可沉淀工作流模板
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {skills.map((sk) => (
                            <div key={sk.id} className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
                              <div className="flex items-center justify-between">
                                <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-white">
                                  <ScrollText className="h-3.5 w-3.5 text-sky-400" /> {sk.name}
                                </span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await api.deleteSkill(sk.id);
                                    await refreshSkills();
                                  }}
                                  className="text-zinc-500 hover:text-rose-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              <div className="mt-1 text-[11px] text-zinc-400">{sk.description || `${sk.nodes.length} 个节点`}</div>
                              <button
                                type="button"
                                onClick={() => instantiateSkill(sk)}
                                className="mt-2.5 w-full rounded-xl bg-sky-500/20 py-1.5 text-[11.5px] font-medium text-sky-200 hover:bg-sky-500/30"
                              >
                                一键放置到画布 ({sk.nodes.length}节点)
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activePlazaCategory && <>
                  {['style','palette','composition'].includes(plazaTab)&&<div className="mb-2.5 flex gap-1 rounded-xl bg-black/20 p-1 text-xs">{['场景样片','同景对照'].map((title,i)=><button type="button" className="flex-1 rounded-lg py-1.5 text-zinc-400 aria-pressed:bg-white/10 aria-pressed:text-sky-300" key={title} aria-pressed={study===!!i} onClick={()=>showStudy(!!i)}>{title}</button>)}</div>}
                  {plazaTab==='camera'&&<p className="mb-2 text-xs text-sky-300">悬停播放 3 秒运镜演示</p>}
                  {presetTarget ? (
                    <p className="mb-3 truncate text-[11px] text-sky-300/90">
                      应用到 {presetTarget.title}（{presetTarget.kind === 'image' ? '图片' : '视频'}）· 再点取消
                    </p>
                  ) : !videoOnly ? (
                    <div className="mb-3 flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                      <span className="truncate">点击预设将新建</span>
                      <div className="flex shrink-0 gap-1 rounded-lg bg-black/25 p-0.5">
                        {([
                          { k: 'image' as const, lbl: '图片节点' },
                          { k: 'video' as const, lbl: '视频节点' },
                        ]).map((item) => (
                          <button
                            key={item.k}
                            type="button"
                            aria-pressed={plazaSpawnKind === item.k}
                            onClick={() => choosePlazaSpawnKind(item.k)}
                            className={`rounded-md px-2 py-0.5 text-[11px] transition-colors ${
                              plazaSpawnKind === item.k
                                ? 'bg-sky-500/25 font-medium text-sky-200'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            {item.lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="mb-3 truncate text-[11px] text-zinc-400">仅适配视频 · 点击预设将新建视频节点</p>
                  )}
                  <div className="plaza-items grid grid-cols-2 gap-2.5">
                    {activePlazaCategory.options.map(opt=>{
                      const chosen=presetTarget?.presets?.[activePlazaCategory.key]===opt.label;
                      return <button key={opt.id} type="button" aria-pressed={chosen} title={opt.promptToken}
                        onClick={()=>applyPresetFromPlaza(activePlazaCategory.key,opt.label)}
                        className={'group overflow-hidden rounded-xl border bg-[#202024] text-left hover:border-sky-400/60 '+(chosen?'border-sky-400':'border-white/10')}>
                        <PlazaPreview study={study&&['style','palette','composition'].includes(plazaTab)} id={opt.id} palette={plazaTab==='palette'?opt.swatch:undefined}/>
                        <div className="p-2">
                          <div className="text-xs text-zinc-100">{opt.label}{chosen&&<span className="float-right text-sky-300">✓</span>}</div>
                          <div className="mt-1 text-[10px] text-zinc-400">{captions[opt.id]}</div>
                        </div>
                      </button>
                    })}
                  </div>
                </>}
              </div>
            </>
          )}

          {/* TAB 3: 资产库 (Exact LibTV: 生成历史 / 我保存的 / 我上传的 + 本项目/全部项目 + 日期分组 + ··· 5项菜单) */}
          {activeSidebarTab === 'assets' && (
            <>
              {/* Top 3 Tabs with crisp active white underline */}
              <div className="flex items-center border-b border-white/[0.08] px-3 pt-1">
                <div className="grid flex-1 grid-cols-4 text-center text-[12px]">
                  {[
                    { k: 'all' as const, lbl: '全部' },
                    { k: 'history' as const, lbl: '生成历史' },
                    { k: 'saved' as const, lbl: '我保存的' },
                    { k: 'uploaded' as const, lbl: '我上传的' },
                  ].map((t) => (
                    <button
                      key={t.k}
                      type="button"
                      onClick={() => {
                        setAssetTab(t.k);
                        setAssetMenu(null);
                      }}
                      className={`relative py-2.5 transition-colors ${
                        assetTab === t.k ? 'font-medium text-white' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <span>{t.lbl}</span>
                      {assetTab === t.k && (
                        <span className="absolute bottom-0 left-3 right-3 h-[2px] rounded-full bg-white" />
                      )}
                    </button>
                  ))}
                </div>
                <button
                  type="button" title="打开全局资产库" aria-label="打开全局资产库"
                  className="rounded-lg p-1 text-zinc-400 hover:bg-white/[.08] hover:text-sky-300"
                  onClick={()=>window.dispatchEvent(new CustomEvent('studio-home',{detail:'assets'}))}>
                  <ArrowUpRight size={15}/>
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarTab(null)}
                  title="收起面板"
                  className="ml-1 rounded-lg p-1 text-zinc-500 hover:bg-white/[0.08] hover:text-white"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="px-3">{params.controls}</div>
              {/* Sub-header row: 本项目 | 全部项目   [上传] [筛选] [展开] */}
              <div className="relative flex items-center justify-between px-3.5 py-2.5 text-[12px]">
                <div className="flex items-center gap-3.5">
                  <button
                    type="button"
                    onClick={() => setAssetScope('project')}
                    className={`transition-colors ${
                      assetScope === 'project' ? 'font-medium text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    本项目
                  </button>
                  <button
                    type="button"
                    onClick={() => setAssetScope('all')}
                    className={`transition-colors ${
                      assetScope === 'all' ? 'font-medium text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    全部项目
                  </button>
                </div>

                <div className="flex items-center gap-2 text-zinc-400">
                  <button
                    type="button"
                    onClick={() => quickUploadRef.current?.click()}
                    title="上传本地图片 / 视频 / 音频"
                    className="rounded-lg p-1.5 transition-colors hover:bg-white/[0.08] hover:text-white"
                  >
                    <Upload className="h-3.5 w-3.5" />
                  </button>

                  <div className="relative" data-asset-filter="true">
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => setAssetFilterOpen((v) => !v)}
                      title="按素材类型与时间筛选"
                      className={`relative rounded-lg p-1.5 transition-colors hover:bg-white/[0.08] hover:text-white ${
                        assetTypeFilter !== 'all' || assetFilterOpen ? 'bg-white/[0.08] text-sky-300' : ''
                      }`}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      {assetTypeFilter !== 'all' && (
                        <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-sky-400" />
                      )}
                    </button>

                    {assetFilterOpen && (
                      <div
                        onMouseDown={(e) => e.stopPropagation()}
                        className="absolute right-0 top-[calc(100%+6px)] z-[60] w-[196px] rounded-[14px] border border-white/[0.1] bg-[#1F1F22]/[0.92] p-2.5 text-[12px] shadow-2xl backdrop-blur-2xl"
                      >
                        <div className="mb-1.5 text-[11px] text-zinc-500">素材类型</div>
                        <div className="grid grid-cols-2 gap-1">
                          {[
                            { k: 'all' as const, lbl: '全部' },
                            { k: 'video' as const, lbl: '视频' },
                            { k: 'image' as const, lbl: '图片' },
                            { k: 'audio' as const, lbl: '音频' },
                          ].map((f) => (
                            <button
                              key={f.k}
                              type="button"
                              onClick={() => setAssetTypeFilter(f.k)}
                              className={`rounded-lg px-2 py-1 text-left transition-colors ${
                                assetTypeFilter === f.k ? 'bg-white/[0.14] font-medium text-white' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
                              }`}
                            >
                              {f.lbl}
                            </button>
                          ))}
                        </div>
                        <div className="my-2 border-t border-white/[0.07]" />
                        <div className="mb-1.5 text-[11px] text-zinc-500">时间排序</div>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => setAssetSortOrder('desc')}
                            className={`rounded-lg px-2 py-1 text-left ${
                              assetSortOrder === 'desc' ? 'bg-white/[0.14] font-medium text-white' : 'text-zinc-400 hover:bg-white/[0.06]'
                            }`}
                          >
                            最新优先
                          </button>
                          <button
                            type="button"
                            onClick={() => setAssetSortOrder('asc')}
                            className={`rounded-lg px-2 py-1 text-left ${
                              assetSortOrder === 'asc' ? 'bg-white/[0.14] font-medium text-white' : 'text-zinc-400 hover:bg-white/[0.06]'
                            }`}
                          >
                            最早优先
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setSidebarExpanded(!sidebarExpanded)}
                    className="flex items-center gap-1 rounded-lg px-1.5 py-1 text-[12px] text-zinc-300 transition-colors hover:bg-white/[0.08] hover:text-white"
                  >
                    {sidebarExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                    <span>{sidebarExpanded ? '收起' : '展开'}</span>
                  </button>
                </div>
              </div>

              <div className="flex gap-3 px-4 py-2 text-xs text-sky-300">
                <button onClick={()=>setBatch(batch?null:[])}>{batch?'退出多选':'批量管理'}</button>
                {batch && <><button onClick={()=>setBatch(batch.length===displayedAssets.length?[]:displayedAssets.map(a=>a.id))}>{batch.length&&batch.length===displayedAssets.length?'取消全选':'全选当前列表'}</button>
                <button className="text-rose-300" disabled={!batch.length} onClick={async()=>{
                  if(!confirm('当前项目有 '+references(new Set(useStudioStore.getState().assets.filter(a=>batch.includes(a.id)).map(a=>a.url)))+' 个关联节点。移到回收站 '+batch.length+' 项？保留画布源文件。'))return;
                  const r=await fetch('/api/assets/remove-many',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:batch})});
                  if(!r.ok)return pushToast('批量删除失败','error');
                  setBatch(null);await refreshAssets();
                }}>删除 ({batch.length})</button></>}
              </div>
              {/* Date-Grouped Square Rounded Asset Cards */}
              <div className="flex-1 space-y-4 overflow-y-auto px-3.5 pb-4 pt-1">
                {groupedAssetsByDate.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <FolderClosed className="mb-2.5 h-8 w-8 text-zinc-600" />
                    <div className="text-[12px] text-zinc-400">
                      {params.active || assetTypeFilter !== 'all'
                        ? '当前筛选条件下没有匹配的资产'
                        : assetTab === 'saved'
                          ? '暂无收藏资产（点击卡片 ··· 选择「保存到资产」）'
                          : assetTab === 'uploaded'
                            ? '暂无上传素材，点击下方或右上角上传本地图片/视频/音频'
                            : assetTab === 'all'
                              ? assetScope === 'project'
                                ? '本项目暂无资产，可切换到全部项目查看'
                                : '暂无匹配的资产'
                              : '暂无生成历史记录'}
                    </div>
                    {params.active || assetTypeFilter !== 'all' ? (
                      <button
                        type="button"
                        onClick={() => {
                          params.reset();
                          setAssetTypeFilter('all');
                        }}
                        className="mt-3.5 flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3.5 py-1.5 text-[12px] text-sky-200 hover:bg-sky-500/25"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>清除筛选条件</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => quickUploadRef.current?.click()}
                        className="mt-3.5 flex items-center gap-1.5 rounded-xl bg-white/[0.09] px-3.5 py-1.5 text-[12px] text-zinc-200 hover:bg-white/[0.16]"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>上传素材</span>
                      </button>
                    )}
                  </div>
                ) : (
                  groupedAssetsByDate.map(([dateStr, items]) => (
                    <div key={dateStr}>
                      <div className="mb-2 text-[12px] font-medium tabular-nums text-zinc-400">{dateStr}</div>
                      <div className={`grid gap-2.5 ${sidebarExpanded ? 'grid-cols-4' : 'grid-cols-2'}`}>
                        {items.map((a) => (
                          <div
                            key={a.id}
                            title={a.name}
                            onClick={()=>batch?setBatch(batch.includes(a.id)?batch.filter(id=>id!==a.id):[...batch,a.id]):insertAssetToCanvas(a)}
                            aria-selected={batch?.includes(a.id)}
                            data-asset-select={batch ? (batch.includes(a.id)?'✓':'○'):undefined}
                            className="group relative aspect-square cursor-pointer overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#141417] transition-all hover:border-white/[0.24]"
                          >
                            {a.type === "image"||a.type === "video" ? (
 <PreviewTile url={a.url} name={a.name} video={a.type==="video"}/>
 ) : (
                              <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-[#191d28] to-[#131317] px-2 text-center">
                                <AudioLines className="h-6 w-6 text-sky-400" />
                                <span className="line-clamp-2 text-[10.5px] text-zinc-300">{a.name}</span>
                              </div>
                            )}

                            {/* Saved amber indicator top-right */}
                            {a.saved && (
                              <span className="pointer-events-none absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-amber-400 backdrop-blur-sm">
                                <Star className="h-2.5 w-2.5 fill-current" />
                              </span>
                            )}

                            {/* Bottom-left duration / resolution pill (exact match to screenshot) */}
                            {a.duration && a.duration > 0 ? (
                              <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/[0.72] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white backdrop-blur-sm">
                                {a.duration.toFixed(1)}s
                              </span>
                            ) : a.resolution ? (
                              <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-zinc-200 backdrop-blur-sm">
                                {a.resolution}
                              </span>
                            ) : null}

                            {/* Bottom-right circular `···` menu trigger (exact match to screenshot) */}
                            <button
                              type="button"
                              title="更多操作"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                const cardRect = e.currentTarget.closest('.group')?.getBoundingClientRect() || e.currentTarget.getBoundingClientRect();
                                const menuW = 192;
                                const menuH = 228;
                                const x = Math.max(12, Math.min(cardRect.left - 24, window.innerWidth - menuW - 14));
                                const y = cardRect.bottom + menuH + 10 > window.innerHeight
                                  ? Math.max(58, cardRect.top - menuH - 6)
                                  : cardRect.bottom + 6;
                                setAssetMenu((cur) => (cur?.asset.id === a.id ? null : { asset: a, x, y }));
                              }}
                              className={`absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-zinc-100 backdrop-blur-md transition-all hover:bg-black/90 ${
                                assetMenu?.asset.id === a.id ? 'bg-black/90 ring-1 ring-white/40' : ''
                              }`}
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {/* TAB 4: 添加节点 */}
          {activeSidebarTab === 'add' && (
            <>
              <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
                <span className="text-[13.5px] font-medium text-white">添加节点</span>
                <button type="button" onClick={() => setSidebarTab(null)} className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 space-y-1 overflow-y-auto p-3 text-[13px]">
              <div className="px-2 pb-2 text-[11px] text-zinc-400">选择要做的事，点一下就能添加节点</div>
                {[
                  { kind: 'text' as NodeKind, label: '文本', Icon: Type },
                  { kind: 'script' as NodeKind, label: '脚本生成器', Icon: FileText, isNew: true },
                  { kind: 'image' as NodeKind, label: '图片', Icon: ImageIcon },
                  { kind: 'video' as NodeKind, label: '视频', Icon: Play },
                  { kind: 'director' as NodeKind, label: '导演台', Icon: Clapperboard, isNew: true },
                  { kind: 'editor' as NodeKind, label: '剪辑器', Icon: Scissors },
                  { kind: 'audio' as NodeKind, label: '音频', Icon: AudioLines },
                  { kind: 'skill' as NodeKind, label: 'Skill 技能', Icon: ScrollText, isNew: true },
                  { kind: 'lora' as NodeKind, label: 'LoRA 权重', Icon: Sliders, isNew: true },
                ].map((item) => (
                  <button
                    key={item.kind}
                    type="button"
                    onClick={() => {
                      const n = spawnAtCenter(item.kind);
                      if (item.kind === 'director') setExpandedPanelNode(n.id);
                      setSidebarTab(null);
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-zinc-200 transition-colors hover:bg-white/[0.08]"
                  >
                    <span className="flex items-center gap-2.5">
                      <item.Icon className="h-4 w-4 text-zinc-400" />
                      <span>{item.label}</span>
                  <span className="text-[11px] text-zinc-400">{({
                    text:'写提示词或备注', script:'把故事拆成分镜', image:'文字生图、改图或超分',
                    video:'文字或图片生成视频', director:'调整人物姿势和机位',
                    editor:'拼接镜头并导出', audio:'生成配音或剪音频',
                    skill:'复用创作规则', lora:'给模型附加风格'
                  } as Partial<Record<NodeKind, string>>)[item.kind]}</span>
                    </span>
                    {item.isNew && <NewBadge />}
                  </button>
                ))}

                <div className="my-2 border-t border-white/[0.07]" />
                <div className="px-2 py-1 text-[11px] text-zinc-500">添加资源</div>
                <button
                  type="button"
                  onClick={() => { onTriggerUpload(); setSidebarTab(null); }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-zinc-200 hover:bg-white/[0.08]"
                >
                  <Upload className="h-4 w-4 text-zinc-400" />
                  <span>上传本地素材</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarTab('assets')}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-zinc-200 hover:bg-white/[0.08]"
                >
                  <FolderClosed className="h-4 w-4 text-zinc-400" />
                  <span>从生成历史选择</span>
                </button>
              </div>
            </>
          )}

          {/* TAB 5: 全部功能 (100% Real Local Tools — SeedVR2 + Kandinsky SR + H3 + MOSS + FFmpeg + 3D Rig) */}
          {activeSidebarTab === 'tools' && (
            <>
              <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
                <span className="text-[13.5px] font-medium text-white">全部功能</span>
                <button type="button" onClick={() => setSidebarTab(null)} className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              </div>
              <div className="px-3 pt-2.5">
                <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-black/30 px-2.5 py-1.5">
                  <Search className="h-3.5 w-3.5 text-zinc-500" />
                  <input
                    value={toolSearch}
                    onChange={(e) => setToolSearch(e.target.value)}
                    placeholder="搜索工作流体检、模型下载、环境快照、超分、导演台..."
                    className="w-full bg-transparent text-[12px] text-zinc-100 placeholder-zinc-500 outline-none select-text"
                  />
                </div>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto p-3">
                {toolGroups.map((grp) => {
                  const items = grp.items.filter(
                    (it) =>
                      !toolSearch.trim() ||
                      it.label.toLowerCase().includes(toolSearch.toLowerCase()) ||
                      it.desc.toLowerCase().includes(toolSearch.toLowerCase())
                  );
                  if (!items.length) return null;
                  return (
                    <div key={grp.title}>
                      <div className="mb-1.5 px-1.5 text-[11px] font-medium text-zinc-500">{grp.title}</div>
                      <div className="space-y-1">
                        {items.map((it) => (
                          <button
                            key={it.id}
                            type="button"
                            onClick={() => launchLocalTool(it.id)}
                            className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/[0.08]"
                          >
                            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.04] text-zinc-300">
                              <it.Icon className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 text-[12.5px] text-zinc-100">
                                <span className="truncate">{it.label}</span>
                                {it.badge === 'NEW' && <NewBadge />}
                                {it.badge && it.badge !== 'NEW' && (
                                  <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9.5px] text-emerald-300">
                                    {it.badge}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[10.5px] text-zinc-500">{it.desc}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* TAB 6: 自定义工作流工作区 */}
          {activeSidebarTab === 'workflows' && (
            <React.Suspense fallback={<div className="p-4 text-xs text-zinc-400">正在加载自定义工作流…</div>}>
              <CustomWorkflowsDrawer />
            </React.Suspense>
          )}

          {/* TAB 7: 云端算力工作区 */}
          {activeSidebarTab === 'cloud' && (
            <React.Suspense fallback={<div className="p-4 text-xs text-zinc-400">正在加载云端算力…</div>}>
              <CloudComputeDrawer />
            </React.Suspense>
          )}

          {/* TAB 8: 商业 API（闭源生图/生视频 + 多并发） */}
          {activeSidebarTab === 'apis' && (
            <React.Suspense fallback={<div className="p-4 text-xs text-zinc-400">正在加载商业 API 配置…</div>}>
              <MediaApiDrawer />
            </React.Suspense>
          )}
        </div>
      )}

      {/* Asset Card Floating `···` Context Menu (Exact LibTV 5-Action Menu) */}
      {characterMenu&&activeSidebarTab==='plaza'&&<div data-asset-menu data-character-menu className="fixed z-[290] rounded-xl border border-white/10 bg-[#202023] p-1 text-xs shadow-xl" style={{left:characterMenu.x,top:characterMenu.y}}>
       <button className="flex w-36 items-center gap-2 rounded-lg p-2 text-rose-300 hover:bg-rose-400/10" onClick={async()=>{
        const c=characterMenu;openCharacterMenu(null)
        if(!confirm('从角色库删除「'+c.name+'」？已有画布节点和图片文件会保留。'))return
        const removed=characters.find(item=>item.id===c.id)
        try{await api.deleteCharacter(c.id);if(removed)setRemovedCast(list=>[removed,...list].slice(0,20));await useStudioStore.getState().refreshCharacters();pushToast('已移除角色','success')}catch(err){pushToast((err as Error).message,'error')}
       }}>删除角色</button>
      </div>}
      {assetMenu && (
        <div
          data-asset-menu="true"
          style={{ left: assetMenu.x, top: Math.max(4, Math.min(assetMenu.y,innerHeight-348)),maxHeight:"90vh",overflowY:"auto" }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[65] w-[192px] rounded-[14px] border border-white/[0.11] bg-[#1F1F22]/[0.92] p-1.5 text-[13px] text-zinc-100 shadow-[0_18px_50px_rgba(0,0,0,0.82)] backdrop-blur-2xl"
        >
          <RecipeActions asset={assetMenu.asset} close={()=>setAssetMenu(null)}/>
          <button
            type="button"
            onClick={() => {
              insertAssetToCanvas(assetMenu.asset);
              setAssetMenu(null);
            }}
            className="flex w-full items-center rounded-[10px] px-3 py-2 text-left transition-colors hover:bg-white/[0.08]"
          >
            添加到画布
          </button>
          <button
            type="button"
            data-keep-agent="true"
            onClick={() => {
              attachAssetToAgent(assetMenu.asset);
              setAssetMenu(null);
            }}
            className="flex w-full items-center rounded-[10px] px-3 py-2 text-left transition-colors hover:bg-white/[0.08]"
          >
            添加到 Chat
          </button>
          <button
            type="button"
            onClick={async () => {
              const target = assetMenu.asset;
              setAssetMenu(null);
              await api.toggleAssetSaved(target.id);
              await refreshAssets();
              pushToast(target.saved ? '已从「我保存的」移出' : '已保存到「我保存的」资产库', 'success');
            }}
            className="flex w-full items-center rounded-[10px] px-3 py-2 text-left transition-colors hover:bg-white/[0.08]"
          >
            {assetMenu.asset.saved ? '取消保存' : '保存到资产'}
          </button>
          <button
            type="button"
            onClick={() => {
              downloadAssetFile(assetMenu.asset);
              setAssetMenu(null);
            }}
            className="flex w-full items-center rounded-[10px] px-3 py-2 text-left transition-colors hover:bg-white/[0.08]"
          >
            下载
          </button>
          <div className="my-1 border-t border-white/[0.08]" />
          <button
            type="button"
            onClick={async () => {
              const target = assetMenu.asset;
              setAssetMenu(null);
              await handleDeleteAsset(target);
            }}
            className="flex w-full items-center rounded-[10px] px-3 py-2 text-left text-rose-400 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
          >
            删除
          </button>
        </div>
      )}

      {/* Hotkeys Help Popover */}
      {showHotkeys && (
        <div
          data-hotkeys-popover="true"
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed bottom-12 left-[68px] z-[47] w-[368px] max-w-[80vw] rounded-2xl libtv-glass p-3.5 text-[11.5px] text-zinc-300"
        >
          <div className="mb-2 flex items-center justify-between font-medium text-white">
            <span>快捷键与操作</span>
            <button type="button" onClick={() => setShowHotkeys(false)} className="text-zinc-400 hover:text-white">×</button>
          </div>
          <Shortcuts/>
        </div>
      )}

      {/* Unified System Settings Modal */}
      {settingsOpen && (
        <React.Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            initialTab={settingsTab}
            cacheSettings={cacheSettings}
            onUpdateCacheSettings={handleUpdateCacheSettings}
            onManualClearCache={handleManualClearCache}
            clearingCache={clearingCache}
            onOpenFolderPicker={(initialDir, onPicked) => {
              setFolderPicker({ open: true, initialDir, onPicked });
            }}
            onClose={() => setSettingsOpen(false)}
          />
        </React.Suspense>
      )}

      {/* Instant Built-In Local Directory Browser Modal */}
      <FolderPickerModal
        open={Boolean(folderPicker?.open)}
        initialDir={folderPicker?.initialDir}
        title="选择自动保存目录"
        onClose={() => setFolderPicker(null)}
        onSelect={(picked) => {
          const cb = folderPicker?.onPicked;
          setFolderPicker(null);
          cb?.(picked);
        }}
      />
    </>
  );
};
