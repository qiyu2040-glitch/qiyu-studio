export type NodeKind =
  | 'text'
  | 'script'
  | 'script_legacy'
  | 'image'
  | 'video'
  | 'director'
  | 'editor'
  | 'audio'
  | 'skill'
  | 'lora';

export interface LoraNodeState {
  loraName: string;
  strength: number;
  triggerWord?: string;
  enabled: boolean;
}

export interface PromptSkillItem {
  id: string;
  filename: string;
  filePath?: string | null;
  format: 'md' | 'txt' | 'json';
  name: string;
  description: string;
  targets: string[];
  promptPrefix: string;
  promptSuffix: string;
  negativePrompt: string;
  lora: string;
  loraStrength: number | null;
  cfg: number | null;
  steps: number | null;
  shiftVideo: number | null;
  shiftAudio: number | null;
  body: string;
  raw: string;
  updatedAt?: string;
}

export interface SkillNodeState {
  skillId?: string;
  filename?: string;
  name: string;
  description?: string;
  promptPrefix?: string;
  promptSuffix?: string;
  negativePrompt?: string;
  lora?: string;
  loraStrength?: number | null;
  cfg?: number | null;
  steps?: number | null;
  rawContent: string;
  strength: number;
  enabled: boolean;
  useLlmRewrite: boolean;
}

export interface LlmConfig {
  enabled: boolean;
  providerName: string;
  baseUrl: string;
  apiKey: string;
  hasApiKey?: boolean;
  apiKeyPreview?: string;
  clearApiKey?: boolean;
  model: string;
  temperature: number;
  activeAgentSkillIds: string[];
  updatedAt?: string;
}

export type VideoGenMode = 't2v' | 'i2v' | 'flf2v' | 'ref2va' | 'controlnet_union' | 'upscale_relayvsr' | 'upscale_seedvr2' | 'upscale_kandinsky';
export type ImageGenMode = 't2i' | 'edit' | 'upscale_seedvr2' | 'upscale_kandinsky';

export interface ScriptBibleCharacter {
  slot: number;
  name: string;
  appearanceLock: string;
  anchorPrompt: string;
  voiceHint?: string;
}

export interface ScriptBibleLocation {
  name: string;
  lighting: string;
  atmosphere: string;
}

export interface ScriptBible {
  visualStyle: string;
  colorPalette: string;
  audioTone: string;
  characters: ScriptBibleCharacter[];
  locations: ScriptBibleLocation[];
}

export interface StoryboardAuditIssue {
  id: string;
  shotNumber: number | null;
  shotNumbers: number[];
  rule: string;
  severity: 'error' | 'warn';
  penalty: number;
  title: string;
  detail: string;
  suggestion: string;
}

export interface StoryboardAuditReport {
  score: number;
  grade: string;
  passedCount: number;
  totalShots: number;
  errorCount: number;
  warnCount: number;
  issues: StoryboardAuditIssue[];
  fixPrompt: string;
}

export interface ScriptShot {
  id: string;
  shotNumber: number;
  arc: string;
  location?: string;
  scale: string;
  camera: string;
  duration: number;
  character: string;
  recommendedMode: VideoGenMode;
  transitionNote?: string;
  visual: string;
  dialogueAudio: string;
  h3Prompt: string;
}

export interface StoryboardAgentHistoryItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  thinking?: string;
  provider?: string;
  usedFallback?: boolean;
  operation?: 'none' | 'replace_all' | 'patch_shots' | 'append_shots';
  shots?: ScriptShot[];
  patches?: Array<Partial<ScriptShot> & { shotNumber: number }>;
  bible?: ScriptBible | null;
  audit?: StoryboardAuditReport | null;
  skillUsed?: { id: string; name: string } | null;
  updatedStory?: string | null;
  applied?: boolean;
}

export type BoneRotationMap = Record<string, [number, number, number]>; // degrees [x, y, z]

export interface DirectorActor {
  id: string;
  name: string;
  color: string;
  x: number;
  y?: number;
  z: number;
  rotationY: number;
  scale: number;
  posePreset?: string;
  boneRotations?: BoneRotationMap;
}

export interface DirectorKeyframe {
  id: string;
  timeSec: number;
  label?: string;
  cameraAzimuth: number;
  cameraElevation: number;
  cameraDistance: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  fov: number;
  actors: DirectorActor[];
}

