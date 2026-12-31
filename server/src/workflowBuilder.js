/**
 * Compiles Qiyu Studio node settings into exact, validated ComfyUI official API prompt graphs.
 * Supports:
 *   - MiniMax H3 Video (T2V / I2V / FLF2V / Ref2VA / 3D Latent Upscale / 32kHz Stereo)
 *   - Official 5 Image Engines:
 *       1) MOSS-Image SFT (INT8 / BF16, T2I & I2I)
 *       2) MiniMax H3 Image (INT8, T2I & Multi-Ref I2I <Picture 1..N>)
 *       3) Qwen-Image (2512 / FP8, Official ComfyUI AuraFlow 3.1)
 *       4) Z-Image (Turbo 8-step & Base, Official ComfyUI Lumina2 + Qwen3-4B)
 *       5) Anima (Base v1.0, Official ComfyUI Qwen3-0.6B + Qwen VAE)
 *   - SeedVR2 3B INT8 & Kandinsky SR 2.0 Super-Resolution
 */

export function alignMiniMaxFrames(seconds) {
  return alignH3Frames(Math.max(1, Math.min(15, Number(seconds || 5))));
}

export function alignH3Frames(clamped) {
  const raw = Math.round(clamped * 24);
  const k = Math.max(1, Math.round((raw - 5) / 17));
  return k * 17 + 5;
}

export function resolveDimensions(aspect = '16:9', resolutionTier = '544P') {
  const presets = {
    '384P': { '16:9': [672, 384], '9:16': [384, 672], '1:1': [512, 512], '21:9': [768, 320], Auto: [672, 384] },
    '480P': { '16:9': [864, 480], '9:16': [480, 864], '1:1': [640, 640], '21:9': [960, 416], Auto: [864, 480] },
    '544P': { '16:9': [960, 544], '9:16': [544, 960], '1:1': [736, 736], '21:9': [1088, 480], Auto: [960, 544] },
    '768P': { '16:9': [1344, 768], '9:16': [768, 1344], '1:1': [960, 960], '21:9': [1344, 576], Auto: [1344, 768] },
    '1080P': { '16:9': [1920, 1088], '9:16': [1088, 1920], '1:1': [1440, 1440], '21:9': [1920, 832], Auto: [1920, 1088] },
    '1K': { '16:9': [1280, 736], '9:16': [736, 1280], '1:1': [1024, 1024], '21:9': [1408, 608], Auto: [1280, 736] },
    '2K': { '16:9': [1920, 1088], '9:16': [1088, 1920], '1:1': [1536, 1536], '21:9': [2048, 896], Auto: [1920, 1088] },
    '4K': { '16:9': [3840, 2160], '9:16': [2160, 3840], '1:1': [3072, 3072], '21:9': [4096, 1728], Auto: [3840, 2160] },
  };
  const tier = presets[resolutionTier] || presets['544P'];
  return tier[aspect] || tier['16:9'];
}

export function estimateVramGB({ kind, modelPreset = '', resolution='544P', resolutionTier = resolution, duration = 5, mode = 't2v', latentUpscale = false }) {
  if (mode === 'upscale_seedvr2') return kind === 'video' ? 10.2 : 6.8;
  if (mode === 'upscale_kandinsky') return kind === 'video' ? 10.5 : 7.2;
  if (mode === 'upscale_relayvsr') return 9.4;
  if (kind === 'image') {
    if (modelPreset === 'moss-sft-int8') return resolutionTier === '4K' ? 16.8 : resolutionTier === '2K' ? 10.6 : 8.8;
    if (modelPreset === 'moss-sft-bf16' || modelPreset === 'moss-sft-bf16-hq') return resolutionTier === '4K' ? 21.4 : resolutionTier === '2K' ? 14.2 : 12.6;
    if (modelPreset === 'qwen-image') return resolutionTier === '4K' ? 22.0 : resolutionTier === '2K' ? 16.5 : 13.8;
    if (modelPreset === 'z-image') return resolutionTier === '4K' ? 18.8 : resolutionTier === '2K' ? 13.6 : 10.4;
    if (modelPreset === 'anima') return resolutionTier === '4K' ? 14.5 : resolutionTier === '2K' ? 9.2 : 6.8;
    return resolutionTier === '4K' ? 21.8 : resolutionTier === '2K' ? 14.2 : 11.8;
  }
  let base = 11.4;
  if (resolutionTier === '384P') base = 10.6;
  else if (resolutionTier === '480P') base = 12.1;
  else if (resolutionTier === '544P') base = 13.0;
  else if (resolutionTier === '768P') base = 14.9;
  else if (resolutionTier === '1080P') base = 21.5;
  if (modelPreset === 'h3-cinema-pro' || modelPreset === 'h3-fl2va-quality20') base += 0.4;
  if (duration >= 10) base += 0.7;
  if (mode === 'ref2va') base += 0.4;
  if (latentUpscale) base += 0.6;
  return Number((resolutionTier === '1080P' ? Math.min(28.0, base) : Math.min(15.6, base)).toFixed(1));
}

function pathBase(p = '') {
  return String(p).replace(/\\/g, '/').split('/').pop() || '';
}

function normalizeExtraLoras(extraLoras = []) {
  if (!Array.isArray(extraLoras)) return [];
  return extraLoras
    .filter((l) => l && l.name && String(l.name).trim() && l.enabled !== false && Number(l.strength ?? 0.85) > 0)
    .map((l) => ({
      name: String(l.name).trim(),
      strength: Math.max(0, Math.min(2.0, Number(l.strength ?? 0.85))),
      triggerWord: String(l.triggerWord || '').trim(),
    }));
}

function mergeLoraTriggers(basePrompt = '', extraLoras = []) {
  const triggers = extraLoras
    .map((l) => l.triggerWord)
    .filter(Boolean)
    .filter((tw) => !basePrompt.toLowerCase().includes(tw.toLowerCase()));
  if (!triggers.length) return basePrompt;
  return `${triggers.join(', ')}, ${basePrompt}`.trim();
}

function applyExtraLorasToGraph(graph, startModelRef, extraLoras, availableLoras, startNodeId = 60, skipExistingFiles = []) {
  let modelRef = startModelRef;
  let nid = startNodeId;
  const appliedLoras = [];
  const skipBases = new Set(skipExistingFiles.map((f) => pathBase(f).toLowerCase()));

  for (const item of extraLoras) {
    const resolved = pickModelFilename(availableLoras, item.name, item.name);
    if (!resolved) continue;
    const baseLow = pathBase(resolved).toLowerCase();
    if (skipBases.has(baseLow)) continue;
    skipBases.add(baseLow);
    const idStr = String(nid++);
    graph[idStr] = {
      class_type: 'LoraLoaderModelOnly',
      inputs: {
        model: modelRef,
        lora_name: resolved,
        strength_model: item.strength,
      },
    };
    modelRef = [idStr, 0];
    appliedLoras.push({ name: resolved, strength: item.strength, triggerWord: item.triggerWord || '' });
  }
  return { modelRef, appliedLoras };
}

function pickModelFilename(availableList, preferred, fallback) {
  if (!Array.isArray(availableList) || availableList.length === 0) return preferred || fallback;
  if (preferred && availableList.includes(preferred)) return preferred;
  const prefNorm = String(preferred || '').replace(/\\/g, '/').toLowerCase();
  const exactNorm = availableList.find((item) => String(item).replace(/\\/g, '/').toLowerCase() === prefNorm);
  if (exactNorm) return exactNorm;

  const base = pathBase(preferred || fallback);
  const found = availableList.find((item) => pathBase(item).toLowerCase() === base.toLowerCase());
  if (found) return found;

  const fallbackBase = pathBase(fallback || '');
  const foundFallback = fallbackBase
    ? availableList.find((item) => pathBase(item).toLowerCase() === fallbackBase.toLowerCase())
    : null;
  if (foundFallback) return foundFallback;

  // Strict step-variant guard: never let 8step match 4step or x2 match x4!
  const stem = base.toLowerCase().replace(/\.safetensors$/, '');
  const mustTokens = ['8step', '4step', 'ref2v', 'fl2v', 'int8', 'bf16', 'x2', 'x4'].filter((t) => stem.includes(t));
  const tokens = stem.split(/[_-]+/).filter((t) => t.length >= 2);
  const scored = availableList
    .map((item) => {
      const low = pathBase(item).toLowerCase();
      if (mustTokens.some((mt) => !low.includes(mt))) return { item, hits: -1 };
      const hits = tokens.filter((t) => low.includes(t)).length;
      return { item, hits };
    })
    .filter((x) => x.hits >= Math.max(2, Math.ceil(tokens.length * 0.5)))
    .sort((a, b) => b.hits - a.hits);
  return scored[0]?.item || preferred || fallback;
}

