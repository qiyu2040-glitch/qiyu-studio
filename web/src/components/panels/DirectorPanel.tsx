import { AdvancedOptions } from '../AdvancedOptions';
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
  ImagePlus,
  Diamond,
  Film,
} from 'lucide-react';
import type { BoneRotationMap, CanvasNode, DirectorActor, DirectorKeyframe, DirectorState } from '../../types/canvas';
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

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  const delta = ((b - a + 540) % 360) - 180;
  return a + delta * t;
}

function cloneActors(actors: DirectorActor[]): DirectorActor[] {
  return actors.map((a) => ({
    ...a,
    boneRotations: a.boneRotations
      ? Object.fromEntries(
          Object.entries(a.boneRotations).map(([k, v]) => [k, [v[0], v[1], v[2]] as [number, number, number]])
        )
      : {},
  }));
}

interface InterpolatedFrame {
  cameraAzimuth: number;
  cameraElevation: number;
  cameraDistance: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  fov: number;
  actors: DirectorActor[];
}

function interpolateDirectorAtTime(
  keyframes: DirectorKeyframe[],
  timeSec: number,
  fallback: DirectorState
): InterpolatedFrame {
  if (!keyframes || keyframes.length === 0) {
    return {
      cameraAzimuth: fallback.cameraAzimuth,
      cameraElevation: fallback.cameraElevation,
      cameraDistance: fallback.cameraDistance,
      targetX: fallback.targetX ?? 0,
      targetY: fallback.targetY ?? 1.05,
      targetZ: fallback.targetZ ?? 0,
      fov: fallback.fov,
      actors: cloneActors(fallback.actors),
    };
  }
  const sorted = [...keyframes].sort((a, b) => a.timeSec - b.timeSec);
  if (timeSec <= sorted[0].timeSec || sorted.length === 1) {
    const k = sorted[0];
    return {
      cameraAzimuth: k.cameraAzimuth,
      cameraElevation: k.cameraElevation,
      cameraDistance: k.cameraDistance,
      targetX: k.targetX,
      targetY: k.targetY,
      targetZ: k.targetZ,
      fov: k.fov,
      actors: cloneActors(k.actors),
    };
  }
  const last = sorted[sorted.length - 1];
  if (timeSec >= last.timeSec) {
    return {
      cameraAzimuth: last.cameraAzimuth,
      cameraElevation: last.cameraElevation,
      cameraDistance: last.cameraDistance,
      targetX: last.targetX,
      targetY: last.targetY,
      targetZ: last.targetZ,
      fov: last.fov,
      actors: cloneActors(last.actors),
    };
  }

  let kA = sorted[0];
  let kB = sorted[1];
  for (let i = 0; i < sorted.length - 1; i++) {
    if (timeSec >= sorted[i].timeSec && timeSec <= sorted[i + 1].timeSec) {
      kA = sorted[i];
      kB = sorted[i + 1];
      break;
    }
  }
  const span = Math.max(0.001, kB.timeSec - kA.timeSec);
  const rawU = Math.max(0, Math.min(1, (timeSec - kA.timeSec) / span));
  // Smooth cosine ease-in-out interpolation for natural cinema motion
  const u = 0.5 - 0.5 * Math.cos(Math.PI * rawU);

  const actorMapB = new Map(kB.actors.map((a) => [a.id, a]));
  const actors: DirectorActor[] = kA.actors.map((a) => {
    const b = actorMapB.get(a.id);
    if (!b) return cloneActors([a])[0];
    const boneRotations: BoneRotationMap = {};
    for (const def of BONE_DEFS) {
      const rA = a.boneRotations?.[def.id] || [0, 0, 0];
      const rB = b.boneRotations?.[def.id] || [0, 0, 0];
      if (rA[0] || rA[1] || rA[2] || rB[0] || rB[1] || rB[2]) {
        boneRotations[def.id] = [
          Number(lerpNum(rA[0], rB[0], u).toFixed(1)),
          Number(lerpNum(rA[1], rB[1], u).toFixed(1)),
          Number(lerpNum(rA[2], rB[2], u).toFixed(1)),
        ];
      }
    }
    return {
      ...a,
      x: Number(lerpNum(a.x, b.x, u).toFixed(3)),
      y: Number(lerpNum(a.y || 0, b.y || 0, u).toFixed(3)),
      z: Number(lerpNum(a.z, b.z, u).toFixed(3)),
      rotationY: Number(lerpAngleDeg(a.rotationY, b.rotationY, u).toFixed(1)),
      scale: Number(lerpNum(a.scale, b.scale, u).toFixed(3)),
      boneRotations,
      posePreset: u < 0.01 ? a.posePreset : u > 0.99 ? b.posePreset : 'custom',
    };
  });

  return {
    cameraAzimuth: Number(lerpAngleDeg(kA.cameraAzimuth, kB.cameraAzimuth, u).toFixed(2)),
    cameraElevation: Number(lerpNum(kA.cameraElevation, kB.cameraElevation, u).toFixed(2)),
    cameraDistance: Number(lerpNum(kA.cameraDistance, kB.cameraDistance, u).toFixed(2)),
    targetX: Number(lerpNum(kA.targetX, kB.targetX, u).toFixed(3)),
    targetY: Number(lerpNum(kA.targetY, kB.targetY, u).toFixed(3)),
    targetZ: Number(lerpNum(kA.targetZ, kB.targetZ, u).toFixed(3)),
    fov: Number(lerpNum(kA.fov, kB.fov, u).toFixed(1)),
    actors,
  };
}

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
  const selectNodes = useStudioStore((s) => s.selectNodes);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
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
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [exporting, setExporting] = useState(false);
  const [undoStack, setUndoStack] = useState<DirectorActor[][]>([]);
  const [redoStack, setRedoStack] = useState<DirectorActor[][]>([]);
  const [, setHudTick] = useState(0);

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
  const gizmoDraggingRef = useRef<boolean>(false);
  const navDraggingRef = useRef<boolean>(false);
  const playheadRef = useRef<number>(playheadSec);
  const lastHudSyncRef = useRef<number>(0);

  const stateRef = useRef<DirectorState>(state);
  const selectedActorRef = useRef<string>(selectedActorId);
  const selectedBoneRef = useRef<string>(selectedBoneId);
  const gizmoModeRef = useRef<GizmoMode>(gizmoMode);
  const playingRef = useRef<boolean>(previewPlaying);

  if (!gizmoDraggingRef.current && !navDraggingRef.current) {
    stateRef.current = state;
  }
  selectedActorRef.current = selectedActorId;
  selectedBoneRef.current = selectedBoneId;
  gizmoModeRef.current = gizmoMode;
  playingRef.current = previewPlaying;
  playheadRef.current = playheadSec;

  const timelineDuration = Math.max(2, Math.min(15, state.timelineDurationSec || 5));
  const sortedKeyframes = useMemo(
    () => [...(state.keyframes || [])].sort((a, b) => a.timeSec - b.timeSec),
    [state.keyframes]
  );

  const applyActorsInPlace = useCallback((actors: DirectorActor[]) => {
    for (const actor of actors) {
      const rig = rigMapsRef.current.get(actor.id);
      if (!rig) continue;
      rig.root.position.set(actor.x, actor.y || 0, actor.z);
      rig.root.rotation.y = actor.rotationY * DEG;
      rig.root.scale.setScalar(actor.scale);
      for (const def of BONE_DEFS) {
        const bg = rig.bones.get(def.id);
        if (!bg) continue;
        const rot = actor.boneRotations?.[def.id] || [0, 0, 0];
        bg.rotation.set(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG);
      }
    }
  }, []);

  const commit = useCallback(
    (next: DirectorState, pushUndo = false) => {
      if (pushUndo) {
        setUndoStack((u) => [...u.slice(-24), cloneActors(stateRef.current.actors)]);
        setRedoStack([]);
      }
      stateRef.current = next;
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
      } else if (k === 'k') {
        e.preventDefault();
        // Shortcut K: add/update keyframe at current playhead
        const cur = stateRef.current;
        const t = Number(playheadRef.current.toFixed(1));
        const kf: DirectorKeyframe = {
          id: `kf-${Date.now().toString(36)}`,
          timeSec: t,
          label: `关键帧 ${t.toFixed(1)}s`,
          cameraAzimuth: cur.cameraAzimuth,
          cameraElevation: cur.cameraElevation,
          cameraDistance: cur.cameraDistance,
          targetX: cur.targetX ?? 0,
          targetY: cur.targetY ?? 1.05,
          targetZ: cur.targetZ ?? 0,
          fov: cur.fov,
          actors: cloneActors(cur.actors),
        };
        const existing = (cur.keyframes || []).filter((x) => Math.abs(x.timeSec - t) > 0.12);
        const nextKfs = [...existing, kf].sort((a, b) => a.timeSec - b.timeSec);
        commit({ ...cur, keyframes: nextKfs });
        pushToast(`已记录 ${t.toFixed(1)}s 关键帧 (共 ${nextKfs.length} 个)`, 'success');
      } else if (e.key === ' ') {
        e.preventDefault();
        setPreviewPlaying((v) => !v);
      } else if (e.key === 'F3') {
        e.preventDefault();
        const cur = stateRef.current;
        commit({ ...cur, renderStyle: cur.renderStyle === 'wireframe' ? 'studio' : 'wireframe' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyViewPreset, commit, handleRedo, handleUndo, pushToast, zoomExtentsSelected]);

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

    // 3ds Max TransformControls Gizmo (smooth native 60fps dragging — ZERO mid-drag detach/rebuild!)
    const tCtrl = new TransformControls(camera, renderer.domElement);
    tCtrl.setSize(0.92);
    scene.add(tCtrl.getHelper());
    transformCtrlRef.current = tCtrl;

    tCtrl.addEventListener('dragging-changed', (ev) => {
      const dragging = Boolean(ev.value);
      gizmoDraggingRef.current = dragging;
      if (dragging) {
        setPreviewPlaying(false);
        // Snapshot pose for Ctrl+Z Undo at start of gizmo drag
        setUndoStack((u) => [...u.slice(-24), cloneActors(stateRef.current.actors)]);
        setRedoStack([]);
      } else {
        // Commit final smooth transform to React state & Zustand node store once drag finishes
        const finalState = {
          ...stateRef.current,
          actors: cloneActors(stateRef.current.actors),
        };
        stateRef.current = finalState;
        setState(finalState);
        updateNode(node.id, { directorData: finalState });
      }
    });

    tCtrl.addEventListener('objectChange', () => {
      const obj = tCtrl.object;
      if (!obj) return;
      const actorId = selectedActorRef.current;
      const boneId = selectedBoneRef.current;
      const mode = gizmoModeRef.current;
      if (!actorId) return;

      const prev = stateRef.current;
      const nextActors = prev.actors.map((a) => {
        if (a.id !== actorId) return a;
        if (mode === 'translate') {
          const ny = Math.max(0, obj.position.y);
          if (obj.position.y < 0) obj.position.y = 0;
          return {
            ...a,
            x: Number(obj.position.x.toFixed(3)),
            y: Number(ny.toFixed(3)),
            z: Number(obj.position.z.toFixed(3)),
          };
        }
        if (mode === 'scale') {
          const avg = (obj.scale.x + obj.scale.y + obj.scale.z) / 3;
          const clamped = Number(Math.max(0.45, Math.min(2.2, avg)).toFixed(3));
          obj.scale.setScalar(clamped);
          return { ...a, scale: clamped };
        }
        if (mode === 'rotate') {
          const rx = Number((obj.rotation.x * RAD).toFixed(1));
          const ry = Number((obj.rotation.y * RAD).toFixed(1));
          const rz = Number((obj.rotation.z * RAD).toFixed(1));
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
      stateRef.current = { ...prev, actors: nextActors };

      // Throttled HUD numeric readout refresh only (does NOT trigger 3D scene rebuild!)
      const now = performance.now();
      if (now - lastHudSyncRef.current > 50) {
        lastHudSyncRef.current = now;
        setHudTick((n) => (n + 1) % 100000);
      }
    });

    // Smooth 60fps Viewport Navigation + Raycast Bone Picking (supports Right-Drag, Alt+Middle, AND Left-Drag on empty space!)
    const raycaster = new THREE.Raycaster();
    let navMode: null | 'orbit' | 'pan' = null;
    let downX = 0;
    let downY = 0;
    let lastX = 0;
    let lastY = 0;
    let downButton = -1;
    let movedPx = 0;

    const onDown = (ev: MouseEvent) => {
      if (gizmoDraggingRef.current || tCtrl.axis !== null) return;
      downX = lastX = ev.clientX;
      downY = lastY = ev.clientY;
      downButton = ev.button;
      movedPx = 0;

      if (ev.button === 1) {
        ev.preventDefault();
        navMode = ev.altKey ? 'orbit' : 'pan';
        navDraggingRef.current = true;
      } else if (ev.button === 2) {
        ev.preventDefault();
        navMode = 'orbit';
        navDraggingRef.current = true;
      } else if (ev.button === 0) {
        setQuadMenu(null);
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
          }
        } else {
          // Clicking empty background space allows effortless smooth left-drag orbit (or Shift+Left-Drag pan!)
          navMode = ev.shiftKey ? 'pan' : 'orbit';
          navDraggingRef.current = true;
        }
      }
    };

    const onMove = (ev: MouseEvent) => {
      if (!navMode || gizmoDraggingRef.current) return;
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      lastX = ev.clientX;
      lastY = ev.clientY;
      movedPx = Math.hypot(ev.clientX - downX, ev.clientY - downY);

      const s = stateRef.current;
      if (navMode === 'orbit') {
        const nextAz = (s.cameraAzimuth - dx * 0.55) % 360;
        const nextEl = Math.max(-15, Math.min(86, s.cameraElevation + dy * 0.45));
        stateRef.current = {
          ...s,
          cameraAzimuth: Number(nextAz.toFixed(2)),
          cameraElevation: Number(nextEl.toFixed(2)),
        };
      } else if (navMode === 'pan') {
        const az = s.cameraAzimuth * DEG;
        const panSpeed = s.cameraDistance * 0.0026;
        const rightX = Math.cos(az);
        const rightZ = -Math.sin(az);
        stateRef.current = {
          ...s,
          targetX: Number(((s.targetX ?? 0) - dx * panSpeed * rightX).toFixed(3)),
          targetY: Number(Math.max(0.05, (s.targetY ?? 1.05) + dy * panSpeed).toFixed(3)),
          targetZ: Number(((s.targetZ ?? 0) - dx * panSpeed * rightZ).toFixed(3)),
        };
      }
    };

    const onUp = (ev: MouseEvent) => {
      if (downButton === 2 && movedPx < 5) {
        setQuadMenu({ x: ev.clientX, y: ev.clientY });
      }
      if (navDraggingRef.current) {
        navDraggingRef.current = false;
        if (movedPx >= 2) {
          const finalState = { ...stateRef.current };
          setState(finalState);
          updateNode(node.id, { directorData: finalState });
        }
      }
      navMode = null;
      downButton = -1;
    };

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const s = stateRef.current;
      const step = Math.max(0.18, s.cameraDistance * 0.08);
      const delta = ev.deltaY > 0 ? step : -step;
      const nextDist = Number(Math.max(1.2, Math.min(16, s.cameraDistance + delta)).toFixed(2));
      const next = { ...s, cameraDistance: nextDist };
      stateRef.current = next;
      setState(next);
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
    let lastFrameTs = performance.now();
    let playUiSyncTs = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      const dtSec = Math.min(0.1, (now - lastFrameTs) / 1000);
      lastFrameTs = now;

      const s = stateRef.current;
      const kfs = s.keyframes || [];
      const dur = Math.max(2, Math.min(15, s.timelineDurationSec || 5));

      let azDeg = s.cameraAzimuth;
      let elDeg = s.cameraElevation;
      let dist = s.cameraDistance;
      let tx = s.targetX ?? 0;
      let ty = s.targetY ?? 1.05;
      let tz = s.targetZ ?? 0;
      let fovMm = s.fov;

      if (playingRef.current) {
        const nextPlayhead = (playheadRef.current + dtSec) % dur;
        playheadRef.current = nextPlayhead;
        if (now - playUiSyncTs > 45) {
          playUiSyncTs = now;
          setPlayheadSec(Number(nextPlayhead.toFixed(2)));
        }

        if (kfs.length >= 2) {
          const interp = interpolateDirectorAtTime(kfs, nextPlayhead, s);
          azDeg = interp.cameraAzimuth;
          elDeg = interp.cameraElevation;
          dist = interp.cameraDistance;
          tx = interp.targetX;
          ty = interp.targetY;
          tz = interp.targetZ;
          fovMm = interp.fov;
          applyActorsInPlace(interp.actors);
        } else {
          const prog = nextPlayhead / dur;
          if (s.cameraMotion === 'push_in') dist = Math.max(1.8, s.cameraDistance - prog * 2.0);
          else if (s.cameraMotion === 'pull_out') dist = s.cameraDistance + prog * 2.0;
          else if (s.cameraMotion === 'orbit_left') azDeg -= prog * 65;
          else if (s.cameraMotion === 'orbit_right') azDeg += prog * 65;
          else if (s.cameraMotion === 'crane_up') elDeg = Math.min(84, elDeg + prog * 26);
        }
      }

      const az = azDeg * DEG;
      const elRad = elDeg * DEG;

      const cam = cameraRef.current;
      if (cam) {
        const targetFov = Math.max(18, Math.min(78, (24 / Math.max(18, fovMm)) * 58));
        if (Math.abs(cam.fov - targetFov) > 0.08) {
          cam.fov = targetFov;
          cam.updateProjectionMatrix();
        }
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
  }, [node.id, updateNode, applyActorsInPlace]);

  // Structural Key: ONLY changes when actors are added/removed/recolored — NEVER during position/rotation dragging!
  const actorStructureKey = useMemo(
    () => state.actors.map((a) => `${a.id}:${a.color}`).join('|'),
    [state.actors]
  );

  // Effect 1: Build Articulated 19-Bone Skeletal Rigs (ONLY runs on structural / selection / style change!)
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

    transformCtrlRef.current?.detach();
    while (group.children.length) group.remove(group.children[0]);
    rigMapsRef.current.clear();
    pickablesRef.current = [];

    stateRef.current.actors.forEach((actor) => {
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
  }, [actorStructureKey, state.renderStyle, selectedActorId, selectedBoneId, showGrid]);

  // Effect 2: Attach TransformControls Gizmo cleanly (ONLY on selection / mode / space / visibility change!)
  useEffect(() => {
    const tCtrl = transformCtrlRef.current;
    if (!tCtrl) return;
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
  }, [actorStructureKey, state.renderStyle, selectedActorId, selectedBoneId, gizmoMode, coordSpace, showGizmo]);

  // Effect 3: Fast In-Place Transform & Lighting Sync (runs for sliders/presets/keyframes/undo — NEVER detaches gizmo during drag!)
  useEffect(() => {
    if (!gizmoDraggingRef.current) {
      applyActorsInPlace(state.actors);
    }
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
  }, [state.actors, state.lightingPreset, applyActorsInPlace]);

  const liveActors = gizmoDraggingRef.current ? stateRef.current.actors : state.actors;
  const activeActor = liveActors.find((a) => a.id === selectedActorId) || liveActors[0];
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

  // Keyframe Timeline Helpers
  const activeKeyframeAtPlayhead = useMemo(
    () => sortedKeyframes.find((k) => Math.abs(k.timeSec - playheadSec) <= 0.14) || null,
    [sortedKeyframes, playheadSec]
  );

  const handleRecordKeyframe = (targetTimeSec?: number) => {
    const cur = stateRef.current;
    const t = Number((targetTimeSec ?? playheadSec).toFixed(1));
    const kf: DirectorKeyframe = {
      id: `kf-${Date.now().toString(36)}`,
      timeSec: t,
      label: t === 0 ? '首帧 0.0s' : `关键帧 ${t.toFixed(1)}s`,
      cameraAzimuth: cur.cameraAzimuth,
      cameraElevation: cur.cameraElevation,
      cameraDistance: cur.cameraDistance,
      targetX: cur.targetX ?? 0,
      targetY: cur.targetY ?? 1.05,
      targetZ: cur.targetZ ?? 0,
      fov: cur.fov,
      actors: cloneActors(cur.actors),
    };
    const others = (cur.keyframes || []).filter((x) => Math.abs(x.timeSec - t) > 0.12);
    const nextKfs = [...others, kf].sort((a, b) => a.timeSec - b.timeSec);
    commit({ ...cur, keyframes: nextKfs });
    pushToast(`已记录 ${t.toFixed(1)}s 关键帧（相机机位 + 全部角色姿态），共 ${nextKfs.length} 个`, 'success');
  };

  const handleDeleteKeyframe = (kfId: string) => {
    const cur = stateRef.current;
    const nextKfs = (cur.keyframes || []).filter((x) => x.id !== kfId);
    commit({ ...cur, keyframes: nextKfs });
    pushToast('已删除关键帧', 'info');
  };

  const handleScrubPlayhead = (t: number) => {
    setPreviewPlaying(false);
    const clamped = Number(Math.max(0, Math.min(timelineDuration, t)).toFixed(2));
    playheadRef.current = clamped;
    setPlayheadSec(clamped);
    if (sortedKeyframes.length > 0) {
      const interp = interpolateDirectorAtTime(sortedKeyframes, clamped, stateRef.current);
      const next: DirectorState = {
        ...stateRef.current,
        cameraAzimuth: interp.cameraAzimuth,
        cameraElevation: interp.cameraElevation,
        cameraDistance: interp.cameraDistance,
        targetX: interp.targetX,
        targetY: interp.targetY,
        targetZ: interp.targetZ,
        fov: interp.fov,
        actors: interp.actors,
      };
      stateRef.current = next;
      setState(next);
      applyActorsInPlace(interp.actors);
    }
  };

  // Render a clean frame (without TransformControls gizmo) for any arbitrary camera + actor snapshot
  const renderCleanSnapshot = (frame?: InterpolatedFrame): string => {
    const renderer = rendererRef.current!;
    const scene = sceneRef.current!;
    const camera = cameraRef.current!;
    const helper = transformCtrlRef.current?.getHelper();
    const prevHelperVis = helper ? helper.visible : false;
    if (helper) helper.visible = false;

    if (frame) {
      applyActorsInPlace(frame.actors);
      const az = frame.cameraAzimuth * DEG;
      const elRad = frame.cameraElevation * DEG;
      const targetFov = Math.max(18, Math.min(78, (24 / Math.max(18, frame.fov)) * 58));
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
      camera.position.set(
        frame.targetX + frame.cameraDistance * Math.cos(elRad) * Math.sin(az),
        Math.max(0.15, frame.targetY + frame.cameraDistance * Math.sin(elRad)),
        frame.targetZ + frame.cameraDistance * Math.cos(elRad) * Math.cos(az)
      );
      camera.lookAt(frame.targetX, frame.targetY, frame.targetZ);
    }

    renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/png');
    if (helper) helper.visible = prevHelperVis;
    if (frame) {
      applyActorsInPlace(stateRef.current.actors);
    }
    return dataUrl;
  };

  /**
   * Direct 1-Click: Import current 3D Director angle directly into Canvas as a standalone completed Image node!
   */
  const handleImportImageToCanvas = async () => {
    if (!rendererRef.current || !sceneRef.current || !cameraRef.current) return;
    setExporting(true);
    try {
      const dataUrl = renderCleanSnapshot();
      const styleTag = state.renderStyle || 'studio';
      const res = await api.saveDataUrl(dataUrl, `${node.title}_${styleTag}_angle.png`, 'director');
      const next: DirectorState = { ...stateRef.current, snapshotUrl: res.asset.url };
      commit(next);

      const poseSummary = next.actors
        .map((a) => `${a.name} (${POSE_PRESETS[a.posePreset || '']?.label || '自定义姿态'})`)
        .join(', ');
      const anglePrompt = `35mm cinema composition, ${Math.round(next.fov)}mm lens, camera azimuth ${Math.round(next.cameraAzimuth)}°, elevation ${Math.round(next.cameraElevation)}°, lighting: ${LIGHT_LABELS[next.lightingPreset]}. Blocking: ${poseSummary}.`;

      const imgNode = addNode('image', node.x + node.width + 100, node.y, {
        title: `导演台成图 · ${Math.round(next.fov)}mm`,
        mediaUrl: res.asset.url,
        status: 'completed',
        progress: 100,
        prompt: anglePrompt,
      });
      addEdge(node.id, imgNode.id, 'context', '3D成图');
      selectNodes([imgNode.id]);
      refreshAssets().catch(() => {});
      pushToast('已将当前 3D 导演台构图成图直接导入画布！', 'success');
      onClose();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setExporting(false);
    }
  };

  /**
   * Keyframe Start & End Export (FLF2V):
   * Renders Keyframe #1 & Last Keyframe cleanly and spawns Start Image + End Image + wired FLF2V Video Node on Canvas!
   */
  const handleExportKeyframesFlf2v = async () => {
    if (!rendererRef.current || !sceneRef.current || !cameraRef.current) return;
    if (sortedKeyframes.length < 2) {
      pushToast('请先在时间轴上至少记录 2 个关键帧（首帧 + 尾帧）', 'info');
      return;
    }
    setExporting(true);
    setPreviewPlaying(false);
    try {
      const firstKf = sortedKeyframes[0];
      const lastKf = sortedKeyframes[sortedKeyframes.length - 1];
      const firstDataUrl = renderCleanSnapshot({
        cameraAzimuth: firstKf.cameraAzimuth,
        cameraElevation: firstKf.cameraElevation,
        cameraDistance: firstKf.cameraDistance,
        targetX: firstKf.targetX,
        targetY: firstKf.targetY,
        targetZ: firstKf.targetZ,
        fov: firstKf.fov,
        actors: firstKf.actors,
      });
      const lastDataUrl = renderCleanSnapshot({
        cameraAzimuth: lastKf.cameraAzimuth,
        cameraElevation: lastKf.cameraElevation,
        cameraDistance: lastKf.cameraDistance,
        targetX: lastKf.targetX,
        targetY: lastKf.targetY,
        targetZ: lastKf.targetZ,
        fov: lastKf.fov,
        actors: lastKf.actors,
      });

      const [firstRes, lastRes] = await Promise.all([
        api.saveDataUrl(firstDataUrl, `${node.title}_kf_start.png`, 'director'),
        api.saveDataUrl(lastDataUrl, `${node.title}_kf_end.png`, 'director'),
      ]);

      commit({ ...stateRef.current, snapshotUrl: firstRes.asset.url });

      const firstImgNode = addNode('image', node.x + node.width + 95, node.y - 115, {
        title: `导演台首帧 (${firstKf.timeSec.toFixed(1)}s)`,
        mediaUrl: firstRes.asset.url,
        status: 'completed',
        progress: 100,
      });
      const lastImgNode = addNode('image', node.x + node.width + 95, node.y + 125, {
        title: `导演台尾帧 (${lastKf.timeSec.toFixed(1)}s)`,
        mediaUrl: lastRes.asset.url,
        status: 'completed',
        progress: 100,
      });
      const flfPrompt = `35mm live-action cinema shot smoothly transitioning from <Picture 1> (${Math.round(firstKf.fov)}mm, az ${Math.round(firstKf.cameraAzimuth)}°, el ${Math.round(firstKf.cameraElevation)}°) to <Picture 2> (${Math.round(lastKf.fov)}mm, az ${Math.round(lastKf.cameraAzimuth)}°, el ${Math.round(lastKf.cameraElevation)}°), lighting: ${LIGHT_LABELS[state.lightingPreset]}. Natural continuous body movement and smooth camera trajectory across ${timelineDuration}s.`;
      const vidNode = addNode('video', node.x + node.width + 460, node.y, {
        title: '3D 关键帧首尾帧视频 (FLF2V)',
        videoMode: 'flf2v',
        clipDuration: Math.max(1, Math.min(15, Math.round(timelineDuration))),
        prompt: flfPrompt,
        pinnedRefUrls: [
          { label: '关键帧首帧', url: firstRes.asset.url, role: 'first' },
          { label: '关键帧尾帧', url: lastRes.asset.url, role: 'last' },
        ],
      });

      addEdge(node.id, firstImgNode.id, 'context', '首帧');
      addEdge(node.id, lastImgNode.id, 'context', '尾帧');
      addEdge(firstImgNode.id, vidNode.id, 'first_frame', '首帧');
      addEdge(lastImgNode.id, vidNode.id, 'last_frame', '尾帧');
      selectNodes([vidNode.id]);
      refreshAssets().catch(() => {});
      pushToast(`已导出首尾关键帧 (${firstKf.timeSec.toFixed(1)}s → ${lastKf.timeSec.toFixed(1)}s) 并搭建首尾帧视频节点！`, 'success');
      onClose();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setExporting(false);
    }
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/[0.78] p-4 backdrop-blur-sm" onMouseDown={onClose}>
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
              Q选择 / W移动 / E旋转 / R缩放 / K记关键帧 · 空白处左键/右键环绕 · 中键平移 · 滚轮缩放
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
              <span>{previewPlaying ? '暂停' : sortedKeyframes.length >= 2 ? '播关键帧' : '预览运镜'}</span>
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={handleImportImageToCanvas}
              title="将当前摆好的 3D 导演台构图成图直接导入画布生成图片节点"
              className="flex items-center gap-1.5 rounded-xl bg-emerald-400 px-3 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:bg-emerald-300 disabled:opacity-50"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
              <span>成图导入画布</span>
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={handleMultiPassExport}
              title="一次性导出 RGB + 深度图 (Depth) + OpenPose 彩骨，并自动搭建 MOSS 深度控图 + H3 ControlNet 2.0 流水线"
              className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-400 to-cyan-300 px-2.5 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:opacity-95 disabled:opacity-50"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
              <span>三通道</span>
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={handleCaptureAndSend}
              title="将当前构图作为首帧同步给下游视频节点"
              className="flex items-center gap-1 rounded-xl bg-white/[0.1] px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-100 hover:bg-white/[0.18]"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>送入视频</span>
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
            <div className="pointer-events-none absolute inset-x-6 bottom-[112px] top-11 border border-white/[0.06]">
              <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/[0.04]" />
              <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/[0.04]" />
              <div className="absolute top-1/3 left-0 right-0 h-px bg-white/[0.04]" />
              <div className="absolute top-2/3 left-0 right-0 h-px bg-white/[0.04]" />
            </div>

            {/* Keyframes Animation Timeline Bar (Camera + 19-Bone Pose Interpolation + FLF2V Export) */}
            <div className="border-t border-white/[0.08] bg-[#121317] px-3.5 py-2 text-[11px] space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewPlaying((v) => !v)}
                    title="播放 / 暂停关键帧动画 (Space)"
                    className={`flex h-6 w-6 items-center justify-center rounded-lg transition-colors ${
                      previewPlaying
                        ? 'bg-sky-500 text-zinc-950'
                        : 'bg-white/[0.08] text-zinc-200 hover:bg-white/[0.15]'
                    }`}
                  >
                    {previewPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3 translate-x-[0.5px]" />}
                  </button>
                  <span className="font-mono text-[11px] tabular-nums text-sky-300">
                    {playheadSec.toFixed(1)}s <span className="text-zinc-500">/ {timelineDuration.toFixed(1)}s</span>
                  </span>
                  <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-black/40 p-0.5 text-[10px]">
                    {[3, 5, 8, 10].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => commit({ ...stateRef.current, timelineDurationSec: sec })}
                        className={`rounded px-1.5 py-0.5 transition-colors ${
                          timelineDuration === sec
                            ? 'bg-sky-500/25 text-sky-200 font-medium'
                            : 'text-zinc-500 hover:text-zinc-200'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                  <span className="text-[10.5px] text-zinc-400">
                    关键帧 ({sortedKeyframes.length})
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleRecordKeyframe()}
                    title="在当前时间点记录相机机位与全部角色骨骼姿态 (快捷键 K)"
                    className="flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/[0.18] px-2.5 py-1 text-[10.5px] font-medium text-amber-200 hover:bg-amber-500/30 transition-colors"
                  >
                    <Diamond className="h-3 w-3 fill-current" />
                    <span>{activeKeyframeAtPlayhead ? '更新关键帧' : '+ 记关键帧 (K)'}</span>
                  </button>
                  {activeKeyframeAtPlayhead && (
                    <button
                      type="button"
                      onClick={() => handleDeleteKeyframe(activeKeyframeAtPlayhead.id)}
                      title="删除当前时间点关键帧"
                      className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10.5px] text-rose-300 hover:bg-rose-500/25"
                    >
                      删除
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={exporting || sortedKeyframes.length < 2}
                    onClick={handleExportKeyframesFlf2v}
                    title="将首尾两个关键帧直接导出为首帧图 + 尾帧图，并自动连线生成 FLF2V 首尾帧视频节点"
                    className="flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/[0.18] px-2.5 py-1 text-[10.5px] font-medium text-sky-200 hover:bg-sky-500/30 disabled:opacity-35 transition-colors"
                  >
                    <Film className="h-3 w-3" />
                    <span>导出首尾帧视频</span>
                  </button>
                </div>
              </div>

              {/* Interactive Timeline Track + Golden Keyframe Diamonds */}
              <div className="relative flex h-6 items-center">
                <div className="relative h-1.5 w-full rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-400/70 to-amber-400/80"
                    style={{ width: `${Math.min(100, (playheadSec / timelineDuration) * 100)}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={timelineDuration}
                  step={0.1}
                  value={Math.min(playheadSec, timelineDuration)}
                  onChange={(e) => handleScrubPlayhead(Number(e.target.value))}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0 z-10"
                />
                {/* Clickable Keyframe Diamond Markers */}
                {sortedKeyframes.map((kf) => {
                  const pct = Math.max(0, Math.min(100, (kf.timeSec / timelineDuration) * 100));
                  const isActive = Math.abs(kf.timeSec - playheadSec) <= 0.14;
                  return (
                    <button
                      key={kf.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleScrubPlayhead(kf.timeSec);
                      }}
                      title={`${kf.label || '关键帧'} (${kf.timeSec.toFixed(1)}s) — 点击跳转`}
                      style={{ left: `calc(${pct}% - 6px)` }}
                      className={`absolute top-1/2 -translate-y-1/2 z-20 flex h-3 w-3 items-center justify-center transition-transform hover:scale-125 ${
                        isActive ? 'text-amber-300 scale-125' : 'text-amber-400/80'
                      }`}
                    >
                      <span
                        className={`block h-2.5 w-2.5 rotate-45 border ${
                          isActive
                            ? 'border-white bg-amber-300 shadow-[0_0_10px_rgba(251,191,36,0.9)]'
                            : 'border-amber-200/80 bg-amber-500/85'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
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
                className="fixed z-50 w-[224px] rounded-2xl border border-sky-400/35 bg-[#1b1c20]/[0.92] p-1.5 text-[12px] shadow-2xl backdrop-blur-xl"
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
                <span className="font-medium text-zinc-100">场景角色 ({state.actors.length})</span>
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
                        ? 'border-sky-400/60 bg-sky-500/[0.18] text-white'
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

<AdvancedOptions area="director-bones" label="骨骼" summary={'精调关节 · ' + activeBoneDef.label}>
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
</AdvancedOptions>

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
