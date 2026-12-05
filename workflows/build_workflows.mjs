import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

class ComfyGraphBuilder {
  constructor(title) {
    this.title = title;
    this.nodes = [];
    this.links = [];
    this.groups = [];
    this.nextNodeId = 1;
    this.nextLinkId = 1;
  }

  addGroup(title, x, y, w, h, color = '#2a3644') {
    this.groups.push({ title, bounding: [x, y, w, h], color, font_size: 20, flags: {} });
  }

  addNode({ type, title, pos, size = [320, 120], inputs = [], outputs = [], widgets_values = [], color, bgcolor }) {
    const id = this.nextNodeId++;
    const node = {
      id,
      type,
      pos,
      size,
      flags: {},
      order: this.nodes.length,
      mode: 0,
      inputs: inputs.map((inp) => (typeof inp === 'string' ? { name: inp, type: '*', link: null } : { ...inp, link: null })),
      outputs: outputs.map((out, idx) =>
        typeof out === 'string'
          ? { name: out, type: out, links: [], slot_index: idx }
          : { ...out, links: [], slot_index: idx }
      ),
      properties: { 'Node name for S&R': type },
      widgets_values,
    };
    if (title) node.title = title;
    if (color) node.color = color;
    if (bgcolor) node.bgcolor = bgcolor;
    this.nodes.push(node);
    return node;
  }

  connect(fromNode, fromSlotIdx, toNode, toSlotNameOrIdx, linkType) {
    const outSlot = fromNode.outputs[fromSlotIdx];
    if (!outSlot) throw new Error(`Invalid output slot ${fromSlotIdx} on ${fromNode.type}`);
    const inSlotIdx =
      typeof toSlotNameOrIdx === 'number'
        ? toSlotNameOrIdx
        : toNode.inputs.findIndex((i) => i.name === toSlotNameOrIdx);
    if (inSlotIdx < 0) throw new Error(`Invalid input slot ${toSlotNameOrIdx} on ${toNode.type}`);
    const inSlot = toNode.inputs[inSlotIdx];
    const type = linkType || outSlot.type;
    const linkId = this.nextLinkId++;
    outSlot.links.push(linkId);
    inSlot.link = linkId;
    this.links.push([linkId, fromNode.id, fromSlotIdx, toNode.id, inSlotIdx, type]);
    return linkId;
  }

  build() {
    // Self-check every link references valid nodes and slots
    const nodeMap = new Map(this.nodes.map((n) => [n.id, n]));
    for (const [lid, fid, fslot, tid, tslot] of this.links) {
      const fn = nodeMap.get(fid);
      const tn = nodeMap.get(tid);
      if (!fn || !tn) throw new Error(`Broken link ${lid}`);
      if (!fn.outputs[fslot]?.links.includes(lid)) throw new Error(`Output link mismatch on ${lid}`);
      if (tn.inputs[tslot]?.link !== lid) throw new Error(`Input link mismatch on ${lid}`);
    }
    return {
      last_node_id: this.nextNodeId - 1,
      last_link_id: this.nextLinkId - 1,
      nodes: this.nodes,
      links: this.links,
      groups: this.groups,
      config: {},
      extra: {
        ds: { scale: 0.72, offset: [80, 60] },
        studio: 'LibTV H3 Studio (RTX 4080 SUPER 16GB Verified)',
      },
      version: 0.4,
    };
  }
}

function addBaseModels(g, {
  unet = 'MiniMax-H3\\minimax_h3_fl2va_pruned_int8_convrot.safetensors',
  clip = 'MiniMax-H3\\qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
  videoVae = 'MiniMax-H3\\minimax_h3_video_vae_int8_convrot.safetensors',
  audioVae = 'MiniMax-H3\\minimax_h3_audio_vae_fp32.safetensors',
  lora = 'MiniMax-H3\\minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
  loraStrength = 1.0,
  shiftVideo = 12.0,
  shiftAudio = 3.0,
} = {}) {
  g.addGroup('1. 模型加载 (RTX 4080 SUPER 16GB 量化适配)', 20, 20, 440, 680, '#1e293b');
  const nUnet = g.addNode({
    type: 'UNETLoader',
    title: 'MiniMax H3 Diffusion (INT8 ConvRot)',
    pos: [40, 80],
    size: [400, 90],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets_values: [unet, 'default'],
  });
  const nLora = g.addNode({
    type: 'LoraLoaderModelOnly',
    title: 'Turbo LoRA 加速 (8步/4步)',
    pos: [40, 200],
    size: [400, 96],
    inputs: [{ name: 'model', type: 'MODEL' }],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets_values: [lora, loraStrength],
  });
  const nShift = g.addNode({
    type: 'MiniMaxH3SigmaShift',
    title: 'ModelSamplingMiniMaxH3 (12.0 / 3.0)',
    pos: [40, 326],
    size: [400, 90],
    inputs: [{ name: 'model', type: 'MODEL' }],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets_values: [shiftVideo, shiftAudio],
  });
  const nClip = g.addNode({
    type: 'CLIPLoader',
    title: 'Qwen3-VL 32B Encoder (NVFP4 AWQ)',
    pos: [40, 446],
    size: [400, 100],
    outputs: [{ name: 'CLIP', type: 'CLIP' }],
    widgets_values: [clip, 'minimax', 'default'],
  });
  const nVae = g.addNode({
    type: 'VAELoader',
    title: 'MiniMax H3 Video VAE (INT8)',
    pos: [40, 574],
    size: [400, 62],
    outputs: [{ name: 'VAE', type: 'VAE' }],
    widgets_values: [videoVae],
  });
  const nAudioVae = g.addNode({
    type: 'VAELoader',
    title: 'MiniMax H3 Audio VAE (32kHz Stereo FP32)',
    pos: [40, 650],
    size: [400, 62],
    outputs: [{ name: 'VAE', type: 'VAE' }],
    widgets_values: [audioVae],
  });

  g.connect(nUnet, 0, nLora, 'model');
  g.connect(nLora, 0, nShift, 'model');
  return { nModelOut: nShift, nClip, nVae, nAudioVae, nUnet, nLora };
}