export function buildSeedVR2ImageUpscalePrompt(params, availableModels = {}) {
  const {
    sourceComfyName,
    upscaleScale = 2,
    seed = Math.floor(Math.random() * 1e9),
    colorCorrection = 'none',
    filenamePrefix = 'LibTV-H3/seedvr2_image',
  } = params;
  if (!sourceComfyName) throw new Error('SeedVR2 图片放大需要先上传或连接一张源图片');
  const scale = Number(upscaleScale) === 4 ? 4 : 2;
  const unetFile = pickModelFilename(availableModels.unets, 'seedvr2_3b_int8_convrot.safetensors', 'MiniMax-H3\\seedvr2_3b_int8_convrot.safetensors');
  const vaeFile = pickModelFilename(availableModels.vaes, 'seedvr2_ema_vae_fp16.safetensors', 'MiniMax-H3\\seedvr2_ema_vae_fp16.safetensors');

  const graph = {
    '1': { class_type: 'LoadImage', inputs: { image: sourceComfyName } },
    '2': { class_type: 'ImageScaleBy', inputs: { image: ['1', 0], upscale_method: 'lanczos', scale_by: scale } },
    '3': { class_type: 'SeedVR2Preprocess', inputs: { resized_images: ['2', 0] } },
    '4': { class_type: 'UNETLoader', inputs: { unet_name: unetFile, weight_dtype: 'default' } },
    '5': { class_type: 'VAELoader', inputs: { vae_name: vaeFile } },
    '6': { class_type: 'VAEEncodeTiled', inputs: { pixels: ['3', 0], vae: ['5', 0], tile_size: 512, overlap: 128, temporal_size: 4096, temporal_overlap: 8 } },
    '7': { class_type: 'SeedVR2Conditioning', inputs: { model: ['4', 0], vae_conditioning: ['6', 0] } },
    '8': {
      class_type: 'KSampler',
      inputs: {
        model: ['4', 0],
        positive: ['7', 0],
        negative: ['7', 1],
        latent_image: ['6', 0],
        seed: Number(seed),
        steps: 1,
        cfg: 1.0,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: 1.0,
      },
    },
    '9': { class_type: 'VAEDecodeTiled', inputs: { samples: ['8', 0], vae: ['5', 0], tile_size: 512, overlap: 128, temporal_size: 4096, temporal_overlap: 8 } },
    '10': { class_type: 'SeedVR2PostProcessing', inputs: { images: ['9', 0], original_resized_images: ['2', 0], color_correction_method: colorCorrection } },
    '11': { class_type: 'SaveImage', inputs: { images: ['10', 0], filename_prefix: filenamePrefix } },
  };
  return {
    prompt: graph,
    meta: { width: `${scale}x`, height: 'SeedVR2', steps: 1, unetFile, engine: 'SeedVR2-3B-INT8', mode: 'upscale_seedvr2' },
  };
}

export function buildSeedVR2VideoUpscalePrompt(params, availableModels = {}) {
  const {
    sourceComfyName,
    upscaleScale = 2,
    seed = Math.floor(Math.random() * 1e9),
    colorCorrection = 'none',
    filenamePrefix = 'LibTV-H3/seedvr2_video',
  } = params;
  if (!sourceComfyName) throw new Error('SeedVR2 视频放大需要先上传或连接一个源视频');
  const scale = Number(upscaleScale) === 4 ? 4 : 2;
  const unetFile = pickModelFilename(availableModels.unets, 'seedvr2_3b_int8_convrot.safetensors', 'MiniMax-H3\\seedvr2_3b_int8_convrot.safetensors');
  const vaeFile = pickModelFilename(availableModels.vaes, 'seedvr2_ema_vae_fp16.safetensors', 'MiniMax-H3\\seedvr2_ema_vae_fp16.safetensors');

  const graph = {
    '1': { class_type: 'LoadVideo', inputs: { file: sourceComfyName } },
    '2': { class_type: 'GetVideoComponents', inputs: { video: ['1', 0] } },
    '3': { class_type: 'ImageScaleBy', inputs: { image: ['2', 0], upscale_method: 'lanczos', scale_by: scale } },
    '4': { class_type: 'SeedVR2Preprocess', inputs: { resized_images: ['3', 0] } },
    '5': { class_type: 'UNETLoader', inputs: { unet_name: unetFile, weight_dtype: 'default' } },
    '6': { class_type: 'VAELoader', inputs: { vae_name: vaeFile } },
    '7': { class_type: 'VAEEncodeTiled', inputs: { pixels: ['4', 0], vae: ['6', 0], tile_size: 512, overlap: 128, temporal_size: 64, temporal_overlap: 8 } },
    '8': { class_type: 'SeedVR2Conditioning', inputs: { model: ['5', 0], vae_conditioning: ['7', 0] } },
    '9': {
      class_type: 'KSampler',
      inputs: {
        model: ['5', 0],
        positive: ['8', 0],
        negative: ['8', 1],
        latent_image: ['7', 0],
        seed: Number(seed),
        steps: 1,
        cfg: 1.0,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: 1.0,
      },
    },
    '10': { class_type: 'VAEDecodeTiled', inputs: { samples: ['9', 0], vae: ['6', 0], tile_size: 512, overlap: 128, temporal_size: 64, temporal_overlap: 8 } },
    '11': { class_type: 'SeedVR2PostProcessing', inputs: { images: ['10', 0], original_resized_images: ['3', 0], color_correction_method: colorCorrection } },
    '12': { class_type: 'CreateVideo', inputs: { images: ['11', 0], audio: ['2', 1], fps: ['2', 2] } },
    '13': { class_type: 'SaveVideo', inputs: { video: ['12', 0], filename_prefix: filenamePrefix, format: 'mp4', codec: 'h264' } },
  };
  return {
    prompt: graph,
    meta: { width: `${scale}x`, height: 'SeedVR2', steps: 1, fps: 24, unetFile, engine: 'SeedVR2-3B-INT8-Video', mode: 'upscale_seedvr2' },
  };
}

export function buildKandinskyImageSRPrompt(params, availableModels = {}) {
  const {
    sourceComfyName,
    upscaleScale = 2,
    creativity = 4,
    kernels = 'fast',
    filenamePrefix = 'LibTV-H3/kandinsky_image_sr',
  } = params;
  if (!sourceComfyName) throw new Error('Kandinsky ImageSR 2.0 放大需要先上传或连接一张源图片');
  const scaleStr = Number(upscaleScale) === 4 ? '4x' : '2x';
  const modelFile = pickModelFilename(
    availableModels.kandinskyImageModels?.length ? availableModels.kandinskyImageModels : availableModels.unets,
    'kandinsky-sr\\kandinsky_image_sr_2.0_int8_convrot.safetensors',
    'kandinsky_image_sr_2.0_int8_convrot.safetensors'
  );
  const vaeFile = pickModelFilename(availableModels.vaes, 'ae.safetensors', 'ae.safetensors');

  const graph = {
    '1': { class_type: 'KandinskyImageSRLoader', inputs: { model: modelFile } },
    '2': { class_type: 'VAELoader', inputs: { vae_name: vaeFile } },
    '3': { class_type: 'LoadImage', inputs: { image: sourceComfyName } },
    '4': {
      class_type: 'KandinskyImageSRUpscale',
      inputs: {
        model: ['1', 0],
        vae: ['2', 0],
        image: ['3', 0],
        scale: scaleStr,
        creativity: Math.max(0, Math.min(8, Number(creativity ?? 4))),
        tile_batch_size: 1,
        kernels,
      },
    },
    '5': { class_type: 'SaveImage', inputs: { images: ['4', 0], filename_prefix: filenamePrefix } },
  };
  return {
    prompt: graph,
    meta: { width: scaleStr, height: 'KandinskySR', steps: 1, unetFile: modelFile, engine: 'Kandinsky-ImageSR-2.0-INT8', mode: 'upscale_kandinsky' },
  };
}

