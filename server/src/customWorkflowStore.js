import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { resolveDimensions, alignMiniMaxFrames } from './workflowBuilder.js';

const VIDEO_CLASS_RE =
  /(SaveVideo|VHS_VideoCombine|CreateVideo|MiniMaxH3.*Video|Wan.*Video|LTX.*Video|HunyuanVideo|CogVideo|AnimateDiff|VideoLinearCFGGuidance|EmptyHunyuanLatentVideo|EmptyMochiLatentVideo)/i;

const PROMPT_CLASS_RE =
  /(CLIPTextEncode|TextEncode|Prompt|String|PrimitiveString|ShowText|T5TextEncode|Qwen.*Encode|Flux.*Encode)/i;

const NEGATIVE_HINT_RE = /(negative|neg\b|负面|反向|bad quality|lowres|worst quality|blurry|ugly)/i;

const LOAD_IMAGE_CLASS_RE = /^(LoadImage|LoadImageMask|VHS_LoadImage|ImageLoad)$/i;
const LOAD_AUDIO_CLASS_RE = /^(LoadAudio|VHS_LoadAudio|AudioLoad)$/i;
const SAMPLER_CLASS_RE = /(KSampler|SamplerCustom|RandomNoise|Noise|BasicScheduler|MiniMaxH3.*Sampler)/i;
const SIZE_CLASS_RE = /(Empty.*Latent|LatentImage|MiniMaxH3.*Video|MiniMaxH3.*Image|Wan.*ImageToVideo|ImageScale|Resize)/i;

function isPrimitiveInput(val) {
  return typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean';
}

export function isUiWorkflowGraph(obj) {
  return Boolean(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Array.isArray(obj.nodes) &&
      (Array.isArray(obj.links) || obj.last_node_id !== undefined)
  );
}

function isApiPromptGraph(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  if (isUiWorkflowGraph(obj)) return false;
  const entries = Object.entries(obj);
  if (entries.length === 0) return false;
  let validNodes = 0;
  for (const [, val] of entries) {
    if (val && typeof val === 'object' && typeof val.class_type === 'string' && val.inputs && typeof val.inputs === 'object') {
      validNodes += 1;
    }
  }
  return validNodes > 0;
}

const SKIP_UI_NODE_TYPES = new Set([
  'Note',
  'MarkdownNote',
  'Reroute',
  'PrimitiveNode',
  'GetNode',
  'SetNode',
  'Fast Groups Bypasser (rgthree)',
  'Fast Groups Muter (rgthree)',
  'Fast Muter (rgthree)',
  'Fast Bypasser (rgthree)',
  'Bookmark (rgthree)',
  'Label (rgthree)',
]);

const CONTROL_AFTER_GEN_VALUES = new Set(['fixed', 'increment', 'decrement', 'randomize']);

function isWidgetSpec(inputDef) {
  if (!Array.isArray(inputDef) || inputDef.length === 0) return false;
  const [typeOrOpts, cfg] = inputDef;
  if (cfg && typeof cfg === 'object' && cfg.forceInput === true) return false;
  if (Array.isArray(typeOrOpts)) return true;
  return (
    typeOrOpts === 'COMBO' ||
    typeOrOpts === 'INT' ||
    typeOrOpts === 'FLOAT' ||
    typeOrOpts === 'STRING' ||
    typeOrOpts === 'BOOLEAN'
  );
}

function hasControlAfterGenerate(inputName, inputDef) {
  if (!Array.isArray(inputDef)) return false;
  const [typeOrOpts, cfg] = inputDef;
  if (cfg && typeof cfg === 'object' && cfg.control_after_generate !== undefined) {
    return Boolean(cfg.control_after_generate);
  }
  return typeOrOpts === 'INT' && (inputName === 'seed' || inputName === 'noise_seed');
}