function addSamplingAndOutput(g, { modelNode, condNode, latentNode, latentSlot = 1, videoVaeNode, audioVaeNode, steps = 8, seed = 42, prefix = 'LibTV-H3/shot', xBase = 1040 }) {
  g.addGroup('3. 音画联合采样 (Nested AV Latent)', xBase - 20, 20, 620, 540, '#1e293b');
  const nNoise = g.addNode({
    type: 'RandomNoise',
    pos: [xBase, 80],
    size: [260, 82],
    outputs: [{ name: 'NOISE', type: 'NOISE' }],
    widgets_values: [seed, 'randomize'],
  });
  const nGuider = g.addNode({
    type: 'BasicGuider',
    pos: [xBase, 190],
    size: [260, 70],
    inputs: [
      { name: 'model', type: 'MODEL' },
      { name: 'conditioning', type: 'CONDITIONING' },
    ],
    outputs: [{ name: 'GUIDER', type: 'GUIDER' }],
  });
  const nSampler = g.addNode({
    type: 'KSamplerSelect',
    pos: [xBase, 290],
    size: [260, 66],
    outputs: [{ name: 'SAMPLER', type: 'SAMPLER' }],
    widgets_values: ['res_multistep'],
  });
  const nSched = g.addNode({
    type: 'BasicScheduler',
    pos: [xBase, 386],
    size: [260, 110],
    inputs: [{ name: 'model', type: 'MODEL' }],
    outputs: [{ name: 'SIGMAS', type: 'SIGMAS' }],
    widgets_values: ['simple', steps, 1.0],
  });
  const nSample = g.addNode({
    type: 'SamplerCustomAdvanced',
    pos: [xBase + 310, 140],
    size: [260, 290],
    inputs: [
      { name: 'noise', type: 'NOISE' },
      { name: 'guider', type: 'GUIDER' },
      { name: 'sampler', type: 'SAMPLER' },
      { name: 'sigmas', type: 'SIGMAS' },
      { name: 'latent_image', type: 'LATENT' },
    ],
    outputs: [
      { name: 'output', type: 'LATENT' },
      { name: 'denoised_output', type: 'LATENT' },
    ],
  });

  g.connect(modelNode, 0, nGuider, 'model');
  g.connect(condNode, 0, nGuider, 'conditioning');
  g.connect(modelNode, 0, nSched, 'model');
  g.connect(nNoise, 0, nSample, 'noise');
  g.connect(nGuider, 0, nSample, 'guider');
  g.connect(nSampler, 0, nSample, 'sampler');
  g.connect(nSched, 0, nSample, 'sigmas');
  g.connect(latentNode, latentSlot, nSample, 'latent_image');

  const decX = xBase + 660;
  g.addGroup('4. 视频 & 32kHz 立体声解码封装', decX - 20, 20, 640, 480, '#1e3a2f');
  const nDecV = g.addNode({
    type: 'VAEDecode',
    pos: [decX, 90],
    size: [220, 70],
    inputs: [
      { name: 'samples', type: 'LATENT' },
      { name: 'vae', type: 'VAE' },
    ],
    outputs: [{ name: 'IMAGE', type: 'IMAGE' }],
  });
  const nDecA = g.addNode({
    type: 'VAEDecodeAudio',
    pos: [decX, 220],
    size: [220, 70],
    inputs: [
      { name: 'samples', type: 'LATENT' },
      { name: 'vae', type: 'VAE' },
    ],
    outputs: [{ name: 'AUDIO', type: 'AUDIO' }],
  });
  const nCreate = g.addNode({
    type: 'CreateVideo',
    pos: [decX + 270, 120],
    size: [260, 130],
    inputs: [
      { name: 'images', type: 'IMAGE' },
      { name: 'audio', type: 'AUDIO' },
    ],
    outputs: [{ name: 'VIDEO', type: 'VIDEO' }],
    widgets_values: [24, 'auto', 'sRGB', 'none'],
  });
  const nSave = g.addNode({
    type: 'SaveVideo',
    pos: [decX + 270, 290],
    size: [320, 160],
    inputs: [{ name: 'video', type: 'VIDEO' }],
    outputs: [{ name: 'video', type: 'VIDEO' }],
    widgets_values: [prefix, 'mp4', 'h264'],
  });

  g.connect(nSample, 0, nDecV, 'samples');
  g.connect(videoVaeNode, 0, nDecV, 'vae');
  g.connect(nSample, 0, nDecA, 'samples');
  g.connect(audioVaeNode, 0, nDecA, 'vae');
  g.connect(nDecV, 0, nCreate, 'images');
  g.connect(nDecA, 0, nCreate, 'audio');
  g.connect(nCreate, 0, nSave, 'video');

  return { nSample, nDecV, nDecA, nCreate, nSave };
}

// 1. T2V (8-step Turbo 4080S)
function buildT2V() {
  const g = new ComfyGraphBuilder('MiniMax H3 T2V Turbo 8-Step (RTX 4080S 16GB)');
  const { nModelOut, nClip, nVae, nAudioVae } = addBaseModels(g);
  g.addGroup('2. 文生视频条件 (T2VA)', 500, 20, 480, 460, '#27272a');
  const nCond = g.addNode({
    type: 'MiniMaxH3ImageToVideo',
    title: 'MiniMax H3 T2V Conditioning (960x544 · 5s)',
    pos: [520, 80],
    size: [440, 360],
    inputs: [
      { name: 'clip', type: 'CLIP' },
      { name: 'vae', type: 'VAE' },
      { name: 'first_frame', type: 'IMAGE', shape: 7 },
      { name: 'last_frame', type: 'IMAGE', shape: 7 },
    ],
    outputs: [
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'LATENT', type: 'LATENT' },
    ],
    widgets_values: [
      'Cinematic live-action film shot: neon rain reflections on a quiet Tokyo alley at midnight, a lone detective in a dark trench coat slowly turns toward a glowing ramen lantern. Slow push-in camera, 35mm anamorphic lens, shallow depth of field. Audio: steady rain hitting pavement, distant muffled subway rumble, soft melancholic jazz saxophone.',
      960,
      544,
      124,
    ],
  });
  g.connect(nClip, 0, nCond, 'clip');
  g.connect(nVae, 0, nCond, 'vae');
  addSamplingAndOutput(g, { modelNode: nModelOut, condNode: nCond, latentNode: nCond, videoVaeNode: nVae, audioVaeNode: nAudioVae, steps: 8, prefix: 'LibTV-H3/t2v_shot' });
  return g.build();
}

// 2. I2V (First Frame Driven)
function buildI2V() {
  const g = new ComfyGraphBuilder('MiniMax H3 I2V First-Frame (RTX 4080S 16GB)');
  const { nModelOut, nClip, nVae, nAudioVae } = addBaseModels(g);
  g.addGroup('2. 图生视频条件 (I2VA 首帧锚定)', 500, 20, 480, 620, '#27272a');
  const nImg = g.addNode({
    type: 'LoadImage',
    title: '首帧图像 (First Frame)',
    pos: [520, 80],
    size: [440, 200],
    outputs: [
      { name: 'IMAGE', type: 'IMAGE' },
      { name: 'MASK', type: 'MASK' },
    ],
    widgets_values: ['example.png', 'image'],
  });
  const nCond = g.addNode({
    type: 'MiniMaxH3ImageToVideo',
    title: 'MiniMax H3 I2V Conditioning',
    pos: [520, 310],
    size: [440, 310],
    inputs: [
      { name: 'clip', type: 'CLIP' },
      { name: 'vae', type: 'VAE' },
      { name: 'first_frame', type: 'IMAGE', shape: 7 },
      { name: 'last_frame', type: 'IMAGE', shape: 7 },
    ],
    outputs: [
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'LATENT', type: 'LATENT' },
    ],
    widgets_values: [
      'Smooth camera dolly forward from the opening frame, natural hair and fabric motion in gentle evening breeze, warm rim lighting. Audio: soft ambient wind, subtle footstep foley, atmospheric synth pad.',
      960,
      544,
      124,
    ],
  });
  g.connect(nClip, 0, nCond, 'clip');
  g.connect(nVae, 0, nCond, 'vae');
  g.connect(nImg, 0, nCond, 'first_frame');
  addSamplingAndOutput(g, { modelNode: nModelOut, condNode: nCond, latentNode: nCond, videoVaeNode: nVae, audioVaeNode: nAudioVae, steps: 8, prefix: 'LibTV-H3/i2v_shot' });
  return g.build();
}

