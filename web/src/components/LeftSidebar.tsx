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
} from 'lucide-react';
import { useStudioStore, type SidebarTab } from '../store/studioStore';
import type { AssetItem, CanvasNode, NodeKind } from '../types/canvas';
import { VIDEO_PRESET_CATEGORIES } from '../data/presets';
import { NewBadge } from './NewBadge';
import { CustomWorkflowsDrawer } from './CustomWorkflowsDrawer';
import { CloudComputeDrawer } from './CloudComputeDrawer';
import { api } from '../services/api';

interface Props {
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
export const LeftSidebar: React.FC<Props> = ({ onTriggerUpload }) => {
  const projectName = useStudioStore((s) => s.projectName);
  const setProjectName = useStudioStore((s) => s.setProjectName);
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
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const nodes = useStudioStore((s) => s.nodes);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const assets = useStudioStore((s) => s.assets);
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
  const saveToServer = useStudioStore((s) => s.saveToServer);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [nodeSearch, setNodeSearch] = useState('');
  const [plazaTab, setPlazaTab] = useState<'character' | 'style' | 'palette' | 'composition' | 'rhythm' | 'camera' | 'vfx' | 'skill'>('style');
  const [assetTab, setAssetTab] = useState<'history' | 'saved' | 'uploaded'>('history');
  const [assetScope, setAssetScope] = useState<'project' | 'all'>('all');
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

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      if (f.name.toLowerCase().endsWith('.zip')) {
        const res = await api.importBackupZip(f);
        await bootstrap();
        pushToast(`已从完整归档「${f.name}」恢复工程与 ${res.restoredMedia} 个媒体文件！`, 'success');
      } else {
        const text = await f.text();
        const parsed = JSON.parse(text);
        await api.importBackup(parsed);
        await bootstrap();
        pushToast(`已从备份「${f.name}」恢复全部工程、角色库与资产记录`, 'success');
      }
    } catch (err) {
      pushToast(`备份导入失败: ${(err as Error).message}`, 'error');
    }
    e.target.value = '';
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
        activeSidebarTab &&
        !target?.closest('[data-sidebar-drawer]') &&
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
  }, [activeSidebarTab, assetMenu, assetFilterOpen, showHotkeys, setSidebarTab]);

  const selectedNode: CanvasNode | null = useMemo(() => {
    if (selectedNodeIds.length !== 1) return null;
    return nodes.find((n) => n.id === selectedNodeIds[0]) || null;
  }, [nodes, selectedNodeIds]);

  const spawnAtCenter = (kind: NodeKind, overrides?: Partial<CanvasNode>) => {
    const cx = (window.innerWidth / 2 - panX) / zoom - 140 + (nodes.length % 4) * 28;
    const cy = (window.innerHeight / 2 - panY) / zoom - 110 + (nodes.length % 4) * 24;
    return addNode(kind, cx, cy, overrides);
  };

  // Launch real local tool from "全部功能"
  const launchLocalTool = async (toolId: string) => {
    const srcVideo =
      (selectedNode?.kind === 'video' && selectedNode.mediaUrl ? selectedNode : null) ||
      nodes.find((n) => n.kind === 'video' && n.mediaUrl) ||
      null;
    const srcImage =
      (selectedNode?.kind === 'image' && selectedNode.mediaUrl ? selectedNode : null) ||
      nodes.find((n) => n.kind === 'image' && n.mediaUrl) ||
      null;

    if (toolId === 'video_upscale_seedvr2' || toolId === 'video_upscale_kandinsky') {
      const mode = toolId === 'video_upscale_seedvr2' ? 'upscale_seedvr2' : 'upscale_kandinsky';
      const label = toolId === 'video_upscale_seedvr2' ? 'SeedVR2 视频超分' : 'Kandinsky VSR 2.0 超分';
      const node = spawnAtCenter('video', {
        title: label,
        videoMode: mode,
        prompt: `${label} (2x 高清增强，保留原音频)`,
        x: srcVideo ? srcVideo.x + srcVideo.width + 110 : undefined,
        y: srcVideo ? srcVideo.y : undefined,
      });
      if (srcVideo) addEdge(srcVideo.id, node.id, 'context', '超分源');
      pushToast(`已创建「${label}」节点，点击底部「生成」即可在本地执行 2x/4x 放大`, 'success');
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
        x: srcImage ? srcImage.x + srcImage.width + 110 : undefined,
        y: srcImage ? srcImage.y : undefined,
      });
      if (srcImage) addEdge(srcImage.id, node.id, 'ref_image', '超分源');
      pushToast(`已创建「${label}」节点，支持 2x / 4x 本地超分`, 'success');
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
            sampleRate: res.meta.audioSampleRate || 32000,
            channels: res.meta.audioChannels || 2,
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
    } else if (toolId === 'tool_hardware') {
      setHardwareModalOpen(true);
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
      const an = nodes.find((n) => n.kind === 'audio') || spawnAtCenter('audio', { title: toolId === 'audio_tts' ? 'AI 神经配音' : undefined });
      setExpandedPanelNode(an.id);
      setSidebarTab(null);
    }
  };

  const applyPresetFromPlaza = (catKey: 'style' | 'palette' | 'composition' | 'rhythm' | 'camera' | 'vfx', label: string, token: string) => {
    const target = selectedNode && (selectedNode.kind === 'video' || selectedNode.kind === 'image')
      ? selectedNode
      : spawnAtCenter('video', { title: `${label}镜头` });
    const nextPresets = { ...(target.presets || {}), [catKey]: label };
    const nextPrompt = target.prompt?.includes(token)
      ? target.prompt
      : target.prompt
        ? `${target.prompt.trim()}，${token}`
        : token;
    updateNode(target.id, { presets: nextPresets, prompt: nextPrompt });
    pushToast(`已将「${label}」应用至「${target.title}」`, 'success');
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
    const ext = asset.url.includes('.') ? asset.url.slice(asset.url.lastIndexOf('.')) : '';
    const baseName = asset.name.replace(/[^\w\u4e00-\u9fa5.-]+/g, '_');
    a.download = ext && !baseName.endsWith(ext) ? `${baseName}${ext}` : baseName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    pushToast(`已开始下载「${asset.name.slice(0, 18)}」`, 'success');
  };

  const handleDeleteAsset = async (asset: AssetItem) => {
    try {
      await api.deleteAsset(asset.id);
      await refreshAssets();
      pushToast(`已删除资产「${asset.name.slice(0, 18)}」`, 'info');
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
          sampleRate: 32000,
          channels: 2,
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
  ];

  const filteredNodes = nodes.filter((n) => !nodeSearch.trim() || n.title.toLowerCase().includes(nodeSearch.toLowerCase()));

  const displayedAssets = useMemo(() => {
    let list = assets;
    if (assetTab === 'saved') {
      list = list.filter((a) => Boolean(a.saved));
    } else if (assetTab === 'uploaded') {
      list = list.filter((a) => a.source === 'upload');
    } else {
      list = list.filter((a) => a.source !== 'upload');
    }
    if (assetScope === 'project') {
      list = list.filter((a) => !a.projectName || a.projectName === projectName);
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
  }, [assets, assetTab, assetScope, projectName, assetTypeFilter, assetSortOrder]);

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
      title: '创作小工具',
      items: [
        { id: 'tool_director', label: '3D 骨骼导演台 (3ds Max)', badge: 'NEW', Icon: Clapperboard, desc: '19关节可动骨骼摆姿 + Q/W/E/R 操控' },
        { id: 'tool_characters', label: '角色造型库', Icon: UserPlus, desc: '管理主角定妆照与 Ref2VA 绑定' },
        { id: 'tool_script', label: 'AI 剧本拆镜头', badge: 'NEW', Icon: FileText, desc: '一键拆解长剧本并批量建节点' },
        { id: 'tool_hardware', label: '本机环境 & 12套工作流', Icon: Cpu, desc: '本机显存监控 / 导出 JSON' },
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
          {/* Brand icon mark + Qiyu Studio label */}
          <div className="flex shrink-0 items-center gap-1.5" title="Qiyu Studio">
            <img
              src="/app-icon-512.png?v=4"
              alt="Qiyu Studio"
              className="h-7 w-7 shrink-0 rounded-lg object-cover shadow"
            />
            <span className="hidden text-[12.5px] font-semibold tracking-tight text-zinc-100 xl:inline">
              Qiyu Studio
            </span>
          </div>
          {editingTitle ? (
            <input
              autoFocus
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              onBlur={() => setEditingTitle(false)}
              onKeyDown={(e) => e.key === 'Enter' && setEditingTitle(false)}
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
          <div className="flex max-w-[340px] items-center gap-1 overflow-x-auto">
            {canvases.map((cv) => {
              const isActive = cv.id === activeCanvasId;
              const cnt = isActive ? nodes.length : cv.nodes.length;
              return (
                <div
                  key={cv.id}
                  onClick={() => switchCanvas(cv.id)}
                  className={`group flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px] transition-colors ${
                    isActive
                      ? 'border-sky-400/35 bg-white/[0.09] text-zinc-100'
                      : 'border-white/[0.06] bg-white/[0.02] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
                  }`}
                >
                  <Layers className={`h-3 w-3 ${isActive ? 'text-sky-400' : 'text-zinc-500'}`} />
                  <span>{cv.name}</span>
                  <span className="rounded bg-white/10 px-1 text-[10px] text-zinc-400">{cnt}</span>
                  {canvases.length > 1 && (
                    <button
                      type="button"
                      title="删除画布"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteCanvas(cv.id);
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
              onClick={() => createCanvas()}
              title="新建分集/子画布"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-dashed border-white/15 text-zinc-400 hover:border-sky-400/45 hover:bg-white/[0.06] hover:text-white"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>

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
            <button
              type="button"
              onClick={() => saveToServer()}
              title={saveStatus === 'saving' ? '正在自动保存…' : '保存画布工程（已开启自动保存）'}
              className="flex h-7 items-center gap-1 rounded-lg px-1.5 text-[10.5px] text-zinc-400 hover:bg-white/[0.08] hover:text-white"
            >
              <Save className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">{saveStatus === 'saving' ? '保存中…' : '已自动保存'}</span>
            </button>
            <a
              href="/api/backup/export"
              download
              title="导出轻量工程配置 JSON"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white"
            >
              <Download className="h-3.5 w-3.5" />
            </a>
            <a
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

        {/* Right: Render Queue + Local RTX 4080S / ComfyUI status + Quick Export */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            data-queue-toggle="true"
            onClick={() => setQueueDrawerOpen(!queueDrawerOpen)}
            title="打开本地渲染队列抽屉"
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${
              activeQueueCount > 0 || queueDrawerOpen
                ? 'border-sky-400/45 bg-sky-500/18 text-sky-200'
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

          <button
            type="button"
            onClick={() => (comfy.mode === 'cloud' ? setSidebarTab('cloud') : setHardwareModalOpen(true))}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] transition-colors ${
              comfy.mode === 'cloud'
                ? 'border-violet-400/40 bg-violet-500/15 text-violet-100 hover:bg-violet-500/25'
                : 'border-white/[0.08] bg-white/[0.04] text-zinc-200 hover:border-sky-400/40 hover:bg-white/[0.08]'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${comfy.connected ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'}`} />
            {comfy.mode === 'cloud' ? (
              <Cloud className="h-3.5 w-3.5 text-violet-300" />
            ) : (
              <Cpu className="h-3.5 w-3.5 text-sky-400" />
            )}
            <span>
              {comfy.mode === 'cloud'
                ? comfy.connected
                  ? `云端 · ${comfy.activeProfileName || '已就绪'}`
                  : `云端未连通 · ${comfy.activeProfileName || ''}`
                : comfy.connected
                  ? 'ComfyUI 就绪'
                  : '点击启动 ComfyUI'}
            </span>
            {comfy.mode === 'cloud' && comfy.remoteGpu ? (
              <span className="text-violet-200/80 hidden lg:inline">
                · {comfy.remoteGpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')} {(comfy.remoteGpu.vramFreeMB / 1024).toFixed(1)}G可用
              </span>
            ) : (
              hardware && (
                <span className="text-zinc-400 hidden lg:inline">
                  · {hardware.gpu.name && !/unknown/i.test(hardware.gpu.name) ? hardware.gpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '') : '本机GPU'}{' '}
                  {(hardware.gpu.vramFreeMB / 1024).toFixed(1)}G可用
                </span>
              )
            )}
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
        <div className="flex w-full flex-col items-center gap-1 px-1">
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
                className={`group flex w-full flex-col items-center justify-center gap-1 rounded-xl py-2 transition-all ${
                  active
                    ? 'bg-sky-500/18 text-sky-300'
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
        <div className="flex flex-col items-center gap-1.5">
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
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className={`fixed bottom-4 left-[66px] top-[56px] z-[45] flex flex-col overflow-hidden rounded-[18px] border border-white/[0.09] bg-[#18181A]/96 shadow-[0_24px_64px_rgba(0,0,0,0.72)] backdrop-blur-2xl transition-all duration-200 ${
            activeSidebarTab === 'assets' && sidebarExpanded
              ? 'w-[660px]'
              : activeSidebarTab === 'workflows' || activeSidebarTab === 'cloud'
                ? 'w-[372px]'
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
                    value={nodeSearch}
                    onChange={(e) => setNodeSearch(e.target.value)}
                    placeholder="搜索画布节点..."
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
                              {n.status === 'running' ? `渲染中 ${n.progress || 0}%` : n.resolution || n.kind.toUpperCase()}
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
                <button type="button" onClick={() => setSidebarTab(null)} className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              </div>
              <div className="flex gap-1 overflow-x-auto border-b border-white/[0.06] px-3 py-2 text-[12px]">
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
                    className={`shrink-0 rounded-lg px-2.5 py-1 transition-colors ${
                      plazaTab === t.k ? 'bg-white/[0.12] font-medium text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {t.lbl}
                  </button>
                ))}
              </div>
              <div className="flex-1 overflow-y-auto p-3">
                {plazaTab === 'character' && (
                  <div className="grid grid-cols-2 gap-2.5">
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
                    {characters.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          spawnAtCenter('image', { title: `角色 · ${c.name}`, prompt: c.prompt, mediaUrl: c.imageUrl || undefined });
                          pushToast(`已将角色「${c.name}」加入画布`, 'success');
                        }}
                        className="flex h-[126px] flex-col justify-between overflow-hidden rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#232630] to-[#17171a] p-2.5 text-left hover:border-sky-400/50"
                      >
                        <span className="inline-block w-fit rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-300">{c.tag}</span>
                        <div>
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

                {activePlazaCategory && (
                  <div className="grid grid-cols-2 gap-2.5">
                    {activePlazaCategory.options.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => applyPresetFromPlaza(activePlazaCategory.key, opt.label, opt.promptToken)}
                        className="group overflow-hidden rounded-2xl border border-white/[0.08] bg-[#202024] text-left transition-all hover:border-sky-400/60"
                      >
                        <div
                          style={{ background: opt.swatch }}
                          className="h-[78px] w-full transition-transform duration-200 group-hover:scale-105"
                        />
                        <div className="p-2">
                          <div className="truncate text-[12px] font-medium text-zinc-100">{opt.label}</div>
                          <div className="mt-0.5 truncate text-[10px] text-zinc-500">{opt.promptToken}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* TAB 3: 资产库 (Exact LibTV: 生成历史 / 我保存的 / 我上传的 + 本项目/全部项目 + 日期分组 + ··· 5项菜单) */}
          {activeSidebarTab === 'assets' && (
            <>
              {/* Top 3 Tabs with crisp active white underline */}
              <div className="flex items-center border-b border-white/[0.08] px-3 pt-1">
                <div className="grid flex-1 grid-cols-3 text-center text-[13px]">
                  {[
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
                  type="button"
                  onClick={() => setSidebarTab(null)}
                  title="收起面板"
                  className="ml-1 rounded-lg p-1 text-zinc-500 hover:bg-white/[0.08] hover:text-white"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                </button>
              </div>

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
                        className="absolute right-0 top-[calc(100%+6px)] z-[60] w-[196px] rounded-[14px] border border-white/[0.1] bg-[#1F1F22]/98 p-2.5 text-[12px] shadow-2xl backdrop-blur-2xl"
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

              {/* Date-Grouped Square Rounded Asset Cards */}
              <div className="flex-1 space-y-4 overflow-y-auto px-3.5 pb-4 pt-1">
                {groupedAssetsByDate.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <FolderClosed className="mb-2.5 h-8 w-8 text-zinc-600" />
                    <div className="text-[12px] text-zinc-500">
                      {assetTab === 'saved'
                        ? '暂无收藏资产（点击卡片 ··· 选择「保存到资产」）'
                        : assetTab === 'uploaded'
                          ? '暂无上传素材，点击下方或右上角上传本地图片/视频/音频'
                          : '暂无生成历史记录'}
                    </div>
                    <button
                      type="button"
                      onClick={() => quickUploadRef.current?.click()}
                      className="mt-3.5 flex items-center gap-1.5 rounded-xl bg-white/[0.09] px-3.5 py-1.5 text-[12px] text-zinc-200 hover:bg-white/[0.16]"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>上传素材</span>
                    </button>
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
                            onClick={() => insertAssetToCanvas(a)}
                            className="group relative aspect-square cursor-pointer overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#141417] transition-all hover:border-white/[0.24]"
                          >
                            {a.type === 'image' ? (
                              <img src={a.url} alt={a.name} className="h-full w-full object-cover" draggable={false} />
                            ) : a.type === 'video' ? (
                              <video
                                src={a.url}
                                muted
                                loop
                                playsInline
                                onMouseEnter={(e) => { e.currentTarget.play().catch(() => {}); }}
                                onMouseLeave={(e) => { e.currentTarget.pause(); e.currentTarget.currentTime = 0; }}
                                className="h-full w-full object-cover"
                              />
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
                              <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/72 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white backdrop-blur-sm">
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
                    placeholder="搜索超分、视频、图片、导演台功能..."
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
          {activeSidebarTab === 'workflows' && <CustomWorkflowsDrawer />}

          {/* TAB 7: 云端算力工作区 */}
          {activeSidebarTab === 'cloud' && <CloudComputeDrawer />}
        </div>
      )}

      {/* Asset Card Floating `···` Context Menu (Exact LibTV 5-Action Menu) */}
      {assetMenu && (
        <div
          data-asset-menu="true"
          style={{ left: assetMenu.x, top: assetMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[65] w-[192px] rounded-[14px] border border-white/[0.11] bg-[#1F1F22]/98 p-1.5 text-[13px] text-zinc-100 shadow-[0_18px_50px_rgba(0,0,0,0.82)] backdrop-blur-2xl"
        >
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
          className="fixed bottom-12 left-[68px] z-[47] w-[260px] rounded-2xl libtv-glass p-3.5 text-[11.5px] text-zinc-300"
        >
          <div className="mb-2 flex items-center justify-between font-medium text-white">
            <span>画布 & 3ds Max 导演台快捷键</span>
            <button type="button" onClick={() => setShowHotkeys(false)} className="text-zinc-400 hover:text-white">×</button>
          </div>
          <div className="space-y-1 text-[11px] text-zinc-400">
            <div><span className="text-zinc-200">Ctrl + Z / Y</span> · 撤销 / 重做画布操作</div>
            <div><span className="text-zinc-200">Ctrl + A / D</span> · 全选节点 / 快速复制节点</div>
            <div><span className="text-zinc-200">双击空白</span> · 添加节点</div>
            <div><span className="text-zinc-200">左键框选</span> · 弹出批量操作条 / 串行渲染</div>
            <div><span className="text-zinc-200">Ctrl + G</span> · 选中节点打组</div>
            <div><span className="text-zinc-200">V / C / M</span> · 选择 / 连线 / 导航小地图</div>
            <div><span className="text-zinc-200">Space + 拖拽</span> · 平移画布</div>
            <div className="mt-1.5 border-t border-white/10 pt-1.5 text-sky-300">3D 骨骼导演台 (3ds Max 逻辑)：</div>
            <div><span className="text-zinc-200">Q / W / E / R</span> · 选择 / 移动 / 旋转 / 缩放</div>
            <div><span className="text-zinc-200">中键 / Alt+中键</span> · 平移 / 环绕视图</div>
            <div><span className="text-zinc-200">F / L / T / P / Z</span> · 前/左/顶/透视/聚焦</div>
          </div>
        </div>
      )}
    </>
  );
};
