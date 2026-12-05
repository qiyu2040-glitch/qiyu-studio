import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import {
  X,
  Camera,
  Play,
  Pause,
  Plus,
  Send,
  RotateCcw,
  Loader2,
  MousePointer2,
  Move,
  RotateCw,
  Maximize,
  Grid,
  Eye,
  Undo2,
  Redo2,
  FlipHorizontal2,
  Trash2,
  Bone,
  Crosshair,
} from 'lucide-react';
import type { BoneRotationMap, CanvasNode, DirectorActor, DirectorState } from '../../types/canvas';
import { useStudioStore } from '../../store/studioStore';
import { api } from '../../services/api';
import { NewBadge } from '../NewBadge';

interface Props {
  node: CanvasNode;
  onClose: () => void;
}

type GizmoMode = 'select' | 'translate' | 'rotate' | 'scale';
type CoordSpace = 'local' | 'world';
type ViewPreset = 'perspective' | 'front' | 'left' | 'top';

interface BoneDef {
  id: string;
  label: string;
  parent: string | null;
  offset: [number, number, number];
  /** Tip offset for bone visual when leaf or default visual direction */
  tipOffset: [number, number, number];
  jointRadius: number;
  openposeColor: string;
  mirrorId?: string;
}

/**
 * Full 19-bone hierarchical humanoid FK rig (3ds Max Biped / Bone System topology).
 * Every single bone can be individually clicked, rotated via 3ds Max gizmo (E), or typed in XYZ!
 */
const BONE_DEFS: BoneDef[] = [
  { id: 'pelvis', label: '骨盆 Root', parent: null, offset: [0, 0.96, 0], tipOffset: [0, 0.18, 0], jointRadius: 0.068, openposeColor: '#00ffaa' },
  { id: 'spine', label: '腰椎 Spine', parent: 'pelvis', offset: [0, 0.18, 0], tipOffset: [0, 0.2, 0], jointRadius: 0.056, openposeColor: '#00e5ff' },
  { id: 'chest', label: '胸腔 Chest', parent: 'spine', offset: [0, 0.2, 0], tipOffset: [0, 0.2, 0], jointRadius: 0.062, openposeColor: '#38bdf8' },
  { id: 'neck', label: '颈部 Neck', parent: 'chest', offset: [0, 0.2, 0], tipOffset: [0, 0.13, 0], jointRadius: 0.046, openposeColor: '#ff3b30' },
  { id: 'head', label: '头部 Head', parent: 'neck', offset: [0, 0.13, 0], tipOffset: [0, 0.22, 0], jointRadius: 0.052, openposeColor: '#ff2d55' },

  // Left arm (+X in actor local facing +Z -> actor's left is +X)
  { id: 'l_shoulder', label: '左锁骨 L.Clavicle', parent: 'chest', offset: [0.06, 0.16, 0], tipOffset: [0.14, 0, 0], jointRadius: 0.044, openposeColor: '#ff9500', mirrorId: 'r_shoulder' },
  { id: 'l_upperarm', label: '左上臂 L.UpperArm', parent: 'l_shoulder', offset: [0.14, 0, 0], tipOffset: [0.27, 0, 0], jointRadius: 0.05, openposeColor: '#ffcc00', mirrorId: 'r_upperarm' },
  { id: 'l_forearm', label: '左前臂 L.Forearm', parent: 'l_upperarm', offset: [0.27, 0, 0], tipOffset: [0.25, 0, 0], jointRadius: 0.044, openposeColor: '#a8ff00', mirrorId: 'r_forearm' },
  { id: 'l_hand', label: '左手 L.Hand', parent: 'l_forearm', offset: [0.25, 0, 0], tipOffset: [0.12, 0, 0], jointRadius: 0.038, openposeColor: '#34c759', mirrorId: 'r_hand' },

  // Right arm (-X in actor local facing +Z)
  { id: 'r_shoulder', label: '右锁骨 R.Clavicle', parent: 'chest', offset: [-0.06, 0.16, 0], tipOffset: [-0.14, 0, 0], jointRadius: 0.044, openposeColor: '#ff5e3a', mirrorId: 'l_shoulder' },
  { id: 'r_upperarm', label: '右上臂 R.UpperArm', parent: 'r_shoulder', offset: [-0.14, 0, 0], tipOffset: [-0.27, 0, 0], jointRadius: 0.05, openposeColor: '#ff2a68', mirrorId: 'l_upperarm' },
  { id: 'r_forearm', label: '右前臂 R.Forearm', parent: 'r_upperarm', offset: [-0.27, 0, 0], tipOffset: [-0.25, 0, 0], jointRadius: 0.044, openposeColor: '#ff70a6', mirrorId: 'l_forearm' },
  { id: 'r_hand', label: '右手 R.Hand', parent: 'r_forearm', offset: [-0.25, 0, 0], tipOffset: [-0.12, 0, 0], jointRadius: 0.038, openposeColor: '#ff9ebb', mirrorId: 'l_hand' },

  // Left leg
  { id: 'l_thigh', label: '左大腿 L.Thigh', parent: 'pelvis', offset: [0.11, -0.04, 0], tipOffset: [0, -0.44, 0], jointRadius: 0.054, openposeColor: '#00c7be', mirrorId: 'r_thigh' },
  { id: 'l_shin', label: '左小腿 L.Calf', parent: 'l_thigh', offset: [0, -0.44, 0], tipOffset: [0, -0.42, 0], jointRadius: 0.046, openposeColor: '#30b0c7', mirrorId: 'r_shin' },
  { id: 'l_foot', label: '左脚 L.Foot', parent: 'l_shin', offset: [0, -0.42, 0], tipOffset: [0, -0.04, 0.16], jointRadius: 0.04, openposeColor: '#007aff', mirrorId: 'r_foot' },

  // Right leg
  { id: 'r_thigh', label: '右大腿 R.Thigh', parent: 'pelvis', offset: [-0.11, -0.04, 0], tipOffset: [0, -0.44, 0], jointRadius: 0.054, openposeColor: '#5856d6', mirrorId: 'l_thigh' },
  { id: 'r_shin', label: '右小腿 R.Calf', parent: 'r_thigh', offset: [0, -0.44, 0], tipOffset: [0, -0.42, 0], jointRadius: 0.046, openposeColor: '#af52de', mirrorId: 'l_shin' },
  { id: 'r_foot', label: '右脚 R.Foot', parent: 'r_shin', offset: [0, -0.42, 0], tipOffset: [0, -0.04, 0.16], jointRadius: 0.04, openposeColor: '#bf5af2', mirrorId: 'l_foot' },
];

const POSE_PRESETS: Record<string, { label: string; bones: BoneRotationMap }> = {
  t_pose: {
    label: 'T-Pose 标准',
    bones: {},
  },
  a_pose: {
    label: 'A-Pose 自然',
    bones: {
      l_upperarm: [0, 0, -52],
      r_upperarm: [0, 0, 52],
      l_forearm: [0, 12, -10],
      r_forearm: [0, -12, 10],
      l_thigh: [0, 0, 4],
      r_thigh: [0, 0, -4],
    },
  },
  hero_stand: {
    label: '电影英雄站姿',
    bones: {
      spine: [4, -8, 0],
      chest: [2, -6, 0],
      head: [-4, 16, 2],
      l_upperarm: [8, 12, -64],
      l_forearm: [0, 32, -18],
      r_upperarm: [-10, -8, 60],
      r_forearm: [0, -28, 14],
      l_thigh: [-6, 8, 7],
      r_thigh: [8, -8, -7],
      r_shin: [10, 0, 0],
    },
  },
  sprint: {
    label: '疾跑冲刺',
    bones: {
      pelvis: [18, 0, 0],
      spine: [10, 10, 0],
      chest: [8, 12, 0],
      head: [-24, -14, 0],
      l_upperarm: [-48, 10, -68],
      l_forearm: [0, 82, 0],
      r_upperarm: [54, -10, 68],
      r_forearm: [0, -90, 0],
      l_thigh: [-56, 0, 0],
      l_shin: [58, 0, 0],
      r_thigh: [42, 0, 0],
      r_shin: [68, 0, 0],
    },
  },
  sword_duel: {
    label: '持剑对峙',
    bones: {
      pelvis: [6, -24, 0],
      spine: [6, 12, 0],
      chest: [4, 16, 0],
      head: [-4, -8, 0],
      r_upperarm: [-48, -32, 34],
      r_forearm: [0, -58, 18],
      l_upperarm: [24, 20, -44],
      l_forearm: [0, 46, -12],
      l_thigh: [-28, 12, 14],
      l_shin: [32, 0, 0],
      r_thigh: [24, -10, -14],
      r_shin: [18, 0, 0],
    },
  },
  punch: {
    label: '格斗出拳',
    bones: {
      pelvis: [8, -32, 0],
      spine: [8, 22, 0],
      chest: [6, 26, 0],
      head: [-6, -22, 0],
      r_upperarm: [-82, -18, 12],
      r_forearm: [0, -14, 0],
      l_upperarm: [-34, 42, -52],
      l_forearm: [0, 104, 0],
      l_thigh: [-32, 12, 12],
      l_shin: [36, 0, 0],
      r_thigh: [26, -10, -12],
      r_shin: [16, 0, 0],
    },
  },
  seated: {
    label: '坐姿交谈',
    bones: {
      spine: [-4, 6, 0],
      head: [6, -12, 0],
      l_upperarm: [-16, 14, -68],
      l_forearm: [0, 74, -8],
      r_upperarm: [-22, -16, 68],
      r_forearm: [0, -68, 12],
      l_thigh: [-86, 6, 5],
      l_shin: [86, 0, 0],
      r_thigh: [-86, -6, -5],
      r_shin: [86, 0, 0],
    },
  },
  look_back: {
    label: '电影回眸',
    bones: {
      pelvis: [0, 155, 0],
      spine: [4, -22, 0],
      chest: [2, -26, 0],
      neck: [0, -24, 0],
      head: [-6, -32, 4],
      l_upperarm: [8, 8, -68],
      r_upperarm: [-14, -18, 66],
      r_forearm: [0, -40, 0],
    },
  },
};