// 3. FLF2V (First-Last Frame Bridge for Long Video Continuity)
function buildFLF2V() {
  const g = new ComfyGraphBuilder('MiniMax H3 FLF2V First-Last Frame Bridge');
  const { nModelOut, nClip, nVae, nAudioVae } = addBaseModels(g);
  g.addGroup('2. 首尾帧无缝衔接 (FLF2V 长视频续接)', 500, 20, 480, 740, '#27272a');
  const nFirst = g.addNode({
    type: 'LoadImage',
    title: '首帧 (上一镜头尾帧 / 起始关键帧)',
    pos: [520, 80],
    size: [440, 170],
    outputs: [
      { name: 'IMAGE', type: 'IMAGE' },
      { name: 'MASK', type: 'MASK' },
    ],
    widgets_values: ['first_frame.png', 'image'],
  });
  const nLast = g.addNode({
    type: 'LoadImage',
    title: '尾帧 (目标构图 / 导演台关键帧)',
    pos: [520, 270],
    size: [440, 170],
    outputs: [
      { name: 'IMAGE', type: 'IMAGE' },
      { name: 'MASK', type: 'MASK' },
    ],
    widgets_values: ['last_frame.png', 'image'],
  });
  const nCond = g.addNode({
    type: 'MiniMaxH3ImageToVideo',
    title: 'MiniMax H3 FLF2V Conditioning',
    pos: [520, 460],
    size: [440, 280],
    inputs: [
      { name: 'clip', type: 'CLIP' },
      { name: 'vae', type: 'VAE' },
      { name: 'first_frame', type: 'IMAGE', shape: 7 },
      { name: 'last_frame', type: 'IMAGE', shape: 7 },
    ],
    outputs: [
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'LATENT', type: 'LATENT' },
    ],
    widgets_values: [
      'Seamless continuous camera transition bridging the opening pose into the final composition, preserving lighting, character identity, and wardrobe throughout. Audio: continuous ambient room tone with rising cinematic cello swell.',
      960,
      544,
      124,
    ],
  });
  g.connect(nClip, 0, nCond, 'clip');
  g.connect(nVae, 0, nCond, 'vae');
  g.connect(nFirst, 0, nCond, 'first_frame');
  g.connect(nLast, 0, nCond, 'last_frame');
  addSamplingAndOutput(g, { modelNode: nModelOut, condNode: nCond, latentNode: nCond, videoVaeNode: nVae, audioVaeNode: nAudioVae, steps: 8, prefix: 'LibTV-H3/flf2v_bridge' });
  return g.build();
}

// 4. Ref2VA (Multi-Image Character + Scene + Voice Reference)
function buildRef2VA() {
  const g = new ComfyGraphBuilder('MiniMax H3 Ref2VA Multi-Reference Consistency');
  const { nModelOut, nClip, nVae, nAudioVae } = addBaseModels(g, {
    unet: 'MiniMax-H3\\minimax_h3_ref2va_pruned_int8_convrot.safetensors',
    lora: 'MiniMax-H3\\minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors',
    loraStrength: 1.0,
  });
  g.addGroup('2. 多图角色/场景参考锚点 (Ref2VA)', 500, 20, 500, 760, '#1e2b38');
  const nRef1 = g.addNode({
    type: 'LoadImage',
    title: '<Picture 1> 角色主参考图',
    pos: [520, 80],
    size: [220, 150],
    outputs: [
      { name: 'IMAGE', type: 'IMAGE' },
      { name: 'MASK', type: 'MASK' },
    ],
    widgets_values: ['char_hero.png', 'image'],
  });
  const nRef2 = g.addNode({
    type: 'LoadImage',
    title: '<Picture 2> 场景锚点图',
    pos: [760, 80],
    size: [220, 150],
    outputs: [
      { name: 'IMAGE', type: 'IMAGE' },
      { name: 'MASK', type: 'MASK' },
    ],
    widgets_values: ['scene_anchor.png', 'image'],
  });
  const nRefAudio = g.addNode({
    type: 'LoadAudio',
    title: '<Audio 1> 音色/配音参考',
    pos: [520, 250],
    size: [460, 90],
    outputs: [{ name: 'AUDIO', type: 'AUDIO' }],
    widgets_values: ['voice_ref.wav'],
  });
  const nRefCond = g.addNode({
    type: 'MiniMaxH3ReferenceToVideo',
    title: 'MiniMax H3 Ref2VA (<Picture 1/2> + <Audio 1>)',
    pos: [520, 366],
    size: [460, 390],
    inputs: [
      { name: 'clip', type: 'CLIP' },
      { name: 'vae', type: 'VAE', shape: 7 },
      { name: 'audio_vae', type: 'VAE', shape: 7 },
      { name: 'ref_images.ref_image_1', type: 'IMAGE', shape: 7 },
      { name: 'ref_images.ref_image_2', type: 'IMAGE', shape: 7 },
      { name: 'ref_audios.ref_audio_1', type: 'AUDIO', shape: 7 },
    ],
    outputs: [
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'LATENT', type: 'LATENT' },
    ],
    widgets_values: [
      'The character from <Picture 1> walks through the atmospheric interior shown in <Picture 2>, speaking calmly in the voice of <Audio 1>: "We only get one chance before sunrise." Medium tracking shot, natural cinema lighting, crisp facial consistency. Audio: clear dialogue matching <Audio 1>, quiet footsteps on stone floor, subtle ambient tension score.',
      960,
      544,
      124,
      'match',
    ],
  });
  g.connect(nClip, 0, nRefCond, 'clip');
  g.connect(nVae, 0, nRefCond, 'vae');
  g.connect(nAudioVae, 0, nRefCond, 'audio_vae');
  g.connect(nRef1, 0, nRefCond, 'ref_images.ref_image_1');
  g.connect(nRef2, 0, nRefCond, 'ref_images.ref_image_2');
  g.connect(nRefAudio, 0, nRefCond, 'ref_audios.ref_audio_1');
  addSamplingAndOutput(g, { modelNode: nModelOut, condNode: nRefCond, latentNode: nRefCond, videoVaeNode: nVae, audioVaeNode: nAudioVae, steps: 4, prefix: 'LibTV-H3/ref2va_shot', xBase: 1060 });
  return g.build();
}

