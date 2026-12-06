import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { resolveDimensions } from './workflowBuilder.js';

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
  for (const n of execNodes) {
    if (Array.isArray(n.properties?.models)) {
      for (const m of n.properties.models) {
        if (m && m.name && m.url) {
          embeddedModels.push({ name: m.name, url: m.url, directory: m.directory || '' });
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
      for (const [inputName, inputDef] of orderedDefs) {
        if (!isWidgetSpec(inputDef)) continue;
        if (wi >= wv.length) break;
        const val = wv[wi++];
        if (!linkedInputNames.has(inputName) && val !== undefined) {
          apiInputs[inputName] = val;
        }
        if (hasControlAfterGenerate(inputName, inputDef) && wi < wv.length && CONTROL_AFTER_GEN_VALUES.has(String(wv[wi]))) {
          wi += 1;
        }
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

  return { promptGraph: apiGraph, convertedFromUi: true, missingNodes, embeddedModels };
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
  };

  // 1. Prompt & Negative Prompt
  const promptCandidates = [];
  for (const n of nodes) {
    for (const inp of n.inputs) {
      if (inp.valueType !== 'string') continue;
      const fieldLow = inp.field.toLowerCase();
      const isTextField = ['text', 'prompt', 'positive', 'negative', 'string', 'value', 'clip_l', 't5xxl'].includes(fieldLow);
      if (!isTextField && !PROMPT_CLASS_RE.test(n.classType)) continue;
      if (!isTextField) continue;
      const negScore =
        NEGATIVE_HINT_RE.test(n.title) || NEGATIVE_HINT_RE.test(inp.field) || NEGATIVE_HINT_RE.test(String(inp.sample || ''))
          ? 1
          : 0;
      const posPriority = (PROMPT_CLASS_RE.test(n.classType) ? 10 : 0) + (fieldLow === 'text' || fieldLow === 'prompt' ? 5 : 2);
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

  return {
    kind: isVideo ? 'video' : 'image',
    nodeCount: nodes.length,
    defaultSteps: detectedSteps,
    nodes,
    mappings,
  };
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

  saveDisk() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ savedAt: new Date().toISOString(), workflows: this.workflows }, null, 2),
        'utf8'
      );
      fs.renameSync(tmp, this.filePath);
    } catch {
      // non-fatal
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
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
    };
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

  upsert(payload) {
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
      defaultSteps: Math.max(1, Math.min(150, Number(payload.defaultSteps || analysis.defaultSteps || 20))),
      nodeCount: analysis.nodeCount,
      nodes: analysis.nodes,
      mappings: mergedMappings,
      embeddedModels: Array.isArray(payload.embeddedModels)
        ? payload.embeddedModels
        : existing?.embeddedModels || [],
      promptGraph,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };

    if (existing) {
      this.workflows = this.workflows.map((w) => (w.id === existing.id ? record : w));
    } else {
      this.workflows.unshift(record);
    }
    this.saveDisk();
    return this.serializeSummary(record);
  }

  remove(id) {
    const cleanId = String(id).startsWith('custom:') ? String(id).slice('custom:'.length) : String(id);
    const before = this.workflows.length;
    this.workflows = this.workflows.filter((w) => w.id !== cleanId);
    if (this.workflows.length !== before) {
      this.saveDisk();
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
        promptGraph: w.promptGraph,
      })),
    };
  }

  importPack(pack) {
    let parsed = pack;
    if (typeof pack === 'string') parsed = JSON.parse(pack);

    // Support importing a pack OR a raw single workflow entry
    const list = Array.isArray(parsed?.workflows)
      ? parsed.workflows
      : parsed?.promptGraph
        ? [parsed]
        : null;
    if (!list || list.length === 0) {
      throw new Error('分享包格式无效：未找到 workflows 数组或 promptGraph');
    }

    const imported = [];
    for (const item of list) {
      if (!item || !item.promptGraph) continue;
      // Avoid silently overwriting an unrelated workflow if IDs collide with different labels
      const existing = item.id ? this.getByIdOrPreset(item.id) : null;
      const useId = existing && existing.label === item.label ? existing.id : undefined;
      const saved = this.upsert({
        ...item,
        id: useId,
      });
      imported.push(saved);
    }
    if (imported.length === 0) {
      throw new Error('分享包中没有可导入的有效 ComfyUI API 工作流');
    }
    return imported;
  }

  buildPrompt(idOrPreset, spec = {}) {
    const wf = this.getByIdOrPreset(idOrPreset);
    if (!wf) {
      throw new Error(`未找到自定义工作流 (${idOrPreset})，可能已被删除`);
    }

    const graph = JSON.parse(JSON.stringify(wf.promptGraph));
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

    return {
      prompt: graph,
      meta: {
        engine: `自定义 · ${wf.label}`,
        customWorkflowId: wf.id,
        width,
        height,
        steps: Math.round(stepsVal),
        durationSec: Number(spec.duration || 5),
      },
    };
  }
}