const MOTION_LABELS: Record<DirectorState['cameraMotion'], string> = {
  static: '固定机位 Locked-off',
  push_in: '缓慢推镜 Slow Push-In',
  pull_out: '缓慢拉远 Pull-Out',
  orbit_left: '向左环绕 Orbit Left',
  orbit_right: '向右环绕 Orbit Right',
  crane_up: '摇臂上升 Crane Rise',
};

const LIGHT_LABELS: Record<DirectorState['lightingPreset'], string> = {
  noir_cyan: '青橙暗调 Noir',
  golden_hour: '黄金日落 Golden',
  studio_soft: '影棚柔光 Studio',
  neon_rain: '赛博霓虹 Neon',
};

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

function createOctaBoneMesh(tip: [number, number, number], mat: THREE.Material): THREE.Mesh {
  const vec = new THREE.Vector3(...tip);
  const len = Math.max(0.05, vec.length());
  const r = Math.min(0.048, len * 0.18);
  const geom = new THREE.ConeGeometry(r, len, 4);
  // Shift geometry so base is at origin and tip is along +Y, then orient +Y to vec
  geom.translate(0, len / 2, 0);
  const mesh = new THREE.Mesh(geom, mat);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vec.clone().normalize());
  mesh.quaternion.copy(q);
  mesh.castShadow = true;
  return mesh;
}

/**
 * UI-Decoupled 3D Skeletal Rig Director Panel (`导演台 NEW`)
 * Full 19-bone hierarchical articulated humanoid rig with authentic 3ds Max viewport & gizmo controls:
 *   Q = Select | W = Move | E = Rotate | R = Scale | Local/World Space | X = Gizmo | G = Grid | F3 = Wireframe
 *   F / L / T / P = Front / Left / Top / Perspective | Z = Zoom Extents | Ctrl+Z/Y = Undo/Redo
 *   Middle Drag = Pan | Alt + Middle Drag (or Right Drag) = Arc Rotate Orbit | Wheel = Zoom | Right Click = Quad Menu
 */