export function buildKandinskyVideoSRPrompt(params, availableModels = {}) {
  const {
    sourceComfyName,
    upscaleScale = 2,
    seed = 42,
    stitch = 'latent',
    kernels = 'fast',
    filenamePrefix = 'LibTV-H3/kandinsky_video_sr',
  } = params;
  if (!sourceComfyName) throw new Error('Kandinsky VSR 2.0 视频放大需要先上传或连接一个源视频');
  const scaleStr = Number(upscaleScale) === 4 ? '4x' : Number(upscaleScale) === 2.25 ? '2.25x' : '2x';
  const ditFile = pickModelFilename(
    availableModels.kandinskyVideoDits?.length ? availableModels.kandinskyVideoDits : availableModels.unets,
    'kandinsky-sr\\kandinsky6_vsr_2.0_distilled2steps_int8_convrot.safetensors',
    'kandinsky6_vsr_2.0_distilled2steps_int8_convrot.safetensors'
  );
  const kvaeFile = pickModelFilename(
    availableModels.kandinskyKvaes?.length ? availableModels.kandinskyKvaes : availableModels.vaes,
    'kandinsky-sr\\kandinsky_kvae_3d_2.0_t4s16_bf16.safetensors',
    'kandinsky_kvae_3d_2.0_t4s16_bf16.safetensors'
  );
  const upX2 = pickModelFilename(
    availableModels.kandinskyUpscalersX2?.length ? availableModels.kandinskyUpscalersX2 : availableModels.latentUpscalers,
    'kandinsky-sr\\kandinsky6_sr_latent_upscaler_x2_bf16.safetensors',
    'kandinsky6_sr_latent_upscaler_x2_bf16.safetensors'
  );
  const upX4 = pickModelFilename(
    availableModels.kandinskyUpscalersX4?.length ? availableModels.kandinskyUpscalersX4 : availableModels.latentUpscalers,
    'kandinsky-sr\\kandinsky6_sr_latent_upscaler_x4_bf16.safetensors',
    'kandinsky6_sr_latent_upscaler_x4_bf16.safetensors'
  );

  const graph = {
    '1': { class_type: 'LoadVideo', inputs: { file: sourceComfyName } },
    '2': {
      class_type: 'KandinskyVideoSRLoader',
      inputs: { dit: ditFile, kvae: kvaeFile, upscaler_x2: upX2, upscaler_x4: upX4, second_gpu: 'none' },
    },
    '3': {
      class_type: 'KandinskyVideoSRUpscale',
      inputs: {
        models: ['2', 0],
        video: ['1', 0],
        scale: scaleStr,
        seed: Number(seed),
        overlap: 0.2,
        encoder: 'auto',
        fps: 24.0,
        kernels,
        window_frames: 121,
        stitch,
      },
    },
    '4': { class_type: 'SaveVideo', inputs: { video: ['3', 0], filename_prefix: filenamePrefix, format: 'mp4', codec: 'h264' } },
  };
  return {
    prompt: graph,
    meta: { width: scaleStr, height: 'KandinskyVSR', steps: 2, fps: 24, unetFile: ditFile, engine: 'Kandinsky-VSR-2.0-INT8', mode: 'upscale_kandinsky' },
  };
}

export function buildRelayVSRVideoUpscalePrompt(params, availableModels = {}) {
  const {
    sourceComfyName,
    seed = 42,
    filenamePrefix = 'LibTV-H3/relayvsr_2x',
  } = params;
  if (!sourceComfyName) throw new Error('RelayVSR 2× 超分需要先上传或连接一个源视频');
  const unetFile = pickModelFilename(availableModels.unets, 'relayvsr_x2_lightx2v_int8_convrot.safetensors', 'relayvsr_x2_lightx2v_int8_convrot.safetensors');
  const vaeFile = pickModelFilename(availableModels.vaes, 'relayvsr_flash_vae_x2_fp32.safetensors', 'relayvsr_flash_vae_x2_fp32.safetensors');

  const graph = {
    '1': { class_type: 'LoadVideo', inputs: { file: sourceComfyName } },
    '2': { class_type: 'GetVideoComponents', inputs: { video: ['1', 0] } },
    '3': { class_type: 'UNETLoader', inputs: { unet_name: unetFile, weight_dtype: 'default' } },
    '4': { class_type: 'VAELoader', inputs: { vae_name: vaeFile } },
    '5': { class_type: 'RelayVSRConditioning', inputs: { model: ['3', 0], images: ['2', 0] } },
    '6': { class_type: 'RandomNoise', inputs: { noise_seed: Number(seed) } },
    '7': { class_type: 'BasicGuider', inputs: { model: ['3', 0], conditioning: ['5', 0] } },
    '8': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    '9': { class_type: 'ManualSigmas', inputs: { sigmas: '1.0, 0.0' } },
    '10': {
      class_type: 'SamplerCustomAdvanced',
      inputs: {
        noise: ['6', 0],
        guider: ['7', 0],
        sampler: ['8', 0],
        sigmas: ['9', 0],
        latent_image: ['5', 1],
      },
    },
    '11': { class_type: 'VSRDecode', inputs: { vae: ['4', 0], samples: ['10', 0], images: ['2', 0], detail: 1.0 } },
    '12': { class_type: 'CreateVideo', inputs: { images: ['11', 0], audio: ['2', 1], fps: ['2', 2] } },
    '13': {
      class_type: 'SaveVideo',
      inputs: {
        video: ['12', 0],
        filename_prefix: filenamePrefix,
        format: 'mp4',
        'format.codec': 'h264',
        'format.codec.encoding': 're-encode',
        'format.codec.encoding.crf': 18.0,
        codec: 'auto',
      },
    },
  };
  return {
    prompt: graph,
    meta: { width: '2x', height: 'RelayVSR', steps: 1, fps: 24, unetFile, engine: 'RelayVSR-2x-INT8', mode: 'upscale_relayvsr' },
  };
}

