import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, Upload } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import type { CanvasNode, NodeKind } from '../types/canvas';
import { EmptyCanvasGuide } from './EmptyCanvasGuide';
import { AddNodeMenu } from './AddNodeMenu';
import { AddContextMenu } from './AddContextMenu';
import { BottomToolbar } from './BottomToolbar';
import { LeftSidebar } from './LeftSidebar';
import { MultiSelectToolbar } from './MultiSelectToolbar';
import { BottomEditorDock } from './BottomEditorDock';
import { NodeCard } from './NodeCard';
import { NodeFloatingConsole } from './NodeFloatingConsole';
import { AgentDrawer } from './AgentDrawer';
import { AssetHistoryModal } from './AssetHistoryModal';
import { HardwareWorkflowModal } from './HardwareWorkflowModal';
import { RenderQueueDrawer } from './RenderQueueDrawer';
import { VideoToolsModal } from './VideoToolsModal';
import { CompareModal } from './CompareModal';
import { CanvasMinimap } from './CanvasMinimap';
import { ScriptPanel } from './panels/ScriptPanel';
import { DirectorPanel } from './panels/DirectorPanel';
import { EditorPanel } from './panels/EditorPanel';
import { AudioPanel } from './panels/AudioPanel';
import { SkillPanel } from './panels/SkillPanel';
import { api } from '../services/api';

interface AddMenuState {
  screenX: number;
  screenY: number;
  worldX: number;
  worldY: number;
}

interface ContextMenuState {
  screenX: number;
  screenY: number;
  anchorNode: CanvasNode;
  direction: 'upstream' | 'downstream';
}

interface DragWireState {
  anchorNode: CanvasNode;
  side: 'left' | 'right';
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  moved: boolean;
}