export async function convertUiWorkflowToApi(uiJson, comfyBridge) {
  let ui = uiJson;
  if (typeof uiJson === 'string') {
    ui = JSON.parse(uiJson);
  }
  if (!isUiWorkflowGraph(ui)) {
    return { promptGraph: ui, convertedFromUi: false, missingNodes: [] };
  }

  if (!comfyBridge) {
    throw new Error('缺少 ComfyUI 连接实例，无法自动转换普通画布格式工作流');
  }
  if (!comfyBridge.connected) {
    await comfyBridge.probe();
  }
  if (!comfyBridge.connected) {
    throw new Error(
      '转换普通画布格式 JSON 需要读取已连接的 ComfyUI 节点定义。请先启动本地 ComfyUI 或在左侧「云端算力」连上云端后再试。'
    );
  }

  const uiNodes = Array.isArray(ui.nodes) ? ui.nodes : [];
  const uiLinks = Array.isArray(ui.links) ? ui.links : [];

  const nodeById = new Map();
  for (const n of uiNodes) {
    if (n && n.id !== undefined) nodeById.set(String(n.id), n);
  }

  // linkId -> { originId, originSlot, targetId, targetSlot, type }
  const linkById = new Map();
  for (const l of uiLinks) {
    if (!Array.isArray(l) || l.length < 5) continue;
    linkById.set(l[0], {
      originId: String(l[1]),
      originSlot: Number(l[2]),
      targetId: String(l[3]),
      targetSlot: Number(l[4]),
      type: l[5],
    });
  }

  // Resolve upstream origin through Reroute & bypassed (mode === 4) nodes
  const resolveUpstream = (linkId, depth = 0) => {
    if (depth > 20) return null;
    const link = linkById.get(linkId);
    if (!link) return null;
    const srcNode = nodeById.get(link.originId);
    if (!srcNode) return null;
    if (srcNode.mode === 2) return null; // muted

    if (srcNode.type === 'Reroute') {
      const inLink = srcNode.inputs?.[0]?.link;
      if (inLink != null) return resolveUpstream(inLink, depth + 1);
      return null;
    }
    if (srcNode.mode === 4) {
      // Bypassed node: pass through first matching-type input or slot 0
      const matchingIn =
        (srcNode.inputs || []).find((i) => i.link != null && (!link.type || i.type === link.type)) ||
        (srcNode.inputs || []).find((i) => i.link != null);
      if (matchingIn?.link != null) return resolveUpstream(matchingIn.link, depth + 1);
      return null;
    }
    if (srcNode.type === 'PrimitiveNode') {
      return { primitiveValue: Array.isArray(srcNode.widgets_values) ? srcNode.widgets_values[0] : undefined };
    }
    return { originId: link.originId, originSlot: link.originSlot };
  };

  // Collect unique executable class types and fetch /object_info definitions from ComfyUI
  const execNodes = uiNodes.filter((n) => n && n.type && !SKIP_UI_NODE_TYPES.has(n.type) && n.mode !== 2 && n.mode !== 4);
  const uniqueTypes = Array.from(new Set(execNodes.map((n) => n.type)));
  const objectInfos = new Map();
  const missingNodes = [];
  const headers = comfyBridge.getRequestHeaders ? comfyBridge.getRequestHeaders() : {};
  const timeoutMs = comfyBridge.mode === 'cloud' ? 8000 : 4000;

  // Fetch in small parallel batches
  for (let i = 0; i < uniqueTypes.length; i += 8) {
    const batch = uniqueTypes.slice(i, i + 8);
    await Promise.all(
      batch.map(async (cls) => {
        try {
          const r = await fetch(`${comfyBridge.baseUrl}/object_info/${encodeURIComponent(cls)}`, {
            headers,
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (r.ok) {
            const data = await r.json();
            if (data && data[cls]) {
              objectInfos.set(cls, data[cls]);
              return;
            }
          }
          missingNodes.push(cls);
        } catch {
          missingNodes.push(cls);
        }
      })
    );
  }

  const apiGraph = {};
  const embeddedModels = [];
  const widgetIndexMap = {};
  for (const n of execNodes) {
    if (Array.isArray(n.properties?.models)) {
      for (const m of n.properties.models) {
        if (m && m.name && m.url) {
          embeddedModels.push({ name: m.name, url: m.url, directory: m.directory || '', sha256:m.sha256||m.hash });
        }
      }
    }
    const idStr = String(n.id);
    const info = objectInfos.get(n.type);
    const apiInputs = {};

    // 1. Collect linked inputs
    const linkedInputNames = new Set();
    for (const inp of n.inputs || []) {
      if (inp.link == null) continue;
      const resolved = resolveUpstream(inp.link);
      if (!resolved) continue;
      if ('primitiveValue' in resolved) {
        if (resolved.primitiveValue !== undefined) {
          apiInputs[inp.name] = resolved.primitiveValue;
          linkedInputNames.add(inp.name);
        }
      } else {
        apiInputs[inp.name] = [resolved.originId, resolved.originSlot];
        linkedInputNames.add(inp.name);
      }
    }

    // 2. Map widgets_values using ComfyUI's exact required + optional input order
    const wv = n.widgets_values;
    if (wv && !Array.isArray(wv) && typeof wv === 'object') {
      for (const [k, v] of Object.entries(wv)) {
        if (!linkedInputNames.has(k) && v !== undefined) {
          apiInputs[k] = v;
        }
      }
    } else if (Array.isArray(wv) && wv.length > 0 && info?.input) {
      const orderedDefs = [
        ...Object.entries(info.input.required || {}),
        ...Object.entries(info.input.optional || {}),
      ];
      let wi = 0;
      const nodeWidgetIdx = {};
      for (const [inputName, inputDef] of orderedDefs) {
        if (!isWidgetSpec(inputDef)) continue;
        if (wi >= wv.length) break;
        const slotIdx = wi;
        const val = wv[wi++];
        if (!linkedInputNames.has(inputName) && val !== undefined) {
          apiInputs[inputName] = val;
          nodeWidgetIdx[inputName] = slotIdx;
        }
        if (hasControlAfterGenerate(inputName, inputDef) && wi < wv.length && CONTROL_AFTER_GEN_VALUES.has(String(wv[wi]))) {
          wi += 1;
        }
      }
      if (Object.keys(nodeWidgetIdx).length > 0) {
        widgetIndexMap[idStr] = nodeWidgetIdx;
      }
    }

    apiGraph[idStr] = {
      class_type: n.type,
      inputs: apiInputs,
      _meta: { title: n.title || n.type },
    };
  }

  if (Object.keys(apiGraph).length === 0) {
    throw new Error('未能从该画布 JSON 中提取到可执行节点');
  }

  return { promptGraph: apiGraph, convertedFromUi: true, missingNodes, embeddedModels, widgetIndexMap };
}

/**
 * Sync updated primitive values from promptGraph back into a preserved ComfyUI LiteGraph UI JSON,
 * keeping all node coordinates (pos), sizes, groups, links, extra metadata, and Note/Reroute nodes intact.
 */
export function syncUiGraphWithPromptGraph(uiGraph, promptGraph, widgetIndexMap = null) {
  if (!isUiWorkflowGraph(uiGraph)) return promptGraph;
  const cloned = JSON.parse(JSON.stringify(uiGraph));
  const nodes = Array.isArray(cloned.nodes) ? cloned.nodes : [];
  for (const node of nodes) {
    if (!node || node.id === undefined) continue;
    const idStr = String(node.id);
    const apiNode = promptGraph?.[idStr];
    if (!apiNode || !apiNode.inputs || typeof apiNode.inputs !== 'object') continue;
    const wv = node.widgets_values;
    if (wv && !Array.isArray(wv) && typeof wv === 'object') {
      for (const [k, v] of Object.entries(apiNode.inputs)) {
        if (isPrimitiveInput(v) && Object.hasOwn(wv, k)) {
          wv[k] = v;
        }
      }
    } else if (Array.isArray(wv) && widgetIndexMap && widgetIndexMap[idStr]) {
      for (const [k, idx] of Object.entries(widgetIndexMap[idStr])) {
        if (Number.isInteger(idx) && idx >= 0 && idx < wv.length && isPrimitiveInput(apiNode.inputs[k])) {
          wv[idx] = apiNode.inputs[k];
        }
      }
    }
  }
  return cloned;
}

export function analyzeComfyApiWorkflow(rawJson) {
  let graph = rawJson;
  if (typeof rawJson === 'string') {
    try {
      graph = JSON.parse(rawJson);
    } catch {
      throw new Error('JSON 解析失败，请确认上传的是有效的 .json 文件');
    }
  }

  if (graph && typeof graph === 'object' && Array.isArray(graph.nodes) && (Array.isArray(graph.links) || graph.last_node_id !== undefined)) {
    throw new Error(
      '检测到这是 ComfyUI 普通画布格式（非 API 格式）。请在 ComfyUI 设置中开启「Dev Mode（开发者模式）」，再点击菜单「Save (API Format) / 导出(API格式)」后重新导入。'
    );
  }

  if (!isApiPromptGraph(graph)) {
    throw new Error('未识别到有效的 ComfyUI API 工作流节点（需包含 class_type 与 inputs 字段）');
  }

  const nodes = [];
  let isVideo = false;
  let detectedSteps = 20;

  for (const [id, node] of Object.entries(graph)) {
    if (!node || typeof node !== 'object' || typeof node.class_type !== 'string') continue;
    const classType = node.class_type;
    const title = node._meta?.title || classType;
    if (VIDEO_CLASS_RE.test(classType)) isVideo = true;

    const inputs = [];
    for (const [field, val] of Object.entries(node.inputs || {})) {
      if (!isPrimitiveInput(val)) continue;
      inputs.push({
        field,
        valueType: typeof val,
        sample: typeof val === 'string' ? val.slice(0, 80) : val,
      });
    }
    nodes.push({ id, classType, title, inputs });
  }

  // Sort nodes numerically when possible for predictable ordering
  nodes.sort((a, b) => {
    const na = Number(a.id);
    const nb = Number(b.id);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return a.id.localeCompare(b.id);
  });

  // Smart auto-mapping detection
  const mappings = {
    prompt: null,
    negativePrompt: null,
    firstFrame: null,
    lastFrame: null,
    refAudio: null,
    seed: null,
    steps: null,
    width: null,
    height: null,
    length: null,
  };

  // 1. Prompt & Negative Prompt
  const promptCandidates = [];
  for (const n of nodes) {
    for (const inp of n.inputs) {
      if (inp.valueType !== 'string') continue;
      const fieldLow = inp.field.toLowerCase();
      const isTextField = ['text', 'prompt', 'instruction', 'positive', 'negative', 'string', 'value', 'clip_l', 't5xxl'].includes(fieldLow);
      if (!isTextField && !PROMPT_CLASS_RE.test(n.classType)) continue;
      if (!isTextField) continue;
      const negScore =
        NEGATIVE_HINT_RE.test(n.title) || NEGATIVE_HINT_RE.test(inp.field) || NEGATIVE_HINT_RE.test(String(inp.sample || ''))
          ? 1
          : 0;
      const posPriority = (PROMPT_CLASS_RE.test(n.classType) ? 10 : 0) + (fieldLow === 'text' || fieldLow === 'prompt' || fieldLow === 'instruction' ? 5 : 2);
      promptCandidates.push({ nodeId: n.id, field: inp.field, negScore, posPriority });
    }
  }
  const posList = promptCandidates.filter((c) => c.negScore === 0).sort((a, b) => b.posPriority - a.posPriority);
  const negList = promptCandidates.filter((c) => c.negScore === 1).sort((a, b) => b.posPriority - a.posPriority);
  if (posList[0]) mappings.prompt = { nodeId: posList[0].nodeId, field: posList[0].field };
  if (negList[0]) mappings.negativePrompt = { nodeId: negList[0].nodeId, field: negList[0].field };

  // 2. LoadImage (firstFrame & lastFrame)
  const loadImages = [];
  for (const n of nodes) {
    if (LOAD_IMAGE_CLASS_RE.test(n.classType)) {
      const imgField = n.inputs.find((i) => i.field === 'image') || n.inputs.find((i) => i.valueType === 'string');
      if (imgField) loadImages.push({ nodeId: n.id, field: imgField.field });
    }
  }
  if (loadImages[0]) mappings.firstFrame = loadImages[0];
  if (loadImages[1]) mappings.lastFrame = loadImages[1];

  // 3. LoadAudio
  for (const n of nodes) {
    if (LOAD_AUDIO_CLASS_RE.test(n.classType)) {
      const audField = n.inputs.find((i) => i.field === 'audio' || i.field === 'file') || n.inputs.find((i) => i.valueType === 'string');
      if (audField) {
        mappings.refAudio = { nodeId: n.id, field: audField.field };
        break;
      }
    }
  }

  // 4. Seed & Steps
  for (const n of nodes) {
    if (!mappings.seed) {
      const seedInp = n.inputs.find((i) => (i.field === 'seed' || i.field === 'noise_seed') && i.valueType === 'number');
      if (seedInp && (SAMPLER_CLASS_RE.test(n.classType) || seedInp.field === 'noise_seed' || seedInp.field === 'seed')) {
        mappings.seed = { nodeId: n.id, field: seedInp.field };
      }
    }
    if (!mappings.steps) {
      const stepsInp = n.inputs.find((i) => i.field === 'steps' && i.valueType === 'number');
      if (stepsInp) {
        mappings.steps = { nodeId: n.id, field: stepsInp.field };
        if (Number(stepsInp.sample) > 0) detectedSteps = Number(stepsInp.sample);
      }
    }
  }

  // 5. Width & Height
  const sizeNode =
    nodes.find(
      (n) =>
        SIZE_CLASS_RE.test(n.classType) &&
        n.inputs.some((i) => i.field === 'width' && i.valueType === 'number') &&
        n.inputs.some((i) => i.field === 'height' && i.valueType === 'number')
    ) ||
    nodes.find(
      (n) =>
        n.inputs.some((i) => i.field === 'width' && i.valueType === 'number') &&
        n.inputs.some((i) => i.field === 'height' && i.valueType === 'number')
    );

  if (sizeNode) {
    mappings.width = { nodeId: sizeNode.id, field: 'width' };
    mappings.height = { nodeId: sizeNode.id, field: 'height' };
  }

  // 6. Video Length / Duration (frames)
  const lengthNode =
    (sizeNode && sizeNode.inputs.some((i) => i.field === 'length' && i.valueType === 'number') ? sizeNode : null) ||
    nodes.find((n) => VIDEO_CLASS_RE.test(n.classType) && n.inputs.some((i) => i.field === 'length' && i.valueType === 'number'));
  if (lengthNode) {
    mappings.length = { nodeId: lengthNode.id, field: 'length' };
  }

  return {
    kind: isVideo ? 'video' : 'image',
    nodeCount: nodes.length,
    defaultSteps: detectedSteps,
    nodes,
    mappings,
  };
}

function pathBaseLower(p = '') {
  return (String(p).replace(/\\/g, '/').split('/').pop() || '').toLowerCase();
}

function matchAvailableModel(rawVal, list) {
  if (typeof rawVal !== 'string' || !rawVal.trim() || !Array.isArray(list) || list.length === 0) return null;
  if (list.includes(rawVal)) return rawVal;
  const normTarget = rawVal.replace(/\\/g, '/').toLowerCase();
  const slashMatch = list.find((item) => String(item).replace(/\\/g, '/').toLowerCase() === normTarget);
  if (slashMatch) return slashMatch;
  const baseTarget = pathBaseLower(rawVal);
  if (!baseTarget) return null;
  const matches = [...new Set(list.filter(item=>pathBaseLower(item)===baseTarget))];
  return matches.length===1?matches[0]:null;
}

export function remapGraphModels(graph, availableModels) {
  if (!graph || typeof graph !== 'object' || !availableModels || typeof availableModels !== 'object') {
    return [];
  }
  const remapped = [];
  for (const [nodeId, node] of Object.entries(graph)) {
    if (!node || typeof node !== 'object' || !node.inputs || typeof node.inputs !== 'object') continue;
    const cls = String(node.class_type || '');
    for (const [field, val] of Object.entries(node.inputs)) {
      if (typeof val !== 'string' || !val.trim()) continue;
      let pool = null;
      if (field === 'ckpt_name') {
        pool = availableModels.checkpoints;
      } else if (field === 'unet_name' || field === 'diffusion_model') {
        pool = /gguf/i.test(cls)
          ? [...(availableModels.ggufUnets || []), ...(availableModels.unets || [])]
          : [...(availableModels.unets || []), ...(availableModels.ggufUnets || [])];
      } else if (field === 'clip_name' || field === 'clip_name1' || field === 'clip_name2' || field === 'clip_name3' || field === 'text_encoder') {
        pool = availableModels.clips;
      } else if (field === 'vae_name' || field === 'video_vae') {
        pool = availableModels.vaes;
      } else if (field === 'lora_name') {
        pool = availableModels.loras;
      }
      if (!pool || pool.length === 0) continue;
      const matched = matchAvailableModel(val, pool);
      if (matched && matched !== val) {
        node.inputs[field] = matched;
        remapped.push({ nodeId, field, from: val, to: matched });
      }
    }
  }
  return remapped;
}

function pickPreferredModel(list = [], regexList = []) {
  if (!Array.isArray(list) || list.length === 0) return '';
  for (const re of regexList) {
    const found = list.find((item) => re.test(String(item)));
    if (found) return found;
  }
  return list[0] || '';
}

export function buildStarterWorkflowForModel({
  modelType = 'checkpoint',
  modelName,
  clipName,
  clipName2,
  vaeName,
  availableModels = {},
  label,
  isCloud = false,
} = {}) {
  const cleanModel = String(modelName || '').trim();
  if (!cleanModel) {
    throw new Error('请选择要生成工作流的模型文件名');
  }
  const baseNoExt = (cleanModel.replace(/\\/g, '/').split('/').pop() || cleanModel).replace(/\.(safetensors|ckpt|gguf|pt|pth|bin)$/i, '');
  const shortLabel = String(label || `${isCloud ? '云端·' : ''}${baseNoExt}`).trim().slice(0, 44);
  const low = cleanModel.toLowerCase();
  const isFlux = /flux|krea/i.test(low);
  const isTurbo = /turbo|lightning|lcm|hyper|schnell|distill/i.test(low);
  const isQwen = /qwen/i.test(low);
  const isLumina = /z[_-]?image|lumina/i.test(low);
  const isSd3 = /sd3/i.test(low);
  const isXl = /xl|pony|illustrious|noob|juggernaut|animagine/i.test(low);

  if (modelType === 'checkpoint') {
    const steps = isTurbo ? 8 : isFlux ? 20 : isXl ? 25 : 24;
    const cfg = isFlux ? 1.0 : isTurbo ? 2.0 : isXl ? 6.5 : 7.0;
    const samplerName = isXl && !isTurbo ? 'dpmpp_2m' : 'euler';
    const scheduler = isFlux ? 'simple' : isTurbo ? 'sgm_uniform' : isXl ? 'karras' : 'normal';
    const width = isFlux || isXl || isTurbo ? 1024 : 768;
    const height = width;

    const promptGraph = {
      '1': {
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: cleanModel },
        _meta: { title: 'Load Checkpoint' },
      },
      '2': {
        class_type: 'CLIPTextEncode',
        inputs: {
          text: 'masterpiece, best quality, cinematic lighting, ultra detailed',
          clip: ['1', 1],
        },
        _meta: { title: 'Positive Prompt' },
      },
      '3': {
        class_type: 'CLIPTextEncode',
        inputs: {
          text: 'worst quality, low quality, blurry, watermark, deformed',
          clip: ['1', 1],
        },
        _meta: { title: 'Negative Prompt' },
      },
      '4': {
        class_type: 'EmptyLatentImage',
        inputs: { width, height, batch_size: 1 },
        _meta: { title: 'Empty Latent Image' },
      },
      '5': {
        class_type: 'KSampler',
        inputs: {
          model: ['1', 0],
          positive: ['2', 0],
          negative: ['3', 0],
          latent_image: ['4', 0],
          seed: 42,
          steps,
          cfg,
          sampler_name: samplerName,
          scheduler,
          denoise: 1,
        },
        _meta: { title: 'KSampler' },
      },
      '6': {
        class_type: 'VAEDecode',
        inputs: { samples: ['5', 0], vae: ['1', 2] },
        _meta: { title: 'VAE Decode' },
      },
      '7': {
        class_type: 'SaveImage',
        inputs: { images: ['6', 0], filename_prefix: 'QiyuStudio_Cloud' },
        _meta: { title: 'Save Image' },
      },
    };

    return {
      kind: 'image',
      label: shortLabel,
      tag: isCloud ? '云端直连' : 'Checkpoint',
      desc: `自动绑定已安装 Checkpoint「${cleanModel}」，无需上传本地模型`,
      defaultSteps: steps,
      sourceModelKey: `checkpoint:${cleanModel}`,
      promptGraph,
      mappings: {
        prompt: { nodeId: '2', field: 'text' },
        negativePrompt: { nodeId: '3', field: 'text' },
        seed: { nodeId: '5', field: 'seed' },
        steps: { nodeId: '5', field: 'steps' },
        width: { nodeId: '4', field: 'width' },
        height: { nodeId: '4', field: 'height' },
      },
    };
  }

  // UNET / GGUF diffusion model
  const clips = Array.isArray(availableModels?.clips) ? availableModels.clips : [];
  const vaes = Array.isArray(availableModels?.vaes) ? availableModels.vaes : [];
  const supportedNodes = availableModels?.supportedNodes || {};

  const chosenVae =
    vaeName ||
    pickPreferredModel(
      vaes,
      isQwen
        ? [/qwen.*vae/i, /ae\.safetensors/i]
        : isFlux || isLumina
          ? [/^ae\.safetensors$/i, /\/ae\.safetensors$/i, /flux.*vae/i, /ae\b/i]
          : [/sdxl.*vae|vae-ft-mse/i]
    );
  if (!chosenVae) {
    throw new Error('当前 ComfyUI 未检测到可用的 VAE 文件，无法为该 UNET 模型自动组装工作流');
  }

  const t5Clip = clips.find((c) => /t5/i.test(c));
  const clipL = clips.find((c) => /clip_l/i.test(c));
  const useDualFlux =
    isFlux &&
    !clipName &&
    Boolean(t5Clip && clipL) &&
    supportedNodes.DualCLIPLoader !== false;

  const chosenClip1 =
    clipName ||
    (useDualFlux
      ? t5Clip
      : pickPreferredModel(
          clips,
          isQwen
            ? [/qwen/i]
            : isLumina
              ? [/qwen|gemma/i]
              : isFlux
                ? [/t5/i, /clip_l/i]
                : [/clip|t5|qwen/i]
        ));
  if (!chosenClip1) {
    throw new Error('当前 ComfyUI 未检测到可用的文本编码器 (CLIP/T5/Qwen)，无法为该 UNET 模型自动组装工作流');
  }

  const clipType = isQwen ? 'qwen_image' : isLumina ? 'lumina2' : isFlux ? 'flux' : isSd3 ? 'sd3' : 'stable_diffusion';
  const steps = isTurbo ? 8 : isLumina ? 9 : 20;
  const cfg = isFlux || isLumina ? 1.0 : isQwen ? 4.0 : isSd3 ? 4.5 : 5.0;
  const latentClass = (isFlux || isQwen || isLumina || isSd3) && supportedNodes.EmptySD3LatentImage ? 'EmptySD3LatentImage' : 'EmptyLatentImage';

  const loaderNode =
    modelType === 'gguf'
      ? { class_type: 'UnetLoaderGGUF', inputs: { unet_name: cleanModel }, _meta: { title: 'Load GGUF UNET' } }
      : { class_type: 'UNETLoader', inputs: { unet_name: cleanModel, weight_dtype: 'default' }, _meta: { title: 'Load Diffusion Model' } };

  const clipNode =
    useDualFlux || (clipName && clipName2)
      ? {
          class_type: 'DualCLIPLoader',
          inputs: {
            clip_name1: chosenClip1,
            clip_name2: clipName2 || clipL,
            type: isFlux ? 'flux' : 'sdxl',
          },
          _meta: { title: 'DualCLIPLoader' },
        }
      : {
          class_type: 'CLIPLoader',
          inputs: {
            clip_name: chosenClip1,
            type: clipType,
          },
          _meta: { title: 'CLIPLoader' },
        };

  const promptGraph = {
    '1': loaderNode,
    '2': clipNode,
    '3': {
      class_type: 'VAELoader',
      inputs: { vae_name: chosenVae },
      _meta: { title: 'Load VAE' },
    },
    '4': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: 'masterpiece, cinematic lighting, ultra detailed',
        clip: ['2', 0],
      },
      _meta: { title: 'Positive Prompt' },
    },
    '5': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: isFlux || isLumina ? '' : 'blurry, low quality, worst quality, deformed',
        clip: ['2', 0],
      },
      _meta: { title: 'Negative Prompt' },
    },
    '6': {
      class_type: latentClass,
      inputs: { width: 1024, height: 1024, batch_size: 1 },
      _meta: { title: 'Empty Latent' },
    },
    '7': {
      class_type: 'KSampler',
      inputs: {
        model: ['1', 0],
        positive: ['4', 0],
        negative: ['5', 0],
        latent_image: ['6', 0],
        seed: 42,
        steps,
        cfg,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: 1,
      },
      _meta: { title: 'KSampler' },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: { samples: ['7', 0], vae: ['3', 0] },
      _meta: { title: 'VAE Decode' },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: { images: ['8', 0], filename_prefix: 'QiyuStudio_Cloud' },
      _meta: { title: 'Save Image' },
    },
  };

  return {
    kind: 'image',
    label: shortLabel,
    tag: isCloud ? '云端直连' : modelType === 'gguf' ? 'GGUF' : 'UNET',
    desc: `自动绑定已安装主模型「${cleanModel}」+ CLIP + VAE，无需上传本地权重`,
    defaultSteps: steps,
    sourceModelKey: `${modelType}:${cleanModel}`,
    promptGraph,
    mappings: {
      prompt: { nodeId: '4', field: 'text' },
      negativePrompt: { nodeId: '5', field: 'text' },
      seed: { nodeId: '7', field: 'seed' },
      steps: { nodeId: '7', field: 'steps' },
      width: { nodeId: '6', field: 'width' },
      height: { nodeId: '6', field: 'height' },
    },
  };
}

