import { normalizePictureMentions } from './promptPictures';
import type { NodeKind, PresetSelection } from '../types/canvas';

export interface VisualPresetOption {
  id: string;
  label: string;
  promptToken: string;
  swatch: string; // CSS gradient miniature thumbnail
}

export interface PresetCategory {
  key: 'style' | 'palette' | 'composition' | 'rhythm' | 'camera' | 'vfx';
  label: string;
  swatch: string;
  options: VisualPresetOption[];
}

export const VIDEO_PRESET_CATEGORIES: PresetCategory[] = [
  {
    key: 'style',
    label: '风格',
    swatch: 'linear-gradient(135deg, #0ea5e9 0%, #6366f1 50%, #ec4899 100%)',
    options: [
      { id: 'cinema', label: '电影实拍', promptToken: '35mm live-action cinema film photography, authentic grain', swatch: 'linear-gradient(135deg,#1e293b,#f59e0b)' },
      { id: 'cyber', label: '赛博霓虹', promptToken: 'cyberpunk neo-noir rain reflections, volumetric neon haze', swatch: 'linear-gradient(135deg,#06b6d4,#a855f7)' },
      { id: 'guofeng', label: '东方水墨', promptToken: 'oriental cinematic xianxia aesthetic, mist and ink atmosphere', swatch: 'linear-gradient(135deg,#334155,#94a3b8,#e2e8f0)' },
      { id: 'anime', label: '高精动画', promptToken: 'high-budget theatrical anime film look, cel-shaded lighting', swatch: 'linear-gradient(135deg,#fb7185,#38bdf8)' },
      { id: 'docu', label: '纪实手持', promptToken: 'raw documentary natural light, subtle handheld texture', swatch: 'linear-gradient(135deg,#44403c,#a8a29e)' },
      { id: 'scifi', label: '硬核科幻', promptToken: 'IMAX hard sci-fi production design, ultra-clean metallic scale', swatch: 'linear-gradient(135deg,#0f172a,#38bdf8,#e0f2fe)' },
    ],
  },
  {
    key: 'palette',
    label: '配色',
    swatch: 'linear-gradient(135deg, #14b8a6 0%, #f97316 100%)',
    options: [
      { id: 'teal-amber', label: '青橙电影', promptToken: 'teal and amber cinematic color grading', swatch: 'linear-gradient(135deg,#0d9488,#f97316)' },
      { id: 'noir', label: '暗调高反差', promptToken: 'moody low-key chiaroscuro contrast, deep shadows', swatch: 'linear-gradient(135deg,#09090b,#3f3f46,#e4e4e7)' },
      { id: 'golden', label: '黄金时刻', promptToken: 'warm golden hour sunset rim lighting', swatch: 'linear-gradient(135deg,#f59e0b,#ef4444)' },
      { id: 'ice', label: '冷冽冰蓝', promptToken: 'cool desaturated arctic blue-silver palette', swatch: 'linear-gradient(135deg,#1d4ed8,#bae6fd)' },
      { id: 'pastel', label: '胶片柔彩', promptToken: 'Kodak Portra soft pastel film colors, warm highlights', swatch: 'linear-gradient(135deg,#fda4af,#fde68a,#a7f3d0)' },
    ],
  },
  {
    key: 'composition',
    label: '构图',
    swatch: 'linear-gradient(135deg, #3b82f6 0%, #1e1b4b 100%)',
    options: [
      { id: 'rule3', label: '三分黄金', promptToken: 'balanced rule-of-thirds cinematic framing', swatch: 'linear-gradient(90deg,#18181b 32%,#38bdf8 33%,#18181b 35%,#18181b 65%,#38bdf8 66%,#18181b 68%)' },
      { id: 'sym', label: '对称建筑', promptToken: 'strict central symmetry one-point perspective', swatch: 'linear-gradient(90deg,#27272a,#60a5fa,#27272a)' },
      { id: 'low', label: '低机位仰拍', promptToken: 'dramatic low-angle hero framing', swatch: 'linear-gradient(180deg,#38bdf8,#18181b 70%)' },
      { id: 'closeup', label: '浅景深特写', promptToken: 'intimate shallow depth-of-field close-up, bokeh background', swatch: 'radial-gradient(circle,#f4f4f5 20%,#27272a 75%)' },
      { id: 'wide', label: '史诗大远景', promptToken: 'vast establishing wide panoramic vista', swatch: 'linear-gradient(180deg,#1e3a8a 45%,#0f172a 55%)' },
    ],
  },
  {
    key: 'rhythm',
    label: '节奏',
    swatch: 'linear-gradient(135deg, #f43f5e 0%, #fb923c 100%)',
    options: [
      { id: 'slow', label: '舒缓抒情', promptToken: 'slow contemplative pacing, gentle fluid motion', swatch: 'linear-gradient(135deg,#0284c7,#38bdf8)' },
      { id: 'steady', label: '叙事平稳', promptToken: 'steady natural narrative motion speed', swatch: 'linear-gradient(135deg,#10b981,#6ee7b7)' },
      { id: 'fast', label: '快切动作', promptToken: 'high-energy kinetic action pacing, crisp beat cuts', swatch: 'linear-gradient(135deg,#ef4444,#f59e0b)' },
      { id: 'slomo', label: '升格慢镜', promptToken: 'cinematic 120fps slow-motion emphasis on impact', swatch: 'linear-gradient(135deg,#8b5cf6,#ec4899)' },
    ],
  },
  {
    key: 'camera',
    label: '相机',
    swatch: 'linear-gradient(135deg, #22d3ee 0%, #2563eb 100%)',
    options: [
      { id: 'push', label: '缓慢推镜', promptToken: 'smooth slow dolly push-in toward subject', swatch: 'radial-gradient(circle,#38bdf8 10%,#172554 80%)' },
      { id: 'track', label: '横移跟拍', promptToken: 'fluid lateral steadicam tracking shot', swatch: 'linear-gradient(90deg,#172554,#38bdf8,#172554)' },
      { id: 'orbit', label: '环绕运镜', promptToken: 'cinematic 45-degree orbital arc around subject', swatch: 'conic-gradient(#38bdf8,#1e3a8a,#38bdf8)' },
      { id: 'crane', label: '摇臂升降', promptToken: 'sweeping crane rise revealing environment', swatch: 'linear-gradient(0deg,#18181b,#22d3ee)' },
      { id: 'locked', label: '固定机位', promptToken: 'locked-off tripod static frame, pure subject motion', swatch: 'linear-gradient(135deg,#27272a,#52525b)' },
    ],
  },
  {
    key: 'vfx',
    label: 'H3特效',
    swatch: 'linear-gradient(135deg, #f59e0b 0%, #ec4899 55%, #8b5cf6 100%)',
    options: [
      { id: 'bullet_time', label: '子弹时间', promptToken: 'embedding:minimaxh3_bullet_time', swatch: 'linear-gradient(135deg,#0ea5e9,#1e1b4b)' },
      { id: 'spiral_ascent', label: '螺旋升天', promptToken: 'embedding:minimaxh3_spiral_ascent', swatch: 'linear-gradient(135deg,#38bdf8,#a855f7)' },
      { id: 'truman_show', label: '楚门世界', promptToken: 'embedding:minimaxh3_truman_show', swatch: 'linear-gradient(135deg,#60a5fa,#fef08a)' },
      { id: 'kiss_camera', label: '环绕特写', promptToken: 'embedding:minimaxh3_kiss_camera', swatch: 'linear-gradient(135deg,#fb7185,#f472b6)' },
      { id: 'art_explosion', label: '艺术爆炸', promptToken: 'embedding:minimaxh3_art_is_explosion', swatch: 'linear-gradient(135deg,#f97316,#ef4444)' },
      { id: 'four_seasons', label: '四季流转', promptToken: 'embedding:minimaxh3_four_seasons', swatch: 'linear-gradient(135deg,#34d399,#f59e0b,#60a5fa)' },
      { id: 'blooming', label: '百花齐放', promptToken: 'embedding:minimaxh3_blooming_flowers', swatch: 'linear-gradient(135deg,#f43f5e,#34d399)' },
      { id: 'dark_magic', label: '暗黑魔法', promptToken: 'embedding:minimaxh3_dark_magic', swatch: 'linear-gradient(135deg,#312e81,#7e22ce)' },
      { id: 'fire_breath', label: '烈焰吐息', promptToken: 'embedding:minimaxh3_fire_breath', swatch: 'linear-gradient(135deg,#dc2626,#facc15)' },
      { id: 'storm_magic', label: '风暴魔法', promptToken: 'embedding:minimaxh3_storm_magic', swatch: 'linear-gradient(135deg,#0284c7,#94a3b8)' },
    ],
  },
];