export const DirectorPanel: React.FC<Props> = ({ node, onClose }) => {
  const updateNode = useStudioStore((s) => s.updateNode);
  const edges = useStudioStore((s) => s.edges);
  const nodes = useStudioStore((s) => s.nodes);
  const addNode = useStudioStore((s) => s.addNode);
  const addEdge = useStudioStore((s) => s.addEdge);
  const pushToast = useStudioStore((s) => s.pushToast);

  const initial: DirectorState = useMemo(
    () =>
      node.directorData || {
        cameraAzimuth: 28,
        cameraElevation: 16,
        cameraDistance: 4.8,
        targetX: 0,
        targetY: 1.05,
        targetZ: 0,
        fov: 38,
        cameraMotion: 'push_in',
        lightingPreset: 'noir_cyan',
        renderStyle: 'studio',
        actors: [
          {
            id: 'a1',
            name: '骨骼角色 A (林夏)',
            color: '#38bdf8',
            x: -0.75,
            y: 0,
            z: 0.15,
            rotationY: 16,
            scale: 1.0,
            posePreset: 'hero_stand',
            boneRotations: { ...POSE_PRESETS.hero_stand.bones },
          },
          {
            id: 'a2',
            name: '骨骼角色 B (陈默)',
            color: '#f59e0b',
            x: 0.85,
            y: 0,
            z: -0.35,
            rotationY: -26,
            scale: 1.02,
            posePreset: 'a_pose',
            boneRotations: { ...POSE_PRESETS.a_pose.bones },
          },
        ],
      },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [node.id]
  );

  const [state, setState] = useState<DirectorState>(initial);
  const [selectedActorId, setSelectedActorId] = useState<string>(initial.actors[0]?.id || '');
  const [selectedBoneId, setSelectedBoneId] = useState<string>('r_upperarm');
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>('rotate');
  const [coordSpace, setCoordSpace] = useState<CoordSpace>('local');
  const [showGizmo, setShowGizmo] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [viewPreset, setViewPreset] = useState<ViewPreset>('perspective');
  const [quadMenu, setQuadMenu] = useState<null | { x: number; y: number }>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [undoStack, setUndoStack] = useState<DirectorActor[][]>([]);
  const [redoStack, setRedoStack] = useState<DirectorActor[][]>([]);

  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const floorRef = useRef<THREE.Mesh | null>(null);
  const propsGroupRef = useRef<THREE.Group | null>(null);
  const actorRootGroupRef = useRef<THREE.Group | null>(null);
  const transformCtrlRef = useRef<TransformControls | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const rimLightRef = useRef<THREE.PointLight | null>(null);

  // Live lookup maps for raycasting & TransformControls attachment
  const rigMapsRef = useRef<
    Map<string, { root: THREE.Group; bones: Map<string, THREE.Group>; joints: Map<string, THREE.Mesh> }>
  >(new Map());
  const pickablesRef = useRef<THREE.Object3D[]>([]);

  const stateRef = useRef<DirectorState>(state);
  const selectedActorRef = useRef<string>(selectedActorId);
  const selectedBoneRef = useRef<string>(selectedBoneId);
  const gizmoModeRef = useRef<GizmoMode>(gizmoMode);
  const playingRef = useRef<boolean>(previewPlaying);

  stateRef.current = state;
  selectedActorRef.current = selectedActorId;
  selectedBoneRef.current = selectedBoneId;
  gizmoModeRef.current = gizmoMode;
  playingRef.current = previewPlaying;

  const commit = useCallback(
    (next: DirectorState, pushUndo = false) => {
      if (pushUndo) {
        setUndoStack((u) => [...u.slice(-24), JSON.parse(JSON.stringify(stateRef.current.actors))]);
        setRedoStack([]);
      }
      setState(next);
      updateNode(node.id, { directorData: next });
    },
    [node.id, updateNode]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (!u.length) return u;
      const prevActors = u[u.length - 1];
      setRedoStack((r) => [...r, JSON.parse(JSON.stringify(stateRef.current.actors))]);
      const next = { ...stateRef.current, actors: prevActors };
      setState(next);
      updateNode(node.id, { directorData: next });
      return u.slice(0, -1);
    });
  }, [node.id, updateNode]);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (!r.length) return r;
      const nextActors = r[r.length - 1];
      setUndoStack((u) => [...u, JSON.parse(JSON.stringify(stateRef.current.actors))]);
      const next = { ...stateRef.current, actors: nextActors };
      setState(next);
      updateNode(node.id, { directorData: next });
      return r.slice(0, -1);
    });
  }, [node.id, updateNode]);

  // Apply 3ds Max standard camera views (F/L/T/P/Z)
  const applyViewPreset = useCallback(
    (vp: ViewPreset) => {
      setViewPreset(vp);
      const cur = stateRef.current;
      if (vp === 'front') commit({ ...cur, cameraAzimuth: 0, cameraElevation: 4, cameraDistance: 4.5, targetX: 0, targetY: 1.05, targetZ: 0 });
      else if (vp === 'left') commit({ ...cur, cameraAzimuth: -90, cameraElevation: 4, cameraDistance: 4.5, targetX: 0, targetY: 1.05, targetZ: 0 });
      else if (vp === 'top') commit({ ...cur, cameraAzimuth: 0, cameraElevation: 84, cameraDistance: 5.5, targetX: 0, targetY: 0.9, targetZ: 0 });
      else commit({ ...cur, cameraAzimuth: 28, cameraElevation: 16, cameraDistance: 4.8, targetX: 0, targetY: 1.05, targetZ: 0 });
    },
    [commit]
  );

  const zoomExtentsSelected = useCallback(() => {
    const actor = stateRef.current.actors.find((a) => a.id === selectedActorRef.current) || stateRef.current.actors[0];
    if (!actor) return;
    commit({
      ...stateRef.current,
      targetX: actor.x,
      targetY: (actor.y || 0) + 1.08,
      targetZ: actor.z,
      cameraDistance: 3.1,
    });
    pushToast(`已聚焦至「${actor.name}」(Z)`, 'info');
  }, [commit, pushToast]);

  // 3ds Max Keyboard Shortcuts inside Director Stage
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();

      if ((e.ctrlKey || e.metaKey) && k === 'z') {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && k === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (k === 'q') {
        setGizmoMode('select');
      } else if (k === 'w') {
        setGizmoMode('translate');
        setSelectedBoneId('pelvis');
      } else if (k === 'e') {
        setGizmoMode('rotate');
      } else if (k === 'r') {
        setGizmoMode('scale');
        setSelectedBoneId('pelvis');
      } else if (k === 'x') {
        setShowGizmo((v) => !v);
      } else if (k === 'g') {
        setShowGrid((v) => !v);
      } else if (k === 'z') {
        zoomExtentsSelected();
      } else if (k === 'f') {
        applyViewPreset('front');
      } else if (k === 'l') {
        applyViewPreset('left');
      } else if (k === 't') {
        applyViewPreset('top');
      } else if (k === 'p') {
        applyViewPreset('perspective');
      } else if (e.key === 'F3') {
        e.preventDefault();
        const cur = stateRef.current;
        commit({ ...cur, renderStyle: cur.renderStyle === 'wireframe' ? 'studio' : 'wireframe' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyViewPreset, commit, handleRedo, handleUndo, zoomExtentsSelected]);

  // Initialize Three.js Scene + 3ds Max TransformControls + Authentic Mouse Navigation
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#111216');
    sceneRef.current = scene;

    const w = el.clientWidth || 780;
    const h = el.clientHeight || 520;
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.08, 80);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    rendererRef.current = renderer;
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    // 3ds Max Dark Home Grid + Floor
    const grid = new THREE.GridHelper(16, 32, 0x38bdf8, 0x2a2d35);
    scene.add(grid);
    gridRef.current = grid;

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshStandardMaterial({ color: 0x15161b, roughness: 0.88, metalness: 0.12 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.005;
    floor.receiveShadow = true;
    scene.add(floor);
    floorRef.current = floor;

    // Subtle cinema depth pillars (hidden in OpenPose export mode)
    const propsGroup = new THREE.Group();
    const propMat = new THREE.MeshStandardMaterial({ color: 0x20232b, roughness: 0.7, metalness: 0.2 });
    [
      [-3.8, -3.6, 3.4],
      [0, -4.4, 2.8],
      [3.8, -3.6, 3.8],
    ].forEach(([px, pz, ph]) => {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, ph, 0.8), propMat);
      box.position.set(px, ph / 2, pz);
      box.castShadow = true;
      box.receiveShadow = true;
      propsGroup.add(box);
    });
    scene.add(propsGroup);
    propsGroupRef.current = propsGroup;

    // Lights
    scene.add(new THREE.AmbientLight(0xb8c7dd, 0.8));
    const keyLight = new THREE.DirectionalLight(0xe0f2fe, 1.9);
    keyLight.position.set(4.5, 7, 4.5);
    keyLight.castShadow = true;
    scene.add(keyLight);
    keyLightRef.current = keyLight;

    const rimLight = new THREE.PointLight(0x38bdf8, 2.4, 18);
    rimLight.position.set(-4, 3.5, -3.5);
    scene.add(rimLight);
    rimLightRef.current = rimLight;

    const actorRootGroup = new THREE.Group();
    scene.add(actorRootGroup);
    actorRootGroupRef.current = actorRootGroup;

    // 3ds Max TransformControls Gizmo
    const tCtrl = new TransformControls(camera, renderer.domElement);
    tCtrl.setSize(0.78);
    scene.add(tCtrl.getHelper());
    transformCtrlRef.current = tCtrl;

    let gizmoDragging = false;
    tCtrl.addEventListener('dragging-changed', (ev) => {
      gizmoDragging = Boolean(ev.value);
      if (gizmoDragging) {
        // Snapshot pose for Ctrl+Z Undo at start of gizmo drag
        setUndoStack((u) => [...u.slice(-24), JSON.parse(JSON.stringify(stateRef.current.actors))]);
        setRedoStack([]);
      } else {
        // Persist latest state to Zustand node store on drag release
        updateNode(node.id, { directorData: stateRef.current });
      }
    });

    tCtrl.addEventListener('objectChange', () => {
      const obj = tCtrl.object;
      if (!obj) return;
      const actorId = selectedActorRef.current;
      const boneId = selectedBoneRef.current;
      const mode = gizmoModeRef.current;
      if (!actorId) return;

      setState((prev) => {
        const nextActors = prev.actors.map((a) => {
          if (a.id !== actorId) return a;
          if (mode === 'translate') {
            return {
              ...a,
              x: Number(obj.position.x.toFixed(2)),
              y: Number(Math.max(0, obj.position.y).toFixed(2)),
              z: Number(obj.position.z.toFixed(2)),
            };
          }
          if (mode === 'scale') {
            const avg = (obj.scale.x + obj.scale.y + obj.scale.z) / 3;
            const clamped = Number(Math.max(0.5, Math.min(2.0, avg)).toFixed(2));
            obj.scale.setScalar(clamped);
            return { ...a, scale: clamped };
          }
          if (mode === 'rotate') {
            const rx = Math.round(obj.rotation.x * RAD);
            const ry = Math.round(obj.rotation.y * RAD);
            const rz = Math.round(obj.rotation.z * RAD);
            if (boneId === 'actor_root') {
              return { ...a, rotationY: ry };
            }
            return {
              ...a,
              boneRotations: {
                ...(a.boneRotations || {}),
                [boneId]: [rx, ry, rz] as [number, number, number],
              },
              posePreset: 'custom',
            };
          }
          return a;
        });
        return { ...prev, actors: nextActors };
      });
    });

    // Authentic 3ds Max Viewport Navigation + Raycast Bone Picking
    const raycaster = new THREE.Raycaster();
    let navMode: null | 'orbit' | 'pan' = null;
    let downX = 0;
    let downY = 0;
    let lastX = 0;
    let lastY = 0;
    let downButton = -1;
    let movedPx = 0;

    const onDown = (ev: MouseEvent) => {
      if (gizmoDragging) return;
      downX = lastX = ev.clientX;
      downY = lastY = ev.clientY;
      downButton = ev.button;
      movedPx = 0;

      if (ev.button === 1) {
        ev.preventDefault();
        // 3ds Max exact rule: Alt + Middle Drag = Orbit; Middle Drag = Pan!
        navMode = ev.altKey ? 'orbit' : 'pan';
      } else if (ev.button === 2) {
        ev.preventDefault();
        navMode = 'orbit'; // Right-drag orbits; stationary right-click opens 3ds Max Quad Menu!
      } else if (ev.button === 0) {
        setQuadMenu(null);
        // Raycast pick individual bone / joint!
        const rect = renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((ev.clientX - rect.left) / rect.width) * 2 - 1,
          -((ev.clientY - rect.top) / rect.height) * 2 + 1
        );
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(pickablesRef.current, false);
        if (hits.length > 0) {
          const ud = hits[0].object.userData as { actorId?: string; boneId?: string };
          if (ud.actorId && ud.boneId) {
            setSelectedActorId(ud.actorId);
            setSelectedBoneId(ud.boneId);
            if (gizmoModeRef.current === 'select') {
              // Stay in select mode if user explicitly chose Q
            }
          }
        }
      }
    };

    const onMove = (ev: MouseEvent) => {
      if (!navMode || gizmoDragging) return;
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      lastX = ev.clientX;
      lastY = ev.clientY;
      movedPx = Math.hypot(ev.clientX - downX, ev.clientY - downY);

      if (navMode === 'orbit') {
        setState((prev) => ({
          ...prev,
          cameraAzimuth: Math.round((prev.cameraAzimuth - dx * 0.45) % 360),
          cameraElevation: Math.max(-12, Math.min(86, Math.round(prev.cameraElevation + dy * 0.38))),
        }));
      } else if (navMode === 'pan') {
        const s = stateRef.current;
        const az = s.cameraAzimuth * DEG;
        const panSpeed = s.cameraDistance * 0.0022;
        const rightX = Math.cos(az);
        const rightZ = -Math.sin(az);
        setState((prev) => ({
          ...prev,
          targetX: Number(((prev.targetX ?? 0) - dx * panSpeed * rightX).toFixed(2)),
          targetY: Number(Math.max(0.1, (prev.targetY ?? 1.05) + dy * panSpeed).toFixed(2)),
          targetZ: Number(((prev.targetZ ?? 0) - dx * panSpeed * rightZ).toFixed(2)),
        }));
      }
    };

    const onUp = (ev: MouseEvent) => {
      if (downButton === 2 && movedPx < 5) {
        setQuadMenu({ x: ev.clientX, y: ev.clientY });
      }
      navMode = null;
      downButton = -1;
    };

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const delta = ev.deltaY > 0 ? 0.35 : -0.35;
      setState((prev) => ({
        ...prev,
        cameraDistance: Number(Math.max(1.4, Math.min(14, prev.cameraDistance + delta)).toFixed(2)),
      }));
    };

    const onContext = (ev: MouseEvent) => ev.preventDefault();

    const dom = renderer.domElement;
    dom.addEventListener('mousedown', onDown);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', onContext);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);

    const onResize = () => {
      if (!mountRef.current || !rendererRef.current || !cameraRef.current) return;
      const nw = mountRef.current.clientWidth || 780;
      const nh = mountRef.current.clientHeight || 520;
      cameraRef.current.aspect = nw / nh;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(nw, nh);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    const startTime = performance.now();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const s = stateRef.current;
      const t = playingRef.current ? ((performance.now() - startTime) / 1000) % 4 : 0;
      const prog = t / 4;

      let az = s.cameraAzimuth * DEG;
      let elRad = s.cameraElevation * DEG;
      let dist = s.cameraDistance;

      if (playingRef.current) {
        if (s.cameraMotion === 'push_in') dist = Math.max(2.0, s.cameraDistance - prog * 2.0);
        else if (s.cameraMotion === 'pull_out') dist = s.cameraDistance + prog * 2.0;
        else if (s.cameraMotion === 'orbit_left') az -= prog * 1.1;
        else if (s.cameraMotion === 'orbit_right') az += prog * 1.1;
        else if (s.cameraMotion === 'crane_up') elRad += prog * 0.45;
      }

      const cam = cameraRef.current;
      if (cam) {
        const targetFov = Math.max(18, Math.min(78, (24 / Math.max(18, s.fov)) * 58));
        if (Math.abs(cam.fov - targetFov) > 0.1) {
          cam.fov = targetFov;
          cam.updateProjectionMatrix();
        }
        const tx = s.targetX ?? 0;
        const ty = s.targetY ?? 1.05;
        const tz = s.targetZ ?? 0;
        cam.position.set(
          tx + dist * Math.cos(elRad) * Math.sin(az),
          Math.max(0.15, ty + dist * Math.sin(elRad)),
          tz + dist * Math.cos(elRad) * Math.cos(az)
        );
        cam.lookAt(tx, ty, tz);
      }
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      tCtrl.dispose();
      dom.removeEventListener('mousedown', onDown);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContext);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('resize', onResize);
      renderer.dispose();
    };
  }, [node.id, updateNode]);

  // Rebuild / Sync Articulated 19-Bone Skeletal Rigs + Lighting + Render Style
  useEffect(() => {
    const group = actorRootGroupRef.current;
    const scene = sceneRef.current;
    if (!group || !scene) return;

    const style = state.renderStyle || 'studio';
    const isOpenPose = style === 'openpose';
    const isDepth = style === 'depth';
    const isWire = style === 'wireframe';

    scene.background = new THREE.Color(isOpenPose || isDepth ? '#000000' : '#111216');
    if (gridRef.current) gridRef.current.visible = showGrid && !isOpenPose && !isDepth;
    if (floorRef.current) floorRef.current.visible = !isOpenPose && !isDepth;
    if (propsGroupRef.current) propsGroupRef.current.visible = !isOpenPose;
    scene.overrideMaterial = isDepth
      ? new THREE.ShaderMaterial({
          uniforms: { nearD: { value: 0.6 }, farD: { value: 13.5 } },
          vertexShader: `
            varying float vDepth;
            void main() {
              vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
              vDepth = -mvPos.z;
              gl_Position = projectionMatrix * mvPos;
            }
          `,
          fragmentShader: `
            uniform float nearD;
            uniform float farD;
            varying float vDepth;
            void main() {
              float d = 1.0 - clamp((vDepth - nearD) / (farD - nearD), 0.0, 1.0);
              gl_FragColor = vec4(vec3(d), 1.0);
            }
          `,
        })
      : null;

    // Detach gizmo before rebuilding rig tree
    transformCtrlRef.current?.detach();
    while (group.children.length) group.remove(group.children[0]);
    rigMapsRef.current.clear();
    pickablesRef.current = [];

    state.actors.forEach((actor) => {
      const actorRoot = new THREE.Group();
      actorRoot.position.set(actor.x, actor.y || 0, actor.z);
      actorRoot.rotation.y = actor.rotationY * DEG;
      actorRoot.scale.setScalar(actor.scale);

      const boneMap = new Map<string, THREE.Group>();
      const jointMap = new Map<string, THREE.Mesh>();

      // Ground selection ring under actor
      if (!isOpenPose) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.32, 0.36, 32),
          new THREE.MeshBasicMaterial({
            color: actor.id === selectedActorId ? '#38bdf8' : actor.color,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: actor.id === selectedActorId ? 0.85 : 0.3,
          })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.008;
        actorRoot.add(ring);
      }

      // Build every bone group in parent -> child hierarchy
      BONE_DEFS.forEach((def) => {
        const boneGroup = new THREE.Group();
        boneGroup.position.set(...def.offset);
        const rot = actor.boneRotations?.[def.id] || [0, 0, 0];
        boneGroup.rotation.set(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG);
        boneGroup.userData = { actorId: actor.id, boneId: def.id };

        const isPicked = actor.id === selectedActorId && def.id === selectedBoneId;

        // Joint sphere (clickable handle!)
        const jointMat = isOpenPose
          ? new THREE.MeshBasicMaterial({ color: def.openposeColor })
          : new THREE.MeshStandardMaterial({
              color: isPicked ? '#facc15' : actor.color,
              emissive: isPicked ? '#facc15' : actor.color,
              emissiveIntensity: isPicked ? 0.65 : 0.16,
              roughness: 0.3,
              metalness: 0.35,
              wireframe: isWire,
            });
        const jointSphere = new THREE.Mesh(new THREE.SphereGeometry(def.jointRadius, 14, 14), jointMat);
        jointSphere.userData = { actorId: actor.id, boneId: def.id };
        jointSphere.castShadow = !isOpenPose;
        boneGroup.add(jointSphere);
        pickablesRef.current.push(jointSphere);
        jointMap.set(def.id, jointSphere);

        // Octahedral 3ds Max bone pyramid or OpenPose cylinder limb
        const boneMat = isOpenPose
          ? new THREE.MeshBasicMaterial({ color: def.openposeColor })
          : new THREE.MeshStandardMaterial({
              color: isPicked ? '#fef08a' : '#d4d8e2',
              emissive: isPicked ? '#eab308' : actor.color,
              emissiveIntensity: isPicked ? 0.35 : 0.08,
              roughness: 0.42,
              metalness: 0.45,
              wireframe: isWire,
            });
        const boneMesh = createOctaBoneMesh(def.tipOffset, boneMat);
        boneMesh.userData = { actorId: actor.id, boneId: def.id };
        boneGroup.add(boneMesh);
        pickablesRef.current.push(boneMesh);

        // Head visor & forward nose cone so facing direction is unmistakable
        if (def.id === 'head' && !isOpenPose) {
          const skull = new THREE.Mesh(
            new THREE.SphereGeometry(0.115, 16, 16),
            new THREE.MeshStandardMaterial({
              color: isPicked ? '#fde047' : '#cbd5e1',
              roughness: 0.45,
              metalness: 0.3,
              transparent: true,
              opacity: isWire ? 0.9 : 0.55,
              wireframe: isWire,
            })
          );
          skull.position.set(0, 0.12, 0);
          skull.userData = { actorId: actor.id, boneId: 'head' };
          const visor = new THREE.Mesh(
            new THREE.BoxGeometry(0.13, 0.04, 0.05),
            new THREE.MeshStandardMaterial({ color: actor.color, emissive: actor.color, emissiveIntensity: 0.5 })
          );
          visor.position.set(0, 0.13, 0.105);
          boneGroup.add(skull, visor);
          pickablesRef.current.push(skull);
        }

        // Ribcage wireframe volume for torso readability in studio mode
        if (def.id === 'chest' && !isOpenPose) {
          const cage = new THREE.Mesh(
            new THREE.CylinderGeometry(0.145, 0.11, 0.24, 8),
            new THREE.MeshStandardMaterial({
              color: actor.color,
              transparent: true,
              opacity: isWire ? 0.7 : 0.18,
              wireframe: true,
            })
          );
          cage.position.set(0, 0.1, 0);
          boneGroup.add(cage);
        }

        boneMap.set(def.id, boneGroup);
        if (def.parent && boneMap.has(def.parent)) {
          boneMap.get(def.parent)!.add(boneGroup);
        } else {
          actorRoot.add(boneGroup);
        }
      });

      group.add(actorRoot);
      rigMapsRef.current.set(actor.id, { root: actorRoot, bones: boneMap, joints: jointMap });
    });

    // Attach 3ds Max TransformControls to selected actor root or selected bone!
    const tCtrl = transformCtrlRef.current;
    if (tCtrl) {
      const rig = rigMapsRef.current.get(selectedActorId);
      if (rig && showGizmo && gizmoMode !== 'select') {
        if (gizmoMode === 'translate' || gizmoMode === 'scale') {
          tCtrl.setMode(gizmoMode);
          tCtrl.setSpace(coordSpace);
          tCtrl.attach(rig.root);
        } else {
          const targetBone = rig.bones.get(selectedBoneId) || rig.bones.get('pelvis');
          if (targetBone) {
            tCtrl.setMode('rotate');
            tCtrl.setSpace(coordSpace);
            tCtrl.attach(targetBone);
          }
        }
      } else {
        tCtrl.detach();
      }
    }

    // Update lighting preset
    if (keyLightRef.current && rimLightRef.current) {
      if (state.lightingPreset === 'golden_hour') {
        keyLightRef.current.color.set('#fbbf24');
        rimLightRef.current.color.set('#f97316');
      } else if (state.lightingPreset === 'studio_soft') {
        keyLightRef.current.color.set('#ffffff');
        rimLightRef.current.color.set('#cbd5e1');
      } else if (state.lightingPreset === 'neon_rain') {
        keyLightRef.current.color.set('#38bdf8');
        rimLightRef.current.color.set('#ec4899');
      } else {
        keyLightRef.current.color.set('#e0f2fe');
        rimLightRef.current.color.set('#38bdf8');
      }
    }
  }, [state.actors, state.lightingPreset, state.renderStyle, selectedActorId, selectedBoneId, gizmoMode, coordSpace, showGizmo, showGrid]);

  const activeActor = state.actors.find((a) => a.id === selectedActorId) || state.actors[0];
  const activeBoneDef = BONE_DEFS.find((b) => b.id === selectedBoneId) || BONE_DEFS[0];
  const activeBoneRot: [number, number, number] = activeActor?.boneRotations?.[selectedBoneId] || [0, 0, 0];

  const updateActor = (id: string, patch: Partial<DirectorActor>, pushUndo = false) => {
    commit(
      { ...state, actors: state.actors.map((a) => (a.id === id ? { ...a, ...patch } : a)) },
      pushUndo
    );
  };

  const setBoneAxis = (axisIdx: 0 | 1 | 2, deg: number) => {
    if (!activeActor) return;
    const cur: [number, number, number] = [...(activeActor.boneRotations?.[selectedBoneId] || [0, 0, 0])];
    cur[axisIdx] = Math.max(-180, Math.min(180, Math.round(deg)));
    updateActor(activeActor.id, {
      boneRotations: { ...(activeActor.boneRotations || {}), [selectedBoneId]: cur },
      posePreset: 'custom',
    });
  };

  const resetActiveBone = () => {
    if (!activeActor) return;
    const nextMap = { ...(activeActor.boneRotations || {}) };
    delete nextMap[selectedBoneId];
    updateActor(activeActor.id, { boneRotations: nextMap }, true);
    pushToast(`已归零「${activeBoneDef.label}」旋转`, 'info');
  };

  const mirrorActivePose = () => {
    if (!activeActor) return;
    const cur = activeActor.boneRotations || {};
    const mirrored: BoneRotationMap = {};
    BONE_DEFS.forEach((b) => {
      if (b.mirrorId) {
        const src = cur[b.mirrorId];
        if (src) mirrored[b.id] = [src[0], -src[1], -src[2]];
      } else if (cur[b.id]) {
        mirrored[b.id] = [cur[b.id][0], -cur[b.id][1], -cur[b.id][2]];
      }
    });
    updateActor(activeActor.id, { boneRotations: mirrored, posePreset: 'mirrored' }, true);
    pushToast('已镜像翻转当前骨骼左右姿态 (L ↔ R)', 'success');
  };

  const applyPosePreset = (presetKey: string) => {
    if (!activeActor) return;
    const p = POSE_PRESETS[presetKey];
    if (!p) return;
    updateActor(
      activeActor.id,
      {
        posePreset: presetKey,
        boneRotations: JSON.parse(JSON.stringify(p.bones)),
      },
      true
    );
    pushToast(`已应用动作预设「${p.label}」`, 'success');
  };

  const addActor = () => {
    const palette = ['#a855f7', '#10b981', '#f43f5e', '#38bdf8'];
    const a: DirectorActor = {
      id: `a-${Date.now()}`,
      name: `骨骼角色 ${state.actors.length + 1}`,
      color: palette[state.actors.length % palette.length],
      x: (state.actors.length - 1) * 1.0,
      y: 0,
      z: -0.8,
      rotationY: 0,
      scale: 1,
      posePreset: 'a_pose',
      boneRotations: { ...POSE_PRESETS.a_pose.bones },
    };
    commit({ ...state, actors: [...state.actors, a] }, true);
    setSelectedActorId(a.id);
    setSelectedBoneId('pelvis');
  };

  const removeActiveActor = () => {
    if (state.actors.length <= 1 || !activeActor) return;
    const remaining = state.actors.filter((a) => a.id !== activeActor.id);
    commit({ ...state, actors: remaining }, true);
    setSelectedActorId(remaining[0].id);
  };

  const handleCaptureAndSend = async () => {
    if (!rendererRef.current || !sceneRef.current || !cameraRef.current) return;
    setExporting(true);
    try {
      // Temporarily hide gizmo helper for a super clean pose/composition export!
      const helper = transformCtrlRef.current?.getHelper();
      const prevHelperVis = helper ? helper.visible : false;
      if (helper) helper.visible = false;
      rendererRef.current.render(sceneRef.current, cameraRef.current);
      const dataUrl = rendererRef.current.domElement.toDataURL('image/png');
      if (helper) helper.visible = prevHelperVis;

      const styleTag = state.renderStyle === 'openpose' ? 'openpose_skeleton' : '3d_rig_camera';
      const res = await api.saveDataUrl(dataUrl, `${node.title}_${styleTag}.png`, 'director');
      const next: DirectorState = { ...state, snapshotUrl: res.asset.url };
      commit(next);

      const poseSummary = state.actors
        .map((a) => `${a.name} (${POSE_PRESETS[a.posePreset || '']?.label || '自定义骨骼动作'})`)
        .join(', ');
      const cameraPrompt = `Camera setup: ${state.fov}mm lens, azimuth ${state.cameraAzimuth}°, elevation ${state.cameraElevation}°, ${MOTION_LABELS[state.cameraMotion]}, lighting: ${LIGHT_LABELS[state.lightingPreset]}. Follow exact skeletal pose and character blocking from <Picture 1> (${poseSummary}).`;

      const downstreamIds = edges.filter((e) => e.sourceId === node.id).map((e) => e.targetId);
      const downstreamTargets = nodes.filter((n) => downstreamIds.includes(n.id) && (n.kind === 'video' || n.kind === 'image'));

      if (downstreamTargets.length > 0) {
        downstreamTargets.forEach((t) => {
          updateNode(t.id, {
            videoMode: t.kind === 'video' ? 'i2v' : t.videoMode,
            pinnedRefUrls: [...(t.pinnedRefUrls || []), { label: '3D骨骼机位', url: res.asset.url, role: 'first' }],
            prompt: t.prompt ? `${t.prompt}\n${cameraPrompt}` : cameraPrompt,
          });
        });
        pushToast(`已导出 3D 骨骼机位图并同步至 ${downstreamTargets.length} 个下游节点`, 'success');
      } else {
        const vn = addNode('video', node.x + node.width + 110, node.y, {
          title: '3D 骨骼导演台视频',
          videoMode: 'i2v',
          prompt: cameraPrompt,
          pinnedRefUrls: [{ label: '3D骨骼机位', url: res.asset.url, role: 'first' }],
        });
        addEdge(node.id, vn.id, 'first_frame', '骨骼机位');
        pushToast('已导出 3D 骨骼构图参考并在下游创建已连线的 MiniMax H3 视频节点', 'success');
      }
      onClose();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setExporting(false);
    }
  };

  /**
   * Cinema Multi-Pass 3D Export:
   * Captures 3 synchronized passes in 1 click -> RGB Studio + White-is-Near Z-Depth + Pure OpenPose 18-Joint Skeleton,
   * then auto-wires MOSS Color/Depth Control Image + MiniMax H3 Fun ControlNet Union 2.0 Video on the canvas!
   */
  const handleMultiPassExport = async () => {
    if (!rendererRef.current || !sceneRef.current || !cameraRef.current) return;
    setExporting(true);
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    const camera = cameraRef.current;
    const helper = transformCtrlRef.current?.getHelper();
    const prevHelperVis = helper ? helper.visible : false;
    const prevOverride = scene.overrideMaterial;
    const prevBg = scene.background;
    const prevGrid = gridRef.current?.visible ?? true;
    const prevFloor = floorRef.current?.visible ?? true;
    const prevProps = propsGroupRef.current?.visible ?? true;

    try {
      if (helper) helper.visible = false;

      // Pass 1: Clean Studio RGB
      scene.overrideMaterial = null;
      scene.background = new THREE.Color('#111216');
      if (gridRef.current) gridRef.current.visible = false;
      if (floorRef.current) floorRef.current.visible = true;
      if (propsGroupRef.current) propsGroupRef.current.visible = true;
      renderer.render(scene, camera);
      const rgbDataUrl = renderer.domElement.toDataURL('image/png');

      // Pass 2: White-is-Near Linear Z-Depth (Exact ComfyUI MOSSImageControl & Fun ControlNet Union 2.0 format)
      const depthMat = new THREE.ShaderMaterial({
        uniforms: { nearD: { value: 0.6 }, farD: { value: 13.5 } },
        vertexShader: `
          varying float vDepth;
          void main() {
            vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
            vDepth = -mvPos.z;
            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: `
          uniform float nearD;
          uniform float farD;
          varying float vDepth;
          void main() {
            float d = 1.0 - clamp((vDepth - nearD) / (farD - nearD), 0.0, 1.0);
            gl_FragColor = vec4(vec3(d), 1.0);
          }
        `,
      });
      scene.overrideMaterial = depthMat;
      scene.background = new THREE.Color('#000000');
      if (floorRef.current) floorRef.current.visible = false;
      if (propsGroupRef.current) propsGroupRef.current.visible = true;
      renderer.render(scene, camera);
      const depthDataUrl = renderer.domElement.toDataURL('image/png');
      depthMat.dispose();

      // Pass 3: Pure OpenPose Colored 19-Bone Skeleton on Black Canvas
      scene.overrideMaterial = null;
      scene.background = new THREE.Color('#000000');
      if (floorRef.current) floorRef.current.visible = false;
      if (propsGroupRef.current) propsGroupRef.current.visible = false;
      const savedMats: Array<{ mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }> = [];
      actorRootGroupRef.current?.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          savedMats.push({ mesh: obj, mat: obj.material });
          const boneId = obj.userData?.boneId as string | undefined;
          const bDef = BONE_DEFS.find((b) => b.id === boneId);
          obj.material = new THREE.MeshBasicMaterial({ color: bDef?.openposeColor || '#00e5ff' });
        }
      });
      renderer.render(scene, camera);
      const openposeDataUrl = renderer.domElement.toDataURL('image/png');

      // Restore viewport cleanly
      savedMats.forEach(({ mesh, mat }) => {
        if (mesh.material instanceof THREE.Material) mesh.material.dispose();
        mesh.material = mat;
      });
      scene.overrideMaterial = prevOverride;
      scene.background = prevBg;
      if (gridRef.current) gridRef.current.visible = prevGrid;
      if (floorRef.current) floorRef.current.visible = prevFloor;
      if (propsGroupRef.current) propsGroupRef.current.visible = prevProps;
      if (helper) helper.visible = prevHelperVis;

      const [rgbRes, depthRes, poseRes] = await Promise.all([
        api.saveDataUrl(rgbDataUrl, `${node.title}_rgb.png`, 'director'),
        api.saveDataUrl(depthDataUrl, `${node.title}_depth.png`, 'director'),
        api.saveDataUrl(openposeDataUrl, `${node.title}_openpose.png`, 'director'),
      ]);

      commit({
        ...state,
        snapshotUrl: rgbRes.asset.url,
        depthMapUrl: depthRes.asset.url,
        openposeUrl: poseRes.asset.url,
      });

      const poseSummary = state.actors
        .map((a) => `${a.name} (${POSE_PRESETS[a.posePreset || '']?.label || '自定义骨骼动作'})`)
        .join(', ');
      const cameraPrompt = `Cinematic 35mm live-action film shot, ${state.fov}mm lens, azimuth ${state.cameraAzimuth}°, elevation ${state.cameraElevation}°, ${MOTION_LABELS[state.cameraMotion]}, lighting: ${LIGHT_LABELS[state.lightingPreset]}. Strictly follow skeletal blocking and spatial depth (${poseSummary}).`;

      // Spawn Depth Anchor + OpenPose Anchor + Depth-Controlled MOSS Image + ControlNet Union 2.0 H3 Video!
      const depthNode = addNode('image', node.x + node.width + 90, node.y - 120, {
        title: '3D 深度图 (Depth)',
        mediaUrl: depthRes.asset.url,
        status: 'completed',
        progress: 100,
      });
      const poseNode = addNode('image', node.x + node.width + 90, node.y + 130, {
        title: '3D 彩骨 (OpenPose)',
        mediaUrl: poseRes.asset.url,
        status: 'completed',
        progress: 100,
      });
      const mossNode = addNode('image', node.x + node.width + 460, node.y - 120, {
        title: 'MOSS 深度控图首帧',
        modelPreset: 'moss-sft-bf16-hq',
        imageMode: 't2i',
        prompt: cameraPrompt,
        depthMapUrl: depthRes.asset.url,
      });
      const videoNode = addNode('video', node.x + node.width + 460, node.y + 130, {
        title: 'H3 ControlNet 2.0 控骨视频',
        modelPreset: 'h3-fl2va-turbo8',
        videoMode: 'controlnet_union',
        prompt: cameraPrompt,
        controlImageUrl: poseRes.asset.url,
        pinnedRefUrls: [{ label: '3D OpenPose', url: poseRes.asset.url, role: 'first' }],
      });

      addEdge(node.id, depthNode.id, 'context', 'Depth');
      addEdge(node.id, poseNode.id, 'context', 'OpenPose');
      addEdge(depthNode.id, mossNode.id, 'ref_image', 'MOSS深度控图');
      addEdge(poseNode.id, videoNode.id, 'first_frame', 'ControlNet 2.0');

      pushToast('已导出 RGB + 深度图 + OpenPose 三通道，并自动搭建 MOSS深度控图 + H3 ControlNet 2.0 流水线！', 'success');
      onClose();
    } catch (err) {
      scene.overrideMaterial = prevOverride;
      scene.background = prevBg;
      if (gridRef.current) gridRef.current.visible = prevGrid;
      if (floorRef.current) floorRef.current.visible = prevFloor;
      if (propsGroupRef.current) propsGroupRef.current.visible = prevProps;
      if (helper) helper.visible = prevHelperVis;
      pushToast((err as Error).message, 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        className="flex h-[90vh] w-full max-w-[1320px] flex-col overflow-hidden rounded-[20px] libtv-glass"
        onMouseDown={(e) => {
          e.stopPropagation();
          setQuadMenu(null);
        }}
      >
        {/* ===== Top 3ds Max-Style Main Toolbar ===== */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#16171a] px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <Bone className="h-4 w-4 text-sky-400" />
            <span className="text-[13.5px] font-semibold text-white">3D 骨骼导演台</span>
            <NewBadge />
            <span className="hidden xl:inline text-[11px] text-zinc-400">
              3ds Max 操控 · Q选择 / W移动 / E旋转 / R缩放 · 中键平移 · Alt+中键/右键环绕 · 右键四元菜单
            </span>
          </div>

          {/* 3ds Max Q / W / E / R Transform Bar + Space + View Controls */}
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-0.5 rounded-xl border border-white/[0.08] bg-black/35 p-0.5">
              {(
                [
                  { m: 'select' as const, k: 'Q', label: '选择', Icon: MousePointer2 },
                  { m: 'translate' as const, k: 'W', label: '移动', Icon: Move },
                  { m: 'rotate' as const, k: 'E', label: '旋转', Icon: RotateCw },
                  { m: 'scale' as const, k: 'R', label: '缩放', Icon: Maximize },
                ] as const
              ).map(({ m, k, label, Icon }) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setGizmoMode(m);
                    if (m === 'translate' || m === 'scale') setSelectedBoneId('pelvis');
                  }}
                  title={`${label} (${k})`}
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                    gizmoMode === m
                      ? 'bg-sky-500 text-zinc-950 shadow'
                      : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{k}</span>
                </button>
              ))}
            </div>

            {/* Coordinate System: Local / World */}
            <button
              type="button"
              onClick={() => setCoordSpace((c) => (c === 'local' ? 'world' : 'local'))}
              title="切换参考坐标系 (Local 局部骨骼轴 / World 世界轴)"
              className="rounded-xl border border-white/[0.08] bg-white/[0.05] px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-white/[0.1]"
            >
              {coordSpace === 'local' ? 'Local 局部' : 'World 世界'}
            </button>

            {/* Undo / Redo */}
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                disabled={!undoStack.length}
                onClick={handleUndo}
                title="撤销姿态 (Ctrl+Z)"
                className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/[0.08] disabled:opacity-35"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!redoStack.length}
                onClick={handleRedo}
                title="重做姿态 (Ctrl+Y)"
                className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/[0.08] disabled:opacity-35"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="h-4 w-px bg-white/10" />

            <button
              type="button"
              onClick={() => setPreviewPlaying((v) => !v)}
              className={`flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11.5px] font-medium ${
                previewPlaying ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50' : 'bg-white/[0.07] text-zinc-200 hover:bg-white/[0.12]'
              }`}
            >
              {previewPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{previewPlaying ? '暂停运镜' : '预览运镜'}</span>
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={handleMultiPassExport}
              title="一次性导出 RGB + 深度图 (Depth) + OpenPose 彩骨，并自动搭建 MOSS 深度控图 + H3 Fun ControlNet Union 2.0 流水线"
              className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-400 to-cyan-300 px-3 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:opacity-95 disabled:opacity-50"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
              <span>三通道导出 (RGB+深度+骨骼)</span>
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={handleCaptureAndSend}
              className="flex items-center gap-1.5 rounded-xl bg-zinc-100 px-3 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:bg-white"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>导出单图</span>
            </button>

            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* ===== Main Split Workspace: 3ds Max Viewport (Left 8.5 cols) + Bone Outliner & Camera (Right 3.5 cols) ===== */}
        <div className="grid flex-1 grid-cols-12 overflow-hidden">
          <div className="relative col-span-8 flex flex-col bg-[#0d0e12]">
            {/* 3ds Max Viewport Top-Left Overlay Badges ([Perspective] [Studio/OpenPose/Wireframe] [Grid]) */}
            <div className="pointer-events-auto absolute left-3 top-3 z-10 flex flex-wrap items-center gap-1.5 text-[11px]">
              <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-black/70 p-0.5 backdrop-blur">
                {(
                  [
                    { id: 'perspective' as const, lbl: '透视 P' },
                    { id: 'front' as const, lbl: '前视 F' },
                    { id: 'left' as const, lbl: '左视 L' },
                    { id: 'top' as const, lbl: '顶视 T' },
                  ] as const
                ).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => applyViewPreset(v.id)}
                    className={`rounded px-2 py-0.5 ${viewPreset === v.id ? 'bg-sky-500/30 text-sky-200 font-medium' : 'text-zinc-400 hover:text-white'}`}
                  >
                    {v.lbl}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-black/70 p-0.5 backdrop-blur">
                {(
                  [
                    { id: 'studio' as const, lbl: '实体骨骼' },
                    { id: 'openpose' as const, lbl: 'OpenPose 彩骨' },
                    { id: 'depth' as const, lbl: '深度图 Depth' },
                    { id: 'wireframe' as const, lbl: '线框 F3' },
                  ] as const
                ).map((rm) => (
                  <button
                    key={rm.id}
                    type="button"
                    onClick={() => commit({ ...state, renderStyle: rm.id })}
                    className={`rounded px-2 py-0.5 ${
                      (state.renderStyle || 'studio') === rm.id ? 'bg-amber-500/30 text-amber-200 font-medium' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {rm.lbl}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowGrid((v) => !v)}
                title="网格开关 (G)"
                className={`flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 backdrop-blur ${
                  showGrid ? 'bg-black/70 text-sky-300' : 'bg-black/50 text-zinc-500'
                }`}
              >
                <Grid className="h-3 w-3" /> G
              </button>
              <button
                type="button"
                onClick={() => setShowGizmo((v) => !v)}
                title="坐标轴 Gizmo 开关 (X)"
                className={`flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 backdrop-blur ${
                  showGizmo ? 'bg-black/70 text-sky-300' : 'bg-black/50 text-zinc-500'
                }`}
              >
                <Eye className="h-3 w-3" /> X
              </button>
              <button
                type="button"
                onClick={zoomExtentsSelected}
                title="聚焦选中骨骼角色 (Z)"
                className="flex items-center gap-1 rounded-lg border border-white/10 bg-black/70 px-2 py-1 text-zinc-300 backdrop-blur hover:text-white"
              >
                <Crosshair className="h-3 w-3" /> Z
              </button>
            </div>

            {/* WebGL 3D Canvas */}
            <div ref={mountRef} className="relative flex-1 w-full" />

            {/* Subtle Rule-of-Thirds Safe Frame */}
            <div className="pointer-events-none absolute inset-x-6 bottom-12 top-11 border border-white/[0.06]">
              <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/[0.04]" />
              <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/[0.04]" />
              <div className="absolute top-1/3 left-0 right-0 h-px bg-white/[0.04]" />
              <div className="absolute top-2/3 left-0 right-0 h-px bg-white/[0.04]" />
            </div>

            {/* 3ds Max Bottom Transform Type-In Bar (Live X / Y / Z Spinners!) */}
            <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] bg-[#141518] px-3.5 py-2 text-[11.5px]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="rounded bg-amber-400/20 px-2 py-0.5 text-[11px] font-medium text-amber-200 truncate">
                  {activeActor?.name} · {activeBoneDef.label}
                </span>
                <span className="text-[10.5px] text-zinc-500 hidden sm:inline">
                  {gizmoMode === 'translate' ? '位置(m)' : gizmoMode === 'scale' ? '缩放' : '旋转(°)'}
                </span>
              </div>

              {gizmoMode === 'translate' && activeActor ? (
                <div className="flex items-center gap-2">
                  {(
                    [
                      { k: 'x' as const, label: 'X', col: 'text-rose-400', val: activeActor.x },
                      { k: 'y' as const, label: 'Y', col: 'text-emerald-400', val: activeActor.y || 0 },
                      { k: 'z' as const, label: 'Z', col: 'text-sky-400', val: activeActor.z },
                    ] as const
                  ).map((ax) => (
                    <label key={ax.k} className="flex items-center gap-1 rounded-lg border border-white/10 bg-black/40 px-2 py-0.5">
                      <span className={`font-bold ${ax.col}`}>{ax.label}:</span>
                      <input
                        type="number"
                        step={0.05}
                        value={ax.val}
                        onChange={(e) => updateActor(activeActor.id, { [ax.k]: Number(e.target.value) })}
                        className="w-14 bg-transparent text-right tabular-nums text-zinc-100 outline-none select-text"
                      />
                    </label>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  {(
                    [
                      { idx: 0 as const, label: 'X', col: 'text-rose-400', val: activeBoneRot[0] },
                      { idx: 1 as const, label: 'Y', col: 'text-emerald-400', val: activeBoneRot[1] },
                      { idx: 2 as const, label: 'Z', col: 'text-sky-400', val: activeBoneRot[2] },
                    ] as const
                  ).map((ax) => (
                    <label key={ax.label} className="flex items-center gap-1 rounded-lg border border-white/10 bg-black/40 px-2 py-0.5">
                      <span className={`font-bold ${ax.col}`}>{ax.label}:</span>
                      <input
                        type="number"
                        step={2}
                        min={-180}
                        max={180}
                        value={ax.val}
                        onChange={(e) => setBoneAxis(ax.idx, Number(e.target.value))}
                        className="w-12 bg-transparent text-right tabular-nums text-zinc-100 outline-none select-text"
                      />
                      <span className="text-zinc-500">°</span>
                    </label>
                  ))}
                  <button
                    type="button"
                    onClick={resetActiveBone}
                    title="归零当前关节旋转"
                    className="rounded-lg bg-white/[0.07] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.15] hover:text-white"
                  >
                    归零
                  </button>
                </div>
              )}
            </div>

            {/* Authentic 3ds Max Right-Click Quad Menu */}
            {quadMenu && (
              <div
                style={{ left: Math.min(quadMenu.x, window.innerWidth - 260), top: Math.min(quadMenu.y, window.innerHeight - 260) }}
                onMouseDown={(e) => e.stopPropagation()}
                className="fixed z-50 w-[224px] rounded-2xl border border-sky-400/35 bg-[#1b1c20]/96 p-1.5 text-[12px] shadow-2xl backdrop-blur-xl"
              >
                <div className="border-b border-white/[0.07] px-2.5 py-1 text-[10.5px] font-semibold text-sky-300">
                  3ds Max 四元菜单 · {activeBoneDef.label}
                </div>
                <button
                  type="button"
                  onClick={() => { resetActiveBone(); setQuadMenu(null); }}
                  className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.09]"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-zinc-400" /> 归零当前骨骼旋转
                </button>
                <button
                  type="button"
                  onClick={() => { mirrorActivePose(); setQuadMenu(null); }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.09]"
                >
                  <FlipHorizontal2 className="h-3.5 w-3.5 text-zinc-400" /> 左右镜像姿态 (L ↔ R)
                </button>
                <button
                  type="button"
                  onClick={() => { applyPosePreset('t_pose'); setQuadMenu(null); }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.09]"
                >
                  <Bone className="h-3.5 w-3.5 text-zinc-400" /> 重置全身 T-Pose
                </button>
                <button
                  type="button"
                  onClick={() => { setCoordSpace((c) => (c === 'local' ? 'world' : 'local')); setQuadMenu(null); }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.09]"
                >
                  <RotateCw className="h-3.5 w-3.5 text-sky-400" /> 切换 {coordSpace === 'local' ? 'World 世界轴' : 'Local 局部轴'}
                </button>
                <div className="my-1 border-t border-white/[0.07]" />
                <div className="grid grid-cols-2 gap-1 p-1">
                  {(['hero_stand', 'sprint', 'sword_duel', 'seated'] as const).map((pk) => (
                    <button
                      key={pk}
                      type="button"
                      onClick={() => { applyPosePreset(pk); setQuadMenu(null); }}
                      className="rounded-lg bg-white/[0.05] px-2 py-1 text-[11px] text-zinc-200 hover:bg-sky-500/25 hover:text-white"
                    >
                      {POSE_PRESETS[pk].label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* ===== Right Inspector: Actors + 19-Bone Hierarchy Outliner + Pose Library + Camera ===== */}
          <div className="col-span-4 flex flex-col overflow-y-auto border-l border-white/[0.07] bg-[#18181A] p-4 text-[12px] space-y-4">
            {/* Actors Row */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-zinc-100">场景骨骼角色 ({state.actors.length})</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={addActor}
                    className="flex items-center gap-1 rounded-lg bg-white/[0.08] px-2 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.15]"
                  >
                    <Plus className="h-3 w-3" /> 加骨骼
                  </button>
                  {state.actors.length > 1 && (
                    <button
                      type="button"
                      onClick={removeActiveActor}
                      title="移除当前角色"
                      className="rounded-lg bg-white/[0.05] p-1 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {state.actors.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setSelectedActorId(a.id)}
                    className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] ${
                      selectedActorId === a.id
                        ? 'border-sky-400/60 bg-sky-500/18 text-white'
                        : 'border-white/[0.06] bg-white/[0.04] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span style={{ background: a.color }} className="h-2.5 w-2.5 rounded-full" />
                    {a.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Pose Presets Library */}
            <div className="space-y-1.5 border-t border-white/[0.07] pt-3">
              <div className="flex items-center justify-between">
                <span className="font-medium text-zinc-100">动作姿态预设</span>
                <button
                  type="button"
                  onClick={mirrorActivePose}
                  className="flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
                >
                  <FlipHorizontal2 className="h-3 w-3" /> 左右镜像
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {Object.entries(POSE_PRESETS).map(([pk, p]) => (
                  <button
                    key={pk}
                    type="button"
                    onClick={() => applyPosePreset(pk)}
                    className={`rounded-xl px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                      activeActor?.posePreset === pk
                        ? 'border border-sky-400/50 bg-sky-500/20 text-sky-200'
                        : 'bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Interactive 19-Bone Hierarchy Selector + Sliders */}
            <div className="space-y-2 border-t border-white/[0.07] pt-3">
              <div className="flex items-center justify-between">
                <span className="font-medium text-zinc-100">骨骼层级树 (19 可动关节)</span>
                <span className="text-[10.5px] text-amber-300">{activeBoneDef.label}</span>
              </div>
              <div className="grid max-h-[168px] grid-cols-2 gap-1 overflow-y-auto rounded-xl border border-white/[0.06] bg-black/30 p-2">
                {BONE_DEFS.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setSelectedBoneId(b.id);
                      if (gizmoMode === 'select') setGizmoMode('rotate');
                    }}
                    className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[11px] transition-colors ${
                      selectedBoneId === b.id
                        ? 'bg-amber-400/25 font-medium text-amber-200 border border-amber-400/40'
                        : 'text-zinc-300 hover:bg-white/[0.07]'
                    }`}
                  >
                    <span style={{ background: b.openposeColor }} className="h-2 w-2 shrink-0 rounded-full" />
                    <span className="truncate">{b.label}</span>
                  </button>
                ))}
              </div>

              {/* Fine-tune active bone X/Y/Z sliders */}
              <div className="space-y-1.5 rounded-xl bg-black/25 p-2.5">
                {(
                  [
                    { idx: 0 as const, label: '俯仰 X', col: 'accent-rose-400', val: activeBoneRot[0] },
                    { idx: 1 as const, label: '偏航 Y', col: 'accent-emerald-400', val: activeBoneRot[1] },
                    { idx: 2 as const, label: '侧倾 Z', col: 'accent-sky-400', val: activeBoneRot[2] },
                  ] as const
                ).map((ax) => (
                  <label key={ax.label} className="block">
                    <div className="flex justify-between text-[10.5px] text-zinc-400">
                      <span>{ax.label}</span>
                      <span className="tabular-nums text-zinc-200">{ax.val}°</span>
                    </div>
                    <input
                      type="range"
                      min={-160}
                      max={160}
                      step={1}
                      value={ax.val}
                      onChange={(e) => setBoneAxis(ax.idx, Number(e.target.value))}
                      className={`w-full ${ax.col}`}
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Camera, Motion & Lighting */}
            <div className="space-y-2 border-t border-white/[0.07] pt-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium text-zinc-100">
                  <Camera className="h-3.5 w-3.5 text-sky-400" /> 相机焦段 & 运镜
                </span>
                <button
                  type="button"
                  onClick={() => applyViewPreset('perspective')}
                  className="text-[11px] text-zinc-400 hover:text-white"
                >
                  重置机位
                </button>
              </div>
              <label className="block">
                <div className="flex justify-between text-[11px] text-zinc-400">
                  <span>焦段 (mm)</span>
                  <span>{state.fov}mm</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={85}
                  value={state.fov}
                  onChange={(e) => commit({ ...state, fov: Number(e.target.value) })}
                  className="w-full accent-sky-400"
                />
              </label>
              <div className="grid grid-cols-2 gap-1">
                {(Object.entries(MOTION_LABELS) as Array<[DirectorState['cameraMotion'], string]>).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => commit({ ...state, cameraMotion: k })}
                    className={`rounded-lg px-2 py-1 text-left text-[10.5px] ${
                      state.cameraMotion === k ? 'bg-sky-500/20 text-sky-200 border border-sky-400/50' : 'bg-white/[0.04] text-zinc-300'
                    }`}
                  >
                    {lbl.split(' ')[0]}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1 pt-1">
                {(Object.entries(LIGHT_LABELS) as Array<[DirectorState['lightingPreset'], string]>).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => commit({ ...state, lightingPreset: k })}
                    className={`rounded-lg px-2 py-1 text-left text-[10.5px] ${
                      state.lightingPreset === k ? 'bg-sky-500/20 text-sky-200 border border-sky-400/50' : 'bg-white/[0.04] text-zinc-300'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