export interface DirectorState {
  cameraAzimuth: number;   // degrees
  cameraElevation: number; // degrees
  cameraDistance: number;
  targetX?: number;
  targetY?: number;
  targetZ?: number;
  fov: number;             // focal length proxy (24mm..85mm)
  cameraMotion: 'static' | 'push_in' | 'pull_out' | 'orbit_left' | 'orbit_right' | 'crane_up';
  lightingPreset: 'noir_cyan' | 'golden_hour' | 'studio_soft' | 'neon_rain';
  renderStyle?: 'studio' | 'openpose' | 'depth' | 'wireframe';
  actors: DirectorActor[];
  keyframes?: DirectorKeyframe[];
  timelineDurationSec?: number;
  snapshotUrl?: string;
  depthMapUrl?: string;
  openposeUrl?: string;
}

export interface TimelineClip {
  id: string;
  sourceNodeId?: string;
  title: string;
  url: string;
  duration: number;
  trimStart: number;
  trimEnd: number;
  speed: number;
  fadeIn: number;
  fadeOut: number;
  nativeVolume: number;
  muteNative: boolean;
}

export interface TimelineAudioTrack {
  id: string;
  kind: 'voiceover' | 'sfx' | 'bgm';
  title: string;
  url: string;
  startTime: number;
  duration: number;
  volume: number;
  muted: boolean;
}

export interface SubtitleEntry {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface EditorState {
  projectTitle: string;
  exportResolution: '960x544' | '1280x720' | '1920x1080' | '720x1280';
  fps: number;
  clips: TimelineClip[];
  audioTracks: TimelineAudioTrack[];
  subtitles?: SubtitleEntry[];
  burnSubtitles?: boolean;
  exportedUrl?: string;
  exportedDuration?: number;
}

export interface QueueJobResult {
  outputs?:{nodeId:string;url:string;mediaType:string}[];
  url?: string | null;
  lastFrameUrl?: string | null;
  sourceMediaUrl?: string | null;
  mediaMeta?: {
    width?: number;
    height?: number;
    duration?: number;
  } | null;
  meta?: {
    width?: number;
    height?: number;
    durationSec?: number;
    engine?: string;
  } | null;
}

export interface QueueJobItem {
  workload?: string;
  peakMB?:number;attempts?:number;retryable?:boolean;modelPreset?:string;renderMode?:string;
  id: string;
  chainId?: string;
  chainIndex?: number;
  chainTotal?: number;
  nodeId?: string;
  kind: 'video' | 'image';
  title: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'paused_recovery';
  progress: number;
  message: string;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  elapsedSec?: number | null;
  estimatedSec?: number | null;
  etaErrorSec?: number | null;
  promptId?: string | null;
  error?: string | null;
  result?: QueueJobResult | null;
}

export interface CanvasTabPage {
  id: string;
  name: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: NodeGroup[];
  panX: number;
  panY: number;
  zoom: number;
}

export interface AudioNodeState {
  url: string;
  name: string;
  duration: number;
  sampleRate: number;
  channels: number;
  peaks: number[];
  trimStart: number;
  trimEnd: number;
  volumeDb: number;
  sourceLabel?: string;
}

export interface PresetSelection {
  style?: string;
  palette?: string;
  composition?: string;
  rhythm?: string;
  camera?: string;
  vfx?: string;
}

export type WorkflowValues = Record<string,string|number>;
export interface AdvancedGenParams {
  experiment?:{axis:string,preset?:string};
  workflowValues?:Record<string,WorkflowValues>;
  steps: number;
  cfg: number;
  seed: number;
  seedLocked: boolean;
  shiftVideo: number;
  shiftAudio: number;
  loraName: string;
  loraStrength: number;
  latentUpscale: boolean;
  upscaleTarget: '768P' | '2K';
  upscaleScale?: 2 | 4;
  kandinskyCreativity?: number;
  seedvrColorCorrection?: 'none' | 'lab' | 'adain' | 'wavelet';
  autoFreeVram: boolean;
}

export interface CanvasNode {
  shotLink?:{script:string;shot:string}
  trial?:{id:string;axis:string;value:string;origin:string}
  fixedInputs?:Record<string,{url:string;frame?:string}>
  lockedPosition?:boolean;
  lockedContent?:boolean;
  lockedGeneration?:boolean;
  versions?:{url:string;frame?:string|null;job?:string;at?:string;resolution?:string;duration?:number;star?:boolean}[];
  linkSource?:string;
  brief?:string;

  id: string;
  kind: NodeKind;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  groupId?: string | null;

  // Shared prompt & media fields
  text?: string;
  prompt?: string;
  mediaUrl?: string;
  sourceMediaUrl?: string;
  depthMapUrl?: string;
  controlImageUrl?: string;
  lastFrameUrl?: string;
  duration?: number;
  resolution?: string;

