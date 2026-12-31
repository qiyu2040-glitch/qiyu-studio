import path from 'node:path';
import fs from 'node:fs';
import { analyzeComfyApiWorkflow } from './customWorkflowStore.js';
const cleanText = (value) =>
  typeof value === 'string' &&
  !/(?:sk-|ghp_|github_pat_|hf_)[\w-]{10}|(?:https?|file|data|blob):|(?:[A-Z]:|\/media|\/exports)[\\/]/i.test(
    value,
  )
    ? value.slice(0, 200)
    : '';
const baseName = (s) =>
  cleanText(
    String(s || '')
      .split(/[\\/]/)
      .pop(),
  );
export function generationSummary(spec = {}, graph = {}) {
  const result = {};
  const preset = cleanText(spec.modelPreset);
  const api = preset.startsWith('api:');
  const model = api ? preset.split(':').slice(2).join(':') : preset;
  const values = Object.values(graph || {}).map((n) => n?.inputs || {});
  const sampler = values.find((i) => typeof i.sampler_name === 'string') || {};
  const file = values.find((i) => i.ckpt_name || i.unet_name) || {};
  const loras = [
    spec.loraName,
    ...(Array.isArray(spec.extraLoras) ? spec.extraLoras : []).map((l) => l?.enabled !== false && l?.name),
    ...values.map((i) => i.lora_name),
  ]
    .filter((x) => typeof x === 'string')
    .map(baseName);
  const numeric = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  for (const [k, v] of Object.entries({
    model,
    checkpoint: baseName(file.ckpt_name || file.unet_name),
    mode: cleanText(spec.mode),
    aspect: cleanText(spec.aspect),
    tier: cleanText(spec.resolution),
    seed: numeric(sampler.seed ?? sampler.noise_seed ?? spec.seed),
    steps: numeric(sampler.steps ?? spec.steps),
    cfg: numeric(sampler.cfg ?? spec.cfg),
    sampler: cleanText(sampler.sampler_name || spec.sampler),
    scheduler: cleanText(sampler.scheduler),
    lora: [...new Set(loras)].filter(Boolean).join(' · ').slice(0, 512),
    duration: numeric(spec.duration),
  })) {
    if (v !== undefined && v !== '') result[k] = v;
  }
  return result;
}
export async function assetParameters(a, ids, w) {
  if (!Array.isArray(ids) || ids.length > 150) throw Error('每次最多读取 150 条参数');
  const keys = new Set(ids);
  const match = a.db.assets.filter((x) => keys.has(x.id));
  const rows = {};
  for (let i = 0; i < match.length; i += 6)
    await Promise.all(
      match.slice(i, i + 6).map(async (asset) => {
        let fields = asset.generation || {},
          found = false;
        if (/^job-[\w-]+$/.test(asset.recipeId || '') && !asset.source?.startsWith('api:')) {
          const file = path.join(a.dataDir, 'recipes', asset.recipeId + '.json');
          try {
            const st = await fs.promises.lstat(file);
            if (st.isFile() && st.size < 16 * 1024 * 1024) {
              const r = JSON.parse(await fs.promises.readFile(file, 'utf8'));
              if (r.spec && r.compiled?.prompt) {
                fields = generationSummary(r.spec, r.compiled.prompt);
                found = true;
              }
            }
          } catch {}
        }
        if (fields.model?.startsWith?.('custom:'))
          fields = { ...fields, workflow: w.getByIdOrPreset(fields.model)?.label || '' };
        rows[asset.id] = { ...fields, recorded: found };
      }),
    );
  return { rows };
}
const pick = (x, keys) =>
  Object.fromEntries(
    keys
      .split(' ')
      .filter((k) => x?.[k] != null)
      .map((k) => [k, x[k]]),
  );