// 5. Native 32kHz Stereo Audio Extract, Trim, Mix & Export
function buildAudioProcess() {
  const g = new ComfyGraphBuilder('MiniMax H3 Native 32kHz Stereo Audio Post-Process');
  g.addGroup('1. 提取 H3 原生 32kHz 立体声与外挂 BGM', 30, 30, 420, 420, '#1e293b');
  const nLoadVid = g.addNode({
    type: 'LoadVideo',
    title: '加载 MiniMax H3 原始成片',
    pos: [50, 90],
    size: [360, 120],
    outputs: [{ name: 'VIDEO', type: 'VIDEO' }],
    widgets_values: ['MiniMax-H3_shot_00001_.mp4'],
  });
  const nLoadBgm = g.addNode({
    type: 'LoadAudio',
    title: '加载外挂配音 / BGM 轨',
    pos: [50, 260],
    size: [360, 110],
    outputs: [{ name: 'AUDIO', type: 'AUDIO' }],
    widgets_values: ['bgm_cinematic.mp3'],
  });

  g.addGroup('2. 音画分离 / 裁切 / 电平混音', 500, 30, 620, 460, '#27272a');
  const nGetComp = g.addNode({
    type: 'GetVideoComponents',
    pos: [520, 90],
    size: [260, 130],
    inputs: [{ name: 'video', type: 'VIDEO' }],
    outputs: [
      { name: 'images', type: 'IMAGE' },
      { name: 'audio', type: 'AUDIO' },
      { name: 'fps', type: 'FLOAT' },
      { name: 'bit_depth', type: 'COMBO' },
      { name: 'color_space', type: 'COMBO' },
    ],
  });
  const nTrim = g.addNode({
    type: 'TrimAudioDuration',
    title: '原生音轨裁切 (秒)',
    pos: [820, 90],
    size: [270, 110],
    inputs: [{ name: 'audio', type: 'AUDIO' }],
    outputs: [{ name: 'AUDIO', type: 'AUDIO' }],
    widgets_values: [0.0, 5.17],
  });
  const nVol = g.addNode({
    type: 'AudioAdjustVolume',
    title: 'BGM 避让音量 (-10 dB)',
    pos: [520, 280],
    size: [260, 90],
    inputs: [{ name: 'audio', type: 'AUDIO' }],
    outputs: [{ name: 'AUDIO', type: 'AUDIO' }],
    widgets_values: [-10],
  });
  const nMerge = g.addNode({
    type: 'AudioMerge',
    title: '原生人声/音效 + BGM 立体声混音',
    pos: [820, 260],
    size: [270, 110],
    inputs: [
      { name: 'audio1', type: 'AUDIO' },
      { name: 'audio2', type: 'AUDIO' },
    ],
    outputs: [{ name: 'AUDIO', type: 'AUDIO' }],
    widgets_values: ['add'],
  });

  g.addGroup('3. 导出独立无损音频 + 音画重封装', 1170, 30, 420, 460, '#1e3a2f');
  const nSaveAudio = g.addNode({
    type: 'SaveAudioAdvanced',
    title: '导出独立 32kHz FLAC 音频',
    pos: [1190, 90],
    size: [360, 110],
    inputs: [{ name: 'audio', type: 'AUDIO' }],
    outputs: [{ name: 'audio', type: 'AUDIO' }],
    widgets_values: ['LibTV-H3/audio_32khz_mix', 'flac'],
  });
  const nCreateVid = g.addNode({
    type: 'CreateVideo',
    pos: [1190, 230],
    size: [360, 100],
    inputs: [
      { name: 'images', type: 'IMAGE' },
      { name: 'audio', type: 'AUDIO' },
    ],
    outputs: [{ name: 'VIDEO', type: 'VIDEO' }],
    widgets_values: [24, 'auto', 'sRGB', 'none'],
  });
  const nSaveVid = g.addNode({
    type: 'SaveVideo',
    pos: [1190, 355],
    size: [360, 115],
    inputs: [{ name: 'video', type: 'VIDEO' }],
    outputs: [{ name: 'video', type: 'VIDEO' }],
    widgets_values: ['LibTV-H3/audio_remuxed_mp4', 'mp4', 'h264'],
  });

  g.connect(nLoadVid, 0, nGetComp, 'video');
  g.connect(nGetComp, 1, nTrim, 'audio');
  g.connect(nLoadBgm, 0, nVol, 'audio');
  g.connect(nTrim, 0, nMerge, 'audio1');
  g.connect(nVol, 0, nMerge, 'audio2');
  g.connect(nMerge, 0, nSaveAudio, 'audio');
  g.connect(nGetComp, 0, nCreateVid, 'images');
  g.connect(nMerge, 0, nCreateVid, 'audio');
  g.connect(nCreateVid, 0, nSaveVid, 'video');
  return g.build();
}