export const InfiniteCanvas: React.FC = () => {
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const groups = useStudioStore((s) => s.groups);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const selectedEdgeId = useStudioStore((s) => s.selectedEdgeId);
  const panX = useStudioStore((s) => s.panX);
  const panY = useStudioStore((s) => s.panY);
  const zoom = useStudioStore((s) => s.zoom);
  const toolMode = useStudioStore((s) => s.toolMode);
  const expandedPanelNodeId = useStudioStore((s) => s.expandedPanelNodeId);
  const toasts = useStudioStore((s) => s.toasts);
  const projectName = useStudioStore((s) => s.projectName);

  const setViewport = useStudioStore((s) => s.setViewport);
  const setZoom = useStudioStore((s) => s.setZoom);
  const fitView = useStudioStore((s) => s.fitView);
  const setToolMode = useStudioStore((s) => s.setToolMode);
  const addNode = useStudioStore((s) => s.addNode);
  const moveNodes = useStudioStore((s) => s.moveNodes);
  const selectNodes = useStudioStore((s) => s.selectNodes);
  const selectEdge = useStudioStore((s) => s.selectEdge);
  const addEdge = useStudioStore((s) => s.addEdge);
  const deleteSelected = useStudioStore((s) => s.deleteSelected);
  const duplicateNodes = useStudioStore((s) => s.duplicateNodes);
  const groupSelected = useStudioStore((s) => s.groupSelected);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const pushHistory = useStudioStore((s) => s.pushHistory);
  const toggleMinimap = useStudioStore((s) => s.toggleMinimap);
  const setExpandedPanelNode = useStudioStore((s) => s.setExpandedPanelNode);
  const openAssetModal = useStudioStore((s) => s.openAssetModal);
  const pushToast = useStudioStore((s) => s.pushToast);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
  const refreshPromptSkills = useStudioStore((s) => s.refreshPromptSkills);

  const canvasRef = useRef<HTMLDivElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const pendingUploadPos = useRef<{ x: number; y: number }>({ x: 240, y: 180 });
  const dragEnterDepthRef = useRef(0);

  const [addMenu, setAddMenu] = useState<AddMenuState | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [dragWire, setDragWire] = useState<DragWireState | null>(null);
  const [connectStartNodeId, setConnectStartNodeId] = useState<string | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [isFileDragOver, setIsFileDragOver] = useState(false);

  // Panning / dragging / marquee refs
  const panDrag = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number }>({
    active: false, sx: 0, sy: 0, ox: 0, oy: 0,
  });
  const nodeDrag = useRef<{ active: boolean; ids: string[]; lx: number; ly: number; pushed: boolean }>({
    active: false, ids: [], lx: 0, ly: 0, pushed: false,
  });
  const suppressPortClickRef = useRef(false);
  const [marquee, setMarquee] = useState<null | { x1: number; y1: number; x2: number; y2: number }>(null);

  const screenToWorld = useCallback(
    (sx: number, sy: number) => ({
      x: (sx - panX) / zoom,
      y: (sy - panY) / zoom,
    }),
    [panX, panY, zoom]
  );

  // Global keyboard shortcuts (Ctrl+G group, Delete, V/C tool modes, Space pan)
  useEffect(() => {
    const isEditing = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      return ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isEditing(e.target)) {
        setSpaceDown(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        groupSelected();
        return;
      }
      if (isEditing(e.target)) return;
      if (e.key === 'Escape' && expandedPanelNodeId) {
        e.preventDefault();
        setExpandedPanelNode(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectNodes(nodes.map((n) => n.id));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedNodeIds.length > 0) {
        e.preventDefault();
        duplicateNodes(selectedNodeIds);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelected();
      } else if (e.key.toLowerCase() === 'v') {
        setToolMode('select');
      } else if (e.key.toLowerCase() === 'c') {
        setToolMode('connect');
      } else if (e.key.toLowerCase() === 'm') {
        toggleMinimap();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [deleteSelected, duplicateNodes, expandedPanelNodeId, groupSelected, nodes, redo, selectNodes, selectedNodeIds, setExpandedPanelNode, setToolMode, toggleMinimap, undo]);

  // Smooth non-passive mouse wheel zoom around cursor (never zooms canvas while scrolling inside modals/drawers/textareas!)
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onNativeWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          '[data-sidebar-drawer], [data-asset-menu], [data-hotkeys-popover], [data-console-pop], .fixed.inset-0, textarea, select'
        )
      ) {
        return;
      }
      // Also skip if hovering a scrollable overlay drawer (e.g. RenderQueueDrawer, AgentDrawer)
      let cur: HTMLElement | null = target;
      while (cur && cur !== el) {
        const style = window.getComputedStyle(cur);
        if (
          (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
          cur.scrollHeight > cur.clientHeight + 2
        ) {
          return;
        }
        cur = cur.parentElement;
      }
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.09 : 0.92;
      const curZoom = useStudioStore.getState().zoom;
      setZoom(curZoom * factor, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => el.removeEventListener('wheel', onNativeWheel);
  }, [setZoom]);

  // Canvas background mousedown (Pan or Marquee Select)
  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    setAddMenu(null);
    setContextMenu(null);
    setConnectStartNodeId(null);

    const middleOrRight = e.button === 1 || e.button === 2;
    if (middleOrRight || spaceDown) {
      panDrag.current = { active: true, sx: e.clientX, sy: e.clientY, ox: panX, oy: panY };
      return;
    }

    if (e.button === 0) {
      selectNodes([]);
      selectEdge(null);
      setMarquee({ x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY });
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent) => {
    if (panDrag.current.active) {
      const dx = e.clientX - panDrag.current.sx;
      const dy = e.clientY - panDrag.current.sy;
      setViewport(panDrag.current.ox + dx, panDrag.current.oy + dy, zoom);
      return;
    }

    if (nodeDrag.current.active) {
      const dx = (e.clientX - nodeDrag.current.lx) / zoom;
      const dy = (e.clientY - nodeDrag.current.ly) / zoom;
      if (!nodeDrag.current.pushed && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
        nodeDrag.current.pushed = true;
        pushHistory();
      }
      nodeDrag.current.lx = e.clientX;
      nodeDrag.current.ly = e.clientY;
      moveNodes(nodeDrag.current.ids, dx, dy);
      return;
    }

    if (dragWire) {
      const w = screenToWorld(e.clientX, e.clientY);
      const dist = Math.hypot(w.x - dragWire.startX, w.y - dragWire.startY);
      setDragWire({ ...dragWire, curX: w.x, curY: w.y, moved: dragWire.moved || dist > 10 });
      return;
    }

    if (marquee) {
      setMarquee((m) => (m ? { ...m, x2: e.clientX, y2: e.clientY } : null));
    }
  };

  const connectPairSmart = (srcNode: CanvasNode, dstNode: CanvasNode) => {
    const role =
      srcNode.kind === 'skill'
        ? 'skill'
        : srcNode.kind === 'lora'
          ? 'lora'
          : srcNode.kind === 'image'
            ? 'first_frame'
            : srcNode.kind === 'audio'
              ? 'audio'
              : 'context';
    const label =
      srcNode.kind === 'skill'
        ? 'Skill 注入'
        : srcNode.kind === 'lora'
          ? `LoRA ${(srcNode.loraData?.strength ?? 0.85).toFixed(2)}x`
          : srcNode.kind === 'text'
            ? '提示词'
            : srcNode.kind === 'audio'
              ? '32kHz'
              : undefined;
    addEdge(srcNode.id, dstNode.id, role, label);
    pushToast(`已建立连线：${srcNode.title} → ${dstNode.title}`, 'success');
  };

  const handleCanvasMouseUp = (e: React.MouseEvent) => {
    panDrag.current.active = false;
    nodeDrag.current.active = false;

    if (dragWire) {
      if (dragWire.moved) {
        suppressPortClickRef.current = true;
        window.setTimeout(() => { suppressPortClickRef.current = false; }, 120);
        // Generous world-space magnetic hit-test covering both the target card AND its ±46px port corridors!
        const w = screenToWorld(e.clientX, e.clientY);
        const hitNode = [...nodes]
          .reverse()
          .find(
            (n) =>
              n.id !== dragWire.anchorNode.id &&
              w.x >= n.x - 46 &&
              w.x <= n.x + n.width + 46 &&
              w.y >= n.y - 26 &&
              w.y <= n.y + n.height + 36
          );
        if (hitNode) {
          if (dragWire.side === 'right') {
            connectPairSmart(dragWire.anchorNode, hitNode);
          } else {
            connectPairSmart(hitNode, dragWire.anchorNode);
          }
        } else {
          // Released wire in empty space -> open type-aware AddContextMenu at cursor!
          setContextMenu({
            screenX: e.clientX,
            screenY: e.clientY,
            anchorNode: dragWire.anchorNode,
            direction: dragWire.side === 'left' ? 'upstream' : 'downstream',
          });
        }
      }
      setDragWire(null);
    }

    if (marquee) {
      const minSx = Math.min(marquee.x1, marquee.x2);
      const maxSx = Math.max(marquee.x1, marquee.x2);
      const minSy = Math.min(marquee.y1, marquee.y2);
      const maxSy = Math.max(marquee.y1, marquee.y2);
      if (maxSx - minSx > 8 || maxSy - minSy > 8) {
        const p1 = screenToWorld(minSx, minSy);
        const p2 = screenToWorld(maxSx, maxSy);
        const hits = nodes
          .filter((n) => n.x + n.width >= p1.x && n.x <= p2.x && n.y + n.height >= p1.y && n.y <= p2.y)
          .map((n) => n.id);
        selectNodes(hits);
      }
      setMarquee(null);
    }
  };

  // Double-click blank canvas -> exact LibTV `添加节点` menu
  const handleDoubleClick = (e: React.MouseEvent) => {
    const w = screenToWorld(e.clientX, e.clientY);
    setContextMenu(null);
    setAddMenu({ screenX: e.clientX, screenY: e.clientY, worldX: w.x, worldY: w.y });
  };

  const handleMouseDownCard = (e: React.MouseEvent, node: CanvasNode) => {
    e.stopPropagation();
    setAddMenu(null);
    setContextMenu(null);

    if (toolMode === 'connect') {
      if (!connectStartNodeId) {
        setConnectStartNodeId(node.id);
        pushToast(`已选连线起点「${node.title}」，请点击目标节点完成连接`, 'info');
      } else if (connectStartNodeId !== node.id) {
        addEdge(connectStartNodeId, node.id, 'context');
        setConnectStartNodeId(null);
        pushToast('节点连线成功', 'success');
      }
      return;
    }

    let nextSelected = selectedNodeIds;
    if (e.shiftKey) {
      nextSelected = selectedNodeIds.includes(node.id)
        ? selectedNodeIds.filter((id) => id !== node.id)
        : [...selectedNodeIds, node.id];
      selectNodes(nextSelected);
    } else if (!selectedNodeIds.includes(node.id)) {
      nextSelected = [node.id];
      selectNodes(nextSelected);
    }

    nodeDrag.current = { active: true, ids: nextSelected, lx: e.clientX, ly: e.clientY, pushed: false };
  };

  const handleClickPort = (e: React.MouseEvent, node: CanvasNode, side: 'left' | 'right') => {
    if (suppressPortClickRef.current) return;
    setAddMenu(null);
    setContextMenu({
      screenX: e.clientX,
      screenY: e.clientY,
      anchorNode: node,
      direction: side === 'left' ? 'upstream' : 'downstream',
    });
  };

  const handleStartDragPort = (_e: React.MouseEvent, node: CanvasNode, side: 'left' | 'right') => {
    const startX = side === 'left' ? node.x - 16 : node.x + node.width + 16;
    const startY = node.y + 24 + node.height / 2;
    setDragWire({ anchorNode: node, side, startX, startY, curX: startX, curY: startY, moved: false });
  };

  const handleDropOnPort = (e: React.MouseEvent, targetNode: CanvasNode) => {
    if (!dragWire || !dragWire.moved || dragWire.anchorNode.id === targetNode.id) return;
    e.stopPropagation();
    suppressPortClickRef.current = true;
    window.setTimeout(() => { suppressPortClickRef.current = false; }, 120);
    if (dragWire.side === 'right') {
      connectPairSmart(dragWire.anchorNode, targetNode);
    } else {
      connectPairSmart(targetNode, dragWire.anchorNode);
    }
    setDragWire(null);
  };

  const handleQuickCreate = (kind: 'script' | 'image' | 'video' | 'audio') => {
    const cx = (window.innerWidth / 2 - panX) / zoom - 170;
    const cy = (window.innerHeight / 2 - panY) / zoom - 150;
    const created = addNode(kind, cx, cy);
    if (kind === 'script' || kind === 'audio') {
      setExpandedPanelNode(created.id);
    }
  };

  const ingestExternalFiles = async (files: File[], worldX: number, worldY: number) => {
    if (!files.length) return;
    let placedCount = 0;
    let uploadedAssets = false;
    let uploadedSkills = false;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const isSkillFile = ['md', 'txt', 'json'].includes(ext) || file.type === 'text/markdown' || file.type === 'application/json';
      const isLoraFile = ext === 'safetensors';
      const isScriptDocFile = ['xlsx', 'xls', 'csv', 'docx', 'pdf'].includes(ext);
      const wx = Math.round(worldX + i * 44);
      const wy = Math.round(worldY + i * 34);

      try {
        if (isScriptDocFile) {
          pushToast(`正在解析剧本文档「${file.name}」…`, 'info');
          const res = await api.importScriptDoc(file);
          const parsedShots = (res.shots || []) as unknown as import('../types/canvas').ScriptShot[];
          const dur = res.totalDurationSec || res.recommendedDurationSec || 60;
          const cnt = parsedShots.length || res.recommendedShotCount || 6;
          const scNode = addNode('script', wx - 160, wy - 110, {
            title: `脚本 · ${res.title.slice(0, 14)}`,
            scriptData: {
              story: res.story,
              targetDurationSec: dur,
              shotCount: cnt,
              shots: parsedShots,
            },
          });
          setExpandedPanelNode(scNode.id);
          pushToast(res.summary, 'success');
          placedCount += 1;
        } else if (isLoraFile) {
          pushToast(`正在导入 LoRA「${file.name}」至本地权重仓…`, 'info');
          const res = await api.uploadLora(file);
          await useStudioStore.getState().refreshComfy();
          const targetNode = nodes.find(
            (n) =>
              (n.kind === 'image' || n.kind === 'video') &&
              worldX >= n.x &&
              worldX <= n.x + n.width &&
              worldY >= n.y &&
              worldY <= n.y + n.height + 28
          );
          const lx = targetNode ? Math.max(40, targetNode.x - 420) : wx - 160;
          const ly = targetNode ? targetNode.y : wy - 100;
          const shortTitle = file.name.replace(/\.safetensors$/i, '').slice(0, 16);
          const loraNode = addNode('lora', lx, ly, {
            title: `LoRA · ${shortTitle}`,
            loraData: {
              loraName: res.loraName,
              strength: 0.85,
              triggerWord: '',
              enabled: true,
            },
          });
          if (targetNode) {
            addEdge(loraNode.id, targetNode.id, 'lora', 'LoRA 0.85x');
            pushToast(`已导入 LoRA「${shortTitle}」并自动挂载到「${targetNode.title}」`, 'success');
          } else {
            pushToast(`已导入 LoRA「${shortTitle}」并放入画布，右侧 + 连线即可生效`, 'success');
          }
          placedCount += 1;
        } else if (isSkillFile) {
          // Smart JSON classifier: never misclassify ComfyUI workflow JSONs or workflow packs as Skills!
          if (/\.json$/i.test(file.name)) {
            let parsedJson: Record<string, unknown> | null = null;
            try {
              parsedJson = JSON.parse(await file.text()) as Record<string, unknown>;
            } catch {
              parsedJson = null;
            }

            if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
              // 1) Shareable Qiyu Studio workflow pack
              if (parsedJson.format === 'qiyu-studio-workflow-pack' && Array.isArray(parsedJson.workflows)) {
                const packRes = await api.importCustomWorkflowPack(parsedJson);
                await useStudioStore.getState().refreshCustomWorkflows();
                useStudioStore.getState().setSidebarTab('workflows');
                pushToast(`已导入工作流分享包（共 ${packRes.count} 套），可在左侧「工作流」或节点模型下拉框切换`, 'success');
                placedCount += 1;
                continue;
              }

              // 2) ComfyUI Standard UI-Format workflow JSON OR API-Format workflow JSON
              const looksLikeComfyUi =
                Array.isArray(parsedJson.nodes) && (Array.isArray(parsedJson.links) || parsedJson.last_node_id !== undefined);
              const looksLikeComfyApi =
                !looksLikeComfyUi &&
                Object.values(parsedJson).some(
                  (v) =>
                    Boolean(v) &&
                    typeof v === 'object' &&
                    !Array.isArray(v) &&
                    typeof (v as Record<string, unknown>).class_type === 'string' &&
                    Boolean((v as Record<string, unknown>).inputs)
                );
              if (looksLikeComfyUi || looksLikeComfyApi) {
                const analyzed = await api.analyzeCustomWorkflow(parsedJson);
                const a = analyzed.analysis;
                const effectiveGraph = analyzed.promptGraph ?? parsedJson;
                const wfLabel =
                  file.name.replace(/\.json$/i, '').slice(0, 40) ||
                  (a.kind === 'video' ? '自定义视频工作流' : '自定义生图工作流');
                const savedRes = await api.saveCustomWorkflow({
                  kind: a.kind,
                  label: wfLabel,
                  tag: '自定义',
                  desc: analyzed.convertedFromUi
                    ? `画布 JSON 自动转换导入（${a.nodeCount} 节点）`
                    : `拖入画布自动导入（${a.nodeCount} 节点）`,
                  defaultSteps: a.defaultSteps,
                  mappings: a.mappings,
                  promptGraph: effectiveGraph,
                });
                await useStudioStore.getState().refreshCustomWorkflows();
                const wf = savedRes.workflow;
                const created = addNode(wf.kind, wx - 160, wy - 100, {
                  title: wf.label,
                  modelPreset: wf.presetId,
                });
                if (created.advanced) {
                  useStudioStore.getState().updateNode(created.id, {
                    advanced: { ...created.advanced, steps: wf.defaultSteps },
                  });
                }
                if (analyzed.missingNodes && analyzed.missingNodes.length > 0) {
                  pushToast(
                    `已自动转换并导入「${wf.label}」！（注意：当前 ComfyUI 缺少 ${analyzed.missingNodes.length} 个插件节点：${analyzed.missingNodes.slice(0, 3).join(', ')}）`,
                    'info'
                  );
                } else {
                  pushToast(
                    analyzed.convertedFromUi
                      ? `已自动将 ComfyUI 画布 JSON 转为 API 工作流「${wf.label}」并在画布创建节点！`
                      : `已识别为 ComfyUI API 工作流「${wf.label}」并自动映射端口，已在画布创建节点！`,
                    'success'
                  );
                }
                placedCount += 1;
                continue;
              }
            }
          }

          const { skill } = await api.uploadPromptSkill(file);
          uploadedSkills = true;
          // If dropped directly onto an existing Image or Video node, place to its left & auto-wire!
          const targetNode = nodes.find(
            (n) =>
              (n.kind === 'image' || n.kind === 'video' || n.kind === 'script') &&
              worldX >= n.x &&
              worldX <= n.x + n.width &&
              worldY >= n.y &&
              worldY <= n.y + n.height + 28
          );
          const sx = targetNode ? Math.max(40, targetNode.x - 420) : wx - 160;
          const sy = targetNode ? targetNode.y : wy - 100;
          const skNode = addNode('skill', sx, sy, {
            title: `Skill · ${skill.name.slice(0, 14)}`,
            skillData: {
              skillId: skill.id,
              filename: skill.filename,
              name: skill.name,
              description: skill.description,
              promptPrefix: skill.promptPrefix,
              promptSuffix: skill.promptSuffix,
              negativePrompt: skill.negativePrompt,
              lora: skill.lora,
              loraStrength: skill.loraStrength,
              cfg: skill.cfg,
              steps: skill.steps,
              rawContent: skill.raw,
              strength: 1.0,
              enabled: true,
              useLlmRewrite: true,
            },
          });
          if (targetNode) {
            addEdge(skNode.id, targetNode.id, 'skill', 'Skill 注入');
            pushToast(`已拖入 Skill「${skill.name}」并自动注入到「${targetNode.title}」`, 'success');
          }
          placedCount += 1;
        } else {
          const res = await api.uploadFile(file, projectName);
          uploadedAssets = true;
          const a = res.asset;
          if (a.type === 'video') {
            addNode('video', wx - 160, wy - 100, {
              title: a.name.slice(0, 20),
              mediaUrl: a.url,
              duration: a.duration,
              resolution: a.resolution,
              status: 'completed',
            });
          } else if (a.type === 'audio') {
            addNode('audio', wx - 160, wy - 85, {
              title: a.name.slice(0, 20),
              audioData: {
                url: a.url,
                name: a.name,
                duration: a.duration || 0,
                sampleRate: 32000,
                channels: 2,
                peaks: res.peaks || [],
                trimStart: 0,
                trimEnd: a.duration || 0,
                volumeDb: 0,
              },
            });
          } else {
            addNode('image', wx - 150, wy - 100, {
              title: a.name.slice(0, 20),
              mediaUrl: a.url,
              resolution: a.resolution,
              status: 'completed',
            });
          }
          placedCount += 1;
        }
      } catch (err) {
        pushToast(`导入「${file.name}」失败: ${(err as Error).message}`, 'error');
      }
    }

    if (uploadedAssets) await refreshAssets();
    if (uploadedSkills) await refreshPromptSkills();
    if (placedCount > 0) {
      pushToast(
        placedCount === 1
          ? `已导入「${files[0].name}」并放置到画布`
          : `已批量拖入 ${placedCount} 个文件到画布`,
        'success'
      );
    }
  };

  const handleLocalUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (!files.length) return;
    const { x, y } = pendingUploadPos.current;
    await ingestExternalFiles(files, x + 150, y + 90);
    e.target.value = '';
  };

  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragEnterDepthRef.current += 1;
    setIsFileDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragEnterDepthRef.current = Math.max(0, dragEnterDepthRef.current - 1);
    if (dragEnterDepthRef.current === 0) setIsFileDragOver(false);
  };

  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    dragEnterDepthRef.current = 0;
    setIsFileDragOver(false);
    const files = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (!files.length) return;
    const w = screenToWorld(e.clientX, e.clientY);
    await ingestExternalFiles(files, w.x, w.y);
  };

  // Single selected video/image node gets the LibTV signature floating console right below it
  const activeConsoleNode = useMemo(() => {
    if (selectedNodeIds.length !== 1) return null;
    const n = nodes.find((item) => item.id === selectedNodeIds[0]);
    if (!n || (n.kind !== 'video' && n.kind !== 'image')) return null;
    return n;
  }, [nodes, selectedNodeIds]);

  const selectedNodesList = useMemo(
    () => nodes.filter((n) => selectedNodeIds.includes(n.id)),
    [nodes, selectedNodeIds]
  );

  const expandedNode = useMemo(
    () => (expandedPanelNodeId ? nodes.find((n) => n.id === expandedPanelNodeId) || null : null),
    [nodes, expandedPanelNodeId]
  );

  // Viewport Frustum Culling for silky 60fps on massive 100+ shot storyboards
  const visibleNodes = useMemo(() => {
    if (nodes.length <= 20) return nodes;
    const pad = 420;
    const minX = -panX / zoom - pad;
    const minY = -panY / zoom - pad;
    const maxX = (window.innerWidth - panX) / zoom + pad;
    const maxY = (window.innerHeight - panY) / zoom + pad;
    const selSet = new Set(selectedNodeIds);
    return nodes.filter(
      (n) =>
        selSet.has(n.id) ||
        n.status === 'running' ||
        (n.x + n.width >= minX && n.x <= maxX && n.y + n.height >= minY && n.y <= maxY)
    );
  }, [nodes, panX, panY, zoom, selectedNodeIds]);

  // Dot grid styling synced to pan & zoom
  const gridStep = Math.max(12, 24 * zoom);
  const dotBgStyle: React.CSSProperties = {
    backgroundColor: '#141414',
    backgroundImage: 'radial-gradient(circle, rgba(255, 255, 255, 0.11) 1px, transparent 1px)',
    backgroundSize: `${gridStep}px ${gridStep}px`,
    backgroundPosition: `${panX % gridStep}px ${panY % gridStep}px`,
  };

  // Helper to compute smooth Bezier path
  const makeBezier = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = Math.max(70, Math.abs(x2 - x1) * 0.48);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  };

  return (
    <div
      ref={canvasRef}
      style={dotBgStyle}
      onMouseDown={handleCanvasMouseDown}
      onMouseMove={handleCanvasMouseMove}
      onMouseUp={handleCanvasMouseUp}
      onDoubleClick={handleDoubleClick}
      onContextMenu={(e) => e.preventDefault()}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDropFiles}
      className={`relative h-screen w-screen overflow-hidden ${spaceDown ? 'cursor-grab' : toolMode === 'connect' ? 'cursor-crosshair' : 'cursor-default'}`}
    >
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        accept="image/*,video/*,audio/*,.md,.txt,.json"
        className="hidden"
        onChange={handleLocalUpload}
      />

      {/* Sleek External File Drag-and-Drop Overlay */}
      {isFileDragOver && (
        <div className="pointer-events-none fixed inset-4 z-[70] flex items-center justify-center rounded-[26px] border-2 border-dashed border-sky-400/80 bg-[#0d1520]/70 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-2.5 rounded-2xl border border-white/15 bg-[#181a20]/95 px-8 py-6 text-center shadow-2xl">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/20 text-sky-300">
              <Upload className="h-6 w-6" />
            </div>
            <div className="text-[15px] font-semibold text-white">松开鼠标，直接拖入画布创建节点</div>
            <div className="text-[12px] text-zinc-400">
              支持图片 / 视频 / 音频 / <span className="text-sky-300">ComfyUI 工作流 .json (自动转API)</span> / <span className="text-emerald-300">.md · .txt Skill</span>（Skill 拖到图片/视频上自动连线）
            </div>
          </div>
        </div>
      )}

      {/* Exact LibTV Top Bar + Left Vertical Icon Rail + Slide-out Glass Drawer */}
      <LeftSidebar
        onTriggerUpload={() => {
          pendingUploadPos.current = {
            x: (window.innerWidth / 2 - panX) / zoom - 150,
            y: (window.innerHeight / 2 - panY) / zoom - 90,
          };
          uploadInputRef.current?.click();
        }}
      />

      {/* World Transform Layer */}
      <div
        style={{ transform: `translate(${panX}px, ${panY}px) scale(${zoom})`, transformOrigin: '0 0' }}
        className="absolute left-0 top-0 h-0 w-0"
      >
        {/* Node Groups Backdrop */}
        {groups.map((grp) => {
          const members = nodes.filter((n) => grp.nodeIds.includes(n.id));
          if (members.length === 0) return null;
          const minX = Math.min(...members.map((n) => n.x)) - 26;
          const minY = Math.min(...members.map((n) => n.y)) - 34;
          const maxX = Math.max(...members.map((n) => n.x + n.width)) + 26;
          const maxY = Math.max(...members.map((n) => n.y + n.height)) + 44;
          return (
            <div
              key={grp.id}
              style={{ left: minX, top: minY, width: maxX - minX, height: maxY - minY }}
              className="pointer-events-none absolute rounded-[22px] border border-sky-400/25 bg-sky-500/[0.04]"
            >
              <div className="px-3.5 py-1.5 text-[11.5px] font-medium text-sky-300/80">{grp.title}</div>
            </div>
          );
        })}

        {/* SVG Blue-White Gradient Bezier Wires */}
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1}>
          <defs>
            <filter id="edgeGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {edges.map((edge) => {
            const src = nodes.find((n) => n.id === edge.sourceId);
            const dst = nodes.find((n) => n.id === edge.targetId);
            if (!src || !dst) return null;
            const x1 = src.x + src.width + 6;
            const y1 = src.y + 24 + src.height / 2;
            const x2 = dst.x - 6;
            const y2 = dst.y + 24 + dst.height / 2;
            const d = makeBezier(x1, y1, x2, y2);
            const gradId = `grad-${edge.id}`;
            const isSelected = selectedEdgeId === edge.id;
            const isFlowing = src.status === 'running' || dst.status === 'running';
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;

            const isSkillEdge = edge.role === 'skill' || src.kind === 'skill';
            const isLoraEdge = edge.role === 'lora' || src.kind === 'lora';
            const edgeDisplayLabel = isLoraEdge
              ? `LoRA ${(src.loraData?.strength ?? 0.85).toFixed(2)}x`
              : edge.label;
            return (
              <g key={edge.id} className="pointer-events-auto cursor-pointer" onMouseDown={(e) => { e.stopPropagation(); selectEdge(edge.id); }}>
                <defs>
                  <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
                    <stop offset="0%" stopColor={isLoraEdge ? '#F0ABFC' : isSkillEdge ? '#A7F3D0' : '#F8FAFC'} stopOpacity="0.95" />
                    <stop offset="45%" stopColor={isLoraEdge ? '#C084FC' : isSkillEdge ? '#34D399' : '#38BDF8'} stopOpacity="0.95" />
                    <stop offset="100%" stopColor={isLoraEdge ? '#818CF8' : isSkillEdge ? '#38BDF8' : '#BAE6FD'} stopOpacity="0.95" />
                  </linearGradient>
                </defs>
                {/* Invisible thick hit target */}
                <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
                {/* Soft outer bloom */}
                <path d={d} fill="none" stroke={`url(#${gradId})`} strokeWidth={isSelected ? 4.5 : 3} strokeOpacity={isSelected ? 0.55 : 0.25} filter="url(#edgeGlow)" />
                {/* Core crisp curve */}
                <path
                  d={d}
                  fill="none"
                  stroke={`url(#${gradId})`}
                  strokeWidth={isSelected ? 2.6 : 2}
                  strokeLinecap="round"
                  className={isFlowing ? 'edge-flow-active' : ''}
                />
                {/* Endpoint nodes */}
                <circle cx={x1} cy={y1} r={3.5} fill={isLoraEdge ? '#F5D0FE' : '#F0F9FF'} />
                <circle cx={x2} cy={y2} r={3.5} fill={isLoraEdge ? '#C084FC' : '#38BDF8'} />

                {edgeDisplayLabel && (
                  <g transform={`translate(${mx}, ${my})`}>
                    <rect
                      x={-38}
                      y={-10}
                      width={76}
                      height={20}
                      rx={10}
                      fill="#1E1E20"
                      stroke={isLoraEdge ? 'rgba(192,132,252,0.45)' : 'rgba(56,189,248,0.35)'}
                      strokeWidth={1}
                    />
                    <text textAnchor="middle" dominantBaseline="central" fill={isLoraEdge ? '#E9D5FF' : '#BAE6FD'} fontSize={10}>
                      {edgeDisplayLabel}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Live Drag Wire Preview */}
          {dragWire && dragWire.moved && (
            <path
              d={
                dragWire.side === 'right'
                  ? makeBezier(dragWire.startX, dragWire.startY, dragWire.curX, dragWire.curY)
                  : makeBezier(dragWire.curX, dragWire.curY, dragWire.startX, dragWire.startY)
              }
              fill="none"
              stroke="#38BDF8"
              strokeWidth={2.2}
              strokeDasharray="5 5"
            />
          )}
        </svg>

        {/* Canvas Nodes (Frustum-Culled for 100+ Node Smoothness) */}
        {visibleNodes.map((node) => (
          <NodeCard
            key={node.id}
            node={node}
            selected={selectedNodeIds.includes(node.id)}
            isConnectSource={connectStartNodeId === node.id}
            isWireDragging={Boolean(dragWire?.moved)}
            onMouseDownCard={handleMouseDownCard}
            onClickPort={handleClickPort}
            onStartDragPort={handleStartDragPort}
            onDropOnPort={handleDropOnPort}
          />
        ))}
      </div>

      {/* Marquee Selection Box */}
      {marquee && (
        <div
          style={{
            left: Math.min(marquee.x1, marquee.x2),
            top: Math.min(marquee.y1, marquee.y2),
            width: Math.abs(marquee.x2 - marquee.x1),
            height: Math.abs(marquee.y2 - marquee.y1),
          }}
          className="pointer-events-none fixed z-30 rounded-lg border border-sky-400/70 bg-sky-400/10"
        />
      )}

      {/* Selected Edge Delete Pill */}
      {selectedEdgeId && (
        <button
          type="button"
          onClick={() => deleteSelected()}
          className="fixed left-1/2 top-16 z-[41] flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-rose-400/40 bg-[#1E1E1F] px-3.5 py-1.5 text-[12px] text-rose-300 shadow-lg hover:bg-rose-500/20"
        >
          <Trash2 className="h-3.5 w-3.5" /> 断开选中连线 (Delete)
        </button>
      )}

      {/* Empty Canvas Guide (when 0 nodes) */}
      {nodes.length === 0 && <EmptyCanvasGuide onQuickCreate={handleQuickCreate} />}

      {/* Multi-Selection Dashed Frame + LibTV Floating Action Bar (when 2+ nodes selected) */}
      <MultiSelectToolbar
        selectedNodes={selectedNodesList}
        panX={panX}
        panY={panY}
        zoom={zoom}
        onAddDownstreamFromSelection={(wx, wy, anchor) => {
          setContextMenu({
            screenX: panX + wx * zoom,
            screenY: panY + wy * zoom,
            anchorNode: anchor,
            direction: 'downstream',
          });
        }}
      />

      {/* Signature LibTV Bottom Floating Console for selected Video / Image node */}
      {activeConsoleNode && (
        <NodeFloatingConsole
          node={activeConsoleNode}
          screenX={panX + (activeConsoleNode.x + activeConsoleNode.width / 2) * zoom}
          screenBottomY={panY + (activeConsoleNode.y + activeConsoleNode.height + 26) * zoom}
        />
      )}

      {/* Sleek Bottom Editor Preview Dock (triggered by left rail 剪辑器 or 去剪辑) */}
      <BottomEditorDock />

      {/* Double-click `添加节点` Menu */}
      {addMenu && (
        <AddNodeMenu
          x={addMenu.screenX}
          y={addMenu.screenY}
          onSelectNode={(kind: NodeKind) => {
            const created = addNode(kind, addMenu.worldX - 160, addMenu.worldY - 90);
            if (kind === 'director' || kind === 'editor') {
              // Keep card visible on canvas; user can click card button or double-click to expand
              pushToast(`已创建「${created.title}」，双击卡片或点击右上角打开工作区`, 'info');
            }
          }}
          onUploadFile={() => {
            pendingUploadPos.current = { x: addMenu.worldX - 150, y: addMenu.worldY - 90 };
            uploadInputRef.current?.click();
          }}
          onOpenHistory={() => openAssetModal('history')}
          onClose={() => setAddMenu(null)}
        />
      )}

      {/* Port `+` Type-Aware `添加上下文` Menu */}
      {contextMenu && (
        <AddContextMenu
          x={contextMenu.screenX}
          y={contextMenu.screenY}
          anchorNode={contextMenu.anchorNode}
          direction={contextMenu.direction}
          existingNodes={nodes}
          onCreateAndConnect={(kind: NodeKind) => {
            const anchor = contextMenu.anchorNode;
            const offset = contextMenu.direction === 'upstream' ? -(anchor.width + 110) : anchor.width + 110;
            const targetX = anchor.x + offset;
            const created = addNode(kind, targetX, anchor.y);
            if (contextMenu.direction === 'upstream') {
              addEdge(
                created.id,
                anchor.id,
                kind === 'skill' ? 'skill' : kind === 'lora' ? 'lora' : kind === 'image' ? 'first_frame' : kind === 'audio' ? 'audio' : 'context',
                kind === 'skill' ? 'Skill 注入' : kind === 'lora' ? 'LoRA 0.85x' : undefined
              );
              // Ensure newly created upstream node stays comfortably inside the visible viewport
              const screenLeft = panX + created.x * zoom;
              if (screenLeft < 48) {
                setViewport(panX + (72 - screenLeft), panY, zoom);
              }
            } else {
              addEdge(
                anchor.id,
                created.id,
                anchor.kind === 'skill' ? 'skill' : anchor.kind === 'lora' ? 'lora' : anchor.kind === 'image' ? 'first_frame' : 'context',
                anchor.kind === 'skill' ? 'Skill 注入' : anchor.kind === 'lora' ? `LoRA ${(anchor.loraData?.strength ?? 0.85).toFixed(2)}x` : undefined
              );
              const screenRight = panX + (created.x + created.width) * zoom;
              if (screenRight > window.innerWidth - 48) {
                setViewport(panX - (screenRight - (window.innerWidth - 72)), panY, zoom);
              }
            }
          }}
          onConnectExisting={(existingId) => {
            if (contextMenu.direction === 'upstream') {
              addEdge(existingId, contextMenu.anchorNode.id, 'ref_image', '参考');
            } else {
              addEdge(contextMenu.anchorNode.id, existingId, 'context');
            }
            pushToast('已连接画布参考节点', 'success');
          }}
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* Minimal Bottom-Left Toolbar + Bottom-Right `创作Agent` + Toggleable Minimap */}
      <BottomToolbar onFitView={() => fitView(window.innerWidth, window.innerHeight)} />
      <CanvasMinimap />

      {/* Creation Agent Drawer */}
      <AgentDrawer />

      {/* Asset History & Character Library Modal */}
      <AssetHistoryModal />

      {/* Hardware & Workflows Modal */}
      <HardwareWorkflowModal />

      {/* Live Render Queue Drawer, FFmpeg Video Tools Modal & Before/After Compare Curtain */}
      <RenderQueueDrawer />
      <VideoToolsModal />
      <CompareModal />

      {/* Decoupled Full Workspace Panels (Script / Director 3D / Multi-Track Editor / Audio) */}
      {expandedNode && (expandedNode.kind === 'script' || expandedNode.kind === 'script_legacy') && (
        <ScriptPanel node={expandedNode} onClose={() => setExpandedPanelNode(null)} />
      )}
      {expandedNode && expandedNode.kind === 'director' && (
        <DirectorPanel node={expandedNode} onClose={() => setExpandedPanelNode(null)} />
      )}
      {expandedNode && expandedNode.kind === 'editor' && (
        <EditorPanel node={expandedNode} onClose={() => setExpandedPanelNode(null)} />
      )}
      {expandedNode && expandedNode.kind === 'audio' && (
        <AudioPanel node={expandedNode} onClose={() => setExpandedPanelNode(null)} />
      )}
      {expandedNode && expandedNode.kind === 'skill' && (
        <SkillPanel node={expandedNode} onClose={() => setExpandedPanelNode(null)} />
      )}

      {/* Subtle Floating Toasts (top-right below TopHeader so they never overlap CanvasMinimap, AgentDrawer, or modal buttons) */}
      <div className="pointer-events-none fixed top-[58px] right-5 z-[95] flex flex-col items-end gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`rounded-xl border px-3.5 py-2 text-[12px] shadow-xl backdrop-blur-xl ${
              t.tone === 'success'
                ? 'border-emerald-400/35 bg-[#15241E]/95 text-emerald-200'
                : t.tone === 'error'
                  ? 'border-rose-400/35 bg-[#2A161A]/95 text-rose-200'
                  : 'border-white/10 bg-[#1E1E1F]/95 text-zinc-200'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
};