function workflowSteps(item, graph, analysis) {
  const mapping = { ...analysis.mappings, ...(item.mappings || {}) }.steps;
  const mapped = mapping && Number(graph?.[String(mapping.nodeId)]?.inputs?.[mapping.field]);
  const value = [mapped, Number(item.defaultSteps), Number(analysis.defaultSteps), 20]
    .find(n => Number.isFinite(n) && n > 0);
  return Math.max(1, Math.min(150, Math.round(value)));
}

export class CustomWorkflowStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, 'custom_workflows.json');
    this.workflows = [];
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (Array.isArray(raw.workflows)) {
        this.workflows = raw.workflows;
      }
    } catch {
      this.workflows = [];
    }
  }

  saveDisk(strict=false) {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ savedAt: new Date().toISOString(), workflows: this.workflows }, null, 2),
        'utf8'
      );
      fs.renameSync(tmp, this.filePath);
    } catch(e) {
      if(strict)throw e;
    }
  }

  serializeSummary(w) {
    return {
      id: w.id,
      presetId: `custom:${w.id}`,
      kind: w.kind || 'image',
      label: w.label || '自定义工作流',
      tag: w.tag || '自定义',
      desc: w.desc || '',
      defaultSteps: Number(w.defaultSteps || 20),
      nodeCount: w.nodeCount || Object.keys(w.promptGraph || {}).length,
      mappings: w.mappings || {},
      nodes: w.nodes || [],
      sourceRemotePath: w.sourceRemotePath || undefined,
      sourceModelKey: w.sourceModelKey || undefined,
      hasUiLayout: Boolean(w.uiGraph),
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
    };
  }

  findByRemotePath(relPath) {
    if (!relPath) return null;
    const norm = String(relPath).replace(/\\/g, '/').trim().toLowerCase();
    return this.workflows.find((w) => String(w.sourceRemotePath || '').replace(/\\/g, '/').trim().toLowerCase() === norm) || null;
  }

  findBySourceModelKey(modelKey) {
    if (!modelKey) return null;
    const norm = String(modelKey).trim().toLowerCase();
    return this.workflows.find((w) => String(w.sourceModelKey || '').trim().toLowerCase() === norm) || null;
  }

  list() {
    return this.workflows.map((w) => this.serializeSummary(w));
  }

  getByIdOrPreset(idOrPreset) {
    if (!idOrPreset) return null;
    const cleanId = String(idOrPreset).startsWith('custom:')
      ? String(idOrPreset).slice('custom:'.length)
      : String(idOrPreset);
    return this.workflows.find((w) => w.id === cleanId) || null;
  }

  upsert(payload, persist = true) {
    const now = new Date().toISOString();
    const existing = payload.id ? this.getByIdOrPreset(payload.id) : null;

    let promptGraph = payload.promptGraph;
    if (typeof promptGraph === 'string') {
      promptGraph = JSON.parse(promptGraph);
    }
    if (!promptGraph && existing) {
      promptGraph = existing.promptGraph;
    }

    const analysis = analyzeComfyApiWorkflow(promptGraph);
    const kind = payload.kind === 'video' || payload.kind === 'image' ? payload.kind : analysis.kind;
    const mergedMappings = {
      ...analysis.mappings,
      ...(payload.mappings || {}),
    };

    const record = {
      id: existing ? existing.id : `cwf-${uuidv4().slice(0, 8)}`,
      kind,
      label: String(payload.label || existing?.label || '我的自定义工作流').trim().slice(0, 48),
      tag: String(payload.tag || existing?.tag || '自定义工作流').trim().slice(0, 16),
      desc: String(payload.desc ?? existing?.desc ?? '').trim().slice(0, 220),
      defaultSteps: workflowSteps(payload, promptGraph, analysis),
      nodeCount: analysis.nodeCount,
      nodes: analysis.nodes,
      mappings: mergedMappings,
      simpleFields:Array.isArray(payload.simpleFields)?payload.simpleFields.slice(0,150):existing?.simpleFields,
      embeddedModels: Array.isArray(payload.embeddedModels)
        ? payload.embeddedModels
        : existing?.embeddedModels || [],
      sourceRemotePath: payload.sourceRemotePath !== undefined ? String(payload.sourceRemotePath || '') : existing?.sourceRemotePath || '',
      sourceModelKey: payload.sourceModelKey !== undefined ? String(payload.sourceModelKey || '') : existing?.sourceModelKey || '',
      uiGraph: payload.uiGraph !== undefined ? payload.uiGraph : existing?.uiGraph || null,
      uiWidgetMap: payload.uiWidgetMap !== undefined ? payload.uiWidgetMap : existing?.uiWidgetMap || null,
      promptGraph,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };

    const beforeWrite = this.workflows;
    if (existing) {
      this.workflows = this.workflows.map((w) => (w.id === existing.id ? record : w));
    } else {
      this.workflows = [record, ...this.workflows];
    }
    try { if (persist) this.saveDisk(true); }
    catch (error) { this.workflows = beforeWrite; throw error; }
    return this.serializeSummary(record);
  }

  remove(id,strict=false) {
    const original=this.workflows;
    const cleanId = String(id).startsWith('custom:') ? String(id).slice('custom:'.length) : String(id);
    const before = this.workflows.length;
    this.workflows = this.workflows.filter((w) => w.id !== cleanId);
    if (this.workflows.length !== before) {
      try{this.saveDisk(strict)}catch(e){this.workflows=original;throw e}
      return true;
    }
    return false;
  }

  exportPack(id) {
    const selected = id ? this.workflows.filter((w) => w.id === id) : this.workflows;
    return {
      format: 'qiyu-studio-workflow-pack',
      version: 1,
      exportedAt: new Date().toISOString(),
      workflows: selected.map((w) => ({
        id: w.id,
        kind: w.kind,
        label: w.label,
        tag: w.tag,
        desc: w.desc,
        defaultSteps: w.defaultSteps,
        mappings: w.mappings,
        simpleFields:w.simpleFields,
        promptGraph: w.promptGraph,
        ...(w.uiGraph ? { uiGraph: w.uiGraph, uiWidgetMap: w.uiWidgetMap || null } : {}),
      })),
    };
  }

  uniqueLabel(baseLabel, reservedLabels = new Set()) {
    const clean = String(baseLabel || '我的自定义工作流').trim().slice(0, 40) || '我的自定义工作流';
    const taken = new Set([
      ...this.workflows.map((w) => String(w.label || '').trim().toLowerCase()),
      ...[...reservedLabels].map((s) => String(s || '').trim().toLowerCase()),
    ]);
    if (!taken.has(clean.toLowerCase())) return clean;
    const first = `${clean} · 导入副本`.slice(0, 48);
    if (!taken.has(first.toLowerCase())) return first;
    for (let i = 2; i < 999; i++) {
      const cand = `${clean.slice(0, 36)} · 导入副本 ${i}`.slice(0, 48);
      if (!taken.has(cand.toLowerCase())) return cand;
    }
    return `${clean.slice(0, 38)} · ${uuidv4().slice(0, 4)}`;
  }

  // Resolve all targets against one immutable view of the library. Never target an
  // entry written earlier in the same import, even with explicit overwrite.
  planPack(pack) {
    const parsed = typeof pack === 'string' ? JSON.parse(pack) : pack;
    if (parsed?.format === 'qiyu-recipe')
      throw Error('请在本地工作台中将「项目轻量配方」预览为独立项目');
    if (parsed?.format === 'qiyu-environment')
      throw Error('「运行环境清单」仅用于核对插件和模型，不包含工作流');
    const list = parsed?.format === 'qiyu-template'
      ? [{ id: parsed.id, kind: parsed.kind, label: parsed.label, promptGraph: parsed.graph,
          mappings: parsed.mappings, simpleFields: parsed.fields, defaultSteps: parsed.defaultSteps }]
      : Array.isArray(parsed?.workflows) ? parsed.workflows : parsed?.promptGraph ? [parsed] : [];
    if (!list.length) throw Error('分享包中没有有效的 ComfyUI 工作流');
    const norm = (s) => String(s || '').trim().toLowerCase();
    const reserved = new Set(), claimed = new Set(), ids = new Set();
    const plans = list.map((item, i) => {
      if (!item?.promptGraph) throw Error(`第 ${i+1} 项缺少工作流数据，整包未导入`);
      const graph = typeof item.promptGraph === 'string' ? JSON.parse(item.promptGraph) : item.promptGraph;
      const analysis = analyzeComfyApiWorkflow(graph);
      const label = String(item.label || '').trim().slice(0,48) || '我的自定义工作流';
      const name = norm(label);
      const id = String(item.id || '').replace(/^custom:/, '');
      const matches = this.workflows.filter(w => (id && w.id === id) || norm(w.label) === name);
      const target = matches.length === 1 ? matches[0] : null;
      const repeated = reserved.has(name) || (id && ids.has(id)) || (target && claimed.has(target.id));
      const reason = matches.length > 1 ? '名称或 ID 指向多套本机工作流' : repeated ? '分享包内名称或 ID 重复' : '';
      const hasConflict = Boolean(reason || target);
      const suggestedLabel = hasConflict ? this.uniqueLabel(label, reserved) : label;
      reserved.add(name);
      reserved.add(norm(suggestedLabel));
      if (id) ids.add(id);
      if (target) claimed.add(target.id);
      const steps = workflowSteps(item, graph, analysis);
      return {
        payload: { ...item, promptGraph: graph },
        info: {
          id: item.id || null, label, suggestedLabel, hasConflict, copyReason: reason,
          kind: ['video','image'].includes(item.kind) ? item.kind : analysis.kind,
          nodeCount: analysis.nodeCount, incomingSteps: steps,
          metadataSteps: item.defaultSteps && Number(item.defaultSteps) !== steps ? Number(item.defaultSteps) : null,
          existingId: target?.id || null, existingLabel: target?.label || null,
          existingSteps: target?.defaultSteps || null, canOverwrite: !!target && !reason,
        }
      };
    });
    const items = plans.map(p => p.info);
    const revision = createHash('sha256').update(JSON.stringify([parsed, this.workflows])).digest('hex');
    return { plans, preview: { format: parsed.format || 'qiyu-studio-workflow-pack',
      count: items.length, conflictCount: items.filter(x=>x.hasConflict).length,
      overwriteCount: items.filter(x=>x.canOverwrite).length, revision, items } };
  }

  previewPack(pack) {
    return this.planPack(pack).preview;
  }

  importPack(pack, options = {}) {
    const { plans, preview } = this.planPack(pack);
    if (options.revision !== undefined && options.revision !== preview.revision)
      throw Error('工作流列表已改变，请重新打开文件核对导入目标');
    const before = this.workflows;
    try {
      const imported = plans.map(({ payload, info }) => {
        const replace = options.overwrite === true && info.canOverwrite;
        const label = replace ? info.label : info.suggestedLabel;
        const saved = this.upsert({ ...payload, id: replace ? info.existingId : undefined, label }, false);
        return { ...saved, replaced: replace, renamedFrom: label !== info.label ? info.label : undefined };
      });
      this.saveDisk(true);
      return imported;
    } catch (err) {
      this.workflows = before;
      throw err;
    }
  }

  buildPrompt(idOrPreset, spec = {}, availableModels = null) {
    const wf = this.getByIdOrPreset(idOrPreset);
    if (!wf) {
      throw new Error(`未找到自定义工作流 (${idOrPreset})，可能已被删除`);
    }

    const graph = JSON.parse(JSON.stringify(wf.promptGraph));
    const remappedModels = availableModels ? remapGraphModels(graph, availableModels) : [];
    const m = wf.mappings || {};

    const setMapped = (mapping, value) => {
      if (!mapping || !mapping.nodeId || !mapping.field) return;
      const node = graph[String(mapping.nodeId)];
      if (!node || !node.inputs || typeof node.inputs !== 'object') return;
      node.inputs[mapping.field] = value;
    };

    if (typeof spec.prompt === 'string' && spec.prompt.trim()) {
      setMapped(m.prompt, spec.prompt.trim());
    }
    if (typeof spec.negativePrompt === 'string' && spec.negativePrompt.trim()) {
      setMapped(m.negativePrompt, spec.negativePrompt.trim());
    }

    const firstImg = spec.firstFrameComfyName || (Array.isArray(spec.refImageComfyNames) ? spec.refImageComfyNames[0] : null);
    const secondImg = spec.lastFrameComfyName || (Array.isArray(spec.refImageComfyNames) ? spec.refImageComfyNames[1] : null);
    if (firstImg) setMapped(m.firstFrame, firstImg);
    if (secondImg) setMapped(m.lastFrame, secondImg);
    // Support dynamic multi-reference images (<Picture 2..9>) for H3StudioEdit when 2+ ref images are connected
    if (Array.isArray(spec.refImageComfyNames) && spec.refImageComfyNames.length >= 2) {
      const studioEditEntry = Object.entries(graph).find(([, n]) => n?.class_type === 'H3StudioEdit');
      if (studioEditEntry) {
        const [, studioEditNode] = studioEditEntry;
        let nextNodeNum = Math.max(100, ...Object.keys(graph).map((k) => Number(k) || 0)) + 1;
        spec.refImageComfyNames.slice(1, 9).forEach((fname, idx) => {
          const refKey = `references.reference_image_${idx + 2}`;
          if (!fname || studioEditNode.inputs[refKey]) return;
          const loadId = String(nextNodeNum++);
          graph[loadId] = {
            class_type: 'LoadImage',
            inputs: { image: fname },
            _meta: { title: `参考图 ${idx + 2} (<Picture ${idx + 2}>)` },
          };
          studioEditNode.inputs[refKey] = [loadId, 0];
        });
      }
    }
    if (spec.refAudioComfyName) setMapped(m.refAudio, spec.refAudioComfyName);

    if (spec.seed !== undefined && spec.seed !== null && Number.isFinite(Number(spec.seed))) {
      setMapped(m.seed, Math.max(0, Math.floor(Number(spec.seed))));
    }

    const stepsVal = Number(spec.steps || wf.defaultSteps || 20);
    if (Number.isFinite(stepsVal) && stepsVal > 0) {
      setMapped(m.steps, Math.round(stepsVal));
    }

    const [width, height] = resolveDimensions(spec.aspect || '16:9', spec.resolution || (wf.kind === 'video' ? '544P' : '1K'));
    if (m.width) setMapped(m.width, width);
    if (m.height) setMapped(m.height, height);

    const rawDuration = spec.duration ?? spec.clipDuration;
    const durationSec = Number(rawDuration);
    if (wf.kind === 'video' && Number.isFinite(durationSec) && durationSec > 0) {
      const lengthTarget = m.length?.nodeId
        ? m.length
        : (() => {
            const hit = Object.entries(graph).find(
              ([, n]) => /^MiniMaxH3.*Video$/i.test(String(n?.class_type || '')) && typeof n?.inputs?.length === 'number'
            );
            return hit ? { nodeId: hit[0], field: 'length' } : null;
          })();
      if (lengthTarget) {
        const targetNode = graph[String(lengthTarget.nodeId)];
        const isH3Video = /^MiniMaxH3/i.test(String(targetNode?.class_type || ''));
        const frames = isH3Video ? alignMiniMaxFrames(durationSec) : Math.max(1, Math.round(durationSec * 24));
        setMapped(lengthTarget, frames);
      }
    }

    return {
      prompt: graph,
      meta: {
        engine: `自定义 · ${wf.label}`,
        customWorkflowId: wf.id,
        width,
        height,
        steps: Math.round(stepsVal),
        durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 5,
        ...(remappedModels.length > 0 ? { remappedModels } : {}),
      },
    };
  }
}