// 6. Local 3D Latent Upscale (544p -> 768p / 1080p Two-Stage Refinement)
function buildLatentUpscale() {
  const g = new ComfyGraphBuilder('MiniMax H3 2-Stage 3D Latent Upscale (544p -> 768p)');
  const { nModelOut, nClip, nVae, nAudioVae } = addBaseModels(g);
  g.addGroup('2. 一阶段低显存基线采样 (960x544)', 500, 20, 480, 420, '#27272a');
  const nCond = g.addNode({
    type: 'MiniMaxH3ImageToVideo',
    pos: [520, 80],
    size: [440, 320],
    inputs: [
      { name: 'clip', type: 'CLIP' },
      { name: 'vae', type: 'VAE' },
    ],
    outputs: [
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'LATENT', type: 'LATENT' },
    ],
    widgets_values: [
      'Ultra-detailed aerial tracking shot over mist-covered mountain temples at golden hour, dramatic volumetric sunbeams, crisp stone texture and fluttering red banners. Audio: mountain wind chimes, distant temple bell, soaring orchestral strings.',
      960,
      544,
      124,
    ],
  });
  g.connect(nClip, 0, nCond, 'clip');
  g.connect(nVae, 0, nCond, 'vae');

  // Stage 1 sampler
  g.addGroup('3. Stage-1 潜空间生成 (8步)', 1020, 20, 560, 450, '#1e293b');
  const nNoise1 = g.addNode({ type: 'RandomNoise', pos: [1040, 80], size: [220, 76], outputs: [{ name: 'NOISE', type: 'NOISE' }], widgets_values: [1024, 'randomize'] });
  const nGuider = g.addNode({ type: 'BasicGuider', pos: [1040, 180], size: [220, 70], inputs: [{ name: 'model', type: 'MODEL' }, { name: 'conditioning', type: 'CONDITIONING' }], outputs: [{ name: 'GUIDER', type: 'GUIDER' }] });
  const nSampler = g.addNode({ type: 'KSamplerSelect', pos: [1040, 276], size: [220, 64], outputs: [{ name: 'SAMPLER', type: 'SAMPLER' }], widgets_values: ['res_multistep'] });
  const nSched1 = g.addNode({ type: 'BasicScheduler', pos: [1040, 360], size: [220, 96], inputs: [{ name: 'model', type: 'MODEL' }], outputs: [{ name: 'SIGMAS', type: 'SIGMAS' }], widgets_values: ['simple', 8, 1.0] });
  const nSample1 = g.addNode({
    type: 'SamplerCustomAdvanced',
    title: 'Stage-1 Base Sampler',
    pos: [1300, 120],
    size: [260, 260],
    inputs: [
      { name: 'noise', type: 'NOISE' },
      { name: 'guider', type: 'GUIDER' },
      { name: 'sampler', type: 'SAMPLER' },
      { name: 'sigmas', type: 'SIGMAS' },
      { name: 'latent_image', type: 'LATENT' },
    ],
    outputs: [{ name: 'output', type: 'LATENT' }, { name: 'denoised_output', type: 'LATENT' }],
  });
  g.connect(nModelOut, 0, nGuider, 'model');
  g.connect(nCond, 0, nGuider, 'conditioning');
  g.connect(nModelOut, 0, nSched1, 'model');
  g.connect(nNoise1, 0, nSample1, 'noise');
  g.connect(nGuider, 0, nSample1, 'guider');
  g.connect(nSampler, 0, nSample1, 'sampler');
  g.connect(nSched1, 0, nSample1, 'sigmas');
  g.connect(nCond, 1, nSample1, 'latent_image');

  // Stage 2: Native 3D Latent Upscale (preserves 32kHz audio latent untouched!)
  g.addGroup('4. 原生 3D Latent 超分 (1344x768) + 细节精修', 1620, 20, 620, 480, '#2e1f3a');
  const nUpLoader = g.addNode({
    type: 'LatentUpscaleModelLoader',
    title: 'MiniMax H3 3D Latent Upscaler (FP16)',
    pos: [1640, 80],
    size: [300, 68],
    outputs: [{ name: 'LATENT_UPSCALE_MODEL', type: 'LATENT_UPSCALE_MODEL' }],
    widgets_values: ['minimax_h3_latent_upscaler_3d_fp16.safetensors'],
  });
  const nUp = g.addNode({
    type: 'MiniMaxH3LatentUpscaleWithModel',
    title: '3D 潜空间放大 (无损透传32kHz音频)',
    pos: [1640, 178],
    size: [300, 118],
    inputs: [
      { name: 'model', type: 'LATENT_UPSCALE_MODEL' },
      { name: 'samples', type: 'LATENT' },
    ],
    outputs: [{ name: 'LATENT', type: 'LATENT' }],
    widgets_values: [1344, 768],
  });
  const nSched2 = g.addNode({
    type: 'BasicScheduler',
    title: 'Stage-2 精修调度 (4步 denoise=0.35)',
    pos: [1640, 326],
    size: [300, 100],
    inputs: [{ name: 'model', type: 'MODEL' }],
    outputs: [{ name: 'SIGMAS', type: 'SIGMAS' }],
    widgets_values: ['simple', 4, 0.35],
  });
  const nSample2 = g.addNode({
    type: 'SamplerCustomAdvanced',
    title: 'Stage-2 HiRes Refine',
    pos: [1970, 120],
    size: [250, 260],
    inputs: [
      { name: 'noise', type: 'NOISE' },
      { name: 'guider', type: 'GUIDER' },
      { name: 'sampler', type: 'SAMPLER' },
      { name: 'sigmas', type: 'SIGMAS' },
      { name: 'latent_image', type: 'LATENT' },
    ],
    outputs: [{ name: 'output', type: 'LATENT' }, { name: 'denoised_output', type: 'LATENT' }],
  });
  g.connect(nUpLoader, 0, nUp, 'model');
  g.connect(nSample1, 0, nUp, 'samples');
  g.connect(nModelOut, 0, nSched2, 'model');
  g.connect(nNoise1, 0, nSample2, 'noise');
  g.connect(nGuider, 0, nSample2, 'guider');
  g.connect(nSampler, 0, nSample2, 'sampler');
  g.connect(nSched2, 0, nSample2, 'sigmas');
  g.connect(nUp, 0, nSample2, 'latent_image');

  // Decode & Save
  const nDecV = g.addNode({ type: 'VAEDecode', pos: [2280, 90], size: [210, 70], inputs: [{ name: 'samples', type: 'LATENT' }, { name: 'vae', type: 'VAE' }], outputs: [{ name: 'IMAGE', type: 'IMAGE' }] });
  const nDecA = g.addNode({ type: 'VAEDecodeAudio', pos: [2280, 210], size: [210, 70], inputs: [{ name: 'samples', type: 'LATENT' }, { name: 'vae', type: 'VAE' }], outputs: [{ name: 'AUDIO', type: 'AUDIO' }] });
  const nCreate = g.addNode({ type: 'CreateVideo', pos: [2530, 110], size: [240, 120], inputs: [{ name: 'images', type: 'IMAGE' }, { name: 'audio', type: 'AUDIO' }], outputs: [{ name: 'VIDEO', type: 'VIDEO' }], widgets_values: [24, 'auto', 'sRGB', 'none'] });
  const nSave = g.addNode({ type: 'SaveVideo', pos: [2530, 260], size: [280, 150], inputs: [{ name: 'video', type: 'VIDEO' }], outputs: [{ name: 'video', type: 'VIDEO' }], widgets_values: ['LibTV-H3/upscaled_768p', 'mp4', 'h264'] });

  g.connect(nSample2, 0, nDecV, 'samples');
  g.connect(nVae, 0, nDecV, 'vae');
  g.connect(nSample2, 0, nDecA, 'samples');
  g.connect(nAudioVae, 0, nDecA, 'vae');
  g.connect(nDecV, 0, nCreate, 'images');
  g.connect(nDecA, 0, nCreate, 'audio');
  g.connect(nCreate, 0, nSave, 'video');
  return g.build();
}