const safe = (data) =>
  JSON.parse(
    JSON.stringify(data, (k, v) => {
      if (
        /(?:^__proto__$|^prototype$|^constructor$|token$|password|cookie|credential|api.?key|access.?key|secret|authorization|agentHistory|providerId|endpoint|^provider$|^headers$|^thinking$|^versions$|^fixedInputs$|^pinnedRefUrls$|^peaks$|url$|path$|^_meta$|^sourceRemote)/i.test(
          k,
        )
      )
        return;
      if (typeof v === 'string') {
        if (/^api:/i.test(v) && /^(?:model|modelPreset|videoPreset)$/i.test(k)) return;
        if (/^(data:|blob:|file:|\/media\/|\/exports\/|https?:\/\/|[a-z]:[\\/]|\\\\)/i.test(v)) return '';
        if (
          /(?:sk-|ghp_|github_pat_|hf_)[\w-]{10}|(?:bearer|api[_ -]?key|access[_ -]?token)\s*(?:=|:|\s)\s*\S{5}|[a-z]:\\|\/(?:Users|home|mnt)\/|https?:\/\/\S+[?@]|data:[\w/-]+;base64/i.test(
            v,
          )
        )
          throw Error('含疑似密钥、本机路径或签名链接，请检查提示词和工作流');
      }
      return v;
    }),
  );
const allowed = new Set([
  'image',
  'video',
  'text',
  'script',
  'script_legacy',
  'audio',
  'lora',
  'director',
  'editor',
  'skill',
]);
const idOk = (v) =>
  typeof v === 'string' && /^[\w.-]{1,150}$/.test(v) && !['__proto__', 'constructor', 'prototype'].includes(v);