export const IMAGE_PRESET_CATEGORIES = VIDEO_PRESET_CATEGORIES.slice(0, 3);

export interface ResolvedPresetEntry {
  key: PresetCategory['key'];
  categoryLabel: string;
  label: string;
  promptToken: string;
  swatch: string;
}

export function resolvePresetPromptTokens(presets?: PresetSelection): {
  entries: ResolvedPresetEntry[];
  joinedTokens: string;
} {
  if (!presets) return { entries: [], joinedTokens: '' };
  const entries: ResolvedPresetEntry[] = [];
  for (const cat of VIDEO_PRESET_CATEGORIES) {
    const pickedLabel = presets[cat.key];
    if (!pickedLabel) continue;
    const opt = cat.options.find((o) => o.label === pickedLabel);
    if (!opt) continue;
    entries.push({
      key: cat.key,
      categoryLabel: cat.label,
      label: opt.label,
      promptToken: opt.promptToken,
      swatch: opt.swatch,
    });
  }
  return {
    entries,
    joinedTokens: entries.map((e) => e.promptToken).join(', '),
  };
}

export function stripPresetTokenFromPrompt(prompt: string, catKey: PresetCategory['key']): string {
  if (!prompt) return prompt;
  const cat = VIDEO_PRESET_CATEGORIES.find((c) => c.key === catKey);
  if (!cat) return prompt;
  let out = prompt;
  for (const opt of cat.options) {
    if (!out.includes(opt.promptToken)) continue;
    const escaped = opt.promptToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?:[，,]\\s*)?${escaped}(?:\\s*[，,])?`, 'g'), (match, offset, str) => {
      const before = str.slice(0, offset).trim();
      const after = str.slice(offset + match.length).trim();
      return before && after ? '，' : '';
    });
  }
  return out.replace(/^[，,\s]+|[，,\s]+$/g, '').trim();
}

export interface BuiltinModelPreset {
  id: string;
  label: string;
  tag: string;
  steps: number;
  desc: string;
  featured?: boolean;
}

export const VIDEO_MODEL_PRESETS: BuiltinModelPreset[] = [
  {
    id: 'h3-fl2va-turbo8',
    label: 'MiniMax H3 · 8步快速',
    tag: '快速',
    steps: 8,
    featured: true,
    desc: '8 步 Turbo 快速出片，兼顾单图/首尾帧与文生视频，通用低显存首选',
  },
  {
    id: 'h3-cinema-pro',
    label: 'MiniMax H3 · 20步精修',
    tag: '高清电影',
    steps: 20,
    featured: true,
    desc: '20 步无蒸馏原生高画质采样 + beta 参考调度，适合成片精修（建议 768P · 5s–8s）',
  },
  { id: 'h3-fl2va-quality20', label: 'MiniMax H3 · 20步原版', tag: '无蒸馏原版', steps: 20, desc: '纯原版 20 步无加速 LoRA 直出，适合对质感要求极高的单镜精修' },
  { id: 'h3-singularity', label: 'H3 Singularity Ref v2 · 20步', tag: '社区精调', steps: 20, desc: '社区 Singularity Ref2VA v2 INT8 20 步多图参考采样' },
  { id: 'h3-singularity-pika', label: 'Pika H3 Flex · 6步预览', tag: '快速预览', steps: 6, desc: 'Pika 6 步 LCM 蒸馏，适合快速看构图和运镜节奏' },
  { id: 'h3-ref2va-turbo4', label: 'H3 Ref2VA · 4步抽卡', tag: '抽卡测构图', steps: 4, desc: '多图参考 4 步极速抽卡，仅推荐用于快速测试构图与站位' },
  { id: 'h3-fl2va-turbo4', label: 'MiniMax H3 · 4步抽卡', tag: '抽卡测构图', steps: 4, desc: 'FL2VA 4 步极速抽卡，仅推荐用于快速测试提示词' },
  { id: 'h3-hybrid', label: 'H3 Hybrid · 双模融合', tag: 'FL2VA+Ref', steps: 8, desc: 'b25-49 INT8 融合权重，兼顾首尾帧与参考一致性' },
];

export const DEFAULT_IMAGE_MODEL: BuiltinModelPreset = {
  id: 'moss-sft-int8',
  label: 'MOSS Image',
  tag: '官方',
  steps: 25,
  featured: true,
  desc: '官方 MOSS Image SFT 文生图 / 图生图，原生中文写实与 Flux2 VAE',
};

export const IMAGE_MODEL_PRESETS: BuiltinModelPreset[] = [
  DEFAULT_IMAGE_MODEL,
  {
    id: 'h3-image-int8',
    label: 'MiniMax H3 Image',
    tag: '官方 · 多图',
    steps: 16,
    featured: true,
    desc: '官方 MiniMax H3 Image，原生文生图与 <Picture 1..N> 多图一致性参考编辑',
  },
  {
    id: 'qwen-image',
    label: 'Qwen-Image',
    tag: '官方',
    steps: 20,
    featured: true,
    desc: '官方 Qwen-Image (2512 / FP8) 高精度中文文字排版与写实生图',
  },
  {
    id: 'z-image',
    label: 'Z-Image',
    tag: '官方 · 极速',
    steps: 8,
    featured: true,
    desc: '官方 Z-Image Turbo 8 步极速生图（自动兼容 Z-Image Base 与 Qwen3-4B）',
  },
  {
    id: 'anima',
    label: 'Anima',
    tag: '官方 · 动漫',
    steps: 30,
    featured: true,
    desc: '官方 Anima Base v1.0 动漫与插画生图（低显存友好，Qwen3-0.6B + Qwen VAE）',
  },
];

export const PROMPT_TEMPLATES = [
  {
    title: '多角色武侠对决 · 官方三段式 (Ref2VA)',
    prompt: `integrated_multimodal_description:
[Shot 1] 35mm live-action wuxia cinema photography in a moonlit wet cobblestone courtyard lit by warm wooden lanterns. The warrior from <Picture 1> and the warrior from <Picture 2> face off in fluid full-body motion, keeping the exact facial features, hairstyles, hair ornaments, garments, and footwear of both <Picture 1> and <Picture 2>. Camera tracks laterally at medium-wide distance as <Picture 1> sprints forward into a swift strike while <Picture 2> pivots aside and counters.
[Shot 2] At 00:02.500, the camera cuts to a tight handheld eye-level medium close-up showing crisp facial detail, focused eyes, and solid forearm parries under stark moonlight and warm rim glow.
overall_soundscape: Crisp rapid footsteps splashing wet stone, snapping woven fabric folds, heavy forearm blocking thuds, and sharp exhales in the night courtyard air.
non_diegetic_music: Sparse low taiko drum accent hitting on the camera cut.`,
  },
  {
    title: '东方古风意境 · 官方三段式',
    prompt: `integrated_multimodal_description:
[Shot 1] 35mm live-action oriental xianxia film photography at dawn over a mist-shrouded stone pavilion. Red silk banners ripple gently in the mountain breeze as the camera performs a smooth slow crane push-in through drifting clouds.
[Shot 2] At 00:02.500, the camera cuts to a shallow depth-of-field medium close-up of the carved eaves and fluttering silk glowing in warm golden sunrise light.
overall_soundscape: Crisp bamboo wind chimes, soft mountain breeze sweeping through pine needles, and distant temple bell resonance.
non_diegetic_music: Serene sparse guqin melody.`,
  },
  {
    title: '多角色剧情对话 · 官方三段式 (Ref2VA)',
    prompt: `integrated_multimodal_description:
[Shot 1] 35mm cinema photography inside a warmly lit vintage cafe at night with rain streaking down the window. <Picture 1> sits opposite <Picture 2> at a wooden table, keeping their exact faces, hair, and outfits. Medium over-the-shoulder shot pushing in slowly as they exchange attentive glances.
[Shot 2] At 00:02.500, the camera cuts to a tight close-up of <Picture 2> smiling subtly with clear eye reflections under warm tungsten light.
overall_soundscape: Soft rain tapping window glass, quiet espresso steam hum, and gentle porcelain cup clink.
non_diegetic_music: N/A`,
  },
  {
    title: '商业产品微距 · 9:16 竖屏',
    prompt: `integrated_multimodal_description:
[Shot 1] High-end commercial macro studio shot of a frosted glass perfume bottle resting on dark obsidian stone. Smooth 30-degree orbital camera move reveals crisp water droplets and sharp glass refraction under clean rim backlight.
overall_soundscape: Crisp water droplet chime and airy studio ambience.
non_diegetic_music: Minimal warm ambient synth swell.`,
  },
];

/**
 * Exact LibTV type-aware context compatibility matrix for `+` port menus.
 * Matches spec:
 * - Video upstream: enables text / image / video / audio / reference; disables editor / director / script
 * - Image upstream: enables text / image / reference; disables video / audio / editor / director / script
 */
export interface ContextMenuItemDef {
  id: NodeKind | 'reference';
  label: string;
  badge?: 'NEW' | 'Beta';
  description: string;
}

export const CONTEXT_MENU_ITEMS: ContextMenuItemDef[] = [
  { id: 'text', label: '文本', description: '提供提示词或剧情文本' },
  { id: 'image', label: '图片', description: '首尾帧 / 角色参考图 <Picture>' },
  { id: 'video', label: '视频', description: '参考视频 / 尾帧接续源' },
  { id: 'audio', label: '音频', description: '32kHz 音色/BGM 参考 <Audio>' },
  { id: 'skill', label: 'Skill 技能', badge: 'NEW', description: '上传 .md/.json 技能，直接注入提示词/LoRA/参数影响最终生成效果' },
  { id: 'lora', label: 'LoRA 权重', badge: 'NEW', description: '挂载本机 .safetensors LoRA（支持多 LoRA 串联、强度滑块与触发词），直连图片/视频节点生效' },
  { id: 'reference', label: '参考节点', description: '引用画布已有节点或角色库' },
  { id: 'script', label: '脚本', badge: 'NEW', description: '结构化分镜脚本源' },
  { id: 'director', label: '导演台', badge: 'NEW', description: '3D 机位与构图参考' },
  { id: 'editor', label: '剪辑器', description: '多轨时间线合成导出' },
];

export function getAllowedContextTypes(
  anchorKind: NodeKind,
  direction: 'upstream' | 'downstream'
): Set<NodeKind | 'reference'> {
  if (direction === 'upstream') {
    switch (anchorKind) {
      case 'video':
        return new Set(['text', 'image', 'video', 'audio', 'skill', 'lora', 'reference']);
      case 'image':
        return new Set(['text', 'image', 'skill', 'lora', 'reference']);
      case 'audio':
        return new Set(['video', 'audio', 'text', 'reference']);
      case 'editor':
        return new Set(['video', 'audio', 'reference']);
      case 'director':
        return new Set(['text', 'image', 'script', 'skill']);
      case 'script':
      case 'script_legacy':
        return new Set(['text', 'skill', 'reference']);
      case 'skill':
        return new Set(['text', 'skill', 'reference']);
      case 'lora':
        return new Set(['lora']);
      default:
        return new Set(['text', 'skill', 'reference']);
    }
  } else {
    // Downstream creation from right `+` port
    switch (anchorKind) {
      case 'text':
        return new Set(['image', 'video', 'script', 'audio', 'skill']);
      case 'skill':
        return new Set(['image', 'video', 'script', 'text']);
      case 'lora':
        return new Set(['image', 'video']);
      case 'script':
      case 'script_legacy':
        return new Set(['image', 'video', 'director', 'audio']);
      case 'image':
        return new Set(['image', 'video', 'director']);
      case 'director':
        return new Set(['image', 'video']);
      case 'video':
        return new Set(['video', 'audio', 'editor']);
      case 'audio':
        return new Set(['video', 'editor']);
      case 'editor':
        return new Set([]);
      default:
        return new Set(['video', 'image']);
    }
  }
}

export const NODE_DEFAULTS: Record<NodeKind, { title: string; width: number; height: number }> = {
  text: { title: '文本节点', width: 288, height: 232 },
  script: { title: '脚本生成器', width: 320, height: 238 },
  script_legacy: { title: '脚本生成器', width: 320, height: 238 },
  image: { title: '图片节点', width: 310, height: 210 },
  video: { title: '视频节点', width: 336, height: 210 },
  director: { title: '导演台', width: 380, height: 260 },
  editor: { title: '剪辑器', width: 420, height: 250 },
  audio: { title: '音频节点', width: 330, height: 170 },
  skill: { title: 'Skill 技能', width: 332, height: 226 },
  lora: { title: 'LoRA 权重', width: 332, height: 230 },
};

export function composeStudioPrompt(node:import('../types/canvas').CanvasNode,textParts:string[],refs:import('../types/canvas').CanvasNode[]=[]){
 const tokens=resolvePresetPromptTokens(node.presets).entries
   .filter(e=>node.kind==='video'||['style','palette','composition'].includes(e.key))
   .map(e=>e.promptToken).filter(tok=>!(node.prompt||'').includes(tok));
 // Script slots are global. Rendered reference indices are local to this shot.
 const images=refs.filter(n=>n.kind==='image'||n.kind==='director'&&n.directorData?.snapshotUrl);
 const mapped=!node.shotLink?node.prompt||'':(node.prompt||'').replace(/<Picture\s*(\d+)>/gi,(tag,num)=>{
   const k=images.findIndex(n=>n.scriptOwner===node.shotLink?.script&&n.anchorSlot===Number(num));
   return k<0?tag:'<Picture '+(k+1)+'>';
 });
 // Chinese references are local to the visible strip, independent of script anchor slots.
 const imageCount=images.length+refs.filter(n=>n.kind==='video'&&n.lastFrameUrl).length+
   (node.pinnedRefUrls||[]).filter(p=>!/\.(mp4|webm|mov|mkv|wav|mp3|flac|ogg|m4a|aac)($|\?)/i.test(p.url)).length;
 const raw=normalizePictureMentions(mapped,imageCount);
 const castRefs=node.shotLink?images.flatMap((ref,i)=>{
   if(ref.scriptOwner!==node.shotLink?.script||!ref.anchorName)return [];
   const tag='<Picture '+(i+1)+'>';
   if(ref.anchorKind==='scene')return [tag+' 仅用于场景布局、环境和光线（'+ref.anchorName+'）'];
   return ref.anchorSlot&&!raw.includes(tag)?[tag+' 为角色「'+ref.anchorName+'」的外观参考']:[];
 }):[];
 const at=node.kind==='video'?raw.search(/^\s*(?:overall_soundscape|non_diegetic_music):/im):-1;
 return [at<0?raw:raw.slice(0,at).trimEnd(),...castRefs,...textParts,...tokens,at<0?'':raw.slice(at).trimStart()].filter(Boolean).join('\n').trim()||
  'Cinematic live-action film shot, natural daylight, smooth camera movement, native 32kHz stereo ambience.';
}

import { videoLimit, videoSeconds } from './videoDuration';

export function generationSettings(node:import('../types/canvas').CanvasNode,modelPreset:string,defaultSteps:number,config:import('../types/canvas').MediaApiConfig){
 const video=node.kind==='video',a=node.advanced;
 if((video?node.videoMode:node.imageMode)?.startsWith('upscale_')){
   // Upscaling uses the connected ComfyUI engine even when the previous generator was a paid API.
   modelPreset=video?node.videoMode!:node.imageMode!;
 }
 const values=a?.workflowValues?.[modelPreset];
 return {
   modelPreset,experimentAxis:a?.experiment?.preset===modelPreset?a.experiment.axis:undefined,workflowControls:{preset:modelPreset,values},negativePrompt:values?.$negative,
   aspect:node.aspect||'16:9',resolution:node.resolutionTier||(video?'544P':'1K'),
   duration:video && node.videoMode?.startsWith('upscale_') ? undefined : video ? videoSeconds(node.clipDuration,videoLimit(modelPreset,config,node.resolutionTier)) : node.clipDuration||5,nativeAudio:node.nativeAudio!==false,
   steps:a?.steps||defaultSteps,cfg:a?.cfg??(modelPreset.startsWith('moss')?3:1),
   seed:a?.seedLocked?a.seed:Math.floor(Math.random()*99999999),
   shiftVideo:a?.shiftVideo??12,shiftAudio:a?.shiftAudio??3,
   loraName:a?.loraName,loraStrength:a?.loraStrength??1,
   latentUpscale:Boolean(a?.latentUpscale),upscaleTarget:a?.upscaleTarget||'768P',
   upscaleScale:a?.upscaleScale||2,creativity:a?.kandinskyCreativity??4,
   colorCorrection:a?.seedvrColorCorrection||'none',autoFreeVram:a?.autoFreeVram!==false,
 };
}
