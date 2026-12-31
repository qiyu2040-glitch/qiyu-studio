import {openHub,pngGraph} from '../services/workflowHub';
import {canvasWire,previewWire,wireIntersectsRect} from '../geometry'
import {previewUrl} from './PreviewTile'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Trash2, Upload, X } from 'lucide-react';
import { editingText as isEditing, overlayOpen, revealSelection, useCanvasClipboard } from './useCanvasClipboard';
import { GroupNameDialog } from './GroupNameDialog';
import { findOpenCanvasSpot, useStudioStore } from '../store/studioStore';
import { useNodeDrag } from './useNodeDrag';
import { NODE_DEFAULTS } from '../data/presets';
import type { CanvasNode, NodeKind } from '../types/canvas';
import { EmptyCanvasGuide } from './EmptyCanvasGuide';
import { AddNodeMenu } from './AddNodeMenu';
import { AddContextMenu } from './AddContextMenu';
import { BottomToolbar } from './BottomToolbar';
import { LeftSidebar } from './LeftSidebar';
import { MultiSelectToolbar } from './MultiSelectToolbar';
const BottomEditorDock = React.lazy(() => import('./BottomEditorDock').then(({ BottomEditorDock }) => ({ default: BottomEditorDock })));
import { NodeCard, NodePorts, type NodeCardProps } from './NodeCard';
import { NodeFloatingConsole } from './NodeFloatingConsole';
const AgentDrawer = React.lazy(() => import('./AgentDrawer').then(({ AgentDrawer }) => ({ default: AgentDrawer })));
const AssetHistoryModal = React.lazy(() => import('./AssetHistoryModal').then(({ AssetHistoryModal }) => ({ default: AssetHistoryModal })));
const HardwareWorkflowModal = React.lazy(() => import('./HardwareWorkflowModal').then(({ HardwareWorkflowModal }) => ({ default: HardwareWorkflowModal })));
const RenderQueueDrawer = React.lazy(() => import('./RenderQueueDrawer').then(({ RenderQueueDrawer }) => ({ default: RenderQueueDrawer })));
const VideoToolsModal = React.lazy(() => import('./VideoToolsModal').then(({ VideoToolsModal }) => ({ default: VideoToolsModal })));
const CompareModal = React.lazy(() => import('./CompareModal').then(({ CompareModal }) => ({ default: CompareModal })));
const ImageLightboxModal = React.lazy(() => import('./ImageLightboxModal').then(({ ImageLightboxModal }) => ({ default: ImageLightboxModal })));
import { CanvasMinimap } from './CanvasMinimap';
const ScriptPanel = React.lazy(() => import('./panels/ScriptPanel').then(({ ScriptPanel }) => ({ default: ScriptPanel })));
const DirectorPanel = React.lazy(() => import('./panels/DirectorPanel')
  .then(({ DirectorPanel }) => ({ default: DirectorPanel }))
  .catch(() => ({ default: ({ onClose }: {onClose: () => void}) =>
    <button style={{position:'fixed',top:'40%',left:'35%',zIndex:9999}} onClick={onClose}>导演台加载失败，请保存后刷新工作台 · 关闭</button> })));
const EditorPanel = React.lazy(() => import('./panels/EditorPanel').then(({ EditorPanel }) => ({ default: EditorPanel })));
const AudioPanel = React.lazy(() => import('./panels/AudioPanel').then(({ AudioPanel }) => ({ default: AudioPanel })));
const SkillPanel = React.lazy(() => import('./panels/SkillPanel').then(({ SkillPanel }) => ({ default: SkillPanel })));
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
  pressX: number;
  pressY: number;
  curX: number;
  curY: number;
  moved: boolean;
}