function compactNode(n, missing) {
  if (!n || !idOk(n.id) || !allowed.has(n.kind) || !Number.isFinite(n.x) || !Number.isFinite(n.y))
    throw Error('节点类型、编号或坐标异常');
  if (
    ['title', 'prompt', 'text', 'modelPreset', 'groupId'].some((k) => n[k] != null && typeof n[k] !== 'string') ||
    ['width', 'height'].some((k) => n[k] != null && (!Number.isFinite(n[k]) || n[k] <= 0)) ||
    (n.scriptData && !Array.isArray(n.scriptData.shots))
  )
    throw Error('节点字段或分镜格式不正确');
  const row = pick(
    n,
    'id kind title x y width height groupId text prompt duration resolution modelPreset videoMode imageMode aspect resolutionTier clipDuration batchCount nativeAudio presets advanced annotations anchorKind anchorName anchorSlot shotLink draftShot scriptOwner storyboardDraft storyPrompt storyManaged boardAuto loraData',
  );
  if (n.scriptData) {
    row.scriptData = pick(
      n.scriptData,
      'inputMode story targetDurationSec shotCount shots bible h3Context h3MultiShot frameAspect tier videoPreset followVideoDefault',
    );
    if (
      n.scriptData.shots.some(
        (s) => !s || typeof s !== 'object' || (s.render?.model != null && typeof s.render.model !== 'string'),
      )
    )
      throw Error('分镜数据格式不正确');
    if (
      [n.scriptData.videoPreset, ...n.scriptData.shots.map((s) => s.render?.model)].some(
        (model) => typeof model === 'string' && model.startsWith('api:'),
      )
    ) {
      missing.push(n.id);
      row.brief = '需重新选择商业模型与渠道';
    }
  }
  if (n.audioData)
    row.audioData = {
      ...pick(n.audioData, 'duration sampleRate channels trimStart trimEnd'),
      name: '待补充音频',
      url: '',
      peaks: [],
    };
  if (
    n.mediaUrl ||
    n.lastFrameUrl ||
    n.sourceMediaUrl ||
    n.controlImageUrl ||
    n.depthMapUrl ||
    n.audioData?.url ||
    n.pinnedRefUrls?.length ||
    n.fixedInputs ||
    n.editorData ||
    n.directorData ||
    n.skillData
  ) {
    missing.push(n.id);
    row.brief = '轻量配方未带入媒体或专用编辑内容，请补充素材';
  }
  if (typeof row.modelPreset === 'string' && row.modelPreset.startsWith('api:')) {
    delete row.modelPreset;
    row.brief = '需重新选择商业模型与渠道';
    missing.push(n.id);
  }
  if (row.advanced?.workflowValues)
    row.advanced = {
      ...row.advanced,
      workflowValues: Object.fromEntries(
        Object.entries(row.advanced.workflowValues).filter(([k]) => k.startsWith('custom:')),
      ),
    };
  return { ...row, status: 'idle', progress: 0 };
}
function recipe(p, resolve, previous = []) {
  if (!Array.isArray(p?.canvases) || !p.canvases.length || p.canvases.length > 200)
    throw Error('配方需要 1 至 200 张画布');
  const ids = new Set(),
    presets = new Set(),
    missing = [];
  const canvases = p.canvases.map((c) => {
    if (!idOk(c.id) || ids.has(c.id) || !Array.isArray(c.nodes) || !Array.isArray(c.edges))
      throw Error('画布结构不正确');
    ids.add(c.id);
    const nodes = c.nodes.map((n) => {
      const node = compactNode(n, missing);
      if (previous.includes(n.id) && !node.brief)
        node.brief =
          n.brief === '需重新选择商业模型与渠道' ? n.brief : '轻量配方未带入媒体或专用编辑内容，请补充素材';
      if (ids.has(n.id) || ids.size > 5000) throw Error('节点编号重复或数量过多');
      ids.add(n.id);
      for (const model of [
        node.modelPreset,
        node.scriptData?.videoPreset,
        ...(node.scriptData?.shots || []).map((s) => s.render?.model),
      ]) {
        if (typeof model === 'string' && model.startsWith('custom:')) presets.add(model);
      }
      return node;
    });
    const local = new Set(nodes.map((n) => n.id));
    const edgeIds = new Set();
    const edges = c.edges.map((e) => {
      if (edgeIds.has(e.id)) throw Error('连线编号重复');
      edgeIds.add(e.id);
      if (!local.has(e.sourceId) || !local.has(e.targetId) || !idOk(e.id))
        throw Error('配方含失效连线，请检查节点');
      return pick(e, 'id sourceId targetId role label storyLink');
    });
    if (
      c.groups != null &&
      (!Array.isArray(c.groups) ||
        c.groups.some((g) => !idOk(g?.id) || !Array.isArray(g.nodeIds) || typeof g.title !== 'string'))
    )
      throw Error('节点组格式不正确');
    const groups = (c.groups || []).map((g) => ({
      ...pick(g, 'id title color collapsed'),
      nodeIds: g.nodeIds.filter((id) => local.has(id)),
    }));
    return { ...pick(c, 'id name panX panY zoom'), nodes, edges, groups };
  });
  const workflows = [];
  for (const preset of presets) {
    const wf = resolve(preset);
    if (!wf || !/^custom:cwf-[\w-]+$/.test(preset)) throw Error('引用的自定义工作流缺失，请重新绑定');
    const lean = pick(wf, 'id kind label tag desc mappings defaultSteps simpleFields promptGraph');
    lean.promptGraph = structuredClone(lean.promptGraph);
    for (const n of Object.values(lean.promptGraph)) {
      if (/^(LoadImage|LoadAudio|LoadVideo|VHS_LoadVideo)/i.test(n.class_type))
        for (const key of ['image', 'video', 'audio', 'path'])
          if (typeof n.inputs?.[key] === 'string') n.inputs[key] = '';
    }
    analyzeComfyApiWorkflow(lean.promptGraph);
    workflows.push(lean);
  }
  const active = canvases.find((c) => c.id === p.activeCanvasId) || canvases[0];
  const out = safe({
    format: 'qiyu-recipe',
    version: 1,
    project: {
      projectName: String(p.projectName || '配方项目').slice(0, 80),
      activeCanvasId: active.id,
      canvases,
    },
    workflows,
    missing: [...new Set([...missing, ...previous.filter((id) => ids.has(id))])],
  });
  if (Buffer.byteLength(JSON.stringify(out)) > 8 * 1024 * 1024)
    throw Error('配方超过 8 MB，请拆分项目或使用完整 ZIP');
  return out;
}
export function toRecipe(a, w, id) {
  if (!a.db.project || id !== a.currentProjectId()) throw Error('请先保存当前项目');
  return recipe(a.db.project, (key) => w.getByIdOrPreset(key));
}
export function parseRecipe(input) {
  if (
    input?.version !== 1 ||
    input.format !== 'qiyu-recipe' ||
    !Array.isArray(input.workflows) ||
    !Array.isArray(input.missing) ||
    input.missing.length > 5000 ||
    input.workflows.length > 5000
  )
    throw Error('请使用弃淤画布轻量配方');
  const r = recipe(
    input.project,
    (preset) => input.workflows.find((w) => 'custom:' + w.id === preset),
    input.missing,
  );
  const c = r.project.canvases.find((t) => t.id === r.project.activeCanvasId);
  return {
    ...r,
    format: 'qiyu-project-2',
    project: { ...r.project, nodes: c.nodes, edges: c.edges, groups: c.groups },
    assets: [],
    links: [],
    recipes: {},
  };
}