export function buildVideoApiPrompt(params, availableModels = {}) {
  if (params.mode === 'upscale_seedvr2') {
    return buildSeedVR2VideoUpscalePrompt(params, availableModels);
  }
  if (params.mode === 'upscale_kandinsky') {
    return buildKandinskyVideoSRPrompt(params, availableModels);
  }
  if (params.mode === 'upscale_relayvsr') {
    return buildRelayVSRVideoUpscalePrompt(params, availableModels);
  }

  const {
    prompt = 'Cinematic film shot with natural lighting and subtle ambient stereo audio.',
    mode = 't2v', // t2v | i2v | flf2v | ref2va
    modelPreset = 'h3-fl2va-turbo8',
    aspect = '16:9',
    resolution = '544P',
    duration = 5,
    seed = Math.floor(Math.random() * 1e9),
    steps,
    loraName,
    loraStrength = 1.0,
    shiftVideo = 12.0,
    shiftAudio = 3.0,
    nativeAudio = true,
    latentUpscale = false,
    upscaleTarget = '768P',
    firstFrameComfyName = null,
    lastFrameComfyName = null,
    refImageComfyNames = [],
    refAudioComfyName = null,
    controlImageComfyName = null,
    controlStrength = 0.85,
    extraLoras = [],
    filenamePrefix = 'LibTV-H3/canvas_shot',
  } = params;

  const normalizedExtraLoras = normalizeExtraLoras(extraLoras);
  const promptWithTriggers = mergeLoraTriggers(prompt, normalizedExtraLoras);

  const [width, height] = resolveDimensions(aspect, resolution);
  const guide=params.h3ContextComfyName;
  if(guide&&(!modelPreset.startsWith('h3-')||!['ref2va','t2v'].includes(mode)||!(duration>=1&&duration<=14)))
    throw Error('H3 片段续接适用于本地 H3 多图参考或文生视频，每段 1–14 秒');
  // Native H3 latents use a 17*k+5 frame grid. Round up before cropping the guide.
  const outputFrames=guide?Math.round(duration*24):alignMiniMaxFrames(duration);
  const length=guide?Math.ceil((outputFrames+22-5)/17)*17+5:outputFrames;

  const autoPromotedRef = (mode === 'i2v' || mode === 't2v') && refImageComfyNames.length >= 2;
  const isRef = mode === 'ref2va' || modelPreset.includes('ref2va') || modelPreset === 'h3-singularity' || autoPromotedRef;

  const isCinemaPro = modelPreset === 'h3-cinema-pro';
  const isPureFull20 = isCinemaPro || modelPreset.includes('quality20') || modelPreset === 'h3-singularity';

  // Official ComfyUI Pika H3 Flex pipeline requires:
  //   1. Stock base minimax_h3_ref2va / minimax_h3_fl2va (NEVER stacked on Singularity v2!)
  //   2. pika_h3_flex_ref2va_v1_bf16 / pika_h3_flex_fl2va_v1_bf16 @ strength 1.0
  //   3. KSamplerSelect("lcm") + ManualSigmas("1.0, 0.972973, 0.923077, 0.8, 0.571429, 0.333333, 0.0") (6 steps)
  //   4. NO MiniMaxH3SigmaShift (model passes directly to BasicGuider)
  const wiredPikaFlex = normalizedExtraLoras.some((l) => /pika_h3_flex/i.test(l.name));
  const explicitPikaLora = Boolean(loraName && /pika_h3_flex/i.test(loraName));
  const isPikaFlexPreset = modelPreset === 'h3-singularity-pika' || modelPreset === 'h3-pika-flex';
  const usePikaFlex = (isPikaFlexPreset || wiredPikaFlex || explicitPikaLora) && !isPureFull20;

  // Full 20-step non-distilled mode disables Turbo acceleration LoRAs for true theatrical physics & clarity
  const useTurbo = !isPureFull20;
  const resolvedSteps = usePikaFlex
    ? 6
    : isPureFull20
      ? Number(steps) && Number(steps) >= 12 ? Number(steps) : 20
      : Number(steps) ||
        (modelPreset.includes('turbo4') || isRef ? 4 : 8);

  const preferredUnet = usePikaFlex || isCinemaPro || modelPreset.includes('quality20')
    ? isRef
      ? 'MiniMax-H3\\minimax_h3_ref2va_pruned_int8_convrot.safetensors'
      : 'MiniMax-H3\\minimax_h3_fl2va_pruned_int8_convrot.safetensors'
    : modelPreset === 'h3-hybrid'
      ? 'minimax_h3\\minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors'
      : modelPreset === 'h3-singularity'
        ? 'Minimax-h3_Singularity_ref2va_v2_pruned_int8_convrot_r2.safetensors'
        : isRef
          ? 'MiniMax-H3\\minimax_h3_ref2va_pruned_int8_convrot.safetensors'
          : 'MiniMax-H3\\minimax_h3_fl2va_pruned_int8_convrot.safetensors';

  // Guard against FL2V-only LoRA in Ref2VA mode, and guard against Pika Flex LoRA on pure 20-step / Singularity v2!
  let cleanedLora = loraName && loraName.includes('8step_v1.0_768p')
    ? 'MiniMax-H3\\minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors'
    : loraName;
  if (isRef && cleanedLora && /fl2v/i.test(cleanedLora) && !/ref2v/i.test(cleanedLora)) {
    cleanedLora = '';
  }
  if (!isRef && cleanedLora && /ref2v/i.test(cleanedLora) && !/fl2v/i.test(cleanedLora)) {
    cleanedLora = '';
  }
  if (isPureFull20 && cleanedLora && /pika_h3_flex|turbo/i.test(cleanedLora)) {
    cleanedLora = '';
  }

  const preferredLora =
    cleanedLora ||
    (usePikaFlex
      ? isRef
        ? 'pika_h3_flex_ref2va_v1_bf16.safetensors'
        : 'pika_h3_flex_fl2va_v1_bf16.safetensors'
      : isRef
        ? 'MiniMax-H3\\minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors'
        : modelPreset.includes('turbo4')
          ? 'MiniMax-H3\\minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors'
          : 'MiniMax-H3\\minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors');

  const resolvedLoraStrength = usePikaFlex ? 1.0 : Number(loraStrength);

  const unetFile = pickModelFilename(availableModels.unets, preferredUnet, 'minimax_h3_fl2va_pruned_int8_convrot.safetensors');
  // Official ComfyUI templates (both Pika Flex and MiniMax H3 R2V/FL2V) standardize on NVFP4 AWQ CLIP (14.6GB)
  // and INT8 ConvRot Video VAE (2.62GB) — prevents 25.8GB INT8 PCIe thrashing and FP16 VAE grey/NaN collapse on 16GB VRAM!
  const clipFile = pickModelFilename(
    availableModels.clips,
    'MiniMax-H3\\qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
    'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'
  );
  const videoVaeFile = pickModelFilename(
    availableModels.vaes,
    'MiniMax-H3\\minimax_h3_video_vae_int8_convrot.safetensors',
    'minimax_h3_video_vae_int8_convrot.safetensors'
  );
  const audioVaeFile = pickModelFilename(availableModels.vaes, 'MiniMax-H3\\minimax_h3_audio_vae_fp32.safetensors', 'minimax_h3_audio_vae_fp32.safetensors');
  const loraFile = pickModelFilename(availableModels.loras, preferredLora, 'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors');

  const graph = {
    '1': {
      class_type: 'UNETLoader',
      inputs: { unet_name: unetFile, weight_dtype: 'default' },
    },
    '2': {
      class_type: 'CLIPLoader',
      inputs: { clip_name: clipFile, type: 'minimax', device: 'default' },
    },
    '3': {
      class_type: 'VAELoader',
      inputs: { vae_name: videoVaeFile },
    },
    '4': {
      class_type: 'VAELoader',
      inputs: { vae_name: audioVaeFile },
    },
  };

  let modelRef = ['1', 0];
  const wiredAccelerator = normalizedExtraLoras.some((l) => /turbo|pika_h3_flex/i.test(l.name));
  const appliedVideoLoras = [];
  if (useTurbo && resolvedLoraStrength > 0 && !wiredAccelerator) {
    graph['5'] = {
      class_type: 'LoraLoaderModelOnly',
      inputs: { model: modelRef, lora_name: loraFile, strength_model: resolvedLoraStrength },
    };
    modelRef = ['5', 0];
    appliedVideoLoras.push({ name: loraFile, strength: resolvedLoraStrength, source: 'preset' });
  }

  // Chain all wired canvas LoRA nodes sequentially via real ComfyUI LoraLoaderModelOnly!
  if (normalizedExtraLoras.length > 0) {
    const chained = applyExtraLorasToGraph(
      graph,
      modelRef,
      normalizedExtraLoras,
      availableModels.loras,
      60,
      appliedVideoLoras.map((x) => x.name)
    );
    modelRef = chained.modelRef;
    appliedVideoLoras.push(...chained.appliedLoras);
  }

  // Official Pika H3 Flex uses ManualSigmas directly without MiniMaxH3SigmaShift;
  // Standard MiniMax H3 presets keep MiniMaxH3SigmaShift only when custom shift differs from built-in 12.0/3.0
  if (!usePikaFlex && (Number(shiftVideo) !== 12.0 || Number(shiftAudio) !== 3.0)) {
    graph['6'] = {
      class_type: 'MiniMaxH3SigmaShift',
      inputs: { model: modelRef, shift_video: Number(shiftVideo), shift_audio: Number(shiftAudio) },
    };
    modelRef = ['6', 0];
  }

  // ComfyUI v0.45 Ada Lovelace acceleration: BlockSparseAttention (sol-attn).
  // Note: ModelAttentionBackend("comfy kitchen attention") is explicitly unsupported on int8_convrot (ComfyUI #15529) and is omitted.
  // Keeps reference images & audio rows 100% exact dense (exact_kv_and_rows) while cutting native 1344x768 steps from ~57s/it down to ~18s/it!
  if (availableModels.supportsBlockSparse !== false && (resolvedSteps >= 8 || width * height >= 500000)) {
    graph['9'] = {
      class_type: 'BlockSparseAttention',
      inputs: {
        model: modelRef,
        selection: 'sol-attn',
        'selection.tau': 1.3,
        start_percent: 0.15,
        end_percent: 1.0,
        dense_blocks: '',
        min_tokens: 12288,
        extra_tokens: 256,
        sink_conditioning: 'exact_kv_and_rows',
        verbose: false,
      },
    };
    modelRef = ['9', 0];
  }

  // Optional MiniMax-H3 Fun ControlNet Union 2.0 (Depth / OpenPose / Canny / Layout control from 3D Director or image!)
  const ctrlImg = controlImageComfyName || (mode === 'controlnet_union' ? firstFrameComfyName || refImageComfyNames[0] : null);
  if ((mode === 'controlnet_union' || controlImageComfyName) && ctrlImg) {
    const patchFile = pickModelFilename(
      availableModels.modelPatches,
      'minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors',
      'minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors'
    );
    graph['50'] = { class_type: 'ModelPatchLoader', inputs: { name: patchFile } };
    graph['51'] = { class_type: 'LoadImage', inputs: { image: ctrlImg } };
    graph['52'] = {
      class_type: 'ImageScale',
      inputs: { image: ['51', 0], upscale_method: 'lanczos', width, height, crop: 'disabled' },
    };
    graph['53'] = {
      class_type: 'MiniMaxH3FunControlNetApply',
      inputs: {
        model: modelRef,
        model_patch: ['50', 0],
        vae: ['3', 0],
        control_video: ['52', 0],
        strength: Number(controlStrength ?? 0.85),
        start_percent: 0.0,
        end_percent: 0.9,
      },
    };
    modelRef = ['53', 0];
  }

  let nextId = 20;
  let condNodeId = '10';

  if (isRef) {
    // Ensure ALL connected reference images (<Picture 1>, <Picture 2>, ...) are explicitly bound in the prompt!
    const refSlice = refImageComfyNames.slice(0, 6);
    let effectiveRefPrompt = promptWithTriggers;
    const missingTags = refSlice
      .map((_, idx) => `<Picture ${idx + 1}>`)
      .filter((tag) => !new RegExp(tag.replace(/\s+/g, '\\s*'), 'i').test(effectiveRefPrompt));
    if (refSlice.length === 2 && missingTags.length > 0) {
      effectiveRefPrompt = `Two-character scene featuring <Picture 1> and <Picture 2> appearing together on screen, preserving the exact facial features, hairstyle, clothing, and footwear of both <Picture 1> and <Picture 2>. ${effectiveRefPrompt}`;
    } else if (refSlice.length >= 3 && missingTags.length > 0) {
      const picTags = refSlice.map((_, idx) => `<Picture ${idx + 1}>`).join(', ');
      effectiveRefPrompt = `Multi-character scene featuring ${picTags} all appearing together in the same shot with their exact facial features, hairstyles, and outfits preserved. ${effectiveRefPrompt}`;
    } else if (refSlice.length === 1 && missingTags.length > 0) {
      effectiveRefPrompt = `Featuring <Picture 1> with faithful facial features, hairstyle, and outfit. ${effectiveRefPrompt}`;
    }
    // Use 'max' (up to 2048px short edge) on high-quality presets so multi-view turnaround sheets keep crisp faces/outfits!
    const refImageSizeMode = isPureFull20 || usePikaFlex ? 'max' : 'match';
    const refInputs = {
      clip: ['2', 0],
      vae: ['3', 0],
      audio_vae: ['4', 0],
      prompt: effectiveRefPrompt,
      width,
      height,
      length,
      ref_image_size: refImageSizeMode,
    };
    // ComfyUI Autogrow TemplatePrefix(prefix="ref_image_", min=0, max=9) is 0-based: ref_image_0, ref_image_1, ...
    refSlice.forEach((fname, idx) => {
      const nid = String(nextId++);
      graph[nid] = { class_type: 'LoadImage', inputs: { image: fname } };
      refInputs[`ref_images.ref_image_${idx}`] = [nid, 0];
    });
    if (refAudioComfyName) {
      const aid = String(nextId++);
      graph[aid] = { class_type: 'LoadAudio', inputs: { audio: refAudioComfyName } };
      refInputs['ref_audios.ref_audio_0'] = [aid, 0];
    }
    graph[condNodeId] = {
      class_type: 'MiniMaxH3ReferenceToVideo',
      inputs: refInputs,
    };
  } else {
    const condInputs = {
      clip: ['2', 0],
      vae: ['3', 0],
      prompt: promptWithTriggers,
      width,
      height,
      length,
    };
    if ((mode === 'i2v' || mode === 'flf2v') && firstFrameComfyName) {
      const fid = String(nextId++);
      graph[fid] = { class_type: 'LoadImage', inputs: { image: firstFrameComfyName } };
      condInputs.first_frame = [fid, 0];
    }
    if (mode === 'flf2v' && lastFrameComfyName) {
      const lid = String(nextId++);
      graph[lid] = { class_type: 'LoadImage', inputs: { image: lastFrameComfyName } };
      condInputs.last_frame = [lid, 0];
    }
    graph[condNodeId] = {
      class_type: 'MiniMaxH3ImageToVideo',
      inputs: condInputs,
    };
  }

  graph['11'] = { class_type: 'RandomNoise', inputs: { noise_seed: Number(seed) } };
  if(guide){
    graph['h3_load']={class_type:'LoadVideo',inputs:{file:guide}};
    graph['h3_frames']={class_type:'GetVideoComponents',inputs:{video:['h3_load',0]}};
    graph['h3_context']={class_type:'MiniMaxH3AddGuide',inputs:{
      positive:[condNodeId,0],latent:[condNodeId,1],vae:['3',0],image:['h3_frames',0],frame_idx:0
    }};
  }
  graph['12'] = { class_type: 'BasicGuider', inputs: { model: modelRef, conditioning: [guide?'h3_context':condNodeId, 0] } };
  if (usePikaFlex) {
    // Exact official Pika H3 Flex 6-step LCM schedule from ComfyUI video_pika_h3_flex_{ref2va,fl2va}.json
    graph['13'] = { class_type: 'KSamplerSelect', inputs: { sampler_name: 'lcm' } };
    graph['14'] = {
      class_type: 'ManualSigmas',
      inputs: { sigmas: '1.0, 0.972973, 0.923077, 0.8, 0.571429, 0.333333, 0.0' },
    };
  } else {
    graph['13'] = { class_type: 'KSamplerSelect', inputs: { sampler_name: 'res_multistep' } };
    // Official Comfy-Org video_minimax_h3_r2v.json recommends 'beta' over 'simple' for reference-heavy 20-step Ref2VA!
    const resolvedScheduler = isRef && isPureFull20 ? 'beta' : 'simple';
    graph['14'] = { class_type: 'BasicScheduler', inputs: { model: modelRef, scheduler: resolvedScheduler, steps: resolvedSteps, denoise: 1.0 } };
  }
  graph['15'] = {
    class_type: 'SamplerCustomAdvanced',
    inputs: {
      noise: ['11', 0],
      guider: ['12', 0],
      sampler: ['13', 0],
      sigmas: ['14', 0],
      latent_image: [condNodeId, 1],
    },
  };

  let finalLatentRef = ['15', 0];
  let outputWidth = width;
  let outputHeight = height;

  // True 2-Stage MiniMax H3 3D Latent Upscale + Reference-Guided Re-Diffusion to native 768P (1344x768 = 0.98MP)!
  // Activated whenever latentUpscale is enabled OR user runs h3-cinema-pro at a lower draft resolution (480P/544P).
  // Unlike blind pixel VSR, Stage-2 re-runs MiniMax H3 DiT WITH <Picture 1>/<Picture 2> conditioning to grow back crisp faces & skin!
  const hasH3LatentUpscaler = (availableModels.latentUpscalers || []).some((u) => /minimax_h3_latent_upscaler|h3_upscaler/i.test(u));
  const useTwoStageLatentRefiner =
    availableModels.supportsLatentUpscale !== false &&
    hasH3LatentUpscaler &&
    (latentUpscale || (isCinemaPro && resolution !== '768P' && resolution !== '1080P'));

  if (useTwoStageLatentRefiner) {
    const [upW, upH] = resolveDimensions(aspect, upscaleTarget || '768P');
    const upModel = pickModelFilename(
      availableModels.latentUpscalers,
      'minimax_h3_latent_upscaler_3d_fp16.safetensors',
      'h3_upscaler_lms_v0.1_fp32.safetensors'
    );
    graph['40'] = { class_type: 'LatentUpscaleModelLoader', inputs: { model_name: upModel } };
    graph['41'] = {
      class_type: 'MiniMaxH3LatentUpscaleWithModel',
      inputs: { model: ['40', 0], samples: finalLatentRef, width: upW, height: upH },
    };
    graph['44'] = { class_type: 'RandomNoise', inputs: { noise_seed: Number(seed) + 10007 } };
    graph['42'] = {
      class_type: 'BasicScheduler',
      inputs: { model: modelRef, scheduler: isRef ? 'beta' : 'simple', steps: 6, denoise: 0.35 },
    };
    graph['43'] = {
      class_type: 'SamplerCustomAdvanced',
      inputs: {
        noise: ['44', 0],
        guider: ['12', 0],
        sampler: ['13', 0],
        sigmas: ['42', 0],
        latent_image: ['41', 0],
      },
    };
    finalLatentRef = ['43', 0];
    outputWidth = upW;
    outputHeight = upH;
  }

  graph['16'] = { class_type: 'VAEDecode', inputs: { samples: finalLatentRef, vae: ['3', 0] } };

  const decodedImagesRef = ['16', 0];
  const useAutoRelay2x = false;

  const createInputs = { images: decodedImagesRef, fps: 24.0 };
  if (nativeAudio) {
    graph['17'] = { class_type: 'VAEDecodeAudio', inputs: { samples: finalLatentRef, vae: ['4', 0] } };
    createInputs.audio = ['17', 0];
  }

  if(guide){
    graph['h3_trim']={class_type:'ImageFromBatch',inputs:{image:createInputs.images,batch_index:22,length:outputFrames}};
    createInputs.images=['h3_trim',0];
    if(nativeAudio){
      graph['h3_audio_trim']={class_type:'TrimAudioDuration',inputs:{audio:createInputs.audio,start_index:22/24,duration:outputFrames/24}};
      createInputs.audio=['h3_audio_trim',0];
    }
  }
  graph['18'] = { class_type: 'CreateVideo', inputs: createInputs };
  graph['19'] = {
    class_type: 'SaveVideo',
    inputs: {
      video: ['18', 0],
      filename_prefix: filenamePrefix,
      format: 'mp4',
      'format.codec': 'h264',
      'format.codec.encoding': 're-encode',
      'format.codec.encoding.crf': 17.0,
      codec: 'auto',
    },
  };

  return {
    prompt: graph,
    meta: {
      width: outputWidth,
      height: outputHeight,
      baseWidth: width,
      baseHeight: height,
      latentRefined768p: useTwoStageLatentRefiner,
      relayVsr2x: useAutoRelay2x,
      length:outputFrames,
      ...(guide?{contextFrames:22,sampledFrames:length}:{}),
      fps: 24,
      durationSec: Number((outputFrames / 24).toFixed(2)),
      steps: resolvedSteps,
      sampler: usePikaFlex ? 'lcm' : 'res_multistep',
      scheduler: usePikaFlex ? 'ManualSigmas' : (isRef && isPureFull20 ? 'beta' : 'simple'),
      engine: isCinemaPro
        ? (useTwoStageLatentRefiner ? 'MiniMax-H3-Cinema20+Latent768P' : 'MiniMax-H3-Native768P-20step')
        : usePikaFlex
          ? 'Pika-H3-Flex'
          : 'MiniMax-H3',
      unetFile,
      clipFile,
      videoVaeFile,
      loraFile: useTurbo && !wiredAccelerator ? loraFile : (appliedVideoLoras[0]?.name || 'none'),
      appliedLoras: appliedVideoLoras,
      mode: isRef ? 'ref2va' : mode,
    },
  };
}