// 7. MiniMax H3 Native Image Generation (Character Anchor / Scene Keyframe)
function buildH3Image() {
  const g = new ComfyGraphBuilder('MiniMax H3 Image Native T2I / Ref Edit (ComfyUI v0.45+)');
  g.addGroup('1. MiniMax H3 Image 模型加载', 30, 30, 440, 420, '#1e293b');
  const nUnet = g.addNode({
    type: 'UNETLoader',
    title: 'MiniMax H3 Image INT8',
    pos: [50, 90],
    size: [400, 90],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets_values: ['MiniMax-H3\\minimax_h3_image_pruned_int8_convrot.safetensors', 'default'],
  });
  const nClip = g.addNode({
    type: 'CLIPLoader',
    title: 'Qwen3-VL 32B NVFP4',
    pos: [50, 210],
    size: [400, 100],
    outputs: [{ name: 'CLIP', type: 'CLIP' }],
    widgets_values: ['MiniMax-H3\\qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', 'minimax', 'default'],
  });
  const nVae = g.addNode({
    type: 'VAELoader',
    title: 'MiniMax H3 Image VAE (FP16)',
    pos: [50, 340],
    size: [400, 68],
    outputs: [{ name: 'VAE', type: 'VAE' }],
    widgets_values: ['MiniMax-H3\\minimax_h3_image_vae_fp16.safetensors'],
  });

  g.addGroup('2. 角色定妆照 / 场景锚点图生成', 510, 30, 480, 420, '#27272a');
  const nCond = g.addNode({
    type: 'MiniMaxH3ImageConditioning',
    title: 'MiniMax H3 Image Conditioning (1344x768)',
    pos: [530, 90],
    size: [440, 320],
    inputs: [
      { name: 'clip', type: 'CLIP' },
      { name: 'vae', type: 'VAE', shape: 7 },
    ],
    outputs: [
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'LATENT', type: 'LATENT' },
    ],
    widgets_values: [
      'Cinematic film still portrait of a young cyberpunk courier standing under neon rain in a moody alleyway, dark waterproof jacket with glowing cyan collar trim, sharp focus, 35mm anamorphic lens, rich film grain, dramatic teal-and-amber key lighting.',
      1344,
      768,
    ],
  });
  g.connect(nClip, 0, nCond, 'clip');
  g.connect(nVae, 0, nCond, 'vae');

  g.addGroup('3. 采样与输出保存', 1030, 30, 880, 440, '#1e3a2f');
  const nNoise = g.addNode({ type: 'RandomNoise', pos: [1050, 90], size: [220, 76], outputs: [{ name: 'NOISE', type: 'NOISE' }], widgets_values: [42, 'randomize'] });
  const nGuider = g.addNode({ type: 'BasicGuider', pos: [1050, 190], size: [220, 70], inputs: [{ name: 'model', type: 'MODEL' }, { name: 'conditioning', type: 'CONDITIONING' }], outputs: [{ name: 'GUIDER', type: 'GUIDER' }] });
  const nSampler = g.addNode({ type: 'KSamplerSelect', pos: [1050, 286], size: [220, 64], outputs: [{ name: 'SAMPLER', type: 'SAMPLER' }], widgets_values: ['euler'] });
  const nSched = g.addNode({ type: 'BasicScheduler', pos: [1050, 370], size: [220, 90], inputs: [{ name: 'model', type: 'MODEL' }], outputs: [{ name: 'SIGMAS', type: 'SIGMAS' }], widgets_values: ['simple', 20, 1.0] });
  const nSample = g.addNode({
    type: 'SamplerCustomAdvanced',
    pos: [1300, 110],
    size: [240, 260],
    inputs: [
      { name: 'noise', type: 'NOISE' },
      { name: 'guider', type: 'GUIDER' },
      { name: 'sampler', type: 'SAMPLER' },
      { name: 'sigmas', type: 'SIGMAS' },
      { name: 'latent_image', type: 'LATENT' },
    ],
    outputs: [{ name: 'output', type: 'LATENT' }, { name: 'denoised_output', type: 'LATENT' }],
  });
  const nDec = g.addNode({ type: 'VAEDecode', pos: [1580, 110], size: [200, 70], inputs: [{ name: 'samples', type: 'LATENT' }, { name: 'vae', type: 'VAE' }], outputs: [{ name: 'IMAGE', type: 'IMAGE' }] });
  const nSave = g.addNode({ type: 'SaveImage', pos: [1580, 220], size: [300, 220], inputs: [{ name: 'images', type: 'IMAGE' }], widgets_values: ['LibTV-H3/character_anchor'] });

  g.connect(nUnet, 0, nGuider, 'model');
  g.connect(nCond, 0, nGuider, 'conditioning');
  g.connect(nUnet, 0, nSched, 'model');
  g.connect(nNoise, 0, nSample, 'noise');
  g.connect(nGuider, 0, nSample, 'guider');
  g.connect(nSampler, 0, nSample, 'sampler');
  g.connect(nSched, 0, nSample, 'sigmas');
  g.connect(nCond, 1, nSample, 'latent_image');
  g.connect(nSample, 0, nDec, 'samples');
  g.connect(nVae, 0, nDec, 'vae');
  g.connect(nDec, 0, nSave, 'images');
  return g.build();
}

// 8. MiniMax H3 Fun ControlNet Union 2.0 (Pose / Depth / Canny Control)
function buildFunControlNet() {
  const g = new ComfyGraphBuilder('MiniMax H3 Fun ControlNet Union 2.0');
  const { nModelOut, nClip, nVae, nAudioVae } = addBaseModels(g);
  g.addGroup('2. Fun ControlNet Union 2.0 结构控制', 500, 20, 480, 720, '#3a2222');
  const nPatchLoader = g.addNode({
    type: 'ModelPatchLoader',
    title: 'Load Fun ControlNet Union 2.0',
    pos: [520, 80],
    size: [440, 74],
    outputs: [{ name: 'MODEL_PATCH', type: 'MODEL_PATCH' }],
    widgets_values: ['MiniMax-H3-Fun-Controlnet-Union-2.0_comfy.safetensors'],
  });
  const nCtrlVid = g.addNode({
    type: 'LoadVideo',
    title: '控制引导视频 (Depth/Canny/Pose)',
    pos: [520, 178],
    size: [440, 100],
    outputs: [{ name: 'VIDEO', type: 'VIDEO' }],
    widgets_values: ['control_pose_depth.mp4'],
  });
  const nCtrlComp = g.addNode({
    type: 'GetVideoComponents',
    pos: [520, 300],
    size: [210, 110],
    inputs: [{ name: 'video', type: 'VIDEO' }],
    outputs: [
      { name: 'images', type: 'IMAGE' },
      { name: 'audio', type: 'AUDIO' },
      { name: 'fps', type: 'FLOAT' },
      { name: 'bit_depth', type: 'COMBO' },
      { name: 'color_space', type: 'COMBO' },
    ],
  });
  const nApplyCtrl = g.addNode({
    type: 'MiniMaxH3FunControlNetApply',
    title: 'Apply MiniMax H3 Fun ControlNet',
    pos: [750, 290],
    size: [220, 150],
    inputs: [
      { name: 'model', type: 'MODEL' },
      { name: 'model_patch', type: 'MODEL_PATCH' },
      { name: 'vae', type: 'VAE' },
      { name: 'control_video', type: 'IMAGE', shape: 7 },
    ],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets_values: [0.85, 0.0, 0.9],
  });
  const nCond = g.addNode({
    type: 'MiniMaxH3ImageToVideo',
    pos: [520, 470],
    size: [440, 250],
    inputs: [
      { name: 'clip', type: 'CLIP' },
      { name: 'vae', type: 'VAE' },
    ],
    outputs: [
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'LATENT', type: 'LATENT' },
    ],
    widgets_values: [
      'Martial artist executing a crisp spinning kick inside a sunlit bamboo courtyard, dust motes illuminated in golden rays, cinema camera. Audio: whoosh of air, crisp cloth snap, rhythmic taiko drums.',
      960,
      544,
      124,
    ],
  });
  g.connect(nCtrlVid, 0, nCtrlComp, 'video');
  g.connect(nModelOut, 0, nApplyCtrl, 'model');
  g.connect(nPatchLoader, 0, nApplyCtrl, 'model_patch');
  g.connect(nVae, 0, nApplyCtrl, 'vae');
  g.connect(nCtrlComp, 0, nApplyCtrl, 'control_video');
  g.connect(nClip, 0, nCond, 'clip');
  g.connect(nVae, 0, nCond, 'vae');
  addSamplingAndOutput(g, { modelNode: nApplyCtrl, condNode: nCond, latentNode: nCond, videoVaeNode: nVae, audioVaeNode: nAudioVae, steps: 8, prefix: 'LibTV-H3/controlnet_shot', xBase: 1040 });
  return g.build();
}