export const InfiniteCanvas: React.FC<{suspended?:boolean}> = ({suspended}) => {
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const groups = useStudioStore((s) => s.groups);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const selectedEdgeIds = useStudioStore((s) => s.selectedEdgeIds);
  const panX = useStudioStore((s) => s.panX);
  const panY = useStudioStore((s) => s.panY);
  const zoom = useStudioStore((s) => s.zoom);
  const toolMode = useStudioStore((s) => s.toolMode);
  const expandedPanelNodeId = useStudioStore((s) => s.expandedPanelNodeId);
  const agentPickMode = useStudioStore((s) => s.agentPickMode);
  const setAgentPickMode = useStudioStore((s) => s.setAgentPickMode);
  const toggleAttachedNodeForAgent = useStudioStore((s) => s.toggleAttachedNodeForAgent);
  const toasts = useStudioStore((s) => s.toasts);
  const canvasScope = useStudioStore(s=>JSON.stringify([s.projectId,s.activeCanvasId]));

  const setViewport = useStudioStore((s) => s.setViewport);
  const setZoom = useStudioStore((s) => s.setZoom);
  const fitView = useStudioStore((s) => s.fitView);
  const setToolMode = useStudioStore((s) => s.setToolMode);
  const addNode = useStudioStore((s) => s.addNode);
  const selectNodes = useStudioStore((s) => s.selectNodes);
  const selectEdges = useStudioStore((s) => s.selectEdges);
  const addEdge = useStudioStore((s) => s.addEdge);
  const deleteSelected = useStudioStore((s) => s.deleteSelected);
  const duplicateNodes = useStudioStore((s) => s.duplicateNodes);
  const groupSelected = useStudioStore((s) => s.groupSelected);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const saveToServer = useStudioStore((s) => s.saveToServer);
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
  const nodeDrag = useNodeDrag(!!suspended);
  const suppressPortClickRef = useRef(false);
  // Hold the display context while dragging so "选中相关" wires don't disappear on press.
  type Marquee = {
    x1: number; y1: number; x2: number; y2: number;
    originNodes: string[]; originEdges: string[]; wiresOnly: boolean;
  };
  const [marquee, setMarquee] = useState<Marquee | null>(null);

  useEffect(()=>{
    setAddMenu(null);setContextMenu(null);setDragWire(null);setConnectStartNodeId(null);
    setMarquee(null);panDrag.current.active=false;
  },[canvasScope]);

  const screenToWorld = useCallback(
    (sx: number, sy: number) => ({
      x: (sx - panX) / zoom,
      y: (sy - panY) / zoom,
    }),
    [panX, panY, zoom]
  );

  // Dedicated Fullscreen Video Cinema Shortcuts (capture phase so Space never double-toggles or triggers canvas pan!)
  useEffect(() => {
    const getFullscreenVideo = (): HTMLVideoElement | null => {
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ||
        null;
      if (!fsEl) return null;
      if (fsEl instanceof HTMLVideoElement) return fsEl;
      return fsEl.querySelector('video');
    };

    const onFullscreenKeyDown = (e: KeyboardEvent) => {
      const video = getFullscreenVideo();
      if (!video) return;
      // Leave Escape to browser so native fullscreen exit always works immediately
      if (e.key === 'Escape') return;

      const keyLow = e.key.toLowerCase();
      if (e.code === 'Space' || keyLow === 'k') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (video.paused) {
          video.play().catch(() => {});
        } else {
          video.pause();
        }
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const step = e.shiftKey ? 5 : 2;
        video.currentTime = Math.max(0, video.currentTime - step);
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const step = e.shiftKey ? 5 : 2;
        const dur = Number.isFinite(video.duration) ? video.duration : video.currentTime + step;
        video.currentTime = Math.min(dur, video.currentTime + step);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopImmediatePropagation();
        video.muted = false;
        video.volume = Math.min(1, Number((video.volume + 0.1).toFixed(2)));
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopImmediatePropagation();
        video.volume = Math.max(0, Number((video.volume - 0.1).toFixed(2)));
        return;
      }
      if (keyLow === 'm') {
        e.preventDefault();
        e.stopImmediatePropagation();
        video.muted = !video.muted;
        return;
      }
      if (keyLow === 'f') {
        e.preventDefault();
        e.stopImmediatePropagation();
        document.exitFullscreen?.().catch(() => {});
        return;
      }
      if ((e.key === ',' || e.key === '.') && video.paused) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const frame = 1 / 24;
        const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
        video.currentTime = Math.max(0, Math.min(dur, video.currentTime + (e.key === '.' ? frame : -frame)));
      }
    };

    window.addEventListener('keydown', onFullscreenKeyDown, true);
    return () => window.removeEventListener('keydown', onFullscreenKeyDown, true);
  }, []);

  // Global keyboard shortcuts (Ctrl+G group, Delete, V/C tool modes, Space pan)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if(suspended)return;
      // Never trigger canvas shortcuts (Delete, Space pan, M minimap, etc.) while watching a fullscreen video!
      if (document.fullscreenElement || e.defaultPrevented || e.isComposing) return;
      // A closed native dialog stays mounted and has no layout box.
      if (overlayOpen()) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') e.preventDefault();
        return;
      }
      if (e.code === 'Space' && !isEditing(e.target)) {
        setSpaceDown(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveToServer().catch(() => {});
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        groupSelected(true);
        return;
      }
      if (isEditing(e.target)) return;
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'&&!expandedPanelNodeId&&!suspended){
        e.preventDefault();
        useStudioStore.setState({activeSidebarTab:'nodes'});
        requestAnimationFrame(()=>document.getElementById('canvas-node-search')?.focus());
        return;
      }
      if (e.key === 'Escape' && expandedPanelNodeId) {
        e.preventDefault();
        setExpandedPanelNode(null);
        return;
      }
      if (e.key === 'Escape') {
        setMarquee(null);
        if (useStudioStore.getState().selectedEdgeIds.length) selectEdges([]);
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
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+' || e.key === '-')) {
        // Intercept browser-level page zoom so Ctrl+ / Ctrl- zooms the canvas instead of shrinking the desktop UI chrome!
        // (Keep Ctrl+0 unhandled so the user can always reset Chrome's native window zoom to 100% if needed.)
        e.preventDefault();
        const curZoom = useStudioStore.getState().zoom;
        const factor = e.key === '-' ? 0.85 : 1.18;
        setZoom(curZoom * factor, window.innerWidth / 2, window.innerHeight / 2);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.shiftKey && e.key.toLowerCase() === 'f' && !expandedPanelNodeId) {
        e.preventDefault();
        if (selectedNodeIds.length) revealSelection(true);
        else fitView(window.innerWidth, window.innerHeight);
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
      } else if (e.key.toLowerCase() === 'f' && selectedNodeIds.length === 1) {
        const vid = document.querySelector<HTMLVideoElement>(
          `video[data-canvas-video="true"][data-node-id="${selectedNodeIds[0]}"]`
        );
        if (vid) {
          e.preventDefault();
          vid.controls = true;
          vid.requestFullscreen?.().catch(() => {
            vid.controls = false;
          });
        }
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
  }, [suspended, fitView, selectEdges, deleteSelected, duplicateNodes, expandedPanelNodeId, groupSelected, nodes, redo, saveToServer, selectNodes, selectedNodeIds, setExpandedPanelNode, setToolMode, setZoom, toggleMinimap, undo]);

  // Global guard: NEVER let Ctrl/Cmd+Wheel trigger browser-level page zoom in desktop app mode (keeps UI chrome crisp at 100%)
  useEffect(() => {
    const preventBrowserZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };
    window.addEventListener('wheel', preventBrowserZoom, { passive: false });
    return () => window.removeEventListener('wheel', preventBrowserZoom);
  }, []);

  // Smooth non-passive mouse wheel zoom around cursor (never zooms canvas while scrolling inside modals/drawers/textareas!)
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onNativeWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          '[data-sidebar-drawer], [data-asset-menu], [data-hotkeys-popover], [data-console-pop], [data-prompt-editor], .fixed.inset-0, textarea, select'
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

  // Mouse-up over another overlay or outside the window may never reach the canvas.
  useEffect(() => {
    const reset = () => {
      panDrag.current.active = false;
      setDragWire(null);
      setMarquee(null);
      setSpaceDown(false);
    };
    const release = (e: MouseEvent) => {
      if (!(e.target instanceof Node) || !canvasRef.current?.contains(e.target)) reset();
    };
    window.addEventListener('blur', reset);
    window.addEventListener('mouseup', release);
    return () => {
      window.removeEventListener('blur', reset);
      window.removeEventListener('mouseup', release);
    };
  }, []);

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
      setMarquee({
        x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY,
        originNodes: selectedNodeIds, originEdges: selectedEdgeIds, wiresOnly: e.altKey,
      });
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent) => {
    if (!e.buttons && (panDrag.current.active || marquee || dragWire)) {
      panDrag.current.active = false;
      setDragWire(null);
      setMarquee(null);
      return;
    }
    if (panDrag.current.active) {
      const dx = e.clientX - panDrag.current.sx;
      const dy = e.clientY - panDrag.current.sy;
      setViewport(panDrag.current.ox + dx, panDrag.current.oy + dy, zoom);
      return;
    }

    if (dragWire) {
      const w = screenToWorld(e.clientX, e.clientY);
      // Measure from the actual button press, not the offset wire endpoint.
      const dist = Math.hypot(e.clientX - dragWire.pressX, e.clientY - dragWire.pressY);
      setDragWire({ ...dragWire, curX: w.x, curY: w.y, moved: dragWire.moved || dist > 4 });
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
      const hit = marqueeHits({ ...marquee, x2: e.clientX, y2: e.clientY });
      if (hit.nodeIds.length) selectNodes(hit.nodeIds);
      else if (hit.edgeIds.length) selectEdges(hit.edgeIds);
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
    if (e.button !== 0 || spaceDown) return;
    e.stopPropagation();
    setAddMenu(null);
    setContextMenu(null);

    if (agentPickMode) {
      toggleAttachedNodeForAgent(node.id);
      return;
    }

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
    } else if (e.altKey || !selectedNodeIds.includes(node.id)) {
      nextSelected = [node.id];
      selectNodes(nextSelected);
    }

    const dragIds = !e.shiftKey && !e.altKey && nextSelected.length===1
      ? groups.find(g=>g.id===node.groupId)?.nodeIds || nextSelected : nextSelected;
    nodeDrag.begin(e, dragIds);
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

  const handleStartDragPort = (e: React.MouseEvent, node: CanvasNode, side: 'left' | 'right') => {
    const startX = side === 'left' ? node.x - 6 : node.x + node.width + 6;
    const startY = node.y + 24 + node.height / 2;
    setDragWire({ anchorNode: node, side, startX, startY, pressX: e.clientX, pressY: e.clientY, curX: startX, curY: startY, moved: false });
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

  function placeNode(kind:NodeKind, x:number, y:number, side?:'upstream'|'downstream') {
    const {width,height} = NODE_DEFAULTS[kind];
    const s = useStudioStore.getState();
    let [px,py] = findOpenCanvasSpot(s.nodes,x,y,width,height,64);
    // Keep new inputs to the left and outputs to the right of their port.
    if (side && px !== Math.round(x)) {
      px = x;
      py = y;
      const column = s.nodes.filter(n => n.x+n.width+64>x && n.x<x+width+64).sort((a,b)=>a.y-b.y);
      for (const n of column) {
        if (py+height+64<=n.y) break;
        if (py<n.y+n.height+64) py=n.y+n.height+64;
      }
    }
    const created = addNode(kind, px, py);
    revealSelection(false);
    return created;
  }

  const handleQuickCreate = (kind: 'script' | 'image' | 'video' | 'audio') => {
    const cx = (window.innerWidth / 2 - panX) / zoom - 170;
    const cy = (window.innerHeight / 2 - panY) / zoom - 150;
    const created = placeNode(kind, cx, cy);
    if (kind === 'script' || kind === 'audio') {
      setExpandedPanelNode(created.id);
    }
  };

  useEffect(()=>{
    const receive=(e:Event)=>void ingestExternalFiles((e as CustomEvent<File[]>).detail,360,280,true);
    window.addEventListener('studio-import',receive);
    return ()=>window.removeEventListener('studio-import',receive);
  });
  const ingestExternalFiles = async (files: File[], worldX: number, worldY: number, asScript=false) => {
    if (!files.length) return;
    const {projectName,projectId,activeCanvasId}=useStudioStore.getState();
    const switched=()=>{
      const current=useStudioStore.getState();
      return current.projectId!==projectId||current.activeCanvasId!==activeCanvasId;
    };
    let placedCount = 0;
    let uploadedAssets = false;
    let uploadedSkills = false;

    for (let i = 0; i < files.length; i++) {
      if(switched())break;
      const file = files[i];
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const isSkillFile = ['md', 'txt', 'json'].includes(ext) || file.type === 'text/markdown' || file.type === 'application/json';
      const isLoraFile = ext === 'safetensors';
      const isScriptDocFile = (asScript && ['txt','md'].includes(ext)) || ['xlsx', 'xls', 'csv', 'docx', 'pdf'].includes(ext);
      const wx = Math.round(worldX + (asScript ? (i%3)*430 : i*44));
      const wy = Math.round(worldY + (asScript ? Math.floor(i/3)*380 : i*34));

      try {
        if(ext==='qiyu'){openHub({file,label:file.name,point:[wx,wy]});continue}
        if (isScriptDocFile) {
          pushToast(`正在解析剧本文档「${file.name}」…`, 'info');
          const res = await api.importScriptDoc(file);
          if(switched())break;
          const parsedShots = (res.shots || []) as unknown as import('../types/canvas').ScriptShot[];
          const dur = res.totalDurationSec || res.recommendedDurationSec || 60;
          const cnt = parsedShots.length || res.recommendedShotCount || 6;
          const scNode = addNode('script', wx - 160, wy - 110, {
            title: `脚本 · ${res.title.slice(0, 14)}`,
            scriptData: {
              story: res.story,
              targetDurationSec: dur,
              shotCount: cnt,
              shots: parsedShots,inputMode:parsedShots.length?'table':'script',activeView:parsedShots.length?'preview':'script',
            },
          });
          setExpandedPanelNode(scNode.id);
          pushToast(res.summary, 'success');
          placedCount += 1;
        } else if (isLoraFile) {
          pushToast(`正在导入 LoRA「${file.name}」至本地权重仓…`, 'info');
          const res = await api.uploadLora(file);
          await useStudioStore.getState().refreshComfy();
          if(switched())break;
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

            if(switched())break;
            if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
              if (
                ['qiyu-environment', 'qiyu-template', 'qiyu-recipe', 'qiyu-studio-workflow-pack'].includes(
                  String(parsedJson.format),
                )
              ) {
                openHub({ raw: parsedJson, label: file.name, point: [wx, wy] });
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
                if(files.length===1){openHub({raw:parsedJson,label:file.name,point:[wx,wy]});continue}
                const analyzed = await api.analyzeCustomWorkflow(parsedJson);
                if(switched())break;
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
                if(switched())break;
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
          if(switched())break;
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
                sampleRate: res.meta?.audioSampleRate || a.sampleRate || 0,
                channels: res.meta?.audioChannels || a.channels || 0,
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
            if(ext==='png'&&files.length===1&&file.size<128*1024*1024){
              try{const raw=JSON.parse(await pngGraph(file));if(!switched()&&raw&&typeof raw==='object'&&(raw.nodes||Object.values(raw).some((n:any)=>n?.class_type)))openHub({raw,label:file.name,point:[wx+380,wy]})}catch{/* 普通 PNG 按原流程落图 */}
            }
          }
          placedCount += 1;
        }
      } catch (err) {
        pushToast(`导入「${file.name}」失败: ${(err as Error).message}`, 'error');
      }
    }

    if (uploadedAssets) await refreshAssets();
    if (uploadedSkills) await refreshPromptSkills();
    if(switched())return pushToast('已切换画布，已停止后续放置，请在原项目核对导入结果','info');
    if (placedCount > 0) {
      pushToast(
        placedCount === 1
          ? files.length===1?`已导入「${files[0].name}」并放置到画布`:'已将 1 个文件放置到画布'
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
  const compact=localStorage.getItem('qiyu.lowMemory')==='1';
  const [hoverWire,setHoverWire]=React.useState<string|null>(null);
  const flowTrail=useMemo(()=>{
    if (!hoverWire || marquee || selectedEdgeIds.length) return null;
    const seed=edges.find(e=>e.id===hoverWire);
    if(!seed)return null;
    const highlight=new Set([seed.id]);
    for(const direction of ['sourceId','targetId'] as const){
      const reverse=direction==='sourceId'?'targetId':'sourceId';
      const adjacency=new Map<string,typeof edges>();
      for(const e of edges){
        if(!adjacency.has(e[reverse]))adjacency.set(e[reverse],[]);
        adjacency.get(e[reverse])!.push(e);
      }
      const todo=[seed[direction]];
      while(todo.length){
        for(const e of adjacency.get(todo.pop()!)||[]){
          if(highlight.has(e.id))continue;
          highlight.add(e.id);todo.push(e[direction]);
        }
      }
    }
    return highlight;
  },[edges,hoverWire,marquee,selectedEdgeIds]);
  const visibleNodes = useMemo(() => {
    if(suspended)return [];
    const pad = (compact?36:180) / Math.max(zoom,0.5);
    const minX = -panX / zoom - pad;
    const minY = -panY / zoom - pad;
    const maxX = (window.innerWidth - panX) / zoom + pad;
    const maxY = (window.innerHeight - panY) / zoom + pad;
    const selSet = new Set(selectedNodeIds);
    return nodes.filter(
      (n) =>
        (selSet.size===1&&selSet.has(n.id)) ||
        (n.x + n.width >= minX && n.x <= maxX && n.y + n.height >= minY && n.y <= maxY)
    );
  }, [nodes, panX, panY, zoom, selectedNodeIds,suspended,compact]);

  // Dot grid styling synced to pan & zoom
  const folded=new Set(groups.filter(g=>g.collapsed).flatMap(g=>g.nodeIds));
  const [,redrawStyle]=React.useReducer((x:number)=>x+1,0)
  useEffect(()=>{const refresh=()=>redrawStyle();window.addEventListener('desk-display',refresh);return ()=>window.removeEventListener('desk-display',refresh)},[])
  const wireMode=localStorage.getItem('wire-mode')||'自动';
  // Keep connections legible at overview scale without rendering the blurred layer.
  const wireWidth = Math.max(2, 1.1 / zoom);
  const hoverWidth = Math.max(2.6, 1.45 / zoom);
  const wireHitWidth = Math.max(14, 5 / zoom);
  const simple=compact?zoom<.78:zoom<.53&&localStorage.getItem('simple')!=='off';
  const geometry=useMemo(()=>{
    const byId=new Map(nodes.map(n=>[n.id,n]))
    const cache=new Map<string,ReturnType<typeof canvasWire>>()
    return {byId,wire:(a:CanvasNode,b:CanvasNode)=>{
      const key=JSON.stringify([a.id,b.id])
      if(!cache.has(key))cache.set(key,canvasWire(nodes,a,b))
      return cache.get(key)!
    }}
  },[nodes])
  const bundles=new Map<string,string[]>()
  const groupByNode=new Map(groups.flatMap(g=>g.nodeIds.map(id=>[id,g.id] as const)))
  const pair=(a:string,b:string)=>[groupByNode.get(a)||a,groupByNode.get(b)||b].join('|')
  for(const e of edges){
    const k=pair(e.sourceId,e.targetId)
    if(groupByNode.get(e.sourceId)!==groupByNode.get(e.targetId)){
      if(!bundles.has(k))bundles.set(k,[])
      bundles.get(k)!.push(e.id)
    }
  }
  // Hit-test exactly what is drawn. A bundled line represents only its visible
  // edge here; once selected it expands so the other links can be picked individually.
  const relatedNodes = new Set(marquee?.originNodes ?? selectedNodeIds);
  const relatedEdges = new Set(marquee?.originEdges ?? selectedEdgeIds);
  const visibleWires = suspended || wireMode === '隐藏' ? [] : edges.flatMap((edge) => {
    if (folded.has(edge.sourceId) || folded.has(edge.targetId)) return [];
    const near = relatedNodes.has(edge.sourceId) || relatedNodes.has(edge.targetId);
    if (wireMode === '选中相关' && !near && !relatedEdges.has(edge.id)) return [];
    const bundle = wireMode === '自动' && !relatedNodes.size && !relatedEdges.size
      ? bundles.get(pair(edge.sourceId,edge.targetId)) : undefined;
    if (bundle && bundle[0] !== edge.id) return [];
    const src = geometry.byId.get(edge.sourceId);
    const dst = geometry.byId.get(edge.targetId);
    if (!src || !dst) return [];
    return [{ edge, src, dst, near, bundle, wire: geometry.wire(src, dst) }];
  });

  function marqueeHits({x1,y1,x2,y2,wiresOnly}: Marquee) {
    if (Math.max(Math.abs(x2-x1), Math.abs(y2-y1)) <= 8) return { nodeIds: [], edgeIds: [] };
    const min = screenToWorld(Math.min(x1,x2), Math.min(y1,y2));
    const max = screenToWorld(Math.max(x1,x2), Math.max(y1,y2));
    // Preserve node marquee behavior. Never mix node and edge delete actions.
    const nodeIds = wiresOnly ? [] : nodes.filter(n => !folded.has(n.id) && n.x + n.width >= min.x && n.x <= max.x &&
      n.y + n.height >= min.y && n.y <= max.y).map(n => n.id);
    if (nodeIds.length) return {nodeIds, edgeIds: []};
    const padding = Math.max(1, 1/zoom);
    const covers = visibleNodes.flatMap(n => {
      const top = n.y + (simple && !(selectedNodeIds.length === 1 && selectedNodeIds[0] === n.id) ? 0 : 24);
      if (folded.has(n.id) || n.x + n.width < min.x-padding || n.x > max.x+padding ||
          top + n.height < min.y-padding || top > max.y+padding) return [];
      return [{ left:n.x, top, right:n.x+n.width, bottom:top+n.height }];
    });
    const edgeIds = visibleWires
      .filter(({wire}) => wireIntersectsRect(wire, min, max, padding, covers))
      .map(({edge}) => edge.id);
    return { nodeIds, edgeIds };
  }

  useCanvasClipboard(!!suspended || !!expandedPanelNodeId || agentPickMode, ingestExternalFiles);

  const pickedWires = marquee ? new Set(marqueeHits(marquee).edgeIds) : relatedEdges;
  // Highlight direct connections only, without selecting edges for deletion.
  const traceRanks = new Map<string, number>();
  if (!marquee && !pickedWires.size && selectedNodeIds.length === 1) {
    for (const {edge, near} of visibleWires) {
      if (near) traceRanks.set(edge.id, traceRanks.size);
    }
  }

  const clickWire = (e: React.MouseEvent, id: string) => {
    if (e.button !== 0 || spaceDown) return;
    e.stopPropagation();
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      selectEdges(relatedEdges.has(id) ? selectedEdgeIds.filter(x => x !== id) : [...selectedEdgeIds, id]);
    } else {
      selectEdges([id]);
    }
  };

  const gridStep = Math.max(12, 24 * zoom);
  const dotBgStyle: React.CSSProperties = {
    backgroundColor: '#141414',
    backgroundImage: 'radial-gradient(circle, rgba(255, 255, 255, 0.11) 1px, transparent 1px)',
    backgroundSize: `${gridStep}px ${gridStep}px`,
    backgroundPosition: `${panX % gridStep}px ${panY % gridStep}px`,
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
        accept="image/*,video/*,audio/*,.md,.txt,.json,.qiyu"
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
      <LeftSidebar home={suspended}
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
          const editName = () => useStudioStore.setState({ groupNameEdit: { id: grp.id, fresh: false } });
          const minX = Math.min(...members.map((n) => n.x)) - 26;
          const minY = Math.min(...members.map((n) => n.y)) - 34;
          const maxX = Math.max(...members.map((n) => n.x + n.width)) + 26;
          const maxY = Math.max(...members.map((n) => n.y + n.height)) + 44;
          return (
            <div
              key={grp.id}
              style={{ ...(/^#[0-9a-f]{6}$/i.test(grp.color)?{background:grp.color+'0d',borderColor:grp.color+'80'}:{}), left: minX, top: minY, width: grp.collapsed?360:maxX - minX, height: grp.collapsed?100:maxY - minY }}
              onMouseDown={e=>{
                if(e.button!==0 || e.shiftKey || spaceDown) return;
                e.stopPropagation();
                const ids=members.map(n=>n.id);
                selectNodes(ids);
                nodeDrag.begin(e, ids);
              }}
              onDoubleClick={e=>e.stopPropagation()}
              className="pointer-events-auto cursor-move absolute rounded-[22px] border hover:border-sky-400/60 border-sky-400/25 bg-sky-500/[0.04]"
            >
              <div className="flex h-8 select-none items-center gap-1 px-2 text-sm text-sky-300">
                <button type="button" className="h-6 w-6 shrink-0 rounded-md hover:bg-white/10"
                  title={grp.collapsed ? '展开组' : '折叠组'} aria-expanded={!grp.collapsed}
                  onMouseDown={e => e.stopPropagation()}
                  onClick={() => {
                    useStudioStore.getState().pushHistory();
                    useStudioStore.setState(s => ({
                      groups: s.groups.map(g => g.id === grp.id ? { ...g, collapsed: !g.collapsed } : g),
                      selectedNodeIds: [], selectedEdgeIds: [],
                    }));
                  }}>{grp.collapsed ? '▸' : '▾'}</button>
                <input type="color" aria-label="分组颜色" title="分组颜色" className="w-4 h-4 bg-transparent cursor-pointer"
                  value={/^#[a-f0-9]{6}$/i.test(grp.color)?grp.color:'#38bdf8'} onMouseDown={e=>e.stopPropagation()}
                  onClick={()=>useStudioStore.getState().pushHistory()}
                  onChange={e=>useStudioStore.setState(s=>({groups:s.groups.map(g=>g.id===grp.id?{...g,color:e.target.value}:g)}))}/>
                <span className="truncate" title={grp.title + ' · 双击改名，拖动整组'} onDoubleClick={editName}>{grp.title}</span>
                <button type="button" className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-sky-300/70 hover:bg-white/10 hover:text-sky-200"
                  title="重命名组" aria-label="重命名组" onMouseDown={e => e.stopPropagation()} onClick={editName}>
                  <Pencil size={13} />
                </button>
                <span className="shrink-0 text-xs text-sky-200/70">{members.filter(n => n.mediaUrl).length}/{members.length}</span>
              </div>
              {grp.collapsed&&<div className="px-4 text-sm text-zinc-300">失败 {members.filter(n=>n.status==='failed').length} · 运行 {members.filter(n=>n.status==='running').length} · 缺参考 {new Set(edges.filter(e=>grp.nodeIds.includes(e.targetId)&&e.role==='ref_image'&&!nodes.find(n=>n.id===e.sourceId)?.mediaUrl).map(e=>e.sourceId)).size}</div>}
            </div>
          );
        })}

        {/* SVG Blue-White Gradient Bezier Wires */}
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1}
          style={{ '--flow-dash': `${6 / zoom}px` } as React.CSSProperties}>
          <defs>
            <filter id="edgeGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {visibleWires.map(({ edge, src, dst, near, bundle, wire }) => {
            const x1 = src.x + src.width + 6;
            const y1 = src.y + 24 + src.height / 2;
            const x2 = dst.x - 6;
            const y2 = dst.y + 24 + dst.height / 2;
            const {d,mx,my}=wire;
            const gradId = `grad-${edge.id}`;
            const picked = pickedWires.has(edge.id);
            const isSelected = picked || !!flowTrail?.has(edge.id);
            const isFlowing = src.status === 'running' || dst.status === 'running';
            const isSkillEdge = edge.role === 'skill' || src.kind === 'skill';
            const isLoraEdge = edge.role === 'lora' || src.kind === 'lora';
            const traceRank = traceRanks.get(edge.id);
            const traced = traceRank !== undefined;
            const incoming = traced && edge.targetId === selectedNodeIds[0];
            const stroke = picked ? '#64CFFF' : traced && !isLoraEdge && !isSkillEdge
              ? '#46B9EB' : 'url(#' + gradId + ')';
            const pinRadius = picked ? 2.4 / zoom : traced ? 2 / zoom : Math.max(3.5, 1.45 / zoom);
            const opacity = traced || isSelected ? 1
              : flowTrail ? .12
              : traceRanks.size ? (isFlowing ? .68 : .18)
              : near || isFlowing || wireMode === '全部' ? 1 : selectedNodeIds.length ? .18 : .55;
            const edgeDisplayLabel = bundle&&bundle.length>1?bundle.length+" 条关联":isLoraEdge
              ? `LoRA ${(src.loraData?.strength ?? 0.85).toFixed(2)}x`
              : edge.label;
            return (
              <g onMouseEnter={()=>setHoverWire(edge.id)} onMouseLeave={()=>setHoverWire(null)}
                opacity={opacity} data-direct-input={incoming || undefined} data-direct-output={(traced && !incoming) || undefined}
                key={edge.id} className="pointer-events-auto cursor-pointer" onMouseDown={(e) => clickWire(e, edge.id)}>
                <defs>
                  <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
                    <stop offset="0%" stopColor={isLoraEdge ? '#F0ABFC' : isSkillEdge ? '#A7F3D0' : '#F8FAFC'} stopOpacity="0.95" />
                    <stop offset="45%" stopColor={isLoraEdge ? '#C084FC' : isSkillEdge ? '#34D399' : '#38BDF8'} stopOpacity="0.95" />
                    <stop offset="100%" stopColor={isLoraEdge ? '#818CF8' : isSkillEdge ? '#38BDF8' : '#BAE6FD'} stopOpacity="0.95" />
                  </linearGradient>
                </defs>
                {/* Invisible thick hit target */}
                <path d={d} fill="none" stroke="transparent" strokeWidth={wireHitWidth} />
                {!picked && !traced && zoom >= .5 && (
                  <path d={d} fill="none" stroke={stroke} strokeWidth={isSelected ? 4.5 : 3}
                    strokeOpacity={isSelected ? 0.55 : 0.25} filter={compact ? undefined : 'url(#edgeGlow)'} />
                )}
                {/* Core crisp curve */}
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={picked ? 1.5 / zoom : traced ? 1.35 / zoom : isSelected ? hoverWidth : wireWidth}
                  strokeLinecap="round"
                  className={isFlowing ? 'edge-flow-active' : ''}
                />
                {traced && (
                  <g pointerEvents="none" aria-hidden="true">
                    {/* Ring the opposite node. The SVG path always runs from parent to child. */}
                    <circle cx={incoming ? x1 : x2} cy={incoming ? y1 : y2} r={4.3 / zoom} fill="#102531"
                      stroke="#67D7FF" strokeWidth={1 / zoom} />
                    {!compact && !isFlowing && (
                      <g className="wire-input-pulse" fill="none"
                        style={{animationDelay: (traceRank % 6) * 85 + 'ms'}}>
                        <path d={d} pathLength={100} strokeDasharray="8 120"
                          stroke="#65DAFF" strokeWidth={1.85 / zoom} strokeLinecap="round" />
                        <path d={d} pathLength={100} strokeDasharray="0 6 2 120"
                          stroke="#E1FAFF" strokeWidth={2 / zoom} />
                      </g>
                    )}
                  </g>
                )}
                {/* Endpoint nodes */}
                <circle cx={x1} cy={y1} r={pinRadius} fill={picked || traced ? '#C3EEFF' : isLoraEdge ? '#F5D0FE' : '#F0F9FF'} />
                <circle cx={x2} cy={y2} r={pinRadius} fill={picked || traced ? '#C3EEFF' : isLoraEdge ? '#C084FC' : '#38BDF8'} />

                {edgeDisplayLabel && (zoom>.7||near) && (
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
                  ? previewWire(dragWire.startX, dragWire.startY, dragWire.curX, dragWire.curY)
                  : previewWire(dragWire.curX, dragWire.curY, dragWire.startX, dragWire.startY)
              }
              fill="none"
              stroke="#38BDF8"
              strokeWidth={Math.max(2.2, 1.35 / zoom)}
              strokeDasharray="5 5"
            />
          )}
        </svg>

        {/* Canvas Nodes (Frustum-Culled for 100+ Node Smoothness) */}
        {visibleNodes.filter(n => !folded.has(n.id)).map(node => {
          const selected = selectedNodeIds.includes(node.id);
          const Card = simple && !(selectedNodeIds.length === 1 && selected) ? OverviewNode : NodeCard;
          return <Card
            key={canvasScope+node.id}
            node={node}
            zoom={zoom}
            selected={selected}
            isConnectSource={connectStartNodeId === node.id || dragWire?.anchorNode.id === node.id}
            isWireDragging={Boolean(dragWire?.moved)}
            onMouseDownCard={handleMouseDownCard}
            onClickPort={handleClickPort}
            onStartDragPort={handleStartDragPort}
            onDropOnPort={handleDropOnPort}
          />;
        })}
        {nodeDrag.guides.map(({axis,at,start,length}) => (
          <div key={axis} data-alignment-guide={axis} className="pointer-events-none absolute z-30 bg-sky-300/80"
            style={axis === 'x'
              ? {left:at,top:start,height:length,width:1/zoom}
              : {left:start,top:at,width:length,height:1/zoom}} />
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
      {pickedWires.size > 0 && (
        <button
          type="button"
          disabled={!!marquee}
          style={marquee ? { pointerEvents: 'none' } : undefined}
          onMouseDown={(e) => e.stopPropagation()}
          title="Shift + 单击增减连线，Esc 取消选择"
          onClick={() => deleteSelected()}
          className="fixed left-1/2 top-16 z-[41] flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-rose-400/40 bg-[#1E1E1F] px-3.5 py-1.5 text-[12px] text-rose-300 shadow-lg hover:bg-rose-500/20"
        >
          <Trash2 className="h-3.5 w-3.5" /> {marquee ? '已选中' : '断开'} {pickedWires.size} 条连线{!marquee && ' (Delete)'}
        </button>
      )}

      {/* Empty Canvas Guide (when 0 nodes) */}
      {nodes.length === 0 && <EmptyCanvasGuide onQuickCreate={handleQuickCreate} />}

      {/* Multi-Selection Dashed Frame + LibTV Floating Action Bar (when 2+ nodes selected) */}
      <GroupNameDialog />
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
      {!suspended&&activeConsoleNode && (
        <NodeFloatingConsole
          key={activeConsoleNode.id}
          node={activeConsoleNode}
          screenX={panX + (activeConsoleNode.x + activeConsoleNode.width / 2) * zoom}
          screenBottomY={panY + (activeConsoleNode.y + activeConsoleNode.height + 26) * zoom}
        />
      )}

      {/* Sleek Bottom Editor Preview Dock (triggered by left rail 剪辑器 or 去剪辑) */}
      <React.Suspense fallback={null}>
        <BottomEditorDock />
      </React.Suspense>

      {/* Double-click `添加节点` Menu */}
      {addMenu && (
        <AddNodeMenu
          x={addMenu.screenX}
          y={addMenu.screenY}
          onSelectNode={(kind: NodeKind) => {
            const created = placeNode(kind, addMenu.worldX - 160, addMenu.worldY - 90);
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
          onCreateAndConnect={(kind: NodeKind) => useStudioStore.getState().batchEdit(() => {
            const anchor = contextMenu.anchorNode;
            const offset = contextMenu.direction === 'upstream' ? -(NODE_DEFAULTS[kind].width + 110) : anchor.width + 110;
            const targetX = anchor.x + offset;
            const created = placeNode(kind, targetX, anchor.y, contextMenu.direction);
            if (contextMenu.direction === 'upstream') {
              addEdge(
                created.id,
                anchor.id,
                kind === 'skill' ? 'skill' : kind === 'lora' ? 'lora' : kind === 'image' ? 'first_frame' : kind === 'audio' ? 'audio' : 'context',
                kind === 'skill' ? 'Skill 注入' : kind === 'lora' ? 'LoRA 0.85x' : undefined
              );
            } else {
              addEdge(
                anchor.id,
                created.id,
                anchor.kind === 'skill' ? 'skill' : anchor.kind === 'lora' ? 'lora' : anchor.kind === 'image' ? 'first_frame' : 'context',
                anchor.kind === 'skill' ? 'Skill 注入' : anchor.kind === 'lora' ? `LoRA ${(anchor.loraData?.strength ?? 0.85).toFixed(2)}x` : undefined
              );
            }
          })}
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
      <React.Suspense fallback={null}>
        <AgentDrawer />
      </React.Suspense>

      {/* Active Canvas Pick Mode Banner */}
      {agentPickMode && (
        <div
          data-keep-agent="true"
          className="fixed top-[60px] left-1/2 z-[45] flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-sky-400/50 bg-[#12202c]/95 px-4 py-1.5 text-[12px] text-sky-100 shadow-[0_12px_36px_rgba(14,165,233,0.28)] backdrop-blur-xl"
        >
          <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
          <span>画布拾取模式：点击任意画布节点即可加入创作Agent上下文</span>
          <button
            type="button"
            onClick={() => setAgentPickMode(false)}
            className="rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] text-white hover:bg-white/20"
          >
            完成
          </button>
        </div>
      )}

      {/* Asset History, Hardware, Render Queue, Video Tools & Lightbox Modals */}
      <React.Suspense fallback={null}>
        <AssetHistoryModal />
        <HardwareWorkflowModal />
        <RenderQueueDrawer />
        <VideoToolsModal />
        <CompareModal />
        <ImageLightboxModal />
      </React.Suspense>

      {/* Decoupled Full Workspace Panels (Script / Director 3D / Multi-Track Editor / Audio) */}
      {expandedNode && (
        <React.Suspense fallback={<div role="status" className="fixed top-1/2 left-1/2 z-[9999] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-white/10 bg-[#18181b]/95 px-4 py-2 text-xs text-zinc-200 shadow-xl">正在加载工作台面板…</div>}>
          {(expandedNode.kind === 'script' || expandedNode.kind === 'script_legacy') && (
            <ScriptPanel node={expandedNode} onClose={() => setExpandedPanelNode(null)} />
          )}
          {expandedNode.kind === 'director' && (
            <DirectorPanel node={expandedNode} onClose={() => setExpandedPanelNode(null)} />
          )}
          {expandedNode.kind === 'editor' && (
            <EditorPanel node={expandedNode} onClose={() => setExpandedPanelNode(null)} />
          )}
          {expandedNode.kind === 'audio' && (
            <AudioPanel node={expandedNode} onClose={() => setExpandedPanelNode(null)} />
          )}
          {expandedNode.kind === 'skill' && (
            <SkillPanel node={expandedNode} onClose={() => setExpandedPanelNode(null)} />
          )}
        </React.Suspense>
      )}

      {/* Subtle Floating Toasts (top-right below TopHeader so they never overlap CanvasMinimap, AgentDrawer, or modal buttons) */}
      <div className="pointer-events-none fixed top-[58px] right-5 z-[95] flex flex-col items-end gap-2">
        {toasts.map((t) => {
          const hasActions = Boolean(t.action || t.secondaryAction);
          return (
            <div
              key={t.id}
              className={`pointer-events-auto max-w-[560px] rounded-xl border px-3.5 py-2 text-[12px] shadow-xl backdrop-blur-xl ${
                t.tone === 'success'
                  ? 'border-emerald-400/35 bg-[#15241E]/95 text-emerald-200'
                  : t.tone === 'error'
                    ? 'border-rose-400/35 bg-[#2A161A]/95 text-rose-200'
                    : 'border-white/10 bg-[#1E1E1F]/95 text-zinc-200'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <span className="leading-relaxed break-words">{t.text}</span>
                {hasActions && (
                  <button
                    type="button"
                    aria-label="关闭提示"
                    onClick={() => useStudioStore.getState().dismissToast(t.id)}
                    className="mt-0.5 shrink-0 rounded p-0.5 text-current/60 hover:bg-white/10 hover:text-current"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {hasActions && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {t.action && (
                    <button
                      type="button"
                      onClick={() => {
                        t.action?.onClick();
                        useStudioStore.getState().dismissToast(t.id);
                      }}
                      className="rounded-lg bg-sky-400 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 shadow-sm transition-colors hover:bg-sky-300"
                    >
                      {t.action.label}
                    </button>
                  )}
                  {t.secondaryAction && (
                    <button
                      type="button"
                      onClick={() => {
                        t.secondaryAction?.onClick();
                        useStudioStore.getState().dismissToast(t.id);
                      }}
                      className="rounded-lg border border-white/15 bg-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-zinc-100 transition-colors hover:bg-white/15"
                    >
                      {t.secondaryAction.label}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// Keep overview thumbnails lightweight: only mount controls on the active card.
// Clip the media inside the card, leaving the two outside ports reachable.
function OverviewNode(props: NodeCardProps) {
  const { node, zoom, selected, isConnectSource, onMouseDownCard, onDropOnPort } = props;
  const [hovered, setHovered] = useState(false);
  return (
    <div className="absolute pointer-events-auto select-none"
      style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onMouseDown={e => onMouseDownCard(e, node)}
      onMouseUp={e => onDropOnPort(e, node)}
    >
      <div className={`relative h-full w-full overflow-hidden rounded-3xl border bg-[#1b1b1d] ${
        selected ? 'border-sky-300 ring-4 ring-sky-300/40' : 'border-white/10'
      }`}>
        <OverviewMedia node={node} />
        <div className={'absolute inset-x-0 bottom-0 truncate bg-black/70 ' +
          (node.status === 'failed' ? 'text-red-300' : node.mediaUrl ? 'text-emerald-300' : 'text-zinc-200')}
          style={{ fontSize: Math.min(node.height * .12, 12 / zoom), padding: Math.min(node.height * .025, 4 / zoom) }}>
          {node.title}
        </div>
      </div>
      {(hovered || isConnectSource) && <NodePorts {...props} visible />}
    </div>
  );
}

function OverviewMedia({ node }: { node: CanvasNode }) {
  const video = node.kind === 'video';
  const url = (video ? node.lastFrameUrl || node.mediaUrl : node.kind === 'image' ? node.mediaUrl : '') || '';
  const [failed, setFailed] = useState('');
  if (!url) return null;
  const thumb = previewUrl(url);
  if (video && !node.lastFrameUrl && (!thumb || failed === url)) return <div className="flex h-full items-center justify-center text-5xl text-white/60">▶</div>;
  return <img key={url} alt={node.title} draggable={false} className="h-full w-full object-contain" loading="lazy" decoding="async" src={failed === url ? url : thumb || url} onError={() => setFailed(url)} />;
}