export function buildImageApiPrompt(params, availableModels = {}) {
  if (params.mode === 'upscale_seedvr2') {
    return buildSeedVR2ImageUpscalePrompt(params, availableModels);
  }
  if (params.mode === 'upscale_kandinsky') {
    return buildKandinskyImageSRPrompt(params, availableModels);
  }

  const {
    prompt = 'Cinematic portrait frame, sharp film photography, natural dramatic lighting.',
    negativePrompt = '模糊，低清，错别字，畸变，水印',
    modelPreset = 'moss-sft-int8',
    mode = 't2i', // t2i | edit
    aspect = '16:9',
    resolution = '1K',
    seed = Math.floor(Math.random() * 1e9),
    steps,
    cfg,
    denoise = 0.68,
    loraName = '',
    loraStrength = 0.85,
    refImageComfyNames = [],
    depthMapComfyName = null,
    depthControlStrength = 0.9,
    extraLoras = [],
    filenamePrefix = 'LibTV-H3/canvas_image',
  } = params;

  const normalizedExtraLoras = normalizeExtraLoras(extraLoras);
  const effectiveImagePrompt = mergeLoraTriggers(prompt, normalizedExtraLoras);
  const [width, height] = resolveDimensions(aspect, resolution);

  // ---- Branch C: Official Qwen-Image (image_qwen_Image_2512.json / image_qwen_image.json) ----
  if (modelPreset === 'qwen-image') {
    const resolvedSteps = Number(steps) || 20;
    const resolvedCfg = cfg !== undefined && Number.isFinite(Number(cfg)) ? Number(cfg) : 4.0;
    const qwenSafePrompt = effectiveImagePrompt.replace(/<Picture\s+(\d+)>/gi, (_m, n) => `参考图${n}`);
    const unetCandidates = Array.isArray(availableModels.unets) ? availableModels.unets : [];
    const matchedQwenUnet =
      unetCandidates.find((u) => /qwen[-_]?image[-_]?2512/i.test(u)) ||
      unetCandidates.find((u) => /qwen[-_]?image(?![-_]?edit|[-_]?2\.1)/i.test(u)) ||
      'qwen_image_2512_fp8_e4m3fn.safetensors';
    const unetFile = pickModelFilename(availableModels.unets, matchedQwenUnet, 'qwen_image_fp8_e4m3fn.safetensors');
    const clipFile = pickModelFilename(availableModels.clips, 'qwen_2.5_vl_7b_fp8_scaled.safetensors', 'qwen_2.5_vl_7b_fp8_scaled.safetensors');
    const vaeFile = pickModelFilename(availableModels.vaes, 'qwen_image_vae.safetensors', 'qwen_image_vae.safetensors');

    const graph = {
      '1': { class_type: 'UNETLoader', inputs: { unet_name: unetFile, weight_dtype: 'default' } },
      '2': { class_type: 'CLIPLoader', inputs: { clip_name: clipFile, type: 'qwen_image', device: 'default' } },
      '3': { class_type: 'VAELoader', inputs: { vae_name: vaeFile } },
      '4': { class_type: 'CLIPTextEncode', inputs: { text: qwenSafePrompt, clip: ['2', 0] } },
      '5': { class_type: 'CLIPTextEncode', inputs: { text: negativePrompt || '', clip: ['2', 0] } },
      '7': { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['1', 0], shift: 3.1 } },
    };

    let modelRef = ['7', 0];
    let appliedLoras = [];
    if (normalizedExtraLoras.length > 0) {
      const chained = applyExtraLorasToGraph(graph, ['1', 0], normalizedExtraLoras, availableModels.loras, 60, []);
      graph['7'].inputs.model = chained.modelRef;
      appliedLoras = chained.appliedLoras;
    }

    let latentRef = ['6', 0];
    let samplerDenoise = 1.0;
    if (mode === 'edit' && refImageComfyNames.length > 0) {
      graph['20'] = { class_type: 'LoadImage', inputs: { image: refImageComfyNames[0] } };
      graph['21'] = { class_type: 'VAEEncode', inputs: { pixels: ['20', 0], vae: ['3', 0] } };
      latentRef = ['21', 0];
      samplerDenoise = Math.max(0.25, Math.min(1.0, Number(denoise) || 0.68));
    } else {
      graph['6'] = { class_type: 'EmptySD3LatentImage', inputs: { width, height, batch_size: 1 } };
    }

    graph['9'] = {
      class_type: 'KSampler',
      inputs: {
        model: modelRef,
        positive: ['4', 0],
        negative: ['5', 0],
        latent_image: latentRef,
        seed: Number(seed),
        steps: resolvedSteps,
        cfg: resolvedCfg,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: samplerDenoise,
      },
    };
    graph['10'] = { class_type: 'VAEDecode', inputs: { samples: ['9', 0], vae: ['3', 0] } };
    graph['11'] = { class_type: 'SaveImage', inputs: { images: ['10', 0], filename_prefix: filenamePrefix } };

    return {
      prompt: graph,
      meta: { width, height, steps: resolvedSteps, unetFile, clipFile, vaeFile, engine: 'Qwen-Image', mode, appliedLoras },
    };
  }

  // ---- Branch D: Official Z-Image (image_z_image_turbo.json / image_z_image.json) ----
  if (modelPreset === 'z-image') {
    const zSafePrompt = effectiveImagePrompt.replace(/<Picture\s+(\d+)>/gi, (_m, n) => `参考图${n}`);
    const unetCandidates = Array.isArray(availableModels.unets) ? availableModels.unets : [];
    const matchedTurbo = unetCandidates.find((u) => /z[-_]?image[-_]?turbo/i.test(u));
    const matchedBase = unetCandidates.find((u) => /z[-_]?image(?![-_]?turbo)/i.test(u));
    const useBase = !matchedTurbo && Boolean(matchedBase);
    const preferredUnet = matchedTurbo || matchedBase || 'z_image_turbo_bf16.safetensors';
    const unetFile = pickModelFilename(availableModels.unets, preferredUnet, 'z_image_turbo_bf16.safetensors');
    const clipFile = pickModelFilename(availableModels.clips, 'qwen_3_4b.safetensors', 'qwen_3_4b.safetensors');
    const vaeFile = pickModelFilename(availableModels.vaes, 'ae.safetensors', 'ae.safetensors');
    const resolvedSteps = Number(steps) || (useBase ? 25 : 8);
    const resolvedCfg = cfg !== undefined && Number.isFinite(Number(cfg)) ? Number(cfg) : (useBase ? 4.0 : 1.0);

    const graph = {
      '1': { class_type: 'UNETLoader', inputs: { unet_name: unetFile, weight_dtype: 'default' } },
      '2': { class_type: 'CLIPLoader', inputs: { clip_name: clipFile, type: 'lumina2', device: 'default' } },
      '3': { class_type: 'VAELoader', inputs: { vae_name: vaeFile } },
      '4': { class_type: 'CLIPTextEncode', inputs: { text: zSafePrompt, clip: ['2', 0] } },
      '5': useBase
        ? { class_type: 'CLIPTextEncode', inputs: { text: negativePrompt || '', clip: ['2', 0] } }
        : { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['4', 0] } },
      '7': { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['1', 0], shift: 3.0 } },
    };

    let modelRef = ['7', 0];
    let appliedLoras = [];
    if (normalizedExtraLoras.length > 0) {
      const chained = applyExtraLorasToGraph(graph, ['1', 0], normalizedExtraLoras, availableModels.loras, 60, []);
      graph['7'].inputs.model = chained.modelRef;
      appliedLoras = chained.appliedLoras;
    }

    let latentRef = ['6', 0];
    let samplerDenoise = 1.0;
    if (mode === 'edit' && refImageComfyNames.length > 0) {
      graph['20'] = { class_type: 'LoadImage', inputs: { image: refImageComfyNames[0] } };
      graph['21'] = { class_type: 'VAEEncode', inputs: { pixels: ['20', 0], vae: ['3', 0] } };
      latentRef = ['21', 0];
      samplerDenoise = Math.max(0.25, Math.min(1.0, Number(denoise) || 0.68));
    } else {
      graph['6'] = { class_type: 'EmptySD3LatentImage', inputs: { width, height, batch_size: 1 } };
    }

    graph['9'] = {
      class_type: 'KSampler',
      inputs: {
        model: modelRef,
        positive: ['4', 0],
        negative: ['5', 0],
        latent_image: latentRef,
        seed: Number(seed),
        steps: resolvedSteps,
        cfg: resolvedCfg,
        sampler_name: 'res_multistep',
        scheduler: 'simple',
        denoise: samplerDenoise,
      },
    };
    graph['10'] = { class_type: 'VAEDecode', inputs: { samples: ['9', 0], vae: ['3', 0] } };
    graph['11'] = { class_type: 'SaveImage', inputs: { images: ['10', 0], filename_prefix: filenamePrefix } };

    return {
      prompt: graph,
      meta: { width, height, steps: resolvedSteps, unetFile, clipFile, vaeFile, engine: useBase ? 'Z-Image' : 'Z-Image-Turbo', mode, appliedLoras },
    };
  }

  // ---- Branch E: Official Anima Base v1.0 (image_anima_base_v1.json) ----
  if (modelPreset === 'anima') {
    const resolvedSteps = Number(steps) || 30;
    const resolvedCfg = cfg !== undefined && Number.isFinite(Number(cfg)) ? Number(cfg) : 4.0;
    const animaSafePrompt = effectiveImagePrompt.replace(/<Picture\s+(\d+)>/gi, (_m, n) => `参考图${n}`);
    const unetCandidates = Array.isArray(availableModels.unets) ? availableModels.unets : [];
    const matchedAnima =
      unetCandidates.find((u) => /anima[-_]?base/i.test(u)) ||
      unetCandidates.find((u) => /anima/i.test(u)) ||
      'anima-base-v1.0.safetensors';
    const unetFile = pickModelFilename(availableModels.unets, matchedAnima, 'anima-base-v1.0.safetensors');
    const clipFile = pickModelFilename(availableModels.clips, 'qwen_3_06b_base.safetensors', 'qwen_3_06b_base.safetensors');
    const vaeFile = pickModelFilename(availableModels.vaes, 'qwen_image_vae.safetensors', 'qwen_image_vae.safetensors');
    const animaNeg =
      negativePrompt && negativePrompt !== '模糊，低清，错别字，畸变，水印'
        ? negativePrompt
        : 'worst quality, low quality, score_1, score_2, score_3, blurry, jpeg artifacts, sepia';

    const graph = {
      '1': { class_type: 'UNETLoader', inputs: { unet_name: unetFile, weight_dtype: 'default' } },
      '2': { class_type: 'CLIPLoader', inputs: { clip_name: clipFile, type: 'stable_diffusion', device: 'default' } },
      '3': { class_type: 'VAELoader', inputs: { vae_name: vaeFile } },
      '4': { class_type: 'CLIPTextEncode', inputs: { text: animaSafePrompt, clip: ['2', 0] } },
      '5': { class_type: 'CLIPTextEncode', inputs: { text: animaNeg, clip: ['2', 0] } },
    };

    let modelRef = ['1', 0];
    let appliedLoras = [];
    if (normalizedExtraLoras.length > 0) {
      const chained = applyExtraLorasToGraph(graph, modelRef, normalizedExtraLoras, availableModels.loras, 60, []);
      modelRef = chained.modelRef;
      appliedLoras = chained.appliedLoras;
    }

    let latentRef = ['6', 0];
    let samplerDenoise = 1.0;
    if (mode === 'edit' && refImageComfyNames.length > 0) {
      graph['20'] = { class_type: 'LoadImage', inputs: { image: refImageComfyNames[0] } };
      graph['21'] = { class_type: 'VAEEncode', inputs: { pixels: ['20', 0], vae: ['3', 0] } };
      latentRef = ['21', 0];
      samplerDenoise = Math.max(0.25, Math.min(1.0, Number(denoise) || 0.68));
    } else {
      graph['6'] = { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } };
    }

    graph['9'] = {
      class_type: 'KSampler',
      inputs: {
        model: modelRef,
        positive: ['4', 0],
        negative: ['5', 0],
        latent_image: latentRef,
        seed: Number(seed),
        steps: resolvedSteps,
        cfg: resolvedCfg,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: samplerDenoise,
      },
    };
    graph['10'] = { class_type: 'VAEDecode', inputs: { samples: ['9', 0], vae: ['3', 0] } };
    graph['11'] = { class_type: 'SaveImage', inputs: { images: ['10', 0], filename_prefix: filenamePrefix } };

    return {
      prompt: graph,
      meta: { width, height, steps: resolvedSteps, unetFile, clipFile, vaeFile, engine: 'Anima', mode, appliedLoras },
    };
  }

  const isMossPreset = modelPreset === 'moss-sft-int8' || modelPreset === 'moss-sft-bf16' || modelPreset === 'moss-sft-bf16-hq';
  const hasPictureToken = /<Picture\s+\d+>/i.test(effectiveImagePrompt);
  const hasMossEditLora =
    /edit/i.test(String(loraName || '')) ||
    normalizedExtraLoras.some((l) => /moss.*edit|edit.*moss/i.test(String(l.name || '')));
  const hasH3ImageInstalled =
    availableModels.supportsImageH3 !== false &&
    Array.isArray(availableModels.unets) &&
    availableModels.unets.some((u) => /minimax_h3_image/i.test(u));

  // If user stays on default MOSS T2I but explicitly wired reference image(s) AND used <Picture N> tags
  // (and isn't using MOSS depth control or a MOSS edit LoRA), route cleanly to MiniMax H3 Image if installed
  // so <Picture 1..N> character locking works out of the box instead of being ignored by MOSS CLIP!
  const autoRoutedToH3ForPictureRef =
    isMossPreset &&
    !depthMapComfyName &&
    !hasMossEditLora &&
    refImageComfyNames.length > 0 &&
    hasPictureToken &&
    hasH3ImageInstalled;

  // ---- Branch A: Local MOSS-Image SFT (INT8 5.04GB / BF16 9.47GB / BF16+观澜 HQ) ----
  // Matches exact official ComfyUI image_moss_image_t2i.json: NO ModelSamplingSD3, sampler=er_sde, scheduler=simple, cfg=2.5!
  if (isMossPreset && !autoRoutedToH3ForPictureRef) {
    const isInt8 = modelPreset === 'moss-sft-int8';
    const isHq = modelPreset === 'moss-sft-bf16-hq';
    const resolvedSteps = Number(steps) || (isHq ? 32 : 25);
    // MOSS-Image CLIPTextEncode (Qwen3.5-9B) does NOT understand MiniMax H3's `<Picture N>` angle-bracket syntax;
    // translate any `<Picture N>` into natural Chinese `参考图N` so MOSS never chokes on literal H3 tags.
    const mossSafePrompt = effectiveImagePrompt.replace(/<Picture\s+(\d+)>/gi, (_m, n) => `参考图${n}`);
    const unetFile = pickModelFilename(
      availableModels.unets,
      isInt8 ? 'moss_image_sft_int8_convrot.safetensors' : 'moss_image_sft_bf16.safetensors',
      isInt8 ? 'moss_image_sft_bf16.safetensors' : 'moss_image_sft_int8_convrot.safetensors'
    );
    const clipFile = pickModelFilename(
      availableModels.clips,
      isHq ? 'qwen3.5_9b_int8_convrot.safetensors' : 'qwen3.5_9b_w4a8_gptq.safetensors',
      'qwen3.5_9b_w4a8_gptq.safetensors'
    );
    const vaeFile = pickModelFilename(
      availableModels.vaes,
      isInt8 ? 'flux2-vae_small.safetensors' : 'flux2-vae.safetensors',
      'flux2-vae.safetensors'
    );

    const graph = {
      '1': { class_type: 'UNETLoader', inputs: { unet_name: unetFile, weight_dtype: 'default' } },
      '2': { class_type: 'CLIPLoader', inputs: { clip_name: clipFile, type: 'moss_image', device: 'default' } },
      '3': { class_type: 'VAELoader', inputs: { vae_name: vaeFile } },
      '4': { class_type: 'CLIPTextEncode', inputs: { text: mossSafePrompt, clip: ['2', 0] } },
      '5': { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['2', 0] } },
    };

    let modelRef = ['1', 0];
    const appliedImageLoras = [];
    const wiredBases = new Set(normalizedExtraLoras.map((l) => pathBase(l.name).toLowerCase()));
    const effectiveMossLora = depthMapComfyName
      ? 'MOSS-IMAGE\\moss_image_color_depth_control.safetensors'
      : loraName && /moss/i.test(loraName)
        ? loraName
        : isHq
          ? 'MOSS-IMAGE\\KOOK-MOSS-SFT-观澜.safetensors'
          : '';
    if (effectiveMossLora && loraStrength > 0 && !wiredBases.has(pathBase(effectiveMossLora).toLowerCase())) {
      const pickedLora = pickModelFilename(availableModels.loras, effectiveMossLora, effectiveMossLora);
      graph['12'] = {
        class_type: 'LoraLoaderModelOnly',
        inputs: { model: modelRef, lora_name: pickedLora, strength_model: depthMapComfyName ? 1.0 : (Number(loraStrength) || 0.85) },
      };
      modelRef = ['12', 0];
      appliedImageLoras.push({ name: pickedLora, strength: depthMapComfyName ? 1.0 : (Number(loraStrength) || 0.85), source: 'preset' });
    }
    if (normalizedExtraLoras.length > 0) {
      const chained = applyExtraLorasToGraph(
        graph,
        modelRef,
        normalizedExtraLoras,
        availableModels.loras,
        60,
        appliedImageLoras.map((x) => x.name)
      );
      modelRef = chained.modelRef;
      appliedImageLoras.push(...chained.appliedLoras);
    }

    let positiveRef = ['4', 0];
    let negativeRef = ['5', 0];
    if (depthMapComfyName) {
      graph['25'] = { class_type: 'LoadImage', inputs: { image: depthMapComfyName } };
      graph['26'] = {
        class_type: 'ImageScale',
        inputs: { image: ['25', 0], upscale_method: 'lanczos', width, height, crop: 'disabled' },
      };
      graph['27'] = {
        class_type: 'MOSSImageControl',
        inputs: {
          positive: positiveRef,
          negative: negativeRef,
          vae: ['3', 0],
          depth_map: ['26', 0],
          strength: Number(depthControlStrength ?? 0.9),
          start_percent: 0.0,
          end_percent: 0.92,
        },
      };
      positiveRef = ['27', 0];
      negativeRef = ['27', 1];
    }

    let latentRef = ['6', 0];
    let samplerDenoise = 1.0;
    if ((mode === 'edit' || hasPictureToken) && refImageComfyNames.length > 0 && !depthMapComfyName) {
      graph['20'] = { class_type: 'LoadImage', inputs: { image: refImageComfyNames[0] } };
      graph['21'] = { class_type: 'VAEEncode', inputs: { pixels: ['20', 0], vae: ['3', 0] } };
      latentRef = ['21', 0];
      samplerDenoise = Math.max(0.25, Math.min(1.0, Number(denoise) || 0.68));
    } else {
      graph['6'] = { class_type: 'EmptyFlux2LatentImage', inputs: { width, height, batch_size: 1 } };
    }

    graph['9'] = {
      class_type: 'KSampler',
      inputs: {
        model: modelRef,
        positive: positiveRef,
        negative: negativeRef,
        latent_image: latentRef,
        seed: Number(seed),
        steps: resolvedSteps,
        cfg: Number(cfg) || 2.5,
        sampler_name: 'er_sde',
        scheduler: 'simple',
        denoise: samplerDenoise,
      },
    };
    graph['10'] = { class_type: 'VAEDecode', inputs: { samples: ['9', 0], vae: ['3', 0] } };
    graph['11'] = { class_type: 'SaveImage', inputs: { images: ['10', 0], filename_prefix: filenamePrefix } };

    return {
      prompt: graph,
      meta: { width, height, steps: resolvedSteps, unetFile, clipFile, engine: 'MOSS-Image', mode, appliedLoras: appliedImageLoras },
    };
  }

  // ---- Branch B: Local MiniMax H3 Image INT8 (Supports BOTH T2I 文生图 & I2I/Multi-Ref Edit <Picture 1..N>) ----
  const resolvedSteps = autoRoutedToH3ForPictureRef ? 16 : (Number(steps) || 16);
  const unetFile = pickModelFilename(availableModels.unets, 'MiniMax-H3\\minimax_h3_image_pruned_int8_convrot.safetensors', 'minimax_h3_image_pruned_int8_convrot.safetensors');
  const clipFile = pickModelFilename(availableModels.clips, 'MiniMax-H3\\qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors');
  const imageVaeFile = pickModelFilename(availableModels.vaes, 'MiniMax-H3\\minimax_h3_image_vae_fp16.safetensors', 'minimax_h3_image_vae_fp16.safetensors');

  const graph = {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: unetFile, weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: clipFile, type: 'minimax', device: 'default' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: imageVaeFile } },
  };

  let h3ImgModelRef = ['1', 0];
  let appliedH3ImgLoras = [];
  const h3SafeExtraLoras = autoRoutedToH3ForPictureRef
    ? normalizedExtraLoras.filter((l) => !/moss/i.test(String(l.name || '')))
    : normalizedExtraLoras;
  if (h3SafeExtraLoras.length > 0) {
    const chained = applyExtraLorasToGraph(graph, h3ImgModelRef, h3SafeExtraLoras, availableModels.loras, 60, []);
    h3ImgModelRef = chained.modelRef;
    appliedH3ImgLoras = chained.appliedLoras;
  }

  const condInputs = {
    clip: ['2', 0],
    vae: ['3', 0],
    prompt: effectiveImagePrompt,
    width,
    height,
  };
  let nextId = 20;
  if (mode === 'edit' || refImageComfyNames.length > 0) {
    refImageComfyNames.slice(0, 6).forEach((fname, idx) => {
      const nid = String(nextId++);
      graph[nid] = { class_type: 'LoadImage', inputs: { image: fname } };
      condInputs[`images.image_${idx}`] = [nid, 0];
    });
  }

  graph['10'] = { class_type: 'MiniMaxH3ImageConditioning', inputs: condInputs };
  graph['11'] = { class_type: 'RandomNoise', inputs: { noise_seed: Number(seed) } };
  graph['12'] = { class_type: 'BasicGuider', inputs: { model: h3ImgModelRef, conditioning: ['10', 0] } };
  graph['13'] = { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } };
  graph['14'] = { class_type: 'BasicScheduler', inputs: { model: h3ImgModelRef, scheduler: 'simple', steps: resolvedSteps, denoise: 1.0 } };
  graph['15'] = {
    class_type: 'SamplerCustomAdvanced',
    inputs: {
      noise: ['11', 0],
      guider: ['12', 0],
      sampler: ['13', 0],
      sigmas: ['14', 0],
      latent_image: ['10', 1],
    },
  };
  graph['16'] = { class_type: 'VAEDecode', inputs: { samples: ['15', 0], vae: ['3', 0] } };
  graph['17'] = { class_type: 'SaveImage', inputs: { images: ['16', 0], filename_prefix: filenamePrefix } };

  return {
    prompt: graph,
    meta: {
      width,
      height,
      steps: resolvedSteps,
      unetFile,
      clipFile,
      engine: autoRoutedToH3ForPictureRef ? 'MiniMax-H3-Image (自动适配参考图)' : 'MiniMax-H3-Image',
      mode: autoRoutedToH3ForPictureRef ? 'edit' : mode,
      appliedLoras: appliedH3ImgLoras,
    },
  };
}