// 9. MiniMax H3 Image I2I / Multi-Ref Edit (<Picture 1> + <Picture 2>)
function buildH3ImageEdit() {
  const g = new ComfyGraphBuilder('MiniMax H3 Image I2I / Multi-Ref Edit (ComfyUI v0.45+)');
  g.addGroup('1. MiniMax H3 Image 模型加载', 30, 30, 440, 420, '#1e293b');
  const nUnet = g.addNode({
    type: 'UNETLoader',
    title: 'MiniMax H3 Image INT8',
    pos: [50, 90],
    size: [400, 90],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets_values: ['MiniMax-H3\\minimax_h3_image_pruned_int8_convrot.safetensors', 'default'],
  });
  const nClip = g.addNode({
    type: 'CLIPLoader',
    title: 'Qwen3-VL 32B NVFP4',
    pos: [50, 210],
    size: [400, 100],
    outputs: [{ name: 'CLIP', type: 'CLIP' }],
    widgets_values: ['MiniMax-H3\\qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', 'minimax', 'default'],
  });
  const nVae = g.addNode({
    type: 'VAELoader',
    title: 'MiniMax H3 Image VAE (FP16)',
    pos: [50, 340],
    size: [400, 68],
    outputs: [{ name: 'VAE', type: 'VAE' }],
    widgets_values: ['MiniMax-H3\\minimax_h3_image_vae_fp16.safetensors'],
  });

  g.addGroup('2. 图生图 / 多图一致性编辑 (<Picture 1/2>)', 510, 30, 500, 620, '#27272a');
  const nImg1 = g.addNode({
    type: 'LoadImage',
    title: '<Picture 1> 主体参考图',
    pos: [530, 90],
    size: [220, 160],
    outputs: [{ name: 'IMAGE', type: 'IMAGE' }, { name: 'MASK', type: 'MASK' }],
    widgets_values: ['char_ref_1.png', 'image'],
  });
  const nImg2 = g.addNode({
    type: 'LoadImage',
    title: '<Picture 2> 场景/服装参考图',
    pos: [770, 90],
    size: [220, 160],
    outputs: [{ name: 'IMAGE', type: 'IMAGE' }, { name: 'MASK', type: 'MASK' }],
    widgets_values: ['scene_ref_2.png', 'image'],
  });
  const nCond = g.addNode({
    type: 'MiniMaxH3ImageConditioning',
    title: 'MiniMax H3 Image I2I Edit',
    pos: [530, 280],
    size: [460, 340],
    inputs: [
      { name: 'clip', type: 'CLIP' },
      { name: 'vae', type: 'VAE', shape: 7 },
      { name: 'images.image_1', type: 'IMAGE', shape: 7 },
      { name: 'images.image_2', type: 'IMAGE', shape: 7 },
    ],
    outputs: [
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'LATENT', type: 'LATENT' },
    ],
    widgets_values: [
      'Place the character from <Picture 1> into the rainy neon alley environment of <Picture 2>, keeping facial identity and hairstyle strictly consistent, 35mm anamorphic cinema still, dramatic teal-and-amber rim lighting.',
      1280,
      736,
    ],
  });
  g.connect(nClip, 0, nCond, 'clip');
  g.connect(nVae, 0, nCond, 'vae');
  g.connect(nImg1, 0, nCond, 'images.image_1');
  g.connect(nImg2, 0, nCond, 'images.image_2');

  g.addGroup('3. 采样与输出', 1050, 30, 880, 440, '#1e3a2f');
  const nNoise = g.addNode({ type: 'RandomNoise', pos: [1070, 90], size: [220, 76], outputs: [{ name: 'NOISE', type: 'NOISE' }], widgets_values: [42, 'randomize'] });
  const nGuider = g.addNode({ type: 'BasicGuider', pos: [1070, 190], size: [220, 70], inputs: [{ name: 'model', type: 'MODEL' }, { name: 'conditioning', type: 'CONDITIONING' }], outputs: [{ name: 'GUIDER', type: 'GUIDER' }] });
  const nSampler = g.addNode({ type: 'KSamplerSelect', pos: [1070, 286], size: [220, 64], outputs: [{ name: 'SAMPLER', type: 'SAMPLER' }], widgets_values: ['euler'] });
  const nSched = g.addNode({ type: 'BasicScheduler', pos: [1070, 370], size: [220, 90], inputs: [{ name: 'model', type: 'MODEL' }], outputs: [{ name: 'SIGMAS', type: 'SIGMAS' }], widgets_values: ['simple', 16, 1.0] });
  const nSample = g.addNode({
    type: 'SamplerCustomAdvanced',
    pos: [1320, 110],
    size: [240, 260],
    inputs: [
      { name: 'noise', type: 'NOISE' },
      { name: 'guider', type: 'GUIDER' },
      { name: 'sampler', type: 'SAMPLER' },
      { name: 'sigmas', type: 'SIGMAS' },
      { name: 'latent_image', type: 'LATENT' },
    ],
    outputs: [{ name: 'output', type: 'LATENT' }, { name: 'denoised_output', type: 'LATENT' }],
  });
  const nDec = g.addNode({ type: 'VAEDecode', pos: [1600, 110], size: [200, 70], inputs: [{ name: 'samples', type: 'LATENT' }, { name: 'vae', type: 'VAE' }], outputs: [{ name: 'IMAGE', type: 'IMAGE' }] });
  const nSave = g.addNode({ type: 'SaveImage', pos: [1600, 220], size: [300, 220], inputs: [{ name: 'images', type: 'IMAGE' }], widgets_values: ['LibTV-H3/h3_image_edit'] });

  g.connect(nUnet, 0, nGuider, 'model');
  g.connect(nCond, 0, nGuider, 'conditioning');
  g.connect(nUnet, 0, nSched, 'model');
  g.connect(nNoise, 0, nSample, 'noise');
  g.connect(nGuider, 0, nSample, 'guider');
  g.connect(nSampler, 0, nSample, 'sampler');
  g.connect(nSched, 0, nSample, 'sigmas');
  g.connect(nCond, 1, nSample, 'latent_image');
  g.connect(nSample, 0, nDec, 'samples');
  g.connect(nVae, 0, nDec, 'vae');
  g.connect(nDec, 0, nSave, 'images');
  return g.build();
}