  // Video / Image generation controls
  modelPreset?: string;
  videoMode?: VideoGenMode;
  imageMode?: ImageGenMode;
  aspect?: 'Auto' | '16:9' | '9:16' | '1:1' | '21:9';
  resolutionTier?: '384P' | '480P' | '544P' | '768P' | '1080P' | '1K' | '2K' | '4K';
  clipDuration?: number;
  batchCount?: number;
  nativeAudio?: boolean;
  presets?: PresetSelection;
  advanced?: AdvancedGenParams;
  annotations?: string[];
  pinnedRefUrls?: Array<{ label: string; url: string; role: 'first' | 'last' | 'ref' }>;

  // Live execution status
  status?: 'idle' | 'queued' | 'running' | 'completed' | 'failed';
  progress?: number;
  statusMessage?: string;
  activeJobId?: string | null;
  renderStartedAt?: string | null;
  lastElapsedSec?: number | null;

  // Decoupled domain data for Script / Director / Editor / Audio
  scriptData?: {
    story: string;
    targetDurationSec: number;
    shotCount: number;
    shots: ScriptShot[];
    activeView?: 'script' | 'cast' | 'table';
    bible?: ScriptBible | null;
    selectedSkillId?: string;
    agentHistory?: StoryboardAgentHistoryItem[];
    thinking?: string;
    provider?: string;
    usedFallback?: boolean;
    fallbackReason?: string | null;
  };
  directorData?: DirectorState;
  editorData?: EditorState;
  audioData?: AudioNodeState;
  skillData?: SkillNodeState;
  loraData?: LoraNodeState;
}

export interface CanvasEdge {
  id: string;
  sourceId: string;
  targetId: string;
  role?: 'context' | 'first_frame' | 'last_frame' | 'ref_image' | 'audio' | 'timeline' | 'skill' | 'lora';
  label?: string;
}

export interface NodeGroup {
  collapsed?:boolean;
  id: string;
  title: string;
  nodeIds: string[];
  color: string;
}

export interface AssetItem {
  folder?:string;projectId?:string;
  recipeId?:string; outputNode?:string;
  id: string;
  name: string;
  type: 'image' | 'video' | 'audio';
  url: string;
  lastFrameUrl?: string;
  source: string;
  prompt?: string;
  duration?: number;
  resolution?: string;
  hasAudio?: boolean;
  peaks?: number[];
  saved?: boolean;
  projectName?: string;
  createdAt: string;
}

export interface SkillTemplate {
  id: string;
  name: string;
  description: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  createdAt: string;
}

export interface CharacterItem {
  id: string;
  name: string;
  tag: string;
  description: string;
  prompt: string;
  imageUrl?: string;
  voiceHint?: string;
}

export interface CacheSettings {
  autoClearAfterVideo: boolean;
  unloadModelsOnClear: boolean;
}

export interface AutosaveSettings {
  enabled: boolean;
  intervalMinutes: 5 | 10 | 30;
  maxFiles: number;
  customDir?: string;
  effectiveDir?: string;
  defaultDir?: string;
}

export interface AutosaveSnapshotItem {
  filename: string;
  createdAt: string;
  reason: 'auto' | 'manual';
  projectName: string;
  canvasCount: number;
  nodeCount: number;
  sizeKB: number;
}

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpServerItem {
  id: string;
  name: string;
  transport: 'http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  enabled: boolean;
  hasHeaders?: boolean;
  headerPreview?: Record<string, string>;
  connected: boolean;
  tools: McpToolDef[];
  serverInfo?: { name?: string; version?: string } | null;
  error?: string | null;
  lastConnectedAt?: string | null;
}

export interface HardwareInfo {
  gpu: {
    detected?: boolean;
    name: string;
    vramTotalMB: number;
    vramUsedMB: number;
    vramFreeMB: number;
    vramUsagePct?: number;
    utilizationPct: number;
    temperatureC: number;
    driver: string;
    computeCap: string;
  };
  cpu: { model: string; threads: number; usagePct?: number };
  ram: { totalGB: number; freeGB: number; usedGB?: number; usagePct?: number };
  tier: string;
  recommended: Record<string, string | number>;
  localVlm?: {
    model: string;
    downloaded: boolean;
    workerAlive: boolean;
    loadedInVram: boolean;
  };
  localModels: {
    diffusion: Array<{ name: string; basename: string; sizeGB: number }>;
    textEncoders: Array<{ name: string; basename: string; sizeGB: number }>;
    vaes: Array<{ name: string; basename: string; sizeGB: number }>;
    loras: Array<{ name: string; basename: string; sizeGB: number }>;
    latentUpscalers: Array<{ name: string; basename: string; sizeGB: number }>;
    embeddings: Array<{ name: string; basename: string; sizeGB: number }>;
  };
}

export interface ComfyEndpointProfile {
  id: string;
  name: string;
  mode: 'local' | 'cloud';
  provider?: string;
  url: string;
  authType?: 'none' | 'bearer' | 'basic' | 'header';
  authToken?: string;
  customHeaderName?: string;
  hasAuth?: boolean;
}

export interface RemoteGpuInfo {
  name: string;
  rawName?: string;
  vramTotalMB: number;
  vramFreeMB: number;
  vramUsedMB: number;
  rawVramFreeMB?: number;
  torchVramTotalMB?: number;
  torchVramFreeMB?: number;
  vramUsagePct?: number;
  torchVersion?: string;
  comfyVersion?: string;
}

export interface RemoteComfyWorkflowItem {
  path: string;
  name: string;
  filename: string;
  folder: string;
  size: number;
  modified: number;
  importedWorkflowId?: string | null;
  importedPresetId?: string | null;
  importedLabel?: string | null;
}

export interface ComfyStatus {
  connected: boolean;
  baseUrl: string;
  mode?: 'local' | 'cloud';
  activeProfileId?: string;
  activeProfileName?: string;
  activeProvider?: string;
  remoteGpu?: RemoteGpuInfo | null;
  profiles?: ComfyEndpointProfile[];
  stats?: unknown;
  availableModels?: {
    checkpoints?: string[];
    unets: string[];
    ggufUnets?: string[];
    clips: string[];
    vaes: string[];
    loras: string[];
    latentUpscalers: string[];
    kandinskyImageModels?: string[];
    kandinskyVideoDits?: string[];
    supportsLatentUpscale: boolean;
    supportsImageH3: boolean;
    supportsSeedVR2?: boolean;
    supportsKandinskyImageSR?: boolean;
    supportsKandinskyVideoSR?: boolean;
    hasMiniMaxVideo?: boolean;
    hasMossImage?: boolean;
    hasH3Image?: boolean;
    totalPrimaryModels?: number;
    supportedNodes: Record<string, boolean>;
  };
}

export interface CustomWorkflowFieldMap {
  nodeId: string;
  field: string;
}

export interface CustomWorkflowMappings {
  prompt?: CustomWorkflowFieldMap | null;
  negativePrompt?: CustomWorkflowFieldMap | null;
  firstFrame?: CustomWorkflowFieldMap | null;
  lastFrame?: CustomWorkflowFieldMap | null;
  refAudio?: CustomWorkflowFieldMap | null;
  seed?: CustomWorkflowFieldMap | null;
  steps?: CustomWorkflowFieldMap | null;
  width?: CustomWorkflowFieldMap | null;
  height?: CustomWorkflowFieldMap | null;
}

export interface CustomWorkflowNodeSummary {
  id: string;
  classType: string;
  title: string;
  inputs: Array<{
    field: string;
    valueType: 'string' | 'number' | 'boolean';
    sample: string | number | boolean;
  }>;
}

export interface CustomWorkflowAnalysis {
  kind: 'image' | 'video';
  nodeCount: number;
  defaultSteps: number;
  nodes: CustomWorkflowNodeSummary[];
  mappings: CustomWorkflowMappings;
}

export interface CustomWorkflowItem {
  id: string;
  presetId: string; // "custom:<id>"
  kind: 'image' | 'video';
  label: string;
  tag: string;
  desc: string;
  defaultSteps: number;
  nodeCount: number;
  mappings: CustomWorkflowMappings;
  nodes: CustomWorkflowNodeSummary[];
  sourceRemotePath?: string;
  sourceModelKey?: string;
  hasUiLayout?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowDepsReport {
  comfyConnected: boolean;
  isLocal: boolean;
  canInstallLocally: boolean;
  comfyDir: string;
  modelsRoot: string;
  missingNodes: string[];
  missingPlugins: Array<{
    repoUrl: string;
    repoName: string;
    nodes: string[];
    installedOnDisk: boolean;
  }>;
  unmappedNodes: string[];
  missingModels: Array<{
    filename: string;
    rawRef: string;
    targetDir: string;
    url?: string | null;
    sizeBytes?: number | null;
    sizeLabel?: string | null;
    sizeSource?: 'exact' | 'catalog' | 'estimated' | 'unknown';
    modelScopeSearchUrl: string;
    huggingFaceSearchUrl: string;
  }>;
  totalMissingModelBytes?: number;
  totalMissingModelSizeLabel?: string | null;
  unknownModelSizeCount?: number;
  hasEstimatedModelSizes?: boolean;
}