// 10. MOSS-Image SFT INT8 / BF16 Native T2I (RTX 4080S 16GB Verified)
function buildMossImageT2I() {
  const g = new ComfyGraphBuilder('MOSS-Image SFT INT8 Native T2I (Qwen3.5-9B + Flux2 VAE)');
  g.addGroup('1. MOSS-Image 模型加载 (超低显存 ~8.8GB)', 30, 30, 440, 560, '#1e293b');
  const nUnet = g.addNode({
    type: 'UNETLoader',
    title: 'MOSS-Image SFT INT8 ConvRot (5.04GB)',
    pos: [50, 90],
    size: [400, 86],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets_values: ['moss_image_sft_int8_convrot.safetensors', 'default'],
  });
  const nShift = g.addNode({
    type: 'ModelSamplingSD3',
    title: 'ModelSamplingSD3 (Shift 5.0)',
    pos: [50, 200],
    size: [400, 74],
    inputs: [{ name: 'model', type: 'MODEL' }],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets_values: [5.0],
  });
  const nSlg = g.addNode({
    type: 'SkipLayerGuidanceDiTSimple',
    title: 'SLG Single Layer 22',
    pos: [50, 298],
    size: [400, 108],
    inputs: [{ name: 'model', type: 'MODEL' }],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets_values: ['', '22', 0.0, 1.0],
  });
  const nClip = g.addNode({
    type: 'CLIPLoader',
    title: 'Qwen3.5-9B W4A8 GPTQ (moss_image)',
    pos: [50, 428],
    size: [400, 90],
    outputs: [{ name: 'CLIP', type: 'CLIP' }],
    widgets_values: ['qwen3.5_9b_w4a8_gptq.safetensors', 'moss_image', 'default'],
  });
  const nVae = g.addNode({
    type: 'VAELoader',
    title: 'Flux2 VAE (0.31GB)',
    pos: [50, 530],
    size: [400, 56],
    outputs: [{ name: 'VAE', type: 'VAE' }],
    widgets_values: ['flux2-vae.safetensors'],
  });
  g.connect(nUnet, 0, nShift, 'model');
  g.connect(nShift, 0, nSlg, 'model');

  g.addGroup('2. 中文/双语提示词与 Flux2 潜空间', 510, 30, 450, 500, '#27272a');
  const nPos = g.addNode({
    type: 'CLIPTextEncode',
    title: '正向提示词 (原生高精中文理解)',
    pos: [530, 90],
    size: [410, 170],
    inputs: [{ name: 'clip', type: 'CLIP' }],
    outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING' }],
    widgets_values: ['电影实拍剧照，雨夜霓虹下的东亚赛博信使半身定妆照，黑色短发配银灰挑染，身穿防雨机能风衣与发光青色立领，35mm变形镜头浅景深，皮肤与面料质感极其细腻。'],
  });
  const nNeg = g.addNode({
    type: 'CLIPTextEncode',
    title: '负向提示词',
    pos: [530, 286],
    size: [410, 100],
    inputs: [{ name: 'clip', type: 'CLIP' }],
    outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING' }],
    widgets_values: ['模糊，低清，错别字，畸变，水印'],
  });
  const nLatent = g.addNode({
    type: 'EmptyFlux2LatentImage',
    title: 'Empty Flux2 Latent (1280x736)',
    pos: [530, 410],
    size: [410, 100],
    outputs: [{ name: 'LATENT', type: 'LATENT' }],
    widgets_values: [1280, 736, 1],
  });
  g.connect(nClip, 0, nPos, 'clip');
  g.connect(nClip, 0, nNeg, 'clip');

  g.addGroup('3. 采样与输出保存', 1000, 30, 620, 460, '#1e3a2f');
  const nSample = g.addNode({
    type: 'KSampler',
    title: 'KSampler (euler / sgm_uniform / CFG 3.0)',
    pos: [1020, 90],
    size: [300, 280],
    inputs: [
      { name: 'model', type: 'MODEL' },
      { name: 'positive', type: 'CONDITIONING' },
      { name: 'negative', type: 'CONDITIONING' },
      { name: 'latent_image', type: 'LATENT' },
    ],
    outputs: [{ name: 'LATENT', type: 'LATENT' }],
    widgets_values: [42, 'randomize', 24, 3.0, 'euler', 'sgm_uniform', 1.0],
  });
  const nDec = g.addNode({
    type: 'VAEDecode',
    pos: [1360, 90],
    size: [220, 70],
    inputs: [{ name: 'samples', type: 'LATENT' }, { name: 'vae', type: 'VAE' }],
    outputs: [{ name: 'IMAGE', type: 'IMAGE' }],
  });
  const nSave = g.addNode({
    type: 'SaveImage',
    pos: [1360, 195],
    size: [240, 220],
    inputs: [{ name: 'images', type: 'IMAGE' }],
    widgets_values: ['LibTV-H3/moss_t2i'],
  });
  g.connect(nSlg, 0, nSample, 'model');
  g.connect(nPos, 0, nSample, 'positive');
  g.connect(nNeg, 0, nSample, 'negative');
  g.connect(nLatent, 0, nSample, 'latent_image');
  g.connect(nSample, 0, nDec, 'samples');
  g.connect(nVae, 0, nDec, 'vae');
  g.connect(nDec, 0, nSave, 'images');
  return g.build();
}

const workflows = [
  ['01_minimax_h3_t2v_turbo8_4080s.json', buildT2V()],
  ['02_minimax_h3_i2v_4080s.json', buildI2V()],
  ['03_minimax_h3_flf2v_4080s.json', buildFLF2V()],
  ['04_minimax_h3_ref2va_multi_char_4080s.json', buildRef2VA()],
  ['05_minimax_h3_audio_32khz_process.json', buildAudioProcess()],
  ['06_minimax_h3_latent_upscale_3d_4080s.json', buildLatentUpscale()],
  ['07_minimax_h3_image_t2i_edit_4080s.json', buildH3Image()],
  ['08_minimax_h3_fun_controlnet_union.json', buildFunControlNet()],
  ['09_minimax_h3_image_i2i_edit_4080s.json', buildH3ImageEdit()],
  ['10_moss_image_t2i_sft_int8_4080s.json', buildMossImageT2I()],
];

for (const [name, data] of workflows) {
  const outPath = path.join(__dirname, name);
  fs.writeFileSync(outPath, JSON.stringify(data, null, 2), 'utf8');
  console.log(`[OK] Generated & validated ${name} (${data.nodes.length} nodes, ${data.links.length} links)`);
}
